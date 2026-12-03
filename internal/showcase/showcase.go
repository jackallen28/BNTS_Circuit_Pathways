// Package showcase is the Smart Bin showcase's link to the bin: an Arduino Uno running the showcase program
// (firmware/smartbin_showcase), plugged into the Pi by USB.
//
// The program on the Pi keeps the serial port open (so the board resets once, when it starts, not at every test),
// finds the board again if it is unplugged, sends it one of a few fixed commands, and passes every line it says to
// the showcase page (Server-Sent Events). The page never touches the serial port itself, so the browser asks no
// questions. A pretend bin (Fake) stands in when there is no board, for trying the screens and for the tests.
package showcase

import (
	"bufio"
	"context"
	"errors"
	"io"
	"log/slog"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

// Firmware is what the showcase program calls itself (READY / PONG lines).
const Firmware = "SMARTBIN-SHOWCASE"

// Modes the bin can run. "demo" is what it does by itself.
var Modes = []string{"demo", "led", "bin"}

// Event is one line from the bin (or a change in the link), for the page.
type Event struct {
	Type string `json:"type"` // "line" (the bin said something) or "status"
	Line string `json:"line,omitempty"`
	At   int64  `json:"at"` // milliseconds since 1970
}

// Status is how the link is.
type Status struct {
	Connected bool   `json:"connected"`         // a board is plugged in and open
	Port      string `json:"port,omitempty"`    // /dev/ttyACM0
	Firmware  bool   `json:"firmware"`          // it answered as the showcase program
	Version   string `json:"version,omitempty"` // the showcase program's version
	Mode      string `json:"mode,omitempty"`    // demo | led | bin, as the bin last said
	Fake      bool   `json:"fake,omitempty"`    // a pretend bin
	Problem   string `json:"problem,omitempty"` // why it isn't connected, in plain words
	LastLine  string `json:"last_line,omitempty"`
}

// Port is an open serial port.
type Port interface {
	io.ReadWriteCloser
}

// Opener opens a serial port by its path.
type Opener func(path string) (Port, error)

// Bin is the link to the showcase bin.
type Bin struct {
	log   *slog.Logger
	want  string // a port path, or "" to look for one
	open  Opener
	find  func() []string
	retry time.Duration

	mu     sync.Mutex
	port   Port
	status Status
	subs   map[chan Event]struct{}
	fake   *fakeBin
}

// Options for New.
type Options struct {
	Port string // "" looks for /dev/ttyACM* and /dev/ttyUSB*; "fake" is the pretend bin
	Log  *slog.Logger
	Open Opener // nil: the real serial port (Linux)
	Find func() []string
	// Retry is how often it looks again for a board that isn't there (default 2 s).
	Retry time.Duration
}

// New makes the link. Call Run to start it.
func New(o Options) *Bin {
	b := &Bin{log: o.Log, want: o.Port, open: o.Open, find: o.Find, retry: o.Retry, subs: map[chan Event]struct{}{}}
	if b.log == nil {
		b.log = slog.Default()
	}
	if b.open == nil {
		b.open = OpenSerial
	}
	if b.find == nil {
		b.find = FindPorts
	}
	if b.retry == 0 {
		b.retry = 2 * time.Second
	}
	if o.Port == "fake" {
		b.fake = newFake(b)
		b.status = Status{Connected: true, Port: "fake", Firmware: true, Version: "1", Mode: "demo", Fake: true}
	} else {
		b.status = Status{Problem: "Looking for the bin's Arduino..."}
	}
	return b
}

// FindPorts lists the USB serial ports an Arduino can be on, the likeliest first.
func FindPorts() []string {
	var out []string
	for _, pat := range []string{"/dev/serial/by-id/*rduino*", "/dev/ttyACM*", "/dev/ttyUSB*"} {
		m, _ := filepath.Glob(pat)
		sort.Strings(m)
		out = append(out, m...)
	}
	return out
}

// Status is how the link is now.
func (b *Bin) Status() Status {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.status
}

// Subscribe gets every event from now on. Call the function it returns to stop.
func (b *Bin) Subscribe() (<-chan Event, func()) {
	ch := make(chan Event, 64)
	b.mu.Lock()
	b.subs[ch] = struct{}{}
	b.mu.Unlock()
	return ch, func() {
		b.mu.Lock()
		if _, ok := b.subs[ch]; ok {
			delete(b.subs, ch)
			close(ch)
		}
		b.mu.Unlock()
	}
}

func (b *Bin) publish(e Event) {
	if e.At == 0 {
		e.At = time.Now().UnixMilli()
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	for ch := range b.subs {
		select {
		case ch <- e:
		default: // a slow page misses a line rather than holding the bin up
		}
	}
}

func (b *Bin) setStatus(f func(*Status)) {
	b.mu.Lock()
	f(&b.status)
	b.mu.Unlock()
	b.publish(Event{Type: "status"})
}

// ErrNotConnected is returned when there is no bin to talk to.
var ErrNotConnected = errors.New("the bin's Arduino isn't connected")

// SetMode tells the bin which program to run: "demo", "led" or "bin".
func (b *Bin) SetMode(mode string) error {
	mode = strings.ToLower(strings.TrimSpace(mode))
	ok := false
	for _, m := range Modes {
		ok = ok || m == mode
	}
	if !ok {
		return errors.New("the mode should be demo, led or bin")
	}
	return b.send("MODE " + strings.ToUpper(mode))
}

func (b *Bin) send(line string) error {
	if b.fake != nil {
		b.fake.hear(line)
		return nil
	}
	b.mu.Lock()
	p := b.port
	b.mu.Unlock()
	if p == nil {
		return ErrNotConnected
	}
	_, err := io.WriteString(p, line+"\n")
	return err
}

// Pretend says a line as if the pretend bin had said it (for trying the screens, and the tests). It does nothing
// for a real bin.
func (b *Bin) Pretend(line string) bool {
	if b.fake == nil {
		return false
	}
	b.fake.say(line)
	return true
}

// IsFake reports whether this is the pretend bin.
func (b *Bin) IsFake() bool { return b.fake != nil }

// Run keeps the link up until ctx ends: it finds the board, opens it, reads it, and starts again if it goes away.
func (b *Bin) Run(ctx context.Context) {
	if b.fake != nil {
		<-ctx.Done()
		return
	}
	for ctx.Err() == nil {
		path := b.want
		if path == "" {
			if ports := b.find(); len(ports) > 0 {
				path = ports[0]
			}
		}
		if path == "" {
			b.notConnected("The bin's Arduino isn't plugged in (no USB serial port found).")
			b.wait(ctx)
			continue
		}
		p, err := b.open(path)
		if err != nil {
			b.notConnected("The bin's Arduino is at " + path + " but it couldn't be opened: " + err.Error())
			b.wait(ctx)
			continue
		}
		b.serve(ctx, path, p)
		b.wait(ctx)
	}
}

func (b *Bin) wait(ctx context.Context) {
	select {
	case <-ctx.Done():
	case <-time.After(b.retry):
	}
}

func (b *Bin) notConnected(problem string) {
	b.mu.Lock()
	same := !b.status.Connected && b.status.Problem == problem
	b.mu.Unlock()
	if same {
		return
	}
	b.log.Warn("showcase bin", "problem", problem)
	b.setStatus(func(s *Status) { *s = Status{Problem: problem} })
}

// serve reads one open port until it fails.
func (b *Bin) serve(ctx context.Context, path string, p Port) {
	b.mu.Lock()
	b.port = p
	b.mu.Unlock()
	b.log.Info("showcase bin connected", "port", path)
	b.setStatus(func(s *Status) {
		*s = Status{Connected: true, Port: path, Problem: "Waiting for the showcase program to answer..."}
	})
	done := make(chan struct{})
	defer func() {
		close(done)
		b.mu.Lock()
		b.port = nil
		b.mu.Unlock()
		p.Close()
	}()
	go func() { // ask who it is until it answers (the board restarts when the port opens: it takes a moment)
		t := time.NewTicker(1500 * time.Millisecond)
		defer t.Stop()
		for tries := 1; ; tries++ {
			if b.Status().Firmware {
				return
			}
			if tries == 5 {
				b.setStatus(func(s *Status) {
					s.Problem = "An Arduino is plugged in, but it isn't running the showcase program. Put it on with:  sudo circuitpathways showcase flash"
				})
			}
			io.WriteString(p, "PING\n")
			select {
			case <-done:
				return
			case <-ctx.Done():
				p.Close()
				return
			case <-t.C:
			}
		}
	}()
	sc := bufio.NewScanner(p)
	sc.Buffer(make([]byte, 256), 1024)
	for sc.Scan() {
		b.heard(strings.TrimSpace(sc.Text()))
	}
	b.notConnected("The bin's Arduino was unplugged, or stopped answering.")
}

// heard handles one line from the bin.
func (b *Bin) heard(line string) {
	if line == "" {
		return
	}
	f := strings.Fields(line)
	b.mu.Lock()
	b.status.LastLine = line
	changed := false
	switch {
	case (f[0] == "READY" || f[0] == "PONG") && len(f) >= 3 && f[1] == Firmware:
		changed = !b.status.Firmware
		b.status.Firmware, b.status.Version, b.status.Problem = true, f[2], ""
		if len(f) >= 5 && f[3] == "MODE" {
			b.status.Mode = strings.ToLower(f[4])
		}
		if f[0] == "READY" {
			b.status.Mode = "demo"
		}
	case f[0] == "MODE" && len(f) == 2:
		changed = b.status.Mode != strings.ToLower(f[1])
		b.status.Mode = strings.ToLower(f[1])
	}
	b.mu.Unlock()
	b.publish(Event{Type: "line", Line: line})
	if changed {
		b.publish(Event{Type: "status"})
	}
}
