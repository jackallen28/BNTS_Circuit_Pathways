package server

import (
	"bufio"
	"bytes"
	"circuitpathways/internal/showcase"
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"circuitpathways"
	"circuitpathways/internal/arduino"
	"circuitpathways/internal/content"
	"circuitpathways/internal/courses"
	"circuitpathways/internal/pilink"
)

type fakeCompiler struct {
	last string
	ok   bool
}

func (f *fakeCompiler) Compile(ctx context.Context, code, fqbn string, props []string) (arduino.CompileResult, []arduino.Artifact, error) {
	f.last = fqbn
	if !f.ok {
		return arduino.CompileResult{OK: false, Output: "sketch.ino:1:1: error: boom", Diagnostics: []arduino.Diagnostic{{File: "sketch.ino", Line: 1, Severity: "error", Message: "boom"}}}, nil, nil
	}
	return arduino.CompileResult{OK: true}, []arduino.Artifact{{Name: "sketch.ino.hex", Data: []byte(":00000001FF\n")}}, nil
}

func newTest(t *testing.T) (*Server, *fakeCompiler) {
	t.Helper()
	cat, problems := content.Load(circuitpathways.Content())
	if len(problems) > 0 {
		t.Fatal(problems[0])
	}
	piKeys, _ := pilink.NewKeys("test-pi-secret-0123456789", nil)
	fc := &fakeCompiler{ok: true}
	site := fstest.MapFS{
		"index.html":             {Data: []byte("<h1>home</h1>")},
		"arduinopath/index.html": {Data: []byte("<h1>ap</h1>")},
	}
	mgr := courses.New(nil, t.TempDir(), func(raw json.RawMessage) error { return cat.ValidateProject(raw) })
	return New(Config{Site: site, Catalogue: cat, Courses: mgr, Compiler: fc, PiKeys: piKeys}), fc
}

func post(s *Server, path string, body any, hdr map[string]string) *httptest.ResponseRecorder {
	b, _ := json.Marshal(body)
	r := httptest.NewRequest("POST", path, bytes.NewReader(b))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set(headerName, "1")
	for k, v := range hdr {
		r.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	return w
}

func decode(t *testing.T, w *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &m); err != nil {
		t.Fatalf("not json: %q", w.Body.String())
	}
	return m
}

func TestCompile(t *testing.T) {
	s, fc := newTest(t)
	body := map[string]string{"code": "void setup(){}\nvoid loop(){}", "board": "uno"}
	w := post(s, "/api/compile", body, nil)
	if w.Code != 200 {
		t.Fatalf("compile: %d %s", w.Code, w.Body)
	}
	m := decode(t, w)
	if m["ok"] != true || len(m["artifacts"].([]any)) != 1 {
		t.Fatalf("response: %v", m)
	}
	if fc.last != "arduino:avr:uno" {
		t.Errorf("compiled for %q", fc.last)
	}
	// errors come back for the Coach, with no artifacts
	fc.ok = false
	m = decode(t, post(s, "/api/compile", body, nil))
	if m["ok"] != false || m["artifacts"] != nil || len(m["errors"].([]any)) != 1 {
		t.Fatalf("failed compile response: %v", m)
	}
	for _, bad := range []map[string]string{{"code": "", "board": "uno"}, {"code": "x", "board": "nope"}, {"code": "x", "board": "uno", "variant": "nope"}} {
		if w := post(s, "/api/compile", bad, nil); w.Code != 400 {
			t.Errorf("%v: %d", bad, w.Code)
		}
	}
}

func TestWritesNeedOurHeaderAndJSON(t *testing.T) {
	s, _ := newTest(t)
	r := httptest.NewRequest("POST", "/api/reset", strings.NewReader(`{}`))
	r.Header.Set("Content-Type", "text/plain")
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	if w.Code != 403 {
		t.Fatalf("a cross-site style request got %d", w.Code)
	}
	r = httptest.NewRequest("POST", "/api/reset", strings.NewReader(`{}`))
	r.Header.Set("Content-Type", "application/json")
	w = httptest.NewRecorder()
	s.ServeHTTP(w, r)
	if w.Code != 403 {
		t.Fatalf("a request without our header got %d", w.Code)
	}
}

func TestTooBigSketch(t *testing.T) {
	s, _ := newTest(t)
	w := post(s, "/api/compile", map[string]string{"code": strings.Repeat("a", 200<<10), "board": "uno"}, nil)
	if w.Code != 413 {
		t.Fatalf("a 200 KB sketch got %d", w.Code)
	}
}

func TestPagesAndHeaders(t *testing.T) {
	s, _ := newTest(t)
	for path, want := range map[string]string{"/": "home", "/arduinopath/": "ap"} {
		w := httptest.NewRecorder()
		s.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != 200 || !strings.Contains(w.Body.String(), want) {
			t.Errorf("%s: %d %q", path, w.Code, w.Body)
		}
		h := w.Header()
		if !strings.Contains(h.Get("Content-Security-Policy"), "default-src 'self'") || h.Get("X-Content-Type-Options") != "nosniff" ||
			!strings.Contains(h.Get("Permissions-Policy"), "serial=(self)") {
			t.Errorf("%s: security headers missing: %v", path, h)
		}
	}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, httptest.NewRequest("GET", "/arduinopath", nil))
	if w.Code != 301 {
		t.Errorf("/arduinopath should redirect to /arduinopath/, got %d", w.Code)
	}
}

func TestCatalogueAndProjects(t *testing.T) {
	s, _ := newTest(t)
	w := httptest.NewRecorder()
	s.ServeHTTP(w, httptest.NewRequest("GET", "/arduinopath/data/catalogue.json", nil))
	m := decode(t, w)
	if len(m["boards"].([]any)) < 5 || len(m["projects"].([]any)) < 20 {
		t.Fatalf("catalogue looks empty: %d bytes", w.Body.Len())
	}
	w = httptest.NewRecorder()
	s.ServeHTTP(w, httptest.NewRequest("GET", "/arduinopath/data/projects/smart-bin.json", nil))
	if w.Code != 200 || decode(t, w)["id"] != "smart-bin" {
		t.Fatalf("smart-bin: %d", w.Code)
	}
	w = httptest.NewRecorder()
	s.ServeHTTP(w, httptest.NewRequest("GET", "/arduinopath/data/projects/nope.json", nil))
	if w.Code != 404 {
		t.Fatalf("unknown project: %d", w.Code)
	}
}

func TestStaticFilesAreRevalidatedWithETags(t *testing.T) {
	s, _ := newTest(t)
	w := httptest.NewRecorder()
	s.ServeHTTP(w, httptest.NewRequest("GET", "/arduinopath/", nil))
	tag := w.Header().Get("ETag")
	if tag == "" || w.Header().Get("Cache-Control") != "no-cache" {
		t.Fatalf("want an ETag and no-cache, got %q %q", tag, w.Header().Get("Cache-Control"))
	}
	r := httptest.NewRequest("GET", "/arduinopath/", nil)
	r.Header.Set("If-None-Match", tag)
	w = httptest.NewRecorder()
	s.ServeHTTP(w, r)
	if w.Code != http.StatusNotModified {
		t.Fatalf("an unchanged file should be a 304, got %d", w.Code)
	}
}

// The real, embedded website: the files PiPath needs to run Python in the browser are there and are served
// the way the browser requires.
func TestRealSiteServesPythonForTheBrowser(t *testing.T) {
	cat, problems := content.Load(circuitpathways.Content())
	if len(problems) > 0 {
		t.Fatal(problems[0])
	}
	s := New(Config{Site: circuitpathways.Site(), Catalogue: cat})
	for path, wantType := range map[string]string{
		"/pipath/": "text/html",
		"/pipath/vendor/pyodide/pyodide.asm.wasm":  "application/wasm",
		"/pipath/vendor/pyodide/pyodide.mjs":       "text/javascript",
		"/pipath/vendor/pyodide/python_stdlib.zip": "application/zip",
		"/pipath/js/runtime/worker.js":             "text/javascript",
		"/pipath/py/cpsim/gpiozero_sim.py":         "",
		"/pipath/py/manifest.json":                 "application/json",
		"/pipath/data/lessons/s1_hello.json":       "application/json",
		"/pipath/data/catalog.json":                "application/json",
		"/arduinopath/vendor/esptool-js/bundle.js": "text/javascript",
		"/shared/local/localapi.js":                "text/javascript",
	} {
		w := httptest.NewRecorder()
		s.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != 200 {
			t.Errorf("%s: %d", path, w.Code)
			continue
		}
		if ct := w.Header().Get("Content-Type"); wantType != "" && !strings.HasPrefix(ct, wantType) {
			t.Errorf("%s is served as %q, want %q", path, ct, wantType)
		}
	}
	// Python in a worker needs an isolated page (shared memory), and only PiPath's pages ask for it.
	for path, want := range map[string]bool{"/pipath/": true, "/pipath/remote/": true, "/arduinopath/": false, "/": false} {
		w := httptest.NewRecorder()
		s.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		got := w.Header().Get("Cross-Origin-Embedder-Policy") == "require-corp" && w.Header().Get("Cross-Origin-Opener-Policy") == "same-origin"
		if got != want {
			t.Errorf("%s: isolated=%v, want %v", path, got, want)
		}
	}
	// no cache folders from running the tests ever ship
	fs.WalkDir(circuitpathways.Site(), ".", func(p string, d fs.DirEntry, err error) error {
		if strings.Contains(p, "__pycache__") || strings.HasSuffix(p, ".pyc") {
			t.Errorf("a Python cache file is in the website: %s", p)
		}
		return nil
	})
}

// The courses: listed for the start screen, opened, added from a file, removed, and the tasks inside them served
// to ArduinoPath and PiPath as if they were their own projects and lessons.
func TestCourses(t *testing.T) {
	cat, problems := content.Load(circuitpathways.Content())
	if len(problems) > 0 {
		t.Fatal(problems[0])
	}
	mgr := courses.New(circuitpathways.Courses(), t.TempDir(), func(raw json.RawMessage) error { return cat.ValidateProject(raw) })
	s := New(Config{Site: circuitpathways.Site(), Catalogue: cat, Courses: mgr})
	get := func(path string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		s.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		return w
	}

	list := decode(t, get("/api/courses"))["courses"].([]any)
	if len(list) != 5 {
		t.Fatalf("%d courses, want the 5 smart bin courses", len(list))
	}
	if w := get("/api/courses/smart-bin-esp-guided"); w.Code != 200 || decode(t, w)["id"] != "smart-bin-esp-guided" {
		t.Errorf("opening a course: %d", w.Code)
	}
	for _, bad := range []string{"/api/courses/nope", "/api/courses/..%2F..%2Fetc", "/api/courses/UPPER"} {
		if w := get(bad); w.Code != 404 {
			t.Errorf("%s: %d", bad, w.Code)
		}
	}

	// a project inside a course is served like any ArduinoPath project (but is not on the Getting started list)
	if w := get("/arduinopath/data/projects/smart-bin-arduino-a-button.json"); w.Code != 200 || decode(t, w)["id"] != "smart-bin-arduino-a-button" {
		t.Errorf("a course's project: %d", w.Code)
	}
	cataloguePage := get("/arduinopath/data/catalogue.json").Body.String()
	if strings.Contains(cataloguePage, "smart-bin-arduino-a-button") {
		t.Error("a course's projects shouldn't be on the Getting started list")
	}
	// ...and a lesson inside a course like any PiPath lesson, while PiPath's own lessons still come from the site
	if w := get("/pipath/data/lessons/smart_bin_pi_ml_control.json"); w.Code != 200 || decode(t, w)["id"] != "smart_bin_pi_ml_control" {
		t.Errorf("a course's lesson: %d", w.Code)
	}
	if w := get("/pipath/data/lessons/s1_hello.json"); w.Code != 200 || decode(t, w)["id"] != "s1_hello" {
		t.Errorf("PiPath's own lesson: %d", w.Code)
	}
	if w := get("/pipath/data/lessons/nope.json"); w.Code != 404 {
		t.Errorf("a lesson that isn't there: %d", w.Code)
	}

	// a teacher's course file is added, kept, opened and removed
	file := map[string]any{
		"format": "circuitpathways-course", "version": 1, "id": "my-own", "title": "My own", "level": "beginner", "hardware": []string{"pi"},
		"minutes": 30, "summary": "A small course.",
		"sections": []any{map[string]any{"id": "one", "title": "One", "items": []string{"hi"}}},
		"items": map[string]any{"hi": map[string]any{"kind": "guide", "title": "Hi",
			"guide": map[string]any{"steps": []any{map[string]any{"title": "Hello", "text": "Hello there."}}}}},
	}
	if w := post(s, "/api/courses", file, nil); w.Code != 200 || decode(t, w)["course"].(map[string]any)["source"] != "added" {
		t.Fatalf("adding: %d %s", w.Code, w.Body)
	}
	if n := len(decode(t, get("/api/courses"))["courses"].([]any)); n != 6 {
		t.Errorf("%d courses after adding", n)
	}
	file["format"] = "other"
	if w := post(s, "/api/courses", file, nil); w.Code != 400 || !strings.Contains(decode(t, w)["message"].(string), "isn't a Circuit Pathways course") {
		t.Errorf("a bad course: %d %s", w.Code, w.Body)
	}
	file["id"], file["format"] = "smart-bin-pi-ml", "circuitpathways-course"
	if w := post(s, "/api/courses", file, nil); w.Code != 409 {
		t.Errorf("replacing a built-in course: %d", w.Code)
	}
	del := func(path string) int {
		r := httptest.NewRequest("DELETE", path, nil)
		r.Header.Set(headerName, "1")
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		return w.Code
	}
	if c := del("/api/courses/smart-bin-pi-ml"); c != 409 {
		t.Errorf("removing a built-in course: %d", c)
	}
	if c := del("/api/courses/my-own"); c != 204 {
		t.Errorf("removing: %d", c)
	}
	// Reset: added courses go, built-in ones stay
	post(s, "/api/courses", map[string]any{
		"format": "circuitpathways-course", "version": 1, "id": "again", "title": "Again", "level": "beginner", "hardware": []string{"pi"},
		"minutes": 30, "summary": "x", "sections": []any{map[string]any{"id": "one", "title": "One", "items": []string{"hi"}}},
		"items": file["items"],
	}, nil)
	if w := post(s, "/api/reset", map[string]any{"added_courses": true}, nil); w.Code != 200 || decode(t, w)["removed_courses"] != float64(1) {
		t.Errorf("reset: %d %s", w.Code, w.Body)
	}
	if n := len(decode(t, get("/api/courses"))["courses"].([]any)); n != 5 {
		t.Errorf("%d courses after the reset", n)
	}
	// writes need our header
	r := httptest.NewRequest("POST", "/api/courses", strings.NewReader("{}"))
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	if w.Code != 403 {
		t.Errorf("adding a course without our header: %d", w.Code)
	}
}

func TestInfoSaysWhichPiThisIs(t *testing.T) {
	cat, _ := content.Load(circuitpathways.Content())
	keys, _ := pilink.NewKeys("test-pi-secret-0123456789", nil)
	s := New(Config{Site: circuitpathways.Site(), Catalogue: cat, PiKeys: keys, PiID: "K7M2-QX9P"})
	w := httptest.NewRecorder()
	s.ServeHTTP(w, httptest.NewRequest("GET", "/api/info", nil))
	m := decode(t, w)
	if m["edition"] != "pi" || m["pi_id"] != "K7M2-QX9P" || m["relay"] != "sse" {
		t.Errorf("info: %v", m)
	}
	// without Pi Link there's no ID to hand out
	s = New(Config{Site: circuitpathways.Site(), Catalogue: cat, PiID: "K7M2-QX9P"})
	w = httptest.NewRecorder()
	s.ServeHTTP(w, httptest.NewRequest("GET", "/api/info", nil))
	if _, has := decode(t, w)["pi_id"]; has {
		t.Error("an ID was given out with Pi Link off")
	}
}

// Circuit Pathways for Arduino only: the ordinary start screen (it shows just the Arduino boards), the ordinary
// courses, and no way into PiPath or the showcases.
func TestArduinoEdition(t *testing.T) {
	cat, problems := content.Load(circuitpathways.Content())
	if len(problems) > 0 {
		t.Fatal(problems[0])
	}
	site := fstest.MapFS{
		"index.html":             {Data: []byte("<h1>home</h1>")},
		"arduinopath/index.html": {Data: []byte("<h1>arduinopath</h1>")},
		"pipath/index.html":      {Data: []byte("<h1>pipath</h1>")},
		"smartbin/index.html":    {Data: []byte("<h1>smart bin</h1>")},
	}
	mgr := courses.New(circuitpathways.Courses(), t.TempDir(), nil)
	mgr.Edition = courses.EditionArduino
	s := New(Config{Site: site, Catalogue: cat, Courses: mgr, Edition: courses.EditionArduino})
	get := func(path string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		s.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		return w
	}
	if w := get("/"); w.Code != 200 || !strings.Contains(w.Body.String(), "home") {
		t.Errorf("the front door: %d %q", w.Code, w.Body.String())
	}
	if w := get("/arduinopath/"); w.Code != 200 || !strings.Contains(w.Body.String(), "arduinopath") {
		t.Errorf("ArduinoPath: %d %q", w.Code, w.Body.String())
	}
	for _, path := range []string{"/pipath/", "/smartbin/", "/pilight/"} {
		if w := get(path); w.Code != http.StatusFound || w.Header().Get("Location") != "/" {
			t.Errorf("%s should go back to the start: %d %q", path, w.Code, w.Header().Get("Location"))
		}
	}
	if got := decode(t, get("/api/info")); got["arduino_only"] != true || got["smartbin"] != nil {
		t.Errorf("info should say this is for Arduino only: %v", got)
	}
	n := 0
	for _, c := range decode(t, get("/api/courses"))["courses"].([]any) {
		n++
		if c.(map[string]any)["edition"] == "smartbin" {
			t.Errorf("a Smart Bin beta course is listed: %v", c)
		}
	}
	if n == 0 {
		t.Error("the ordinary courses should be listed")
	}
}

// The Smart Bin beta is the same program in its locked-down edition: its own front door, and only its own courses.
func TestSmartBinEdition(t *testing.T) {
	cat, problems := content.Load(circuitpathways.Content())
	if len(problems) > 0 {
		t.Fatal(problems[0])
	}
	site := fstest.MapFS{
		"index.html":          {Data: []byte("<h1>home</h1>")},
		"smartbin/index.html": {Data: []byte("<h1>smart bin</h1>")},
	}
	mgr := courses.New(circuitpathways.Courses(), t.TempDir(), func(raw json.RawMessage) error { return cat.ValidateProject(raw) })
	mgr.Edition = courses.EditionSmartBin
	s := New(Config{Site: site, Catalogue: cat, Courses: mgr, Edition: courses.EditionSmartBin})

	w := httptest.NewRecorder()
	s.ServeHTTP(w, httptest.NewRequest("GET", "/", nil))
	if w.Code != http.StatusFound || w.Header().Get("Location") != "/smartbin/" {
		t.Errorf("the front door: %d %q", w.Code, w.Header().Get("Location"))
	}
	w = httptest.NewRecorder()
	s.ServeHTTP(w, httptest.NewRequest("GET", "/smartbin", nil))
	if w.Code != http.StatusMovedPermanently {
		t.Errorf("/smartbin should get its trailing slash: %d", w.Code)
	}
	w = httptest.NewRecorder()
	s.ServeHTTP(w, httptest.NewRequest("GET", "/api/info", nil))
	if got := decode(t, w); got["smartbin"] != true {
		t.Errorf("info should say this is the Smart Bin beta: %v", got)
	}
	// only the Smart Bin beta's courses are listed
	w = httptest.NewRecorder()
	s.ServeHTTP(w, httptest.NewRequest("GET", "/api/courses", nil))
	for _, c := range decode(t, w)["courses"].([]any) {
		if c.(map[string]any)["edition"] != "smartbin" {
			t.Errorf("an ordinary course is listed in the Smart Bin beta: %v", c)
		}
	}

	// ...and the ordinary edition lists none of them, and keeps its own front door
	ordinary := courses.New(circuitpathways.Courses(), t.TempDir(), nil)
	for _, c := range ordinary.List() {
		if c.Edition == courses.EditionSmartBin {
			t.Errorf("a Smart Bin beta course is listed in Circuit Pathways: %s", c.ID)
		}
	}
	o := New(Config{Site: site, Catalogue: cat, Courses: ordinary})
	w = httptest.NewRecorder()
	o.ServeHTTP(w, httptest.NewRequest("GET", "/", nil))
	if w.Code != 200 || !strings.Contains(w.Body.String(), "home") {
		t.Errorf("the ordinary front door: %d %q", w.Code, w.Body.String())
	}
}

// The Smart Bin showcase: the page switches the bin's test and hears what the bin says, through the program (never
// the browser's own serial port).
func TestShowcaseLink(t *testing.T) {
	cat, _ := content.Load(circuitpathways.Content())
	bin := showcase.New(showcase.Options{Port: "fake"})
	s := httptest.NewServer(New(Config{Site: fstest.MapFS{"index.html": {Data: []byte("x")}}, Catalogue: cat, Bin: bin, Edition: "smartbin"}))
	defer s.Close()
	get := func(path string) map[string]any {
		res, err := http.Get(s.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var m map[string]any
		json.NewDecoder(res.Body).Decode(&m)
		return m
	}
	if st := get("/api/showcase/status"); st["connected"] != true || st["firmware"] != true || st["mode"] != "demo" {
		t.Fatalf("status: %v", st)
	}
	// listen first
	req, _ := http.NewRequest("GET", s.URL+"/api/showcase/events", nil)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if ct := res.Header.Get("Content-Type"); ct != "text/event-stream" {
		t.Fatalf("content type %q", ct)
	}
	lines := make(chan string, 64)
	go func() {
		sc := bufio.NewScanner(res.Body)
		for sc.Scan() {
			lines <- sc.Text()
		}
		close(lines)
	}()
	send := func(path string, body any) int {
		b, _ := json.Marshal(body)
		r, _ := http.NewRequest("POST", s.URL+path, bytes.NewReader(b))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set(headerName, "1")
		res, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode
	}
	if code := send("/api/showcase/mode", map[string]string{"mode": "bin"}); code != 200 {
		t.Fatalf("mode: %d", code)
	}
	if code := send("/api/showcase/pretend", map[string]string{"line": "DIST 9"}); code != 204 {
		t.Fatalf("pretend: %d", code)
	}
	if code := send("/api/showcase/mode", map[string]string{"mode": "party"}); code != 400 {
		t.Errorf("a bad mode: %d", code)
	}
	want := map[string]bool{`"line":"MODE BIN"`: false, `"line":"LID OPEN"`: false}
	timeout := time.After(5 * time.Second)
	for !want[`"line":"MODE BIN"`] || !want[`"line":"LID OPEN"`] {
		select {
		case l := <-lines:
			for k := range want {
				if strings.Contains(l, k) {
					want[k] = true
				}
			}
		case <-timeout:
			t.Fatalf("the page didn't hear the bin: %v", want)
		}
	}
	// the ordinary edition has no showcase routes
	o := httptest.NewServer(New(Config{Site: fstest.MapFS{"index.html": {Data: []byte("x")}}, Catalogue: cat}))
	defer o.Close()
	if res, _ := http.Get(o.URL + "/api/showcase/status"); res.StatusCode != 404 {
		t.Errorf("Circuit Pathways shouldn't have the showcase: %d", res.StatusCode)
	}
}

// The showcase as an app on a laptop: the page can close it and put the program on the bin; on a Pi it can't.
func TestShowcaseDesktop(t *testing.T) {
	cat, _ := content.Load(circuitpathways.Content())
	postBody := func(url, body string) int {
		r, _ := http.NewRequest("POST", url, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set(headerName, "1")
		res, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode
	}
	post := func(url string) int { return postBody(url, "{}") }
	info := func(url string) map[string]any {
		res, err := http.Get(url + "/api/info")
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var m map[string]any
		json.NewDecoder(res.Body).Decode(&m)
		return m
	}
	site := fstest.MapFS{"index.html": {Data: []byte("x")}}

	// on a Pi: no closing, no flashing from the page
	pi := httptest.NewServer(New(Config{Site: site, Catalogue: cat, Bin: showcase.New(showcase.Options{Port: "fake"}), Edition: "smartbin"}))
	defer pi.Close()
	if m := info(pi.URL); m["desktop"] != nil {
		t.Errorf("a Pi says desktop: %v", m)
	}
	if code := post(pi.URL + "/api/showcase/quit"); code != http.StatusNotFound && code != http.StatusMethodNotAllowed {
		t.Errorf("quit on a Pi: %d", code)
	}

	// the laptop app
	quit := make(chan struct{}, 1)
	flashes := 0
	busy := false
	flashedOn := "-"
	desk := &Desktop{
		Quit: func() { quit <- struct{}{} },
		Flash: func(port string) error {
			if busy {
				return errors.New("The program is already going on the bin.")
			}
			flashes++
			flashedOn = port
			busy = true
			return nil
		},
		Ports: func() []string { return []string{"COM5", "COM7"} },
	}
	app := httptest.NewServer(New(Config{Site: site, Catalogue: cat, Bin: showcase.New(showcase.Options{Port: "fake"}), Edition: "smartbin", Desktop: desk}))
	defer app.Close()
	if m := info(app.URL); m["desktop"] != true || m["can_flash"] != true {
		t.Errorf("info: %v", m)
	}
	// the ports it could put the program on
	var ports struct {
		Ports []string `json:"ports"`
	}
	if res, err := http.Get(app.URL + "/api/showcase/ports"); err != nil {
		t.Fatal(err)
	} else {
		json.NewDecoder(res.Body).Decode(&ports)
		res.Body.Close()
		if strings.Join(ports.Ports, ",") != "COM5,COM7" {
			t.Errorf("ports: %v", ports.Ports)
		}
	}
	if res, _ := http.Get(pi.URL + "/api/showcase/ports"); res.StatusCode != http.StatusNotFound {
		t.Errorf("ports on a Pi: %d", res.StatusCode)
	}
	if code := postBody(app.URL+"/api/showcase/flash", `{"port":"/etc/passwd"}`); code != http.StatusBadRequest || flashes != 0 {
		t.Errorf("flash on a port that isn't there: %d (%d)", code, flashes)
	}
	if code := postBody(app.URL+"/api/showcase/flash", `{"port":"COM7"}`); code != http.StatusAccepted || flashes != 1 || flashedOn != "COM7" {
		t.Errorf("flash: %d (%d, %q)", code, flashes, flashedOn)
	}
	if code := post(app.URL + "/api/showcase/flash"); code != http.StatusConflict {
		t.Errorf("a second flash while one is going: %d", code)
	}
	// without the page's header, nothing happens
	r, _ := http.NewRequest("POST", app.URL+"/api/showcase/quit", strings.NewReader("{}"))
	r.Header.Set("Content-Type", "application/json")
	if res, err := http.DefaultClient.Do(r); err != nil || res.StatusCode != http.StatusForbidden {
		t.Errorf("quit without the header: %v %v", res.StatusCode, err)
	}
	if code := post(app.URL + "/api/showcase/quit"); code != http.StatusAccepted {
		t.Errorf("quit: %d", code)
	}
	select {
	case <-quit:
	case <-time.After(2 * time.Second):
		t.Error("Quit wasn't called")
	}
}

// Stopping the program ends the live streams, so it stops at once (not after 15 s of waiting for the page).
func TestStopStreamsLetsTheProgramStop(t *testing.T) {
	cat, _ := content.Load(circuitpathways.Content())
	h := New(Config{Site: fstest.MapFS{"index.html": {Data: []byte("x")}}, Catalogue: cat, Bin: showcase.New(showcase.Options{Port: "fake"}), Edition: "smartbin"})
	srv := httptest.NewUnstartedServer(h)
	srv.Config.RegisterOnShutdown(h.StopStreams)
	srv.Start()
	res, err := http.Get(srv.URL + "/api/showcase/events")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	bufio.NewReader(res.Body).ReadString('\n') // the stream is open
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	started := time.Now()
	if err := srv.Config.Shutdown(ctx); err != nil {
		t.Fatalf("it didn't stop: %v (after %v)", err, time.Since(started))
	}
	srv.Close()
}
