// Package courses is Circuit Pathways' plug-in courses.
//
// A course is one JSON file (format "circuitpathways-course") that a teacher makes: a list of stages, each with
// tasks. A task is a guide (steps to follow, for any kit), an ArduinoPath project (wiring, code and checks, in
// the same format as content/arduinopath/projects) or a PiPath lesson. A student adds a course on their own Pi, so
// nothing else is needed: no class codes, no teacher server.
//
// Courses built into the program (content/courses), courses put on the Pi by whoever looks after it (the system
// folder: an IT person or a classroom system copies files there as root) and courses a student has added (a folder
// the program keeps) are looked after the same way. Every file is checked when it is added; a broken built-in file stops the program's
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
	"strings"
	"sync"
	"time"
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

// Editions a course can belong to. A course with no edition is for the ordinary Circuit Pathways; one that says
// "smartbin" is for the Smart Bin beta app (the same program in its locked-down edition, see docs/smartbin.md) and is
// only listed there.
const EditionSmartBin = "smartbin"

var Editions = []string{EditionSmartBin}

// EditionPiLight is the Light Monitor showcase (a Raspberry Pi with a Grove light sensor and OLED screen: docs/pilight.md).
// Unlike the Smart Bin it has no courses of its own, so a course file can't ask for it (it isn't in Editions).
const EditionPiLight = "pilight"

// EditionArduino is Circuit Pathways for Arduino only (`circuitpathways arduino-app`, docs/arduino-app.md): the start
// screen offers just the Arduino boards, and ArduinoPath (with its simulator) is the only app. It lists the ordinary
// courses (the start screen shows the ones that suit an Arduino).
const EditionArduino = "arduino"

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
	// Edition is "smartbin" for a course made for the Smart Bin beta app; "" for any other.
	Edition string `json:"edition,omitempty"`
	// Source is "built-in" (comes with the program), "system" (a file put in the Pi's system courses folder by
	// whoever looks after the Pi) or "added" (a file a student added on this Pi).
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
	sysDir  string // where the Pi's keeper puts courses for every student ("" = none)
	check   ProjectCheck

	// Edition says which app this is: "" (ordinary Circuit Pathways: lists every course except the Smart Bin beta's)
	// or "smartbin" (lists only the Smart Bin beta's).
	Edition string

	// Shared says this Pi has many students (each with their own login). A course file isn't personal, so the
	// Reset menu then only forgets the courses in the student's own browser: it never deletes files the next
	// student may be using.
	Shared bool

	mu        sync.RWMutex
	courses   []*course
	signature string    // what the course folders looked like when they were last read
	checked   time.Time // when that was last looked at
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
	// The system folder comes before the students' own: a course the Pi's keeper put there wins an id clash.
	for _, d := range []struct{ dir, source string }{{m.sysDir, "system"}, {m.dir, "added"}} {
		if d.dir == "" {
			continue
		}
		files, _ := filepath.Glob(filepath.Join(d.dir, "*.json"))
		for _, f := range files {
			if raw, err := os.ReadFile(f); err == nil {
				add(raw, d.source, filepath.Base(f))
			}
		}
	}
	sort.SliceStable(list, func(i, j int) bool {
		a, b := list[i], list[j]
		if a.Source != b.Source {
			return sourceRank(a.Source) < sourceRank(b.Source)
		}
		if la, lb := levelRank(a.Level), levelRank(b.Level); la != lb {
			return la < lb
		}
		return a.Title < b.Title
	})
	m.mu.Lock()
	m.courses, m.Problems = list, problems
	m.signature, m.checked = m.folderSignature(), time.Now()
	m.mu.Unlock()
}

// sourceRank orders the list: built-in first, then the Pi keeper's, then the student's own.
func sourceRank(s string) int {
	switch s {
	case "built-in":
		return 0
	case "system":
		return 1
	}
	return 2
}

// SetSystemDir says where the Pi's keeper puts courses for every student (and reads them). The folder only needs
// to be readable by this program: the keeper writes it as root. Courses there are noticed within a second or two
// of being copied in or taken out, with no restart.
func (m *Manager) SetSystemDir(dir string) {
	m.mu.Lock()
	m.sysDir = dir
	m.mu.Unlock()
	m.Reload()
}

// SystemDir is the folder set by SetSystemDir.
func (m *Manager) SystemDir() string { return m.sysDir }

// folderSignature is the names, sizes and times of every course file in the course folders (cheap to compute).
func (m *Manager) folderSignature() string {
	var b strings.Builder
	for _, dir := range []string{m.sysDir, m.dir} {
		if dir == "" {
			continue
		}
		files, _ := filepath.Glob(filepath.Join(dir, "*.json"))
		sort.Strings(files)
		for _, f := range files {
			if fi, err := os.Stat(f); err == nil {
				fmt.Fprintf(&b, "%s|%d|%d\n", f, fi.Size(), fi.ModTime().UnixNano())
			}
		}
	}
	return b.String()
}

// refresh reads the course folders again if a file was copied in, changed or removed since they were last read.
// It looks at most once a second, so asking for a course is still cheap.
func (m *Manager) refresh() {
	if m.sysDir == "" {
		return // only the Pi's keeper changes files behind our back: added courses go through Add
	}
	m.mu.RLock()
	recent := time.Since(m.checked) < time.Second
	m.mu.RUnlock()
	if recent {
		return
	}
	sig := m.folderSignature()
	m.mu.Lock()
	m.checked = time.Now()
	same := sig == m.signature
	m.mu.Unlock()
	if !same {
		m.Reload()
	}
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
	m.refresh()
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]Summary, 0, len(m.courses))
	for _, c := range m.courses {
		if (c.Edition == EditionSmartBin) == (m.Edition == EditionSmartBin) {
			out = append(out, c.Summary)
		}
	}
	return out
}

// Get is a course's whole file.
func (m *Manager) Get(id string) (json.RawMessage, bool) {
	m.refresh()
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
	m.refresh()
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
	m.refresh()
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

// ErrSystem is returned when a course put on the Pi by its keeper would be removed or replaced.
var ErrSystem = errors.New("your teacher put that course on this Pi, so it can't be changed here")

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
		switch {
		case x.ID == c.ID && x.Source == "built-in":
			m.mu.RUnlock()
			return Summary{}, ErrBuiltIn
		case x.ID == c.ID && x.Source == "system":
			m.mu.RUnlock()
			return Summary{}, ErrSystem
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
	case found.Source == "system":
		return ErrSystem
	case m.Shared:
		return nil // other students on this Pi may be using it: this student only forgets it in their own browser
	}
	if err := os.Remove(filepath.Join(m.dir, id+".json")); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	m.Reload()
	return nil
}

// RemoveAdded takes every course a student added off the Pi (the built-in and system ones stay). It returns how
// many. On a shared Pi (many students) it does nothing: see Manager.Shared.
func (m *Manager) RemoveAdded() (int, error) {
	if m.dir == "" || m.Shared {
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
