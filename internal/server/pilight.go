package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"circuitpathways/internal/pilight"
)

// The Light Monitor showcase's link to its own hardware (only when Config.Light is set: the pilight edition). The page
// asks the program which test to run, and listens to what the screen and the light sensor are doing. It never runs
// anything a visitor typed: the page checks the answers itself, and this runs the program that is built in.
func (s *Server) pilightRoutes(mux *http.ServeMux) {
	if s.Light == nil {
		return
	}
	mux.HandleFunc("GET /api/pilight/status", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, s.Light.Status())
	})
	mux.HandleFunc("POST /api/pilight/mode", s.handlePilightMode)
	mux.HandleFunc("GET /api/pilight/events", s.handlePilightEvents)
	mux.HandleFunc("POST /api/pilight/pretend", s.handlePilightPretend)
}

func (s *Server) handlePilightMode(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Mode      string `json:"mode"`
		Text      string `json:"text"`      // hello: the message (cleaned: plain letters only, 24 at most)
		Threshold int    `json:"threshold"` // light: where ON starts, 1 to 998
	}
	if !readJSON(w, r, &req) {
		return
	}
	if len(req.Text) > 200 {
		writeError(w, http.StatusBadRequest, "too_long", "That message is too long for the screen.")
		return
	}
	if err := s.Light.SetMode(req.Mode, req.Text, req.Threshold); err != nil {
		writeError(w, http.StatusBadRequest, "bad_mode", err.Error()+".")
		return
	}
	writeJSON(w, http.StatusOK, s.Light.Status())
}

// handlePilightPretend: the pretend hardware only (-dev), standing in for a person covering the sensor.
func (s *Server) handlePilightPretend(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Line string `json:"line"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if len(req.Line) > 40 || !s.Light.Pretend(req.Line) {
		writeError(w, http.StatusNotFound, "not_fake", "This isn't the pretend hardware, or that isn't a line it knows.")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type pilightEvent struct {
	pilight.Event
	Status *pilight.Status `json:"status,omitempty"`
}

func (s *Server) handlePilightEvents(w http.ResponseWriter, r *http.Request) {
	flush, ok := sse(w)
	if !ok {
		writeError(w, http.StatusInternalServerError, "oops", "Streaming isn't available.")
		return
	}
	ch, stop := s.Light.Subscribe()
	defer stop()
	send := func(e pilight.Event) bool {
		out := pilightEvent{Event: e}
		if e.Type == "status" {
			st := s.Light.Status()
			out.Status = &st
		}
		b, _ := json.Marshal(out)
		if _, err := fmt.Fprintf(w, "data: %s\n\n", b); err != nil {
			return false
		}
		flush()
		return true
	}
	if !send(pilight.Event{Type: "status", At: time.Now().UnixMilli()}) {
		return
	}
	beat := time.NewTicker(15 * time.Second)
	defer beat.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-s.stopping: // (pages listening would otherwise hold up stopping)
			return
		case e, open := <-ch:
			if !open || !send(e) {
				return
			}
		case <-beat.C:
			if _, err := fmt.Fprint(w, ": still here\n\n"); err != nil {
				return
			}
			flush()
		}
	}
}
