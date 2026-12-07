package server

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"circuitpathways"
	"circuitpathways/internal/content"
	"circuitpathways/internal/pilight"
)

// The Light Monitor showcase's link: the page tells the Pi which test to run, and hears what the sensor and the screen
// do. Here with the pretend hardware.
func TestPilightLink(t *testing.T) {
	cat, _ := content.Load(circuitpathways.Content())
	dev, err := pilight.New(pilight.Options{Fake: true})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go dev.Run(ctx)
	site := fstest.MapFS{"index.html": {Data: []byte("x")}}
	s := httptest.NewServer(New(Config{Site: site, Catalogue: cat, Light: dev, Edition: "pilight"}))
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
	send := func(path string, body any, header bool) int {
		b, _ := json.Marshal(body)
		r, _ := http.NewRequest("POST", s.URL+path, bytes.NewReader(b))
		r.Header.Set("Content-Type", "application/json")
		if header {
			r.Header.Set(headerName, "1")
		}
		res, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode
	}

	// it says it is the Light Monitor, and the start page is its page
	if info := get("/api/info"); info["pilight"] != true {
		t.Fatalf("info: %v", info)
	}
	noFollow := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	if res, err := noFollow.Get(s.URL + "/"); err != nil || res.StatusCode != 302 || res.Header.Get("Location") != "/pilight/" {
		t.Fatalf("/ should go to the showcase: %v %v", res, err)
	}
	var st map[string]any
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		if st = get("/api/pilight/status"); st["ready"] == true {
			break
		}
	}
	if st["ready"] != true || st["mode"] != "demo" || st["chip"] != "sh1107" {
		t.Fatalf("status: %v", st)
	}

	// listen first
	res, err := http.Get(s.URL + "/api/pilight/events")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if ct := res.Header.Get("Content-Type"); ct != "text/event-stream" {
		t.Fatalf("content type %q", ct)
	}
	lines := make(chan string, 256)
	go func() {
		sc := bufio.NewScanner(res.Body)
		for sc.Scan() {
			lines <- sc.Text()
		}
		close(lines)
	}()

	if code := send("/api/pilight/mode", map[string]any{"mode": "party"}, true); code != 400 {
		t.Errorf("a bad mode: %d", code)
	}
	// a number that can't happen is tidied to the usual one, as a message for the screen is tidied
	if code := send("/api/pilight/mode", map[string]any{"mode": "light", "threshold": 5000}, true); code != 200 {
		t.Fatalf("mode: %d", code)
	}
	if st = get("/api/pilight/status"); st["threshold"] != float64(500) {
		t.Errorf("threshold 5000 should become 500: %v", st["threshold"])
	}
	if code := send("/api/pilight/mode", map[string]any{"mode": "light", "threshold": 600}, true); code != 200 {
		t.Fatalf("mode: %d", code)
	}
	if code := send("/api/pilight/mode", map[string]any{"mode": "hello", "text": "Hi"}, false); code != 403 && code != 400 {
		t.Errorf("a page that isn't Circuit Pathways's own can't change what the screen shows: %d", code)
	}
	if code := send("/api/pilight/pretend", map[string]string{"line": "LIGHT 900"}, true); code != 204 {
		t.Fatalf("pretend: %d", code)
	}
	if code := send("/api/pilight/pretend", map[string]string{"line": "REBOOT"}, true); code != 404 {
		t.Errorf("a line it doesn't know: %d", code)
	}
	want := map[string]bool{`"line":"MODE LIGHT"`: false, `"line":"LIGHT 900"`: false}
	timeout := time.After(5 * time.Second)
	for !want[`"line":"MODE LIGHT"`] || !want[`"line":"LIGHT 900"`] {
		select {
		case l := <-lines:
			for k := range want {
				if strings.Contains(l, k) {
					want[k] = true
				}
			}
		case <-timeout:
			t.Fatalf("the page didn't hear the kit: %v", want)
		}
	}
	if st = get("/api/pilight/status"); st["mode"] != "light" || st["threshold"] != float64(600) {
		t.Errorf("status after the test: %v", st)
	}

	// the ordinary edition has no light monitor routes
	o := httptest.NewServer(New(Config{Site: site, Catalogue: cat}))
	defer o.Close()
	if res, _ := http.Get(o.URL + "/api/pilight/status"); res.StatusCode != 404 {
		t.Errorf("Circuit Pathways shouldn't have the light monitor: %d", res.StatusCode)
	}
}
