package main

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
)

func TestArduinoAppDataDir(t *testing.T) {
	t.Setenv("XDG_DATA_HOME", "/x/share")
	if got := arduinoAppDataDir(); got != "/x/share/circuitpathways-arduino" {
		t.Errorf("with XDG_DATA_HOME: %q", got)
	}
	t.Setenv("XDG_DATA_HOME", "")
	t.Setenv("HOME", "/home/sam")
	if got := arduinoAppDataDir(); got != "/home/sam/.local/share/circuitpathways-arduino" {
		t.Errorf("in the home folder: %q", got)
	}
}

func TestBrowserProfile(t *testing.T) {
	t.Setenv("HOME", "/home/sam")
	if got := browserProfile("/snap/bin/chromium", "/data"); got != filepath.Join("/home/sam", "snap", "chromium", "common", "circuitpathways-arduino") {
		t.Errorf("snap Chromium can only use ~/snap/chromium/common: %q", got)
	}
	if got := browserProfile("/usr/bin/google-chrome-not-here", "/data"); got != "/data/browser" {
		t.Errorf("any other browser: %q", got)
	}
}

func TestIsArduinoApp(t *testing.T) {
	yes := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write([]byte(`{"arduino_only":true}`)) }))
	defer yes.Close()
	no := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write([]byte(`{"smartbin":true}`)) }))
	defer no.Close()
	if !isArduinoApp(yes.URL + "/") {
		t.Error("should know itself")
	}
	if isArduinoApp(no.URL+"/") || isArduinoApp("http://127.0.0.1:1/") {
		t.Error("something else, or nothing, isn't the app")
	}
}
