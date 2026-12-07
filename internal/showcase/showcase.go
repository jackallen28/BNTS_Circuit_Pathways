// Package showcase is the Smart Bin showcase's link to the bin: an Arduino Uno running the showcase program
// (firmware/smartbin_showcase), plugged by USB into the Pi or the Windows laptop running the showcase.
//
// The program keeps the serial port open (so the board resets once, when it starts, not at every test),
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
	"strings"
	"sync"
	"time"
)

// Firmware is what the showcase program calls itself (READY / PONG lines).
const Firmware = "SMARTBIN-SHOWCASE"

// FirmwareVersion is the showcase program these screens need (firmware/smartbin_showcase). An older one (version 1
// had a button and an LED, not the OLED screen; version 2 didn't report the switch; version 3 didn't home the lid on it, and drove the 1.12" screen wrongly) is treated like no program: it
// needs the new one put on.
const FirmwareVersion = "4"

// Modes the bin can run. "demo" is what it does by itself; "hello" writes Hello world! on its OLED screen.
var Modes = []string{"demo", "hello", "bin"}

// Event is one line from the bin (or a change in the link), for the page.
type Event struct {
	Type string `json:"type"` // "line" (the bin said something) or "status"
	Line string `json:"line,omitempty"`
	At   int64  `json:"at"` // milliseconds since 1970
}

// Status is how the link is.
type Status struct {
	Connected bool   `json:"connected"`      // a board is plugged in and open
	Port      string `json:"port,omitempty"` // /dev/ttyACM0 or COM3
	Firmware  bool   `json:"firmware"`       // it answered as the showcase program
	// NoFirmware: a board answers on the port, but not as the showcase program (it needs the program put on it).
	NoFirmware bool `json:"no_firmware,omitempty"`
	// OldFirmware: it runs an older showcase program (NoFirmware is set too: the new one needs putting on).
	OldFirmware bool   `json:"old_firmware,omitempty"`
	Version     string `json:"version,omitempty"` // the showcase program's version
	Mode        string `json:"mode,omitempty"`    // demo | hello | bin, as the bin last said
	Fake        bool   `json:"fake,omitempty"`    // a pretend bin
	Problem     string `json:"problem,omitempty"` // why it isn't connected, in plain words
	LastLine    string `json:"last_line,omitempty"`
	// Putting the showcase program on the bin (the Windows app does it itself): what it is doing now, or why it
	// didn't work. Both empty: nothing is happening.
	FlashStep  string `json:"flash_step,omitempty"`
	FlashError string `json:"flash_error,omitempty"`
}

// Port is an open serial port.
type Port interface {
	io.ReadWriteCloser
}

// Opener opens a serial port by its path.
type Opener func(path string) (Port, error)

// Bin is the link to the showcase bin.
type Bin struct {
	log       *slog.Logger
	want      string // a port path, or "" to look for one
	open      Opener
	find      func() []string
	retry     time.Duration
	hint      string // what to do when the board isn't running the showcase program
	giveUp    int    // PINGs with no answer before trying the next port (when there is more than one)
	pingEvery time.Duration

	mu     sync.Mutex
	port   Port
	status Status
	subs   map[chan Event]struct{}
	fake   *fakeBin
	paused bool // the port is let go, so the showcase program can be put on the board
	flash  struct{ step, err string }
}

// Options for New.
type Options struct {
	Port string // "" looks for one (FindPorts); "fake" is the pretend bin
	Log  *slog.Logger
	Open Opener // nil: the real serial port (Linux or Windows)
	Find func() []string
	// Retry is how often it looks again for a board that isn't there (default 2 s).
	Retry time.Duration
	// NoFirmwareHint is what to tell people when the board isn't running the showcase program (default: the Pi's
	// command that puts it on).
	NoFirmwareHint string
}

// New makes the link. Call Run to start it.
func New(o Options) *Bin {
	b := &Bin{log: o.Log, want: o.Port, open: o.Open, find: o.Find, retry: o.Retry, hint: o.NoFirmwareHint, giveUp: 8, pingEvery: 1500 * time.Millisecond, subs: map[chan Event]struct{}{}}
	if b.hint == "" {
		b.hint = "Put it on with:  sudo circuitpathways showcase flash"
	}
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
		b.status = Status{Connected: true, Port: "fake", Firmware: true, Version: FirmwareVersion, Mode: "demo", Fake: true}
	} else {
		b.status = Status{Problem: "Looking for the bin's Arduino..."}
	}
	return b
}

// FindPorts lists the USB serial ports an Arduino can be on, the likeliest first (Linux: /dev/ttyACM*, ...;
// Windows: COM ports, USB ones first).
func FindPorts() []string { return findPorts() }

// Status is how the link is now.
func (b *Bin) Status() Status {
	b.mu.Lock()
	defer b.mu.Unlock()
	st := b.status
	st.FlashStep, st.FlashError = b.flash.step, b.flash.err
	return st
}

// Pause lets go of the port (so the showcase program can be put on the board) until Resume. It returns the port
// the bin was on ("" if it wasn't connected).
func (b *Bin) Pause() string {
	b.mu.Lock()
	b.paused = true
	p, path := b.port, ""
	if b.status.Connected {
		path = b.status.Port
	}
	b.mu.Unlock()
	if p != nil {
		p.Close()
	}
	return path
}

// Resume takes the port again after Pause.
func (b *Bin) Resume() {
	b.mu.Lock()
	b.paused = false
	b.mu.Unlock()
}

// SetFlash says how putting the showcase program on the bin is going: what it is doing (step), or why it didn't
// work (err). Both empty: finished, or nothing happening.
func (b *Bin) SetFlash(step, err string) {
	b.mu.Lock()
	b.flash.step, b.flash.err = step, err
	b.mu.Unlock()
	b.publish(Event{Type: "status"})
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

// SetMode tells the bin which program to run: "demo", "hello" or "bin".
func (b *Bin) SetMode(mode string) error {
	mode = strings.ToLower(strings.TrimSpace(mode))
	ok := false
	for _, m := range Modes {
		ok = ok || m == mode
	}
	if !ok {
		return errors.New("the mode should be demo, hello or bin")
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
// When there are several ports and one doesn't answer as the showcase program, it tries the next.
func (b *Bin) Run(ctx context.Context) {
	if b.fake != nil {
		<-ctx.Done()
		return
	}
	next := 0
	for ctx.Err() == nil {
		b.mu.Lock()
		paused := b.paused
		b.mu.Unlock()
		if paused {
			b.wait(ctx)
			continue
		}
		path, others := b.want, false
		if path == "" {
			if ports := b.find(); len(ports) > 0 {
				path, others = ports[next%len(ports)], len(ports) > 1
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
			next++
			b.wait(ctx)
			continue
		}
		b.mu.Lock()
		if b.paused { // paused while it was opening
			b.mu.Unlock()
			p.Close()
			continue
		}
		b.port = p
		b.mu.Unlock()
		if !b.serve(ctx, path, p, others) {
			next++ // not the bin: try the next port
		}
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

// serve reads one open port until it fails. It gives up on a port that never answers as the showcase program
// when there are others to try (others), and then returns false.
func (b *Bin) serve(ctx context.Context, path string, p Port, others bool) bool {
	b.log.Info("showcase bin connected", "port", path)
	b.setStatus(func(s *Status) {
		*s = Status{Connected: true, Port: path, Problem: "Waiting for the showcase program to answer..."}
	})
	done := make(chan struct{})
	gaveUp := make(chan struct{})
	defer func() {
		close(done)
		b.mu.Lock()
		b.port = nil
		b.mu.Unlock()
		p.Close()
	}()
	go func() { // ask who it is until it answers (the board restarts when the port opens: it takes a moment)
		t := time.NewTicker(b.pingEvery)
		defer t.Stop()
		for tries := 1; ; tries++ {
			if st := b.Status(); st.Firmware || st.OldFirmware {
				return
			}
			if tries == 5 {
				b.setStatus(func(s *Status) {
					s.NoFirmware = true
					s.Problem = "An Arduino is plugged in, but it isn't running the showcase program. " + b.hint
					if s.LastLine != "" { // (what it did say helps to work out why)
						s.Problem += " The last thing it said: " + s.LastLine
					}
				})
			}
			if others && tries == b.giveUp {
				close(gaveUp)
				p.Close()
				return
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
	b.mu.Lock()
	paused := b.paused
	b.mu.Unlock()
	select {
	case <-gaveUp:
		b.log.Info("showcase bin: not the bin, trying the next port", "port", path)
		return false
	default:
	}
	if paused {
		b.setStatus(func(s *Status) { *s = Status{Port: path, Problem: "The showcase program is going on the bin..."} })
	} else {
		b.notConnected("The bin's Arduino was unplugged, or stopped answering.")
	}
	return true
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
	case (f[0] == "READY" || f[0] == "PONG") && len(f) >= 3 && f[1] == Firmware && f[2] != FirmwareVersion:
		changed = !b.status.OldFirmware
		b.status.Firmware, b.status.NoFirmware, b.status.OldFirmware, b.status.Version = false, true, true, f[2]
		b.status.Problem = "The bin's Arduino has an older showcase program (version " + f[2] + "). Put the new one on it. " + b.hint
	case (f[0] == "READY" || f[0] == "PONG") && len(f) >= 3 && f[1] == Firmware:
		changed = !b.status.Firmware
		b.status.Firmware, b.status.NoFirmware, b.status.OldFirmware, b.status.Version, b.status.Problem = true, false, false, f[2], ""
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
