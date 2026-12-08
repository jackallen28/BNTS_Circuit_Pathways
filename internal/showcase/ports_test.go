package showcase

import (
	"bufio"
	"context"
	"io"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

// Windows: USB ports first (an Uno's own driver before clones'), Bluetooth left out, then by number.
func TestRankCOMPorts(t *testing.T) {
	got := rankCOMPorts([]comPort{
		{`\Device\BthModem0`, "COM4"},
		{`\Device\Serial0`, "COM1"},
		{`\Device\Silabser0`, "COM12"},
		{`\Device\USBSER001`, "COM9"},
		{`\Device\USBSER000`, "COM10"},
		{`\Device\VCP0`, "COM5"},
		{`\Device\weird`, "LPT1"},
	})
	want := []string{"COM9", "COM10", "COM5", "COM12", "COM1"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got %v, want %v", got, want)
	}
}

// pipeBoard is a pretend board on an in-memory port: it answers PING as the showcase program (or not at all).
type pipeBoard struct {
	io.Reader
	io.Writer
	closeOnce sync.Once
	closed    chan struct{}
	toBoard   *io.PipeWriter
	fromBoard *io.PipeReader
}

func (p *pipeBoard) Close() error {
	p.closeOnce.Do(func() {
		close(p.closed)
		p.toBoard.Close()
		p.fromBoard.Close()
	})
	return nil
}

func newPipeBoard(showcase bool) *pipeBoard {
	inR, inW := io.Pipe()   // the program -> the board
	outR, outW := io.Pipe() // the board -> the program
	p := &pipeBoard{Reader: outR, Writer: inW, closed: make(chan struct{}), toBoard: inW, fromBoard: outR}
	go func() {
		sc := bufio.NewScanner(inR)
		for sc.Scan() {
			if showcase && strings.TrimSpace(sc.Text()) == "PING" {
				io.WriteString(outW, "PONG "+Firmware+" "+FirmwareVersion+" MODE DEMO\n")
			}
		}
		outW.Close()
	}()
	return p
}

func waitFor(t *testing.T, what string, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatal("timed out waiting for", what)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// With two ports (a laptop's other serial device, then the bin), a port that never answers as the showcase
// program is given up on, and the next one is tried.
func TestTriesTheNextPort(t *testing.T) {
	var mu sync.Mutex
	opened := []string{}
	b := New(Options{
		Find:  func() []string { return []string{"COM3", "COM7"} },
		Retry: 10 * time.Millisecond,
		Open: func(path string) (Port, error) {
			mu.Lock()
			opened = append(opened, path)
			mu.Unlock()
			return newPipeBoard(path == "COM7"), nil
		},
		NoFirmwareHint: "Use the button on the screensaver.",
	})
	b.pingEvery = 5 * time.Millisecond
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go b.Run(ctx)
	waitFor(t, "the showcase program on COM7", func() bool { st := b.Status(); return st.Firmware && st.Port == "COM7" })
	mu.Lock()
	defer mu.Unlock()
	if opened[0] != "COM3" || opened[1] != "COM7" {
		t.Errorf("opened %v", opened)
	}
	if st := b.Status(); st.NoFirmware || st.Problem != "" {
		t.Errorf("status: %+v", st)
	}
}

// A board without the showcase program says so (with the hint), and Pause lets go of the port so the program
// can be put on; Resume takes it again.
func TestPauseForFlashing(t *testing.T) {
	var mu sync.Mutex
	firmware := false
	var current *pipeBoard
	b := New(Options{
		Port:  "COM5",
		Retry: 10 * time.Millisecond,
		Open: func(path string) (Port, error) {
			mu.Lock()
			defer mu.Unlock()
			current = newPipeBoard(firmware)
			return current, nil
		},
		NoFirmwareHint: "Use the button on the screensaver.",
	})
	b.pingEvery = 5 * time.Millisecond
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go b.Run(ctx)
	waitFor(t, "no showcase program", func() bool { return b.Status().NoFirmware })
	if !strings.Contains(b.Status().Problem, "Use the button on the screensaver.") {
		t.Errorf("problem: %q", b.Status().Problem)
	}
	if got := b.Pause(); got != "COM5" {
		t.Errorf("Pause gave %q", got)
	}
	mu.Lock()
	was := current
	mu.Unlock()
	select {
	case <-was.closed:
	case <-time.After(2 * time.Second):
		t.Fatal("Pause didn't let go of the port")
	}
	b.SetFlash("Putting the program on...", "")
	time.Sleep(50 * time.Millisecond) // paused: it doesn't open the port again
	mu.Lock()
	if current != was {
		t.Error("it opened the port while paused")
	}
	firmware = true // the program went on
	mu.Unlock()
	if st := b.Status(); st.Connected || st.FlashStep != "Putting the program on..." {
		t.Errorf("status while paused: %+v", st)
	}
	b.SetFlash("", "")
	b.Resume()
	waitFor(t, "the showcase program after Resume", func() bool { return b.Status().Firmware })
	if b.Status().NoFirmware {
		t.Error("NoFirmware should be cleared")
	}
}

// Windows: which USB chip a device is, its COM port, and the boards' ports first.
func TestUSBDevices(t *testing.T) {
	for ids, want := range map[string]string{
		`USB\VID_2341&PID_0043&REV_0001`:                       "arduino",
		`USB\VID_1a86&PID_7523&REV_0264|USB\VID_1A86&PID_7523`: "ch340",
		`USB\VID_0403&PID_6001`:                                "ftdi",
		`USB\VID_10C4&PID_EA60`:                                "cp210x",
		`USB\VID_046D&PID_C52B`:                                "",
		`USB\ROOT_HUB30`:                                       "",
	} {
		if got := chipOf(strings.Split(ids, "|")); got != want {
			t.Errorf("%s: got %q, want %q", ids, got, want)
		}
	}
	for name, want := range map[string]string{"USB-SERIAL CH340 (COM5)": "COM5", "Arduino Uno (COM12)": "COM12", "USB2.0-Serial": "", "Odd (COMx)": ""} {
		if got := portIn(name); got != want {
			t.Errorf("%s: got %q, want %q", name, got, want)
		}
	}
	got := mergePorts([]string{"COM1", "COM5"}, []USBDevice{{Port: "COM5"}, {Port: "COM7"}, {Name: "USB2.0-Serial", NoDriver: true}})
	if !reflect.DeepEqual(got, []string{"COM5", "COM7", "COM1"}) {
		t.Errorf("got %v", got)
	}
}
