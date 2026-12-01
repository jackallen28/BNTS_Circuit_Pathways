package courses

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"circuitpathways/internal/content"
)

func realManager(t *testing.T) (*Manager, string) {
	t.Helper()
	cat, problems := content.Load(os.DirFS("../../content/arduinopath"))
	if len(problems) > 0 {
		t.Fatal(problems[0])
	}
	dir := t.TempDir()
	m := New(os.DirFS("../../content/courses"), dir, func(raw json.RawMessage) error { return cat.ValidateProject(raw) })
	for _, p := range m.Problems {
		t.Error(p)
	}
	return m, dir
}

// The courses that come with Circuit Pathways all load, are for the right microcontrollers, and their tasks can be found.
func TestBuiltInCourses(t *testing.T) {
	m, _ := realManager(t)
	list := m.List()
	if len(list) != 5 {
		t.Fatalf("%d built-in courses, want the 5 smart bin courses", len(list))
	}
	want := map[string][]string{
		"smart-bin-microbit":    {"microbit"},
		"smart-bin-arduino":     {"arduino", "esp"},
		"smart-bin-esp-guided":  {"esp"},
		"smart-bin-esp-inquiry": {"esp"},
		"smart-bin-pi-ml":       {"pi"},
	}
	for _, c := range list {
		hw, ok := want[c.ID]
		if !ok {
			t.Errorf("unexpected course %q", c.ID)
			continue
		}
		if strings.Join(c.Hardware, ",") != strings.Join(hw, ",") {
			t.Errorf("%s is for %v, want %v", c.ID, c.Hardware, hw)
		}
		if c.Source != "built-in" || c.Tasks < 5 || c.Summary == "" {
			t.Errorf("%s: %+v", c.ID, c)
		}
	}
	// the tasks inside a course can be found by their own ids
	if _, ok := m.Project("smart-bin-arduino-b-hand"); !ok {
		t.Error("the Arduino course's hand sensing project isn't found")
	}
	if _, ok := m.Lesson("smart_bin_pi_ml_combine"); !ok {
		t.Error("the Pi course's combine lesson isn't found")
	}
	if _, ok := m.Project("nope"); ok {
		t.Error("found a project that doesn't exist")
	}
	if raw, ok := m.Get("smart-bin-microbit"); !ok || !strings.Contains(string(raw), "makecode.microbit.org") {
		t.Error("the micro:bit course should be there, and link to MakeCode")
	}
}

func miniCourse(id string) map[string]any {
	return map[string]any{
		"format": Format, "version": 1, "id": id, "title": "My course", "level": "beginner", "hardware": []string{"pi"},
		"minutes": 30, "summary": "A small course.",
		"sections": []any{map[string]any{"id": "one", "title": "One", "items": []string{"hi"}}},
		"items": map[string]any{"hi": map[string]any{"kind": "guide", "title": "Hi",
			"guide": map[string]any{"steps": []any{map[string]any{"title": "Hello", "text": "Hello there."}}}}},
	}
}

func marshal(t *testing.T, v any) []byte {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestAddReplaceRemove(t *testing.T) {
	m, dir := realManager(t)
	sum, err := m.Add(marshal(t, miniCourse("my-own")))
	if err != nil || sum.Source != "added" || sum.ID != "my-own" {
		t.Fatalf("add: %+v %v", sum, err)
	}
	if _, err := os.Stat(filepath.Join(dir, "my-own.json")); err != nil {
		t.Fatal("the added course isn't kept on the Pi")
	}
	// a new Manager (the Pi restarted) still has it
	again := New(os.DirFS("../../content/courses"), dir, nil)
	found := false
	for _, c := range again.List() {
		found = found || c.ID == "my-own"
	}
	if !found || len(again.List()) != 6 {
		t.Fatalf("after a restart: %d courses (found=%v)", len(again.List()), found)
	}
	// adding it again with a new title replaces it
	c := miniCourse("my-own")
	c["title"] = "My course, version 2"
	if _, err := m.Add(marshal(t, c)); err != nil {
		t.Fatal(err)
	}
	if got := m.List()[len(m.List())-1].Title; got != "My course, version 2" {
		t.Errorf("not replaced: %q", got)
	}
	// built-in courses can't be replaced or removed
	if _, err := m.Add(marshal(t, miniCourse("smart-bin-pi-ml"))); err != ErrBuiltIn {
		t.Errorf("replacing a built-in course: %v", err)
	}
	if err := m.Remove("smart-bin-pi-ml"); err != ErrBuiltIn {
		t.Errorf("removing a built-in course: %v", err)
	}
	if err := m.Remove("not-here"); err != ErrNotFound {
		t.Errorf("removing a missing course: %v", err)
	}
	if err := m.Remove("my-own"); err != nil {
		t.Fatal(err)
	}
	if len(m.List()) != 5 {
		t.Errorf("%d courses after removing", len(m.List()))
	}
	// RemoveAdded takes every added course and leaves the built-in ones
	m.Add(marshal(t, miniCourse("one-more")))
	m.Add(marshal(t, miniCourse("and-another")))
	if n, err := m.RemoveAdded(); err != nil || n != 2 || len(m.List()) != 5 {
		t.Errorf("RemoveAdded: %d %v (%d left)", n, err, len(m.List()))
	}
}

// What a teacher does wrong comes back as a message they can act on.
func TestBadCoursesAreRefusedWithAHelpfulMessage(t *testing.T) {
	m, dir := realManager(t)
	tweak := func(f func(c map[string]any)) []byte {
		c := miniCourse("bad-one")
		f(c)
		return marshal(t, c)
	}
	cases := map[string]struct {
		file []byte
		want string
	}{
		"not json":       {[]byte("hello"), "isn't valid JSON"},
		"wrong format":   {tweak(func(c map[string]any) { c["format"] = "other" }), "isn't a Circuit Pathways course"},
		"future version": {tweak(func(c map[string]any) { c["version"] = 9 }), "version 9"},
		"bad id":         {tweak(func(c map[string]any) { c["id"] = "Bad ID!" }), "lower-case"},
		"bad level":      {tweak(func(c map[string]any) { c["level"] = "hard" }), "level should be"},
		"no hardware":    {tweak(func(c map[string]any) { c["hardware"] = []string{} }), "hardware"},
		"odd hardware":   {tweak(func(c map[string]any) { c["hardware"] = []string{"toaster"} }), "toaster"},
		"no sections":    {tweak(func(c map[string]any) { c["sections"] = []any{} }), "stages"},
		"missing task": {tweak(func(c map[string]any) {
			c["sections"] = []any{map[string]any{"id": "one", "title": "One", "items": []string{"ghost"}}}
		}), `no such task`},
		"orphan task": {tweak(func(c map[string]any) {
			c["items"].(map[string]any)["extra"] = map[string]any{"kind": "guide", "title": "X", "guide": map[string]any{"steps": []any{map[string]any{"title": "a", "text": "b"}}}}
		}), "isn't in any stage"},
		"guide with no steps": {tweak(func(c map[string]any) {
			c["items"].(map[string]any)["hi"] = map[string]any{"kind": "guide", "title": "Hi", "guide": map[string]any{"steps": []any{}}}
		}), "at least one step"},
		"a link that isn't https": {tweak(func(c map[string]any) {
			c["items"].(map[string]any)["hi"].(map[string]any)["guide"].(map[string]any)["links"] = []any{map[string]any{"label": "x", "url": "javascript:alert(1)"}}
		}), "https://"},
		"a project with the wrong id": {tweak(func(c map[string]any) {
			c["items"].(map[string]any)["hi"] = map[string]any{"kind": "project", "title": "P", "project": map[string]any{"id": "other"}}
		}), `the project's id should be "bad-one-hi"`},
		"a project that isn't one": {tweak(func(c map[string]any) {
			c["items"].(map[string]any)["hi"] = map[string]any{"kind": "project", "title": "P", "project": map[string]any{"id": "bad-one-hi"}}
		}), "task \"hi\""},
		"a lesson with the wrong id": {tweak(func(c map[string]any) {
			c["items"].(map[string]any)["hi"] = map[string]any{"kind": "lesson", "title": "L", "lesson": map[string]any{"id": "x", "steps": []any{map[string]any{}}}}
		}), `the lesson's id should be "bad_one_hi"`},
		"unknown kind": {tweak(func(c map[string]any) { c["items"].(map[string]any)["hi"].(map[string]any)["kind"] = "video" }), "guide, project or lesson"},
	}
	for name, c := range cases {
		_, err := m.Add(c.file)
		if err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s: got %v, want a message with %q", name, err, c.want)
		}
	}
	if files, _ := filepath.Glob(filepath.Join(dir, "*")); len(files) != 0 {
		t.Errorf("a refused course left files behind: %v", files)
	}
	big := make([]byte, MaxSize+1)
	if _, err := m.Add(big); err == nil || !strings.Contains(err.Error(), "too big") {
		t.Errorf("a huge file: %v", err)
	}
}

func TestAddNeedsAPlaceToKeepCourses(t *testing.T) {
	m := New(nil, "", nil)
	if _, err := m.Add(marshal(t, miniCourse("my-own"))); err == nil {
		t.Error("with no folder, adding should fail clearly")
	}
	if n, err := m.RemoveAdded(); n != 0 || err != nil {
		t.Errorf("nothing to remove: %d %v", n, err)
	}
}

// A classroom system (or IT) copies course files into the system folder as root. The Pi shows them to every student
// within a moment, with no restart, and a student can't change or remove them.
func TestSystemCourses(t *testing.T) {
	m, _ := realManager(t)
	sys := t.TempDir()
	m.SetSystemDir(sys)
	if len(m.List()) != 5 {
		t.Fatalf("%d courses with an empty system folder", len(m.List()))
	}
	// copy a course in: it appears without a restart
	if err := os.WriteFile(filepath.Join(sys, "teachers-course.json"), marshal(t, miniCourse("teachers-course")), 0o644); err != nil {
		t.Fatal(err)
	}
	m.mu.Lock()
	m.checked = time.Time{} // (don't make the test wait a second)
	m.mu.Unlock()
	var got *Summary
	for _, c := range m.List() {
		if c.ID == "teachers-course" {
			c := c
			got = &c
		}
	}
	if got == nil || got.Source != "system" {
		t.Fatalf("the system course isn't listed: %+v", got)
	}
	if raw, ok := m.Get("teachers-course"); !ok || len(raw) == 0 {
		t.Error("the system course can't be opened")
	}
	// built-in first, then the Pi keeper's, then the student's own
	m.Add(marshal(t, miniCourse("student-course")))
	order := []string{}
	for _, c := range m.List() {
		order = append(order, c.Source)
	}
	if want := "built-in,built-in,built-in,built-in,built-in,system,added"; strings.Join(order, ",") != want {
		t.Errorf("order: %v", order)
	}
	// a student can't replace or remove it
	if _, err := m.Add(marshal(t, miniCourse("teachers-course"))); err != ErrSystem {
		t.Errorf("replacing a system course: %v", err)
	}
	if err := m.Remove("teachers-course"); err != ErrSystem {
		t.Errorf("removing a system course: %v", err)
	}
	if n, _ := m.RemoveAdded(); n != 1 || len(m.List()) != 6 {
		t.Errorf("RemoveAdded took %d and left %d courses (the system course should stay)", n, len(m.List()))
	}
	// taking the file away takes the course off the Pi
	os.Remove(filepath.Join(sys, "teachers-course.json"))
	m.mu.Lock()
	m.checked = time.Time{}
	m.mu.Unlock()
	if len(m.List()) != 5 {
		t.Errorf("%d courses after the file was removed", len(m.List()))
	}
	// a bad file in the folder is a problem to report, not a crash, and doesn't hide the good ones
	os.WriteFile(filepath.Join(sys, "broken.json"), []byte("{"), 0o644)
	m.Reload()
	if len(m.Problems) != 1 || len(m.List()) != 5 {
		t.Errorf("a broken system file: %d problems, %d courses", len(m.Problems), len(m.List()))
	}
}

// With many students on one Pi, one student's Reset must not delete a course file another student added.
func TestSharedPiKeepsAddedCourseFiles(t *testing.T) {
	m, dir := realManager(t)
	m.Shared = true
	m.Add(marshal(t, miniCourse("mias-course")))
	if err := m.Remove("mias-course"); err != nil {
		t.Fatal(err)
	}
	if n, err := m.RemoveAdded(); n != 0 || err != nil {
		t.Errorf("RemoveAdded on a shared Pi: %d %v", n, err)
	}
	if _, err := os.Stat(filepath.Join(dir, "mias-course.json")); err != nil {
		t.Error("the course file was deleted on a shared Pi")
	}
}

// A course for the Smart Bin beta is only listed in that edition (and the other courses only in the ordinary one).
func TestEditionFiltersTheList(t *testing.T) {
	m, _ := realManager(t)
	bin := miniCourse("bin-beta")
	bin["edition"] = "smartbin"
	if _, err := m.Add(marshal(t, bin)); err != nil {
		t.Fatal(err)
	}
	has := func(id string) bool {
		for _, c := range m.List() {
			if c.ID == id {
				return true
			}
		}
		return false
	}
	if has("bin-beta") || !has("smart-bin-pi-ml") {
		t.Error("the ordinary edition should list ordinary courses only")
	}
	m.Edition = EditionSmartBin
	if !has("bin-beta") || has("smart-bin-pi-ml") {
		t.Error("the Smart Bin beta should list its own courses only")
	}
	if _, ok := m.Get("smart-bin-pi-ml"); !ok {
		t.Error("a course can still be opened by id")
	}
	bad := miniCourse("bin-bad")
	bad["edition"] = "teacher-edition"
	if _, err := m.Add(marshal(t, bad)); err == nil || !strings.Contains(err.Error(), "edition") {
		t.Errorf("an unknown edition should be refused: %v", err)
	}
}
