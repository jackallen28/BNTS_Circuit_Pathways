package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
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
	if s.Desktop != nil {
		mux.HandleFunc("POST /api/showcase/quit", s.handleShowcaseQuit)
		mux.HandleFunc("POST /api/showcase/flash", s.handleShowcaseFlash)
		mux.HandleFunc("GET /api/showcase/ports", func(w http.ResponseWriter, r *http.Request) {
			writeJSON(w, http.StatusOK, map[string]any{"ports": s.desktopPorts(), "devices": s.desktopDevices(), "bin": s.Bin.Status()})
		})
	}
}

// desktopPorts: the serial ports an Arduino could be on, on this laptop.
func (s *Server) desktopPorts() []string {
	var ports []string
	if s.Desktop.Ports != nil {
		ports = s.Desktop.Ports()
	} else {
		ports = showcase.FindPorts()
	}
	if ports == nil {
		ports = []string{}
	}
	return ports
}

// desktopDevices: the USB boards this laptop can see (names, ports, and any without a driver). With a pretend bin
// (Desktop.Ports set), whatever Desktop.Devices says.
func (s *Server) desktopDevices() []showcase.USBDevice {
	var d []showcase.USBDevice
	if s.Desktop.Ports != nil {
		if s.Desktop.Devices != nil {
			d = s.Desktop.Devices()
		}
	} else {
		d = showcase.USBDevices()
	}
	if d == nil {
		d = []showcase.USBDevice{}
	}
	return d
}

// handleShowcaseQuit: the app on a laptop closes (its browser window and the program).
func (s *Server) handleShowcaseQuit(w http.ResponseWriter, r *http.Request) {
	var req struct{}
	if !readJSON(w, r, &req) {
		return
	}
	w.WriteHeader(http.StatusAccepted)
	if s.Desktop.Quit != nil {
		go s.Desktop.Quit()
	}
}

// handleShowcaseFlash: the app on a laptop puts the showcase program on the bin (it reports how it's going in the
// bin's status: flash_step, flash_error).
func (s *Server) handleShowcaseFlash(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Port string `json:"port"` // "": the bin's port, or the first one found
	}
	if !readJSON(w, r, &req) {
		return
	}
	if s.Desktop.Flash == nil {
		writeError(w, http.StatusNotFound, "no_flash", "This copy of the showcase can't put the program on the bin.")
		return
	}
	if req.Port != "" && !slices.Contains(s.desktopPorts(), req.Port) {
		writeError(w, http.StatusBadRequest, "no_port", "That Arduino isn't plugged in any more. Look again, then try.")
		return
	}
	if err := s.Desktop.Flash(req.Port); err != nil {
		writeError(w, http.StatusConflict, "busy", err.Error())
		return
	}
	writeJSON(w, http.StatusAccepted, s.Bin.Status())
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
		writeError(w, http.StatusServiceUnavailable, "bin_not_connected", "The bin isn't connected. "+s.Bin.Status().Problem)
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
		case <-s.stopping:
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
