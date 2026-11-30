package main

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// `circuitpathways course check` reads a file the way a Pi does, so a teacher knows before giving it to students.
func TestCourseCheck(t *testing.T) {
	dir := t.TempDir()
	good, _ := filepath.Glob("../../content/courses/*.json")
	if len(good) != 5 {
		t.Fatalf("%d bundled courses", len(good))
	}
	if err := checkCourses(good); err != nil {
		t.Fatalf("the bundled courses should pass: %v", err)
	}
	bad := filepath.Join(dir, "bad.json")
	os.WriteFile(bad, []byte(`{"format":"circuitpathways-course","version":1,"id":"oops"}`), 0o644)
	if err := checkCourses([]string{bad}); err == nil || !strings.Contains(err.Error(), "can't be used") {
		t.Errorf("a broken course should fail: %v", err)
	}
	if err := checkCourses([]string{filepath.Join(dir, "missing.json")}); err == nil {
		t.Error("a missing file should fail")
	}
	// checking a course must not leave it on this computer's Pi folder: it uses a temporary one
	if entries, _ := os.ReadDir(dir); len(entries) != 1 {
		t.Errorf("the check left files behind: %v", entries)
	}
}

// A Pi's own key is made once, and is the same every time (the installer asks for it, then the service finds it).
func TestPiKeyIsMadeOnceAndKept(t *testing.T) {
	dir := t.TempDir()
	a, err := thisPiKey(dir)
	if err != nil {
		t.Fatal(err)
	}
	b, err := thisPiKey(dir)
	if err != nil || a != b {
		t.Fatalf("the key changed: %q then %q (%v)", a, b, err)
	}
	if !regexp.MustCompile(`^CPK1-[0-9A-Z]{8}-[0-9A-Z]{10}$`).MatchString(a) {
		t.Errorf("not a Pi key: %q", a)
	}
	id, _ := os.ReadFile(filepath.Join(dir, "this-pi-id"))
	if !regexp.MustCompile(`^[0-9A-Z]{4}-[0-9A-Z]{4}\n$`).Match(id) {
		t.Errorf("this-pi-id: %q", id)
	}
	if info, _ := os.Stat(filepath.Join(dir, "pi-key-secret")); info == nil || info.Mode().Perm() != 0o600 {
		t.Error("the secret should be private")
	}
}
