package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"

	"circuitpathways/internal/showcase"
)

// The Smart Bin showcase's link to the bin (only when Config.Bin is set: the smartbin edition). The page asks the
// program to switch the bin's test, and listens to what the bin says; it never opens the serial port itself.
func (s *Server) showcaseRoutes(mux *http.ServeMux) {
	if s.Bin == nil {
		return
	}
	mux.HandleFunc("GET /api/showcase/status", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, s.Bin.Status())
	})
	mux.HandleFunc("POST /api/showcase/mode", s.handleShowcaseMode)
	mux.HandleFunc("GET /api/showcase/events", s.handleShowcaseEvents)
	mux.HandleFunc("POST /api/showcase/pretend", s.handleShowcasePretend)
}

func (s *Server) handleShowcaseMode(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Mode string `json:"mode"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	switch err := s.Bin.SetMode(req.Mode); {
	case errors.Is(err, showcase.ErrNotConnected):
		writeError(w, http.StatusServiceUnavailable, "bin_not_connected", "The bin isn't connected to this Pi. "+s.Bin.Status().Problem)
	case err != nil:
		writeError(w, http.StatusBadRequest, "bad_mode", err.Error()+".")
	default:
		writeJSON(w, http.StatusOK, s.Bin.Status())
	}
}

// handleShowcasePretend: the pretend bin only (-bin fake), standing in for a person at the bin.
func (s *Server) handleShowcasePretend(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Line string `json:"line"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if len(req.Line) > 40 || !s.Bin.Pretend(req.Line) {
		writeError(w, http.StatusNotFound, "not_fake", "This isn't the pretend bin.")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type showcaseEvent struct {
	showcase.Event
	Status *showcase.Status `json:"status,omitempty"`
}

func (s *Server) handleShowcaseEvents(w http.ResponseWriter, r *http.Request) {
	flush, ok := sse(w)
	if !ok {
		writeError(w, http.StatusInternalServerError, "oops", "Streaming isn't available.")
		return
	}
	ch, stop := s.Bin.Subscribe()
	defer stop()
	send := func(e showcase.Event) bool {
		out := showcaseEvent{Event: e}
		if e.Type == "status" {
			st := s.Bin.Status()
			out.Status = &st
		}
		b, _ := json.Marshal(out)
		if _, err := fmt.Fprintf(w, "data: %s\n\n", b); err != nil {
			return false
		}
		flush()
		return true
	}
	if !send(showcase.Event{Type: "status", At: time.Now().UnixMilli()}) {
		return
	}
	beat := time.NewTicker(15 * time.Second)
	defer beat.Stop()
	for {
		select {
		case <-r.Context().Done():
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
