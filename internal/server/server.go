// Package server is Circuit Pathways on a student's own Raspberry Pi: it serves PiPath and ArduinoPath to the
// Pi's own browser (so it works with no network at all), keeps the courses a student has added, compiles
// Arduino code for real boards, and relays the Pi's pins (Pi Link) to PiPath. A student's name, class and work
// stay in the Pi's own browser: this program never keeps them, and nothing goes to the internet.
//
// Nothing it logs includes a request body or an address.
package server

import (
	"circuitpathways/internal/pilight"
	"circuitpathways/internal/showcase"
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"circuitpathways/internal/arduino"
	"circuitpathways/internal/content"
	"circuitpathways/internal/courses"
	"circuitpathways/internal/pilink"
	"circuitpathways/internal/pirelay"
)

// Compiler compiles a sketch (arduino.Tools; tests use a fake).
type Compiler interface {
	Compile(ctx context.Context, code, fqbn string, props []string) (arduino.CompileResult, []arduino.Artifact, error)
}

// Config is everything the server needs.
type Config struct {
	Site      fs.FS
	Catalogue *content.Catalogue
	// Courses keeps the built-in and added courses (nil: no courses).
	Courses  *courses.Manager
	Compiler Compiler // nil: compiling is off (uploading to a board needs the board tools)
	Version  string
	Commit   string
	Log      *slog.Logger
	Now      func() time.Time // nil: time.Now
	// MaxCompiles is how many compiles can run at once (default 2).
	MaxCompiles int
	// Relay connects browsers to Raspberry Pis (nil: a new one).
	Relay *pirelay.Relay
	// PiKeys checks Raspberry Pi keys (nil: Pi Link is off).
	PiKeys *pilink.Keys
	// PiID is this Pi's own Pi Link ID (XXXX-XXXX), told to the page so nobody types it.
	PiID string
	// Name is what the Pi calls itself (for the pages).
	Name string
	// Edition is "" for Circuit Pathways, or "smartbin" for the Smart Bin showcase (locked down: its own screens).
	Edition string
	// Bin is the Smart Bin showcase's link to the bin's Arduino (nil: no showcase routes).
	Bin *showcase.Bin
	// Light is the Light Monitor showcase's hardware: the Pi's own light sensor and OLED screen (nil: no such routes).
	Light *pilight.Device
	// Desktop is set when the showcase runs as an app on a laptop (the Windows EXE): the page can close it, and
	// put the showcase program on the bin itself (nil: on a Pi).
	Desktop *Desktop
}

// Desktop is what the showcase app on a laptop can do from its screens.
type Desktop struct {
	Quit func() // close the app (the browser window and the program)
	// Flash starts putting the showcase program on the bin, on this port ("": the bin's port, or the first one
	// found). nil: it can't. An error if it's already going.
	Flash func(port string) error
	// Ports lists the serial ports an Arduino could be on, the likeliest first (nil: showcase.FindPorts).
	Ports func() []string
	// Devices lists the USB boards it can see, when Ports is set too (with Ports nil: showcase.USBDevices).
	Devices func() []showcase.USBDevice
}

// Server is the http.Handler.
type Server struct {
	Config
	static  http.Handler // the raw file server
	site    http.Handler // the website, with etags
	handler http.Handler
	slots   chan struct{}
	limits  struct{ compile, pair, piCommand, courses *limiter }
	// stopping closes when the program is stopping: the live streams (server-sent events) end, so it can stop
	// straight away instead of waiting for the pages to go.
	stopping chan struct{}
	stopOnce sync.Once
}

// StopStreams ends every live stream (the bin's events, the Pi Link's), now and from now on. Call it when the
// program stops (http.Server.RegisterOnShutdown), or Shutdown waits for pages that never hang up.
func (s *Server) StopStreams() { s.stopOnce.Do(func() { close(s.stopping) }) }

const (
	maxBody       = 640 << 10 // a sketch is limited to 100 KB
	maxCourseBody = courses.MaxSize + 4096
	compileWait   = 90 * time.Second
	headerName    = "X-Circuit-Pathways"
	defaultSlots  = 2
	maxSketchSize = 100 << 10
)

// New makes the server.
func New(cfg Config) *Server {
	if cfg.Log == nil {
		cfg.Log = slog.Default()
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	if cfg.MaxCompiles < 1 {
		cfg.MaxCompiles = defaultSlots
	}
	s := &Server{Config: cfg, static: http.FileServerFS(cfg.Site), slots: make(chan struct{}, cfg.MaxCompiles), stopping: make(chan struct{})}
	s.limits.compile = newLimiter(15, time.Minute)
	s.limits.pair = newLimiter(20, time.Minute)
	s.limits.piCommand = newLimiter(900, time.Minute)
	s.limits.courses = newLimiter(60, time.Minute)
	if s.Relay == nil {
		s.Relay = pirelay.New(cfg.Now)
	}
	go func() {
		for range time.Tick(30 * time.Second) {
			s.Relay.Sweep()
		}
	}()

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok\n")) })
	mux.HandleFunc("GET /api/info", s.handleInfo)
	mux.HandleFunc("POST /api/compile", s.handleCompile)
	s.courseRoutes(mux)
	s.showcaseRoutes(mux)
	s.pilightRoutes(mux)
	s.piRoutes(mux)
	mux.HandleFunc("GET /arduinopath/data/catalogue.json", s.handleCatalogue)
	mux.HandleFunc("GET /arduinopath/data/projects/{id}", s.handleProject)
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		writeError(w, http.StatusNotFound, "not_found", "There's nothing here.")
	})
	s.site = s.staticHandler()
	if s.Edition == courses.EditionSmartBin {
		// the Smart Bin showcase has its own start screen: the Pi's front door goes there
		mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, "/smartbin/", http.StatusFound) })
	}
	if s.Edition == courses.EditionPiLight {
		// the Light Monitor showcase has its own start screen too
		mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, "/pilight/", http.StatusFound) })
	}
	if s.Edition == courses.EditionArduino {
		// Arduino only: the other apps aren't part of it
		home := func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, "/", http.StatusFound) }
		for _, app := range []string{"pipath", "smartbin", "pilight"} {
			mux.HandleFunc("GET /"+app+"/", home)
		}
	}
	mux.Handle("/", s.site)
	s.handler = s.guard(mux)
	return s
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) { s.handler.ServeHTTP(w, r) }

// guard adds the security headers, a body limit, the "writes need our
// header" rule, and logging that leaves out everything personal.
func (s *Server) guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		h := w.Header()
		h.Set("Content-Security-Policy", cspFor(r.URL.Path))
		h.Set("X-Robots-Tag", "noindex, nofollow") // a school's own server, not a page for search engines
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "SAMEORIGIN")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		if strings.HasPrefix(r.URL.Path, "/pipath/") {
			// Python in the browser runs a student's program in a worker that waits for button
			// presses in shared memory, which the browser only allows on an isolated page.
			h.Set("Cross-Origin-Embedder-Policy", "require-corp")
		}
		// Web Serial (uploading to a board) only on our own pages; nothing else is needed.
		h.Set("Permissions-Policy", permissionsPolicy)
		if strings.HasPrefix(r.URL.Path, "/api/") {
			h.Set("Cache-Control", "no-store")
			if r.Method != http.MethodGet && r.Method != http.MethodHead {
				if r.Header.Get(headerName) != "1" || !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
					writeError(w, http.StatusForbidden, "bad_request", "That request didn't come from the Circuit Pathways page.")
					return
				}
				limit := int64(maxBody)
				if r.URL.Path == "/api/courses" {
					limit = maxCourseBody
				}
				r.Body = http.MaxBytesReader(w, r.Body, limit)
			}
		}
		if host := hostOnly(r.Host); !allowedHost(host) {
			http.Error(w, "unknown host", http.StatusMisdirectedRequest)
			return
		}
		rec := &statusRecorder{ResponseWriter: w, status: 200}
		next.ServeHTTP(rec, r)
		// Method, path, status and time only: never an address, a body or a header.
		if strings.HasPrefix(r.URL.Path, "/api/") {
			s.Log.Info("request", "method", r.Method, "path", r.URL.Path, "status", rec.status, "ms", time.Since(start).Milliseconds())
		}
	})
}

// The apps run under a strict policy: everything from our own address, no
// inline styles or scripts, nothing from anywhere else.
const cspBase = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data: blob:; media-src 'self' blob:; " +
	"font-src 'self'; connect-src 'self'; worker-src 'self' blob:; frame-src 'self'; frame-ancestors 'self'; " +
	"object-src 'none'; base-uri 'none'; form-action 'self'"

func cspFor(string) string { return cspBase + "; style-src 'self'" }

func hostOnly(h string) string {
	if i := strings.LastIndex(h, ":"); i > 0 && !strings.Contains(h[i:], "]") {
		h = h[:i]
	}
	return strings.ToLower(h)
}

// allowedHost: the Pi is reached as localhost (or, in a classroom test, by its name or address). A request with
// no host isn't allowed.
func allowedHost(h string) bool { return h != "" }

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (r *statusRecorder) WriteHeader(code int) { r.status = code; r.ResponseWriter.WriteHeader(code) }

// Unwrap lets http.ResponseController reach the real writer (for streaming).
func (r *statusRecorder) Unwrap() http.ResponseWriter { return r.ResponseWriter }

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]string{"error": code, "message": message})
}

func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil || dec.More() {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			writeError(w, http.StatusRequestEntityTooLarge, "too_big", "That is too big to send. Sketches can be up to 100 KB.")
			return false
		}
		if err == io.EOF || err != nil {
			writeError(w, http.StatusBadRequest, "bad_json", "That request wasn't understood.")
			return false
		}
	}
	return true
}

func (s *Server) handleInfo(w http.ResponseWriter, r *http.Request) {
	relay := "off"
	if s.PiKeys != nil {
		relay = "sse"
	}
	info := map[string]any{
		"app": "Circuit Pathways", "version": s.Version, "commit": s.Commit, "host": "pi", "edition": "pi",
		"compile": s.Compiler != nil, "relay": relay, "name": s.Name, "secure": r.TLS != nil,
	}
	if s.PiID != "" && s.PiKeys != nil {
		info["pi_id"] = s.PiID
	}
	if s.Edition == courses.EditionSmartBin {
		info["smartbin"] = true
	}
	if s.Edition == courses.EditionPiLight {
		info["pilight"] = true
	}
	if s.Edition == courses.EditionArduino {
		info["arduino_only"] = true
	}
	if s.Desktop != nil {
		info["desktop"] = true
		info["can_flash"] = s.Desktop.Flash != nil
	}
	if f, ok := s.Compiler.(interface{ Families() []string }); ok {
		info["compile_families"] = f.Families() // which kinds of board this Pi can upload to
	}
	writeJSON(w, http.StatusOK, info)
}

func (s *Server) handleCatalogue(w http.ResponseWriter, r *http.Request) {
	b, err := CatalogueJSON(s.Catalogue)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "oops", "The catalogue couldn't be made.")
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "public, max-age=300")
	w.Write(b)
}

func (s *Server) handleProject(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSuffix(r.PathValue("id"), ".json")
	var raw json.RawMessage
	if p, ok := s.Catalogue.Project(id); ok {
		raw = p.Raw
	} else if s.Courses != nil {
		raw, _ = s.Courses.Project(id)
	}
	if raw == nil {
		writeError(w, http.StatusNotFound, "not_found", "That project isn't here.")
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.Write(raw)
}

// readJSONLoose reads a JSON body of any shape (a course file), keeping it as it is.
func readJSONLoose(w http.ResponseWriter, r *http.Request, v *json.RawMessage) bool {
	b, err := io.ReadAll(r.Body)
	if err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			writeError(w, http.StatusRequestEntityTooLarge, "too_big", "That file is too big to be a course (the limit is 4 MB).")
			return false
		}
		writeError(w, http.StatusBadRequest, "bad_json", "That request wasn't understood.")
		return false
	}
	*v = b
	return true
}
