package showcase

import (
	"strconv"
	"strings"
	"sync"
	"time"
)

// fakeBin is a pretend bin: it answers like the showcase program, so the screens can be tried (and tested) with no
// Arduino. Pretend lines stand for what a person does to the real bin ("DIST 10": a hand 10 cm from the sensor).
type fakeBin struct {
	b       *Bin
	mu      sync.Mutex
	mode    string
	lidOpen bool
	closeAt *time.Timer
}

func newFake(b *Bin) *fakeBin { return &fakeBin{b: b, mode: "DEMO"} }

// hear is a command from the page.
func (f *fakeBin) hear(line string) {
	switch {
	case strings.HasPrefix(line, "MODE "):
		f.mu.Lock()
		f.mode = strings.TrimPrefix(line, "MODE ")
		f.mu.Unlock()
		f.lid(false)
		f.b.heard(line)
		if line == "MODE HELLO" { // the screen writes it a letter at a time, as the real one does
			time.AfterFunc(2200*time.Millisecond, func() { f.b.heard("OLED Hello world!") })
		}
	case line == "PING":
		f.mu.Lock()
		m := f.mode
		f.mu.Unlock()
		f.b.heard("PONG " + Firmware + " " + FirmwareVersion + " MODE " + m)
	}
}

// say is something a person did to the bin (or a line to pass straight on).
func (f *fakeBin) say(line string) {
	f.b.heard(line)
	f.mu.Lock()
	mode := f.mode
	f.mu.Unlock()
	fields := strings.Fields(line)
	switch {
	case mode != "HELLO" && len(fields) == 2 && fields[0] == "DIST":
		if cm, err := strconv.Atoi(fields[1]); err == nil && cm > 0 && cm < 15 {
			f.lid(true)
		}
	}
}

func (f *fakeBin) lid(open bool) {
	f.mu.Lock()
	if f.closeAt != nil {
		f.closeAt.Stop()
		f.closeAt = nil
	}
	changed := f.lidOpen != open
	f.lidOpen = open
	if open {
		f.closeAt = time.AfterFunc(3*time.Second, func() { f.lid(false) })
	}
	f.mu.Unlock()
	if changed && open {
		f.b.heard("LID OPEN")
	} else if changed {
		f.b.heard("LID CLOSED")
	}
}
