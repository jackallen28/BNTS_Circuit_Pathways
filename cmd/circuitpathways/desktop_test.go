package main

import (
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

// The laptop app, end to end with the pretend bin: it serves the showcase on this computer only, a second copy
// hands over to the first, and Close on the page stops it.
func TestDesktopApp(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := ln.Addr().String()
	ln.Close()
	done := make(chan error, 1)
	go func() { done <- desktopCommand([]string{"-dev", "-no-browser", "-addr", addr}) }()
	url := "http://" + addr
	deadline := time.Now().Add(10 * time.Second)
	for !isShowcase(url) {
		if time.Now().After(deadline) {
			t.Fatal("the app didn't start")
		}
		time.Sleep(50 * time.Millisecond)
	}
	res, err := http.Get(url + "/")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if !strings.HasSuffix(res.Request.URL.Path, "/smartbin/") {
		t.Errorf("the front door goes to %s", res.Request.URL.Path)
	}
	// a second copy finds the first, and stops
	if err := desktopCommand([]string{"-no-browser", "-addr", addr, "-data", t.TempDir()}); err != nil {
		t.Errorf("second copy: %v", err)
	}
	// Close
	r, _ := http.NewRequest("POST", url+"/api/showcase/quit", strings.NewReader("{}"))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("X-Circuit-Pathways", "1")
	if res, err := http.DefaultClient.Do(r); err != nil || res.StatusCode != http.StatusAccepted {
		t.Fatalf("quit: %v %v", res, err)
	}
	select {
	case err := <-done:
		if err != nil {
			t.Errorf("the app stopped with: %v", err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the app didn't stop")
	}
}

// The browser opens full screen with its own profile, and without zooming or swiping back (a touch screen).
func TestOpenBrowserArgs(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("uses a shell script as the browser")
	}
	dir := t.TempDir()
	got := filepath.Join(dir, "args")
	fake := filepath.Join(dir, "msedge")
	os.WriteFile(fake, []byte("#!/bin/sh\nprintf '%s\\n' \"$@\" > "+got+"\n"), 0o755)
	cmd, err := openBrowser(fake, "http://127.0.0.1:1/smartbin/", filepath.Join(dir, "profile"), false)
	if err != nil {
		t.Fatal(err)
	}
	cmd.Wait()
	b, _ := os.ReadFile(got)
	args := string(b)
	for _, want := range []string{"--kiosk\nhttp://127.0.0.1:1/smartbin/", "--edge-kiosk-type=fullscreen", "--user-data-dir=" + filepath.Join(dir, "profile"), "--disable-pinch", "--overscroll-history-navigation=0", "--no-first-run"} {
		if !strings.Contains(args, want) {
			t.Errorf("missing %q in:\n%s", want, args)
		}
	}
	cmd, _ = openBrowser(fake, "http://x/", filepath.Join(dir, "profile"), true)
	cmd.Wait()
	b, _ = os.ReadFile(got)
	if !strings.Contains(string(b), "--app=http://x/") || strings.Contains(string(b), "--kiosk") {
		t.Errorf("windowed:\n%s", b)
	}
}
