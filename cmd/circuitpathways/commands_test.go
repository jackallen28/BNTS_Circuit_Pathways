package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"testing"
)

// `circuitpathways course check` reads a file the way a Pi does, so a teacher knows before giving it to students.
func TestCourseCheck(t *testing.T) {
	dir := t.TempDir()
	good, _ := filepath.Glob("../../content/courses/*.json")
	if len(good) != 8 { // the five Smart Bin days and the three Smart Bin beta courses
		t.Fatalf("%d bundled courses", len(good))
	}
	// a copy of a built-in course keeps its id, and the Pi would refuse it: the check says so (exit 1)
	if err := checkCourses(good); err == nil || !strings.Contains(err.Error(), "8 file(s)") {
		t.Fatalf("an unchanged copy of the bundled courses should be refused: %v", err)
	}
	// ...with a new id (the courses/ examples in the download are for copying) it is fine
	var mine []string
	for i, f := range good {
		mine = append(mine, renamedCourse(t, f, filepath.Join(dir, "mine"+string(rune('a'+i))+".json"), "my-copy-"+string(rune('a'+i))))
	}
	if err := checkCourses(mine); err != nil {
		t.Fatalf("copies with their own ids should pass: %v", err)
	}
	bad := filepath.Join(dir, "bad.json")
	os.WriteFile(bad, []byte(`{"format":"circuitpathways-course","version":1,"id":"oops"}`), 0o644)
	if err := checkCourses([]string{bad}); err == nil || !strings.Contains(err.Error(), "can't be used") {
		t.Errorf("a broken course should fail: %v", err)
	}
	if err := checkCourses([]string{filepath.Join(dir, "missing.json")}); err == nil {
		t.Error("a missing file should fail")
	}
	// checking a course must not leave it on this computer's Pi folder: it uses a temporary one
	if entries, _ := os.ReadDir(dir); len(entries) != 1+len(mine) {
		t.Errorf("the check left files behind: %v", entries)
	}
}

// A Pi's own key is made once, and is the same every time (the installer asks for it, then the service finds it).
func TestPiKeyIsMadeOnceAndKept(t *testing.T) {
	dir := t.TempDir()
	a, err := thisPiKey(dir)
	if err != nil {
		t.Fatal(err)
	}
	b, err := thisPiKey(dir)
	if err != nil || a != b {
		t.Fatalf("the key changed: %q then %q (%v)", a, b, err)
	}
	if !regexp.MustCompile(`^CPK1-[0-9A-Z]{8}-[0-9A-Z]{10}$`).MatchString(a) {
		t.Errorf("not a Pi key: %q", a)
	}
	id, _ := os.ReadFile(filepath.Join(dir, "this-pi-id"))
	if !regexp.MustCompile(`^[0-9A-Z]{4}-[0-9A-Z]{4}\n$`).Match(id) {
		t.Errorf("this-pi-id: %q", id)
	}
	// (Windows has no Unix permissions: there the file is private by being in the user's own folder.)
	if info, _ := os.Stat(filepath.Join(dir, "pi-key-secret")); info == nil || (runtime.GOOS != "windows" && info.Mode().Perm() != 0o600) {
		t.Error("the secret should be private")
	}
}

// renamedCourse writes a copy of a course file with a new id (and its projects' and lessons' ids to match).
func renamedCourse(t *testing.T, from, to, id string) string {
	t.Helper()
	raw, err := os.ReadFile(from)
	if err != nil {
		t.Fatal(err)
	}
	var c map[string]any
	if err := json.Unmarshal(raw, &c); err != nil {
		t.Fatal(err)
	}
	c["id"] = id
	items, _ := c["items"].(map[string]any)
	for key, it := range items {
		m, _ := it.(map[string]any)
		if p, ok := m["project"].(map[string]any); ok {
			p["id"] = id + "-" + key
		}
		if l, ok := m["lesson"].(map[string]any); ok {
			l["id"] = strings.ReplaceAll(id, "-", "_") + "_" + key
		}
	}
	out, _ := json.Marshal(c)
	if err := os.WriteFile(to, out, 0o644); err != nil {
		t.Fatal(err)
	}
	return to
}

// `circuitpathways doctor` is the health check a classroom system can run without Node or a browser: exit 0 only if
// the service answers and looks right.
func TestDoctor(t *testing.T) {
	old := Version
	Version = "3.0.0"
	defer func() { Version = old }()
	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok\n")) })
	mux.HandleFunc("/api/info", func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"version":"3.0.0","pi_id":"ABCD-1234"}`))
	})
	mux.HandleFunc("/api/courses", func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"courses":[{"id":"a","source":"built-in"},{"id":"b","source":"built-in"},{"id":"c","source":"built-in"},{"id":"d","source":"built-in"},{"id":"e","source":"built-in"},{"id":"f","source":"system"}]}`))
	})
	ts := httptest.NewServer(mux)
	defer ts.Close()
	data, tools := t.TempDir(), t.TempDir()
	if err := doctor(ts.URL, data, tools, false); err != nil {
		t.Errorf("a healthy Pi should pass: %v", err)
	}
	// the service is older than the program on disk (an upgrade that wasn't restarted)
	Version = "3.1.0"
	if err := doctor(ts.URL, data, tools, false); err == nil {
		t.Error("a service that wasn't restarted after an upgrade should fail")
	}
	// nothing listening
	ts.Close()
	if err := doctor(ts.URL, data, tools, true); err == nil {
		t.Error("a service that isn't answering should fail")
	}
}

func TestVersionLine(t *testing.T) {
	oldV, oldC := Version, Commit
	defer func() { Version, Commit = oldV, oldC }()
	Version, Commit = "3.1.0", ""
	if got := versionLine(); got != "circuitpathways 3.1.0" {
		t.Errorf("version line: %q", got)
	}
	Commit = "abc1234"
	if got := versionLine(); got != "circuitpathways 3.1.0 (build abc1234)" {
		t.Errorf("version line: %q", got)
	}
}
