package showcase

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeOptiboot is a pretend Uno: an old program chattering until DTR goes off and on, then a bootloader that
// speaks STK500 version 1 into its own flash.
type fakeOptiboot struct {
	mu        sync.Mutex
	flash     []byte
	boot      bool // the bootloader is running (after a restart)
	addr      int  // in bytes
	toHost    *io.PipeWriter
	fromHost  *io.PipeReader
	hostSide  io.ReadCloser
	hostWrite io.WriteCloser
	dtr       bool
	signature []byte
	deaf      bool // never starts its bootloader
	breakPage int  // when > 0, this page (1-based) is always written wrong
	hiccup    int  // when > 0, the answer to this page write is lost once, and the bootloader gives up (as over a VM's USB)
	lose      int  // when > 0, the answer to this page write is lost once (the bootloader carries on)
	late      int  // when > 0, the answer to this page write comes 0.5 s late, once
	pages     int
	left      bool
}

func newFakeOptiboot() *fakeOptiboot {
	f := &fakeOptiboot{flash: bytes.Repeat([]byte{0xFF}, 32768), signature: []byte{0x1E, 0x95, 0x0F}, dtr: true}
	r1, w1 := io.Pipe() // board to host
	r2, w2 := io.Pipe() // host to board
	f.toHost, f.hostSide, f.fromHost, f.hostWrite = w1, r1, r2, w2
	go f.run()
	go func() { // the old program says hello now and then
		for i := 0; i < 3; i++ {
			w1.Write([]byte("DIST 40\r\n"))
		}
	}()
	return f
}

func (f *fakeOptiboot) Read(b []byte) (int, error)  { return f.hostSide.Read(b) }
func (f *fakeOptiboot) Write(b []byte) (int, error) { return f.hostWrite.Write(b) }
func (f *fakeOptiboot) Close() error {
	f.hostWrite.Close()
	f.hostSide.Close()
	f.toHost.Close()
	return nil
}
func (f *fakeOptiboot) SetDTR(on bool) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if !f.dtr && on && !f.deaf { // off then on: the board restarts into its bootloader
		f.boot = true
	}
	f.dtr = on
	return nil
}

func (f *fakeOptiboot) run() {
	need := func(n int) ([]byte, error) {
		b := make([]byte, n)
		_, err := io.ReadFull(f.fromHost, b)
		return b, err
	}
	reply := func(data ...byte) { f.toHost.Write(append(append([]byte{stkInSync}, data...), stkOK)) }
	for {
		c, err := need(1)
		if err != nil {
			return
		}
		f.mu.Lock()
		boot := f.boot
		f.mu.Unlock()
		if !boot {
			continue // the old program ignores it
		}
		var args []byte
		switch c[0] {
		case cmdSync, cmdEnterProg, cmdLeaveProg, cmdReadSig:
		case cmdLoadAddr:
			args, _ = need(2)
		case cmdProgPage, cmdReadPage:
			args, _ = need(3)
		default:
			continue
		}
		if c[0] == cmdProgPage {
			n := int(args[0])<<8 | int(args[1])
			data, _ := need(n)
			args = append(args, data...)
		}
		eop, err := need(1)
		if err != nil {
			return
		}
		if eop[0] != crcEOP {
			f.toHost.Write([]byte{0x15}) // STK_NOSYNC
			continue
		}
		switch c[0] {
		case cmdSync, cmdEnterProg:
			reply()
		case cmdLeaveProg:
			f.mu.Lock()
			f.boot, f.left = false, true
			f.mu.Unlock()
			reply()
		case cmdReadSig:
			reply(f.signature...)
		case cmdLoadAddr:
			f.addr = (int(args[0]) | int(args[1])<<8) * 2
			reply()
		case cmdProgPage:
			data := args[3:]
			f.pages++
			if f.pages == f.lose {
				copy(f.flash[f.addr:], data)
				continue
			}
			if f.pages == f.late {
				copy(f.flash[f.addr:], data)
				time.Sleep(500 * time.Millisecond)
				reply()
				continue
			}
			if f.pages == f.hiccup {
				f.mu.Lock()
				f.boot = false // no answer, and back to the old program
				f.mu.Unlock()
				continue
			}
			copy(f.flash[f.addr:], data)
			if f.breakPage > 0 && f.addr == (f.breakPage-1)*128 { // (every time: a bad spot)
				f.flash[f.addr] ^= 0xFF
			}
			reply()
		case cmdReadPage:
			n := int(args[0])<<8 | int(args[1])
			reply(f.flash[f.addr : f.addr+n]...)
		}
	}
}

// makeHex writes data at address 0 as Intel HEX, 16 bytes a line.
func makeHex(data []byte) []byte {
	var b strings.Builder
	for at := 0; at < len(data); at += 16 {
		n := min(16, len(data)-at)
		rec := []byte{byte(n), byte(at >> 8), byte(at), 0}
		rec = append(rec, data[at:at+n]...)
		var sum byte
		for _, c := range rec {
			sum += c
		}
		fmt.Fprintf(&b, ":%X%02X\r\n", rec, byte(-int(sum)))
	}
	b.WriteString(":00000001FF\r\n")
	return []byte(b.String())
}

func testProgram(n int) []byte {
	p := make([]byte, n)
	for i := range p {
		p[i] = byte(i*7 + i/256)
	}
	return p
}

func TestUploadHex(t *testing.T) {
	prog := testProgram(1000) // 8 pages, the last part-full
	f := newFakeOptiboot()
	defer f.Close()
	var last [2]int
	err := UploadHex(context.Background(), f, makeHex(prog), Uno, func(done, total int) { last = [2]int{done, total} })
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(f.flash[:1000], prog) || f.flash[1000] != 0xFF {
		t.Error("the flash isn't the program")
	}
	if last != [2]int{16, 16} {
		t.Errorf("progress ended at %v, want 16 of 16", last)
	}
	if !f.left {
		t.Error("it didn't let the program start")
	}
}

// An answer goes missing partway (the bootloader gives up): it restarts the board and goes again.
func TestUploadHexStartsAgainAfterAHiccup(t *testing.T) {
	prog := testProgram(8000) // 63 pages
	f := newFakeOptiboot()
	defer f.Close()
	f.hiccup = 55
	if err := UploadHex(context.Background(), f, makeHex(prog), Uno, nil); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(f.flash[:8000], prog) || f.pages != 55+63 {
		t.Errorf("the flash isn't the program (%d page writes)", f.pages)
	}
}

// An answer goes missing, or comes late, but the bootloader is still there: it gets back in step and carries on.
func TestUploadHexGetsBackInStep(t *testing.T) {
	for _, c := range []struct {
		name       string
		lose, late int
	}{{"lost", 31, 0}, {"late", 0, 20}} {
		t.Run(c.name, func(t *testing.T) {
			prog := testProgram(6000)
			f := newFakeOptiboot()
			defer f.Close()
			f.lose, f.late = c.lose, c.late
			if err := UploadHex(context.Background(), f, makeHex(prog), Uno, nil); err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(f.flash[:6000], prog) {
				t.Error("the flash isn't the program")
			}
			if restarts := f.pages - 47; restarts > 1 {
				t.Errorf("%d page writes for 47 pages: it started again instead of carrying on", f.pages)
			}
		})
	}
}

func TestUploadHexProblems(t *testing.T) {
	ctx := context.Background()
	t.Run("not an Uno", func(t *testing.T) {
		f := newFakeOptiboot()
		defer f.Close()
		f.signature = []byte{0x1E, 0x98, 0x01} // a Mega
		if err := UploadHex(ctx, f, makeHex(testProgram(200)), Uno, nil); err == nil || !strings.Contains(err.Error(), "Arduino Uno") {
			t.Errorf("got %v", err)
		}
	})
	t.Run("no bootloader", func(t *testing.T) {
		if testing.Short() {
			t.Skip("takes a few seconds")
		}
		f := newFakeOptiboot()
		defer f.Close()
		f.deaf = true
		if err := UploadHex(ctx, f, makeHex(testProgram(200)), Uno, nil); err != ErrNoBootloader {
			t.Errorf("got %v", err)
		}
	})
	t.Run("a page goes on wrong", func(t *testing.T) {
		f := newFakeOptiboot()
		defer f.Close()
		f.breakPage = 2
		if err := UploadHex(ctx, f, makeHex(testProgram(600)), Uno, nil); err == nil || !strings.Contains(err.Error(), "page 2") {
			t.Errorf("got %v", err)
		}
	})
	t.Run("too big", func(t *testing.T) {
		f := newFakeOptiboot()
		defer f.Close()
		if err := UploadHex(ctx, f, makeHex(testProgram(32300)), Uno, nil); err == nil || !strings.Contains(err.Error(), "too big") {
			t.Errorf("got %v", err)
		}
	})
	t.Run("stopped", func(t *testing.T) {
		f := newFakeOptiboot()
		defer f.Close()
		c, cancel := context.WithTimeout(ctx, time.Millisecond)
		defer cancel()
		time.Sleep(2 * time.Millisecond)
		if err := UploadHex(c, f, makeHex(testProgram(200)), Uno, nil); err == nil {
			t.Error("a stopped upload carried on")
		}
	})
}

func TestParseHex(t *testing.T) {
	img, err := ParseHex([]byte(":0400100001020304E2\n:020000040000FA\n:00000001FF\n"))
	if err != nil {
		t.Fatal(err)
	}
	if len(img) != 0x14 || !bytes.Equal(img[0x10:], []byte{1, 2, 3, 4}) || img[0] != 0xFF {
		t.Errorf("got % X", img)
	}
	for name, bad := range map[string]string{
		"checksum":  ":0400100001020304E3\n:00000001FF\n",
		"no end":    ":0400100001020304E2\n",
		"not hex":   ":04001000010203ZZE2\n:00000001FF\n",
		"short":     ":0400100001\n:00000001FF\n",
		"no colon":  "0400100001020304E2\n:00000001FF\n",
		"after end": ":00000001FF\n:0400100001020304E2\n",
		"empty":     ":00000001FF\n",
	} {
		if _, err := ParseHex([]byte(bad)); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
}

// The showcase program that is built in (firmware/smartbin_showcase/smartbin_showcase.hex) must read, and fit.
func TestShowcaseHexFits(t *testing.T) {
	data, err := os.ReadFile("../../firmware/smartbin_showcase/smartbin_showcase.hex")
	if err != nil {
		t.Fatal(err)
	}
	img, err := ParseHex(data)
	if err != nil {
		t.Fatal(err)
	}
	if len(img) > Uno.Flash || len(img) < 1000 {
		t.Errorf("%d bytes", len(img))
	}
}

// An older bootloader (57600 baud): the first speed finds nothing, so it tries the next.
func TestFlashTriesTheOlderSpeed(t *testing.T) {
	if testing.Short() {
		t.Skip("takes a few seconds")
	}
	var bauds []int
	var good *fakeOptiboot
	open := func(path string, baud int) (BootPort, error) {
		bauds = append(bauds, baud)
		f := newFakeOptiboot()
		f.deaf = baud != 57600
		if !f.deaf {
			good = f
		}
		return f, nil
	}
	prog := testProgram(300)
	if err := flashWith(context.Background(), open, "COM5", makeHex(prog), nil); err != nil {
		t.Fatal(err)
	}
	if fmt.Sprint(bauds) != "[115200 57600]" || !bytes.Equal(good.flash[:300], prog) {
		t.Errorf("bauds %v", bauds)
	}
}
