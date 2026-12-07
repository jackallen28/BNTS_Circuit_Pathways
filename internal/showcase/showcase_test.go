package showcase

import (
	"context"
	"strings"
	"testing"
	"time"
)

// next waits for an event that matches.
func next(t *testing.T, ch <-chan Event, want func(Event) bool) Event {
	t.Helper()
	timeout := time.After(5 * time.Second)
	for {
		select {
		case e := <-ch:
			if want(e) {
				return e
			}
		case <-timeout:
			t.Fatal("timed out waiting for an event")
		}
	}
}

func line(s string) func(Event) bool {
	return func(e Event) bool { return e.Type == "line" && e.Line == s }
}

// The pretend bin behaves like the real program, so the screens can be tried with no Arduino.
func TestFakeBin(t *testing.T) {
	b := New(Options{Port: "fake"})
	ch, stop := b.Subscribe()
	defer stop()
	if st := b.Status(); !st.Connected || !st.Firmware || !st.Fake || st.Mode != "demo" {
		t.Fatalf("status: %+v", st)
	}
	if err := b.SetMode("hello"); err != nil {
		t.Fatal(err)
	}
	next(t, ch, line("MODE HELLO"))
	if b.Status().Mode != "hello" {
		t.Errorf("mode: %q", b.Status().Mode)
	}
	next(t, ch, line("OLED Hello world!"))
	b.SetMode("bin")
	b.Pretend("DIST 9")
	next(t, ch, line("LID OPEN"))
	if err := b.SetMode("party"); err == nil {
		t.Error("an unknown mode should be refused")
	}
}

// A board with no showcase program on it says so in plain words; a missing board too.
func TestNoBoard(t *testing.T) {
	b := New(Options{Find: func() []string { return nil }, Retry: 20 * time.Millisecond})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go b.Run(ctx)
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) && !strings.Contains(b.Status().Problem, "isn't plugged in") {
		time.Sleep(10 * time.Millisecond)
	}
	if st := b.Status(); st.Connected || !strings.Contains(st.Problem, "isn't plugged in") {
		t.Errorf("status: %+v", st)
	}
	if err := b.SetMode("demo"); err != ErrNotConnected {
		t.Errorf("SetMode with no board: %v", err)
	}
}

// A bin with the older showcase program (version 1: a button and an LED, no screen) needs the new one put on.
func TestOldShowcaseProgram(t *testing.T) {
	b := New(Options{Port: "fake"})
	b.heard("READY SMARTBIN-SHOWCASE 1")
	if st := b.Status(); st.Firmware || !st.NoFirmware || !st.OldFirmware || !strings.Contains(st.Problem, "older showcase program") {
		t.Errorf("an old program: %+v", st)
	}
	b.heard("PONG SMARTBIN-SHOWCASE " + FirmwareVersion + " MODE DEMO")
	if st := b.Status(); !st.Firmware || st.NoFirmware || st.OldFirmware || st.Problem != "" {
		t.Errorf("after the new program went on: %+v", st)
	}
}
