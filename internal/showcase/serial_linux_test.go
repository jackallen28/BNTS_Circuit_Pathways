//go:build linux

package showcase

import (
	"bufio"
	"context"
	"fmt"
	"os"
	"strings"
	"syscall"
	"testing"
	"time"
	"unsafe"
)

// pty makes a pretend serial port: the program opens the returned path as the bin's port, and the test plays the
// Arduino on the other end.
func pty(t *testing.T) (*os.File, string) {
	t.Helper()
	m, err := os.OpenFile("/dev/ptmx", os.O_RDWR|syscall.O_NOCTTY, 0)
	if err != nil {
		t.Skip("no pseudo-terminals here:", err)
	}
	var unlock int32
	if _, _, e := syscall.Syscall(syscall.SYS_IOCTL, m.Fd(), syscall.TIOCSPTLCK, uintptr(unsafe.Pointer(&unlock))); e != 0 {
		t.Skip("can't unlock the pseudo-terminal:", e)
	}
	var n uint32
	if _, _, e := syscall.Syscall(syscall.SYS_IOCTL, m.Fd(), syscall.TIOCGPTN, uintptr(unsafe.Pointer(&n))); e != 0 {
		t.Skip("can't name the pseudo-terminal:", e)
	}
	t.Cleanup(func() { m.Close() })
	return m, fmt.Sprintf("/dev/pts/%d", n)
}

// The real serial code, end to end: it opens the port raw at 115200, asks the board who it is, sends commands,
// passes on what the board says, and notices when it goes away.
func TestSerialLink(t *testing.T) {
	arduino, path := pty(t)
	b := New(Options{Port: path, Retry: 50 * time.Millisecond})
	ch, stop := b.Subscribe()
	defer stop()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go b.Run(ctx)

	from := bufio.NewReader(arduino)
	readLine := func() string {
		t.Helper()
		got := make(chan string, 1)
		go func() { s, _ := from.ReadString('\n'); got <- strings.TrimSpace(s) }()
		select {
		case s := <-got:
			return s
		case <-time.After(5 * time.Second):
			t.Fatal("the program sent nothing")
			return ""
		}
	}
	if got := readLine(); got != "PING" {
		t.Fatalf("first it asks who the board is, got %q", got)
	}
	fmt.Fprint(arduino, "READY SMARTBIN-SHOWCASE 3\r\n")
	next(t, ch, line("READY SMARTBIN-SHOWCASE 3"))
	if st := b.Status(); !st.Connected || !st.Firmware || st.Version != "3" || st.Mode != "demo" || st.Port != path {
		t.Fatalf("status: %+v", st)
	}
	if err := b.SetMode("bin"); err != nil {
		t.Fatal(err)
	}
	for {
		if got := readLine(); got == "MODE BIN" {
			break
		} else if got != "PING" {
			t.Fatalf("expected MODE BIN, got %q", got)
		}
	}
	fmt.Fprint(arduino, "MODE BIN\r\nDIST 42\r\nLID OPEN\r\n")
	next(t, ch, line("LID OPEN"))
	if b.Status().Mode != "bin" {
		t.Errorf("mode: %+v", b.Status())
	}
	// unplugged
	arduino.Close()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) && b.Status().Connected {
		time.Sleep(10 * time.Millisecond)
	}
	if b.Status().Connected {
		t.Error("it should notice the board went away")
	}
}
