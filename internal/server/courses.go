package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strings"

	"circuitpathways/internal/courses"
)

var courseIDRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,29}$`)

func (s *Server) courseRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/courses", s.handleCourseList)
	mux.HandleFunc("POST /api/courses", s.handleCourseAdd)
	mux.HandleFunc("GET /api/courses/{id}", s.handleCourseGet)
	mux.HandleFunc("DELETE /api/courses/{id}", s.handleCourseRemove)
	mux.HandleFunc("POST /api/reset", s.handleReset)
	// a course's PiPath lessons are served like PiPath's own, from the course file
	mux.HandleFunc("GET /pipath/data/lessons/{id}", s.handleLesson)
}

func (s *Server) handleCourseList(w http.ResponseWriter, r *http.Request) {
	list := []courses.Summary{}
	if s.Courses != nil {
		list = s.Courses.List()
	}
	writeJSON(w, http.StatusOK, map[string]any{"courses": list})
}

func (s *Server) handleCourseGet(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if s.Courses != nil && courseIDRe.MatchString(id) {
		if raw, ok := s.Courses.Get(id); ok {
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.Write(raw)
			return
		}
	}
	writeError(w, http.StatusNotFound, "not_found", "That course isn't on this Pi.")
}

func (s *Server) handleCourseAdd(w http.ResponseWriter, r *http.Request) {
	if s.Courses == nil || s.limited(w, r, s.limits.courses) {
		return
	}
	var raw json.RawMessage
	if !readJSONLoose(w, r, &raw) {
		return
	}
	sum, err := s.Courses.Add(raw)
	switch {
	case errors.Is(err, courses.ErrBuiltIn), errors.Is(err, courses.ErrSystem):
		writeError(w, http.StatusConflict, "built_in", err.Error()+". Change the id in the file to add your own version.")
	case err != nil:
		writeError(w, http.StatusBadRequest, "bad_course", "That course can't be added: "+err.Error()+".")
	default:
		writeJSON(w, http.StatusOK, map[string]any{"course": sum})
	}
}

func (s *Server) handleCourseRemove(w http.ResponseWriter, r *http.Request) {
	if s.Courses == nil {
		writeError(w, http.StatusNotFound, "not_found", "That course isn't on this Pi.")
		return
	}
	switch err := s.Courses.Remove(r.PathValue("id")); {
	case errors.Is(err, courses.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found", err.Error()+".")
	case errors.Is(err, courses.ErrBuiltIn), errors.Is(err, courses.ErrSystem):
		writeError(w, http.StatusConflict, "built_in", err.Error()+".")
	case err != nil:
		writeError(w, http.StatusInternalServerError, "oops", "That course couldn't be removed.")
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

// handleReset is the Pi's side of the Reset menu. A student's own work lives in the browser (the page clears
// that); the only thing the program keeps is the courses a student added.
func (s *Server) handleReset(w http.ResponseWriter, r *http.Request) {
	var req struct {
		AddedCourses bool `json:"added_courses"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	n := 0
	if req.AddedCourses && s.Courses != nil {
		var err error
		if n, err = s.Courses.RemoveAdded(); err != nil {
			writeError(w, http.StatusInternalServerError, "oops", "The added courses couldn't be removed.")
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"removed_courses": n})
}

func (s *Server) handleLesson(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSuffix(r.PathValue("id"), ".json")
	if s.Courses != nil {
		if raw, ok := s.Courses.Lesson(id); ok {
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.Header().Set("Cache-Control", "no-cache")
			w.Write(raw)
			return
		}
	}
	s.site.ServeHTTP(w, r)
}
