//go:build linux

package showcase

import (
	"errors"
	"os"
	"path/filepath"
	"sort"
	"syscall"
	"unsafe"
)

// findPorts: the Arduino's name first, then every USB serial port.
func findPorts() []string {
	var out []string
	seen := map[string]bool{}
	for _, pat := range []string{"/dev/serial/by-id/*rduino*", "/dev/ttyACM*", "/dev/ttyUSB*"} {
		m, _ := filepath.Glob(pat)
		sort.Strings(m)
		for _, x := range m {
			if !seen[x] {
				seen[x] = true
				out = append(out, x)
			}
		}
	}
	return out
}

// OpenSerial opens a USB serial port at 115200 baud, 8 data bits, no parity, one stop bit, raw (no echo, no line
// editing), as the showcase program on the Arduino expects. Opening it restarts an Arduino Uno: the program then
// takes a moment to say READY.
func OpenSerial(path string) (Port, error) {
	t, err := openTTY(path, syscall.B115200)
	if err != nil {
		return nil, err // (not a Port holding nothing)
	}
	return t, nil
}

// OpenBoot opens the port for putting a program on the board (UploadHex): 115200 baud is an Uno's bootloader;
// 57600 is an older one.
func OpenBoot(path string, baud int) (BootPort, error) {
	speed := uint32(syscall.B115200)
	if baud == 57600 {
		speed = syscall.B57600
	} else if baud != 115200 {
		return nil, errors.New("unsupported speed")
	}
	t, err := openTTY(path, speed)
	if err != nil {
		return nil, err
	}
	return t, nil
}

// tty is an open serial port that can set its DTR line.
type tty struct{ *os.File }

func (t tty) SetDTR(on bool) error {
	req := uintptr(syscall.TIOCMBIC)
	if on {
		req = syscall.TIOCMBIS
	}
	bits := uint32(syscall.TIOCM_DTR | syscall.TIOCM_RTS)
	if _, _, e := syscall.Syscall(syscall.SYS_IOCTL, t.Fd(), req, uintptr(unsafe.Pointer(&bits))); e != 0 {
		return e
	}
	return nil
}

func openTTY(path string, speed uint32) (tty, error) {
	f, err := os.OpenFile(path, os.O_RDWR|syscall.O_NOCTTY, 0)
	if err != nil {
		return tty{}, err
	}
	var t syscall.Termios
	if err := ioctl(f.Fd(), syscall.TCGETS, &t); err != nil {
		f.Close()
		return tty{}, err
	}
	t.Iflag &^= syscall.IGNBRK | syscall.BRKINT | syscall.PARMRK | syscall.ISTRIP | syscall.INLCR | syscall.IGNCR | syscall.ICRNL | syscall.IXON | syscall.IXOFF
	t.Oflag &^= syscall.OPOST
	t.Lflag &^= syscall.ECHO | syscall.ECHONL | syscall.ICANON | syscall.ISIG | syscall.IEXTEN
	t.Cflag &^= syscall.CSIZE | syscall.PARENB | syscall.CSTOPB | cbaud
	t.Cflag |= syscall.CS8 | syscall.CREAD | syscall.CLOCAL | speed
	t.Ispeed, t.Ospeed = speed, speed
	t.Cc[syscall.VMIN], t.Cc[syscall.VTIME] = 1, 0
	if err := ioctl(f.Fd(), syscall.TCSETS, &t); err != nil {
		f.Close()
		return tty{}, err
	}
	return tty{f}, nil
}

// cbaud is the termios mask of the speed bits (the same on every Linux the Pi runs).
const cbaud = 0o10017

func ioctl(fd uintptr, req uint, t *syscall.Termios) error {
	if _, _, e := syscall.Syscall(syscall.SYS_IOCTL, fd, uintptr(req), uintptr(unsafe.Pointer(t))); e != 0 {
		return e
	}
	return nil
}

func usbDevices() []USBDevice { return nil }
