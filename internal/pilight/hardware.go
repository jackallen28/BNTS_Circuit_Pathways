package pilight

import (
	"errors"
	"fmt"
	"io/fs"
	"sync/atomic"
	"time"
)

// Chip is one device on the Pi's I2C bus (the Grove Base Hat's analog chip, or the OLED screen).
type Chip interface {
	// Write sends bytes to the device.
	Write(b []byte) error
	// ReadWord reads a 16-bit register (SMBus "read word data", the way Seeed's grove.py reads the Hat).
	ReadWord(reg byte) (uint16, error)
	Close() error
}

// OpenChip opens the device at an I2C address.
type OpenChip func(addr uint16) (Chip, error)

// Sensor is the light sensor: it reads 0 (dark) to 999 (bright).
type Sensor interface {
	Read() (int, error)
	Close()
}

// Display is the OLED screen.
type Display interface {
	// Show puts a picture on the screen (only what changed is sent).
	Show(f *Frame) error
	Close()
}

// Hardware opens the sensor and the screen. It is tried again every few seconds while either is missing.
type Hardware interface {
	OpenSensor() (Sensor, error)
	OpenDisplay(g Geometry) (Display, error)
}

// I2C is the real hardware: the Grove Base Hat's analog chip (the light sensor) and the Grove OLED, on the Pi's I2C bus.
type I2C struct {
	// Open opens the device at an address on the bus (default: /dev/i2c-1).
	Open OpenChip
	// ADCAddrs are the addresses to try for the Base Hat (0x04 on the STM32 hats, 0x08 on the MM32 ones).
	ADCAddrs []uint16
	// OLEDAddr is the screen's address (0x3C; some boards 0x3D).
	OLEDAddr uint16
	// Channel is the Hat's analog channel the light sensor is on: port A0 is channel 0, A2 is 2, A4 is 4, A6 is 6.
	Channel int
}

// DefaultADCAddrs are the Base Hat's two possible addresses.
var DefaultADCAddrs = []uint16{0x04, 0x08}

// NewI2C is the real hardware on the bus with this path (the Pi's is /dev/i2c-1).
func NewI2C(bus string, channel int, oledAddr uint16) *I2C {
	return &I2C{
		Open:     func(addr uint16) (Chip, error) { return openI2C(bus, addr) },
		ADCAddrs: DefaultADCAddrs, OLEDAddr: oledAddr, Channel: channel,
	}
}

func (h *I2C) OpenSensor() (Sensor, error) {
	return OpenADC(h.Open, h.ADCAddrs, h.Channel)
}

func (h *I2C) OpenDisplay(g Geometry) (Display, error) {
	return OpenOLED(h.Open, g, h.OLEDAddr)
}

// ErrTimeout is what an I2C call that takes too long ends with. (A loose cable can leave the bus waiting: the
// Arduino version of the showcase froze this way, so every call here has a time limit.)
var ErrTimeout = errors.New("the I2C device didn't answer in time")

// guard runs I2C calls with a time limit. A call that never comes back is left to finish by itself (the kernel ends
// it in the end) and nothing else is sent to that device until it has.
type guard struct{ busy atomic.Bool }

func (g *guard) do(limit time.Duration, fn func() error) error {
	if !g.busy.CompareAndSwap(false, true) {
		return ErrTimeout
	}
	done := make(chan error, 1)
	go func() {
		err := fn()
		g.busy.Store(false)
		done <- err
	}()
	select {
	case err := <-done:
		return err
	case <-time.After(limit):
		return ErrTimeout
	}
}

// callLimit is how long one read or write may take.
const callLimit = 500 * time.Millisecond

// Why says, in plain words, what an error from the I2C bus probably means.
func Why(err error) string {
	switch {
	case err == nil:
		return ""
	case errors.Is(err, fs.ErrNotExist):
		return "I2C is switched off on this Pi. Turn it on with:  sudo raspi-config nonint do_i2c 0  and restart the Pi."
	case errors.Is(err, fs.ErrPermission):
		return "This program isn't allowed to use the I2C bus. Put its user in the i2c group:  sudo usermod -aG i2c circuitpathways  and restart it."
	case errors.Is(err, ErrTimeout):
		return "It didn't answer. Check its Grove cable is pushed in."
	}
	return fmt.Sprintf("It didn't answer (%v). Check its Grove cable is pushed in.", err)
}
