// Package courses is Circuit Pathways' plug-in courses.
//
// A course is one JSON file (format "circuitpathways-course") that a teacher makes: a list of stages, each with
// tasks. A task is a guide (steps to follow, for any kit), an ArduinoPath project (wiring, code and checks, in
// the same format as content/arduinopath/projects) or a PiPath lesson. A student adds a course on their own Pi, so
// nothing else is needed: no class codes, no teacher server.
//
// Courses built into the program (content/courses) and courses a student has added (a folder on the Pi) are
// looked after the same way. Every file is checked when it is added; a broken built-in file stops the program's
// tests, and a broken added file is refused with a message a teacher can act on.
package courses

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"sync"
)

// The format a course file declares.
const (
	Format  = "circuitpathways-course"
	Version = 1
	// MaxSize is the biggest course file we will take.
	MaxSize = 4 << 20
)

// The kinds of microcontroller a course can be for. A student picks one board at start-up and is only offered
// courses for its family.
var Hardware = []string{"microbit", "arduino", "esp", "pi"}

// Levels are how much help the course gives.
var Levels = []string{"beginner", "moderate", "advanced"}

// Kinds of task.
const (
	KindGuide   = "guide"
	KindProject = "project"
	KindLesson  = "lesson"
)

var (
	idRe  = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{1,29}$`)
	keyRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,19}$`)
)

// Summary is what the "Add a course" list shows.
type Summary struct {
	ID       string   `json:"id"`
	Title    string   `json:"title"`
	Subtitle string   `json:"subtitle,omitempty"`
	Author   string   `json:"author,omitempty"`
	Level    string   `json:"level"`
	Hardware []string `json:"hardware"`
	Minutes  int      `json:"minutes"`
	Summary  string   `json:"summary"`
	Tasks    int      `json:"tasks"`
	// Source is "built-in" (comes with the program) or "added" (a file someone added to this Pi).
	Source string `json:"source"`
}

type course struct {
	Summary
	raw      json.RawMessage
	projects map[string]json.RawMessage // by project id
	lessons  map[string]json.RawMessage // by lesson id
}

// ProjectCheck says whether an ArduinoPath project (from a course) is valid. main supplies it, using the
// ArduinoPath content schema.
type ProjectCheck func(raw json.RawMessage) error

// Manager keeps the built-in and added courses.
type Manager struct {
	builtin fs.FS
	dir     string // where added courses are kept ("" = nowhere: adding is off)
	check   ProjectCheck

	mu      sync.RWMutex
	courses []*course
	// Problems are built-in or added files that couldn't be used (loaded at start-up).
	Problems []error
}

// New loads the built-in courses (from builtin, which may be nil) and the added ones (from dir, which may be
// empty or missing). check validates embedded projects; nil skips that.
func New(builtin fs.FS, dir string, check ProjectCheck) *Manager {
	m := &Manager{builtin: builtin, dir: dir, check: check}
	m.Reload()
	return m
}

// Reload reads everything again.
func (m *Manager) Reload() {
	var list []*course
	var problems []error
	seen := map[string]bool{}
	add := func(raw []byte, source, where string) {
		c, err := m.parse(raw)
		if err != nil {
			problems = append(problems, fmt.Errorf("%s: %w", where, err))
			return
		}
		if seen[c.ID] {
			problems = append(problems, fmt.Errorf("%s: another course already has the id %q", where, c.ID))
			return
		}
		seen[c.ID] = true
		c.Source = source
		list = append(list, c)
	}
	if m.builtin != nil {
		files, _ := fs.Glob(m.builtin, "*.json")
		for _, f := range files {
			if raw, err := fs.ReadFile(m.builtin, f); err == nil {
				add(raw, "built-in", f)
			}
		}
	}
	if m.dir != "" {
		files, _ := filepath.Glob(filepath.Join(m.dir, "*.json"))
		for _, f := range files {
			if raw, err := os.ReadFile(f); err == nil {
				add(raw, "added", filepath.Base(f))
			}
		}
	}
	sort.SliceStable(list, func(i, j int) bool {
		a, b := list[i], list[j]
		if a.Source != b.Source {
			return a.Source == "built-in"
		}
		if la, lb := levelRank(a.Level), levelRank(b.Level); la != lb {
			return la < lb
		}
		return a.Title < b.Title
	})
	m.mu.Lock()
	m.courses, m.Problems = list, problems
	m.mu.Unlock()
}

func levelRank(l string) int {
	for i, x := range Levels {
		if x == l {
			return i
		}
	}
	return len(Levels)
}

// List is every course, built-in ones first.
func (m *Manager) List() []Summary {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]Summary, 0, len(m.courses))
	for _, c := range m.courses {
		out = append(out, c.Summary)
	}
	return out
}

// Get is a course's whole file.
func (m *Manager) Get(id string) (json.RawMessage, bool) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	for _, c := range m.courses {
		if c.ID == id {
			return c.raw, true
		}
	}
	return nil, false
}

// Project is an ArduinoPath project that belongs to a course, by its project id.
func (m *Manager) Project(id string) (json.RawMessage, bool) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	for _, c := range m.courses {
		if p, ok := c.projects[id]; ok {
			return p, true
		}
	}
	return nil, false
}

// Lesson is a PiPath lesson that belongs to a course, by its lesson id.
func (m *Manager) Lesson(id string) (json.RawMessage, bool) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	for _, c := range m.courses {
		if l, ok := c.lessons[id]; ok {
			return l, true
		}
	}
	return nil, false
}

// ErrExists is returned when a course with that id is already here.
var ErrExists = errors.New("a course with that id is already on this Pi")

// ErrBuiltIn is returned when a built-in course would be removed or replaced.
var ErrBuiltIn = errors.New("that course comes with Circuit Pathways, so it can't be changed")

// ErrNotFound is returned for an unknown course.
var ErrNotFound = errors.New("that course isn't on this Pi")

// Add checks a course file and keeps it. Adding the same added course again replaces it (a newer version).
func (m *Manager) Add(raw []byte) (Summary, error) {
	if m.dir == "" {
		return Summary{}, errors.New("this Pi can't keep added courses")
	}
	c, err := m.parse(raw)
	if err != nil {
		return Summary{}, err
	}
	m.mu.RLock()
	for _, x := range m.courses {
		if x.ID == c.ID && x.Source == "built-in" {
			m.mu.RUnlock()
			return Summary{}, ErrBuiltIn
		}
	}
	m.mu.RUnlock()
	if err := os.MkdirAll(m.dir, 0o755); err != nil {
		return Summary{}, err
	}
	tmp, err := os.CreateTemp(m.dir, ".adding-*")
	if err != nil {
		return Summary{}, err
	}
	defer os.Remove(tmp.Name())
	if _, err := tmp.Write(c.raw); err != nil {
		tmp.Close()
		return Summary{}, err
	}
	if err := tmp.Close(); err != nil {
		return Summary{}, err
	}
	os.Chmod(tmp.Name(), 0o644)
	if err := os.Rename(tmp.Name(), filepath.Join(m.dir, c.ID+".json")); err != nil {
		return Summary{}, err
	}
	m.Reload()
	c.Source = "added"
	return c.Summary, nil
}

// Remove takes an added course off the Pi.
func (m *Manager) Remove(id string) error {
	m.mu.RLock()
	var found *course
	for _, c := range m.courses {
		if c.ID == id {
			found = c
		}
	}
	m.mu.RUnlock()
	switch {
	case found == nil:
		return ErrNotFound
	case found.Source == "built-in":
		return ErrBuiltIn
	}
	if err := os.Remove(filepath.Join(m.dir, id+".json")); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	m.Reload()
	return nil
}

// RemoveAdded takes every added course off the Pi (the built-in ones stay). It returns how many.
func (m *Manager) RemoveAdded() (int, error) {
	if m.dir == "" {
		return 0, nil
	}
	files, _ := filepath.Glob(filepath.Join(m.dir, "*.json"))
	n := 0
	for _, f := range files {
		if err := os.Remove(f); err != nil && !errors.Is(err, os.ErrNotExist) {
			return n, err
		}
		n++
	}
	m.Reload()
	return n, nil
}
