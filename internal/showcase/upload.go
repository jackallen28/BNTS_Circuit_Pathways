package showcase

import (
	"bytes"
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
)

// Putting a ready-made program (an Intel HEX file) on an Arduino Uno through its bootloader, with no Arduino tools:
// the Uno's bootloader (Optiboot) speaks STK500 version 1, the same as avrdude's "arduino" programmer. Restarting
// the board (DTR off, then on) starts the bootloader for about a second; then it takes the program a page at a time.

// BootPort is a serial port that can restart the board (by its DTR line).
type BootPort interface {
	Port
	SetDTR(on bool) error
}

// Uno is the Arduino Uno's chip (ATmega328P): its signature, page size and the flash before the bootloader.
var Uno = Chip{Name: "ATmega328P", Signature: [3]byte{0x1E, 0x95, 0x0F}, PageSize: 128, Flash: 32256}

// Chip is what the uploader needs to know about a board's microcontroller.
type Chip struct {
	Name      string
	Signature [3]byte
	PageSize  int
	Flash     int // bytes the program can use (the bootloader has the rest)
}

// ParseHex reads an Intel HEX file into one block of flash, from address 0 (unused bytes are 0xFF, as erased flash).
func ParseHex(data []byte) ([]byte, error) {
	var image []byte
	base := 0
	ended := false
	for n, raw := range strings.Split(string(data), "\n") {
		line := strings.TrimSpace(raw)
		if line == "" {
			continue
		}
		bad := func(why string) error { return fmt.Errorf("line %d of the program file: %s", n+1, why) }
		if ended {
			return nil, bad("more after the end")
		}
		if line[0] != ':' {
			return nil, bad("doesn't start with ':'")
		}
		b, err := hex.DecodeString(line[1:])
		if err != nil || len(b) < 5 || len(b) != int(b[0])+5 {
			return nil, bad("isn't a whole record")
		}
		var sum byte
		for _, c := range b {
			sum += c
		}
		if sum != 0 {
			return nil, bad("its checksum is wrong")
		}
		count, addr, kind, payload := int(b[0]), int(b[1])<<8|int(b[2]), b[3], b[4:4+int(b[0])]
		switch kind {
		case 0: // data
			at := base + addr
			if need := at + count; need > len(image) {
				if need > 1<<20 {
					return nil, bad("the address is too big")
				}
				grown := bytes.Repeat([]byte{0xFF}, need)
				copy(grown, image)
				image = grown
			}
			copy(image[at:], payload)
		case 1: // end of file
			ended = true
		case 2: // extended segment address
			if count != 2 {
				return nil, bad("a bad segment address")
			}
			base = (int(payload[0])<<8 | int(payload[1])) << 4
		case 4: // extended linear address
			if count != 2 {
				return nil, bad("a bad linear address")
			}
			base = (int(payload[0])<<8 | int(payload[1])) << 16
		case 3, 5: // start addresses: not needed for an AVR
		default:
			return nil, bad("an unknown record type " + strconv.Itoa(int(kind)))
		}
	}
	if !ended {
		return nil, errors.New("the program file is cut short (it has no end)")
	}
	if len(image) == 0 {
		return nil, errors.New("the program file is empty")
	}
	return image, nil
}

// STK500 version 1: the bootloader's words.
const (
	stkOK        = 0x10
	stkInSync    = 0x14
	crcEOP       = 0x20 // ends every command
	cmdSync      = 0x30
	cmdEnterProg = 0x50
	cmdLeaveProg = 0x51
	cmdLoadAddr  = 0x55
	cmdProgPage  = 0x64
	cmdReadPage  = 0x74
	cmdReadSig   = 0x75
)

// ErrNoBootloader means the board never answered its bootloader: it isn't an Uno, or isn't on that port.
var ErrNoBootloader = errors.New("the board didn't answer (is it an Arduino Uno, on this port?)")

// UploadHex puts an Intel HEX program on the Uno on this port: it restarts the board, writes every page, reads it
// all back to check, then lets the program start. step (if not nil) is told how far it has got, for the screen.
func UploadHex(ctx context.Context, port BootPort, program []byte, chip Chip, step func(done, total int)) error {
	image, err := ParseHex(program)
	if err != nil {
		return err
	}
	if len(image) > chip.Flash {
		return fmt.Errorf("the program is too big for the %s (%d bytes; it has room for %d)", chip.Name, len(image), chip.Flash)
	}
	if pad := len(image) % chip.PageSize; pad != 0 {
		image = append(image, bytes.Repeat([]byte{0xFF}, chip.PageSize-pad)...)
	}
	s := newStk(port)
	defer s.stop()
	// A hiccup on the USB (a virtual machine's, say) can lose an answer partway; if the bootloader then waits more
	// than a second it gives up and starts the old program. So: restart the board and go again, a few times.
	for attempt := 1; attempt <= uploadAttempts; attempt++ {
		if err = uploadOnce(ctx, s, image, chip, step); err == nil || ctx.Err() != nil {
			return err
		}
		var wrong wrongChip
		if errors.Is(err, ErrNoBootloader) || errors.As(err, &wrong) {
			return err // (trying again won't help)
		}
	}
	return fmt.Errorf("%w (tried %d times)", err, uploadAttempts)
}

// uploadAttempts: how many times UploadHex starts again after an answer goes missing partway.
const uploadAttempts = 3

// wrongChip: the board isn't the one the program is for.
type wrongChip struct{ msg string }

func (w wrongChip) Error() string { return w.msg }

func uploadOnce(ctx context.Context, s *stk, image []byte, chip Chip, step func(done, total int)) error {
	if err := s.restart(ctx); err != nil {
		return err
	}
	sig, err := s.cmd([]byte{cmdReadSig, crcEOP}, 3)
	if err != nil {
		return fmt.Errorf("reading the chip's name: %w", err)
	}
	if !bytes.Equal(sig, chip.Signature[:]) {
		return wrongChip{fmt.Sprintf("this board's chip isn't the %s the program is for (its signature is %X): is it an Arduino Uno?", chip.Name, sig)}
	}
	if _, err := s.cmd([]byte{cmdEnterProg, crcEOP}, 0); err != nil {
		return fmt.Errorf("starting to program: %w", err)
	}
	pages := len(image) / chip.PageSize
	total := pages * 2 // write, then check
	for p := 0; p < pages; p++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		at := p * chip.PageSize
		c := append([]byte{cmdProgPage, byte(chip.PageSize >> 8), byte(chip.PageSize), 'F'}, image[at:at+chip.PageSize]...)
		c = append(c, crcEOP)
		if err := s.again(func() error {
			if err := s.loadAddress(at); err != nil {
				return err
			}
			_, err := s.cmd(c, 0)
			return err
		}); err != nil {
			return fmt.Errorf("writing page %d: %w", p+1, err)
		}
		if step != nil {
			step(p+1, total)
		}
	}
	for p := 0; p < pages; p++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		at := p * chip.PageSize
		var got []byte
		if err := s.again(func() (err error) {
			if err = s.loadAddress(at); err == nil {
				got, err = s.cmd([]byte{cmdReadPage, byte(chip.PageSize >> 8), byte(chip.PageSize), 'F', crcEOP}, chip.PageSize)
			}
			return err
		}); err != nil {
			return fmt.Errorf("checking page %d: %w", p+1, err)
		}
		if !bytes.Equal(got, image[at:at+chip.PageSize]) {
			return fmt.Errorf("page %d didn't go on properly (what was read back is different)", p+1)
		}
		if step != nil {
			step(pages+p+1, total)
		}
	}
	if _, err := s.cmd([]byte{cmdLeaveProg, crcEOP}, 0); err != nil {
		return fmt.Errorf("finishing: %w", err)
	}
	return nil
}

// stk talks to the bootloader. A goroutine reads the port, so every wait has a time limit.
type stk struct {
	port  BootPort
	in    chan byte
	done  chan struct{}
	wait  time.Duration // for one answer
	pause func(time.Duration)
}

func newStk(port BootPort) *stk {
	s := &stk{port: port, in: make(chan byte, 4096), done: make(chan struct{}), wait: 350 * time.Millisecond, pause: time.Sleep}
	go func() {
		buf := make([]byte, 256)
		for {
			n, err := port.Read(buf)
			for _, c := range buf[:n] {
				select {
				case s.in <- c:
				case <-s.done:
					return
				}
			}
			if err != nil {
				return
			}
		}
	}()
	return s
}

func (s *stk) stop() { close(s.done) }

// drain throws away whatever has come in (the old program's chatter).
func (s *stk) drain() {
	for {
		select {
		case <-s.in:
		default:
			return
		}
	}
}

func (s *stk) read(wait time.Duration) (byte, error) {
	t := time.NewTimer(wait)
	defer t.Stop()
	select {
	case c := <-s.in:
		return c, nil
	case <-t.C:
		return 0, errors.New("no answer")
	}
}

// cmd sends one command and reads its answer: STK_INSYNC, n bytes, STK_OK.
func (s *stk) cmd(c []byte, n int) ([]byte, error) {
	if _, err := s.port.Write(c); err != nil {
		return nil, err
	}
	first, err := s.read(s.wait)
	if err != nil {
		return nil, err
	}
	if first != stkInSync {
		return nil, fmt.Errorf("out of step (it said %#x)", first)
	}
	out := make([]byte, n)
	for i := range out {
		if out[i], err = s.read(s.wait); err != nil {
			return nil, err
		}
	}
	last, err := s.read(s.wait)
	if err != nil {
		return nil, err
	}
	if last != stkOK {
		return nil, fmt.Errorf("it didn't say OK (it said %#x)", last)
	}
	return out, nil
}

// again does one step (go to a page, then write or read it). If an answer goes missing or comes out of step (as
// over a virtual machine's USB), it gets back in step with the bootloader, quickly, before the bootloader gives up
// (a second after the last byte it heard), and does the step again: a few times, then it gives up.
func (s *stk) again(step func() error) error {
	err := step()
	for try := 0; err != nil && try < 4; try++ {
		if !s.resync() {
			return err
		}
		err = step()
	}
	return err
}

// resync gets back in step with the bootloader: it throws away what came late, then asks it to say it's there.
func (s *stk) resync() bool {
	for try := 0; try < 3; try++ {
		s.drain()
		if _, err := s.port.Write([]byte{cmdSync, crcEOP}); err != nil {
			return false
		}
		c, err := s.read(250 * time.Millisecond)
		if err != nil || c != stkInSync {
			continue
		}
		if c, err := s.read(250 * time.Millisecond); err == nil && c == stkOK {
			s.pause(30 * time.Millisecond)
			s.drain() // (a late answer may still have been on its way)
			return true
		}
	}
	return false
}

func (s *stk) loadAddress(byteAddr int) error {
	w := byteAddr / 2 // the bootloader counts flash in 2-byte words
	_, err := s.cmd([]byte{cmdLoadAddr, byte(w), byte(w >> 8), crcEOP}, 0)
	if err != nil {
		return fmt.Errorf("going to %#x: %w", byteAddr, err)
	}
	return nil
}

// restart restarts the board (as avrdude does) and gets in step with its bootloader. Some boards are slow to let go
// of the old program, so it tries a few times.
func (s *stk) restart(ctx context.Context) error {
	for attempt := 0; attempt < 3; attempt++ {
		if err := ctx.Err(); err != nil {
			return err
		}
		s.port.SetDTR(false)
		s.pause(250 * time.Millisecond)
		s.port.SetDTR(true)
		s.pause(50 * time.Millisecond)
		s.drain()
		for try := 0; try < 10; try++ {
			if _, err := s.port.Write([]byte{cmdSync, crcEOP}); err != nil {
				return err
			}
			c, err := s.read(200 * time.Millisecond)
			if err != nil || c != stkInSync {
				continue
			}
			if c, err := s.read(200 * time.Millisecond); err == nil && c == stkOK {
				s.pause(50 * time.Millisecond)
				s.drain() // (it may have answered an earlier try too)
				return nil
			}
		}
	}
	return ErrNoBootloader
}

// Flash puts a ready-made program on the Uno on this serial port. It tries the Uno's bootloader speed (115200
// baud), then an older bootloader's (57600). The port must be free: Pause the bin first.
func Flash(ctx context.Context, path string, program []byte, step func(done, total int)) error {
	return flashWith(ctx, OpenBoot, path, program, step)
}

func flashWith(ctx context.Context, open func(string, int) (BootPort, error), path string, program []byte, step func(done, total int)) error {
	var err error
	for _, baud := range []int{115200, 57600} {
		var p BootPort
		if p, err = open(path, baud); err != nil {
			return err
		}
		err = UploadHex(ctx, p, program, Uno, step)
		p.Close()
		if !errors.Is(err, ErrNoBootloader) {
			return err
		}
	}
	return err
}
