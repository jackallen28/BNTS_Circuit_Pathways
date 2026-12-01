package courses

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"slices"
	"strings"
	"unicode/utf8"
)

// the shape of a course file (only what the program itself needs; the rest is the apps' business)
type file struct {
	Format   string   `json:"format"`
	Version  int      `json:"version"`
	ID       string   `json:"id"`
	Title    string   `json:"title"`
	Subtitle string   `json:"subtitle"`
	Author   string   `json:"author"`
	Level    string   `json:"level"`
	Hardware []string `json:"hardware"`
	Minutes  int      `json:"minutes"`
	Summary  string   `json:"summary"`
	Edition  string   `json:"edition"`
	Sections []struct {
		ID    string   `json:"id"`
		Title string   `json:"title"`
		Items []string `json:"items"`
	} `json:"sections"`
	Items map[string]struct {
		Kind    string          `json:"kind"`
		Title   string          `json:"title"`
		Guide   *guide          `json:"guide"`
		Project json.RawMessage `json:"project"`
		Lesson  json.RawMessage `json:"lesson"`
	} `json:"items"`
}

type guide struct {
	Steps []struct {
		Title string `json:"title"`
		Text  string `json:"text"`
	} `json:"steps"`
	Links []struct {
		Label string `json:"label"`
		URL   string `json:"url"`
	} `json:"links"`
}

func tooLong(s string, n int) bool { return utf8.RuneCountInString(s) > n }

// LessonID is the id a course's PiPath lesson must have: PiPath ids use underscores.
func LessonID(course, key string) string { return strings.ReplaceAll(course, "-", "_") + "_" + key }

// ProjectID is the id a course's ArduinoPath project must have.
func ProjectID(course, key string) string { return course + "-" + key }

func (m *Manager) parse(raw []byte) (*course, error) {
	if len(raw) > MaxSize {
		return nil, errors.New("that file is too big to be a course (the limit is 4 MB)")
	}
	raw = bytes.TrimPrefix(raw, []byte("\xef\xbb\xbf"))
	var f file
	if err := json.Unmarshal(raw, &f); err != nil {
		return nil, errors.New("that isn't a course file: it isn't valid JSON, so a computer couldn't read it")
	}
	bad := func(format string, args ...any) (*course, error) { return nil, fmt.Errorf(format, args...) }
	if f.Format != Format {
		return bad("that isn't a Circuit Pathways course file (it should say \"format\": %q)", Format)
	}
	if f.Version != Version {
		return bad("that course is version %d, and this Pi only knows version %d. Ask for a newer Circuit Pathways, or an older copy of the course", f.Version, Version)
	}
	if !idRe.MatchString(f.ID) {
		return bad("the course's id %q should be 2 to 30 lower-case letters, numbers and dashes, like \"smart-bin-arduino\"", f.ID)
	}
	if f.Title == "" || tooLong(f.Title, 80) {
		return bad("the course needs a title of up to 80 letters")
	}
	if tooLong(f.Subtitle, 100) || tooLong(f.Author, 80) || tooLong(f.Summary, 600) {
		return bad("the course's subtitle, author or summary is too long")
	}
	if f.Summary == "" {
		return bad("the course needs a short summary")
	}
	if !slices.Contains(Levels, f.Level) {
		return bad("level should be one of %s", strings.Join(Levels, ", "))
	}
	if len(f.Hardware) == 0 {
		return bad("hardware says which microcontrollers the course is for: any of %s", strings.Join(Hardware, ", "))
	}
	for _, h := range f.Hardware {
		if !slices.Contains(Hardware, h) {
			return bad("hardware %q isn't one of %s", h, strings.Join(Hardware, ", "))
		}
	}
	if f.Edition != "" && !slices.Contains(Editions, f.Edition) {
		return bad("edition should be left out, or be one of %s", strings.Join(Editions, ", "))
	}
	if f.Minutes < 5 || f.Minutes > 1000 {
		return bad("minutes should be between 5 and 1000")
	}
	if len(f.Sections) == 0 || len(f.Sections) > 20 {
		return bad("the course needs 1 to 20 stages (\"sections\")")
	}

	c := &course{raw: json.RawMessage(raw), projects: map[string]json.RawMessage{}, lessons: map[string]json.RawMessage{}}
	used := map[string]bool{}
	seenSection := map[string]bool{}
	tasks := 0
	for _, s := range f.Sections {
		if !keyRe.MatchString(s.ID) || seenSection[s.ID] {
			return bad("every stage needs its own id (letters, numbers and dashes); %q won't do", s.ID)
		}
		seenSection[s.ID] = true
		if s.Title == "" || tooLong(s.Title, 80) {
			return bad("stage %q needs a title", s.ID)
		}
		if len(s.Items) == 0 {
			return bad("stage %q has no tasks", s.ID)
		}
		for _, key := range s.Items {
			it, ok := f.Items[key]
			if !ok {
				return bad("stage %q lists the task %q, but there is no such task in \"items\"", s.ID, key)
			}
			if used[key] {
				return bad("the task %q is in two stages", key)
			}
			used[key] = true
			tasks++
			if !keyRe.MatchString(key) {
				return bad("the task id %q should be lower-case letters, numbers and dashes (up to 20)", key)
			}
			if it.Title == "" || tooLong(it.Title, 80) {
				return bad("task %q needs a title", key)
			}
			switch it.Kind {
			case KindGuide:
				if err := checkGuide(key, it.Guide); err != nil {
					return nil, err
				}
			case KindProject:
				if len(it.Project) == 0 {
					return bad("task %q is a project, so it needs a \"project\"", key)
				}
				var p struct {
					ID string `json:"id"`
				}
				if err := json.Unmarshal(it.Project, &p); err != nil || p.ID != ProjectID(f.ID, key) {
					return bad("task %q: the project's id should be %q", key, ProjectID(f.ID, key))
				}
				if m.check != nil {
					if err := m.check(it.Project); err != nil {
						return bad("task %q: %v", key, err)
					}
				}
				c.projects[p.ID] = it.Project
			case KindLesson:
				if !validLessonKey(key) {
					return bad("task %q is a PiPath lesson, so its id can only be lower-case letters and numbers", key)
				}
				if len(it.Lesson) == 0 {
					return bad("task %q is a lesson, so it needs a \"lesson\"", key)
				}
				var l struct {
					ID    string            `json:"id"`
					Steps []json.RawMessage `json:"steps"`
				}
				if err := json.Unmarshal(it.Lesson, &l); err != nil || l.ID != LessonID(f.ID, key) {
					return bad("task %q: the lesson's id should be %q", key, LessonID(f.ID, key))
				}
				if len(l.Steps) == 0 {
					return bad("task %q: a lesson needs at least one step", key)
				}
				c.lessons[l.ID] = it.Lesson
			default:
				return bad("task %q: kind should be guide, project or lesson", key)
			}
		}
	}
	if len(used) != len(f.Items) {
		for key := range f.Items {
			if !used[key] {
				return bad("the task %q isn't in any stage", key)
			}
		}
	}
	c.Summary = Summary{
		ID: f.ID, Title: f.Title, Subtitle: f.Subtitle, Author: f.Author, Level: f.Level,
		Hardware: f.Hardware, Minutes: f.Minutes, Summary: f.Summary, Tasks: tasks, Source: "added", Edition: f.Edition,
	}
	return c, nil
}

func validLessonKey(k string) bool {
	if k == "" {
		return false
	}
	for _, r := range k {
		if (r < 'a' || r > 'z') && (r < '0' || r > '9') {
			return false
		}
	}
	return true
}

func checkGuide(key string, g *guide) error {
	if g == nil || len(g.Steps) == 0 {
		return fmt.Errorf("task %q is a guide, so it needs a \"guide\" with at least one step", key)
	}
	if len(g.Steps) > 60 {
		return fmt.Errorf("task %q has too many steps (up to 60)", key)
	}
	for i, s := range g.Steps {
		if s.Title == "" || tooLong(s.Title, 80) || s.Text == "" || tooLong(s.Text, 4000) {
			return fmt.Errorf("task %q, step %d: needs a title (up to 80 letters) and some text (up to 4000)", key, i+1)
		}
	}
	for _, l := range g.Links {
		u, err := url.Parse(l.URL)
		if err != nil || u.Scheme != "https" || u.Host == "" {
			return fmt.Errorf("task %q: a link must start with https:// (%q doesn't)", key, l.URL)
		}
		if l.Label == "" || tooLong(l.Label, 60) {
			return fmt.Errorf("task %q: every link needs a label", key)
		}
	}
	return nil
}
