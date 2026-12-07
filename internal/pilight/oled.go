package pilight

import (
	"bytes"
	"errors"
	"fmt"
)

// The Grove OLED screens. Both chips take the same simple "page" writes: set a page (a row of 8 dots) and a
// column, then send that page's bytes. The set-up commands are the ones the luma.oled library (MIT) sends the same
// chips: sh1107 for a 128 x 128 screen, ssd1306 for 128 x 64.
//
// NOT tried on the real screens yet (docs/pilight.md): the chip on the kit's screen is to be confirmed.
var initCommands = map[string][]byte{
	// SH1107, 128 x 128: off, page mode, normal, 128 rows, resume, no offset, clock, pre-charge, pins, vcom, contrast, on
	"sh1107": {0xAE, 0x20, 0xA6, 0xA8, 0x7F, 0xA4, 0xD3, 0x00, 0xD5, 0x80, 0xD9, 0x22, 0xDA, 0x12, 0xDB, 0x35, 0x81, 0x7F, 0xAF},
	// SSD1306 or SSD1315, 128 x 64: off, clock, 64 rows, no offset, start line, charge pump on, page mode, flip, pins,
	// pre-charge, vcom, resume, normal, contrast, on
	"ssd1306": {0xAE, 0xD5, 0x80, 0xA8, 0x3F, 0xD3, 0x00, 0x40, 0x8D, 0x14, 0x20, 0x02, 0xA1, 0xC8, 0xDA, 0x12, 0xD9, 0xF1, 0xDB, 0x40, 0xA4, 0xA6, 0x81, 0xCF, 0xAF},
}

// OLED is a Grove OLED screen on the I2C bus.
type OLED struct {
	g    Geometry
	chip Chip
	lim  guard
	last [][]byte // the pages the screen has now (nil: unknown)
}

// OpenOLED opens the screen and sets it up. It fails if the screen doesn't answer.
func OpenOLED(open OpenChip, g Geometry, addr uint16) (*OLED, error) {
	cmds, ok := initCommands[g.Chip]
	if !ok {
		return nil, fmt.Errorf("the OLED chip should be one of sh1107 or ssd1306 (it is %q)", g.Chip)
	}
	chip, err := open(addr)
	if err != nil {
		return nil, err
	}
	o := &OLED{g: g, chip: chip}
	if err := o.send(append([]byte{0x00}, cmds...)); err != nil {
		chip.Close()
		return nil, err
	}
	return o, nil
}

func (o *OLED) send(b []byte) error {
	return o.lim.do(callLimit, func() error { return o.chip.Write(b) })
}

// Show sends the pages that are different from what is on the screen now.
func (o *OLED) Show(f *Frame) error {
	if f.W != o.g.W || f.H != o.g.H {
		return errors.New("the picture isn't the screen's size")
	}
	if o.last == nil {
		o.last = make([][]byte, f.Pages())
	}
	for p := 0; p < f.Pages(); p++ {
		page := f.Page(p)
		if bytes.Equal(o.last[p], page) {
			continue
		}
		// the page (0xB0+page), then the column to start at (0x00, 0x10: column 0); then the page's dots
		if err := o.send([]byte{0x00, 0xB0 | byte(p), 0x00, 0x10}); err != nil {
			o.last = nil
			return err
		}
		if err := o.send(append([]byte{0x40}, page...)); err != nil {
			o.last = nil // (it is no longer known what is on the screen)
			return err
		}
		o.last[p] = append([]byte(nil), page...)
	}
	return nil
}

func (o *OLED) Close() {
	o.send([]byte{0x00, 0xAE}) // off
	o.chip.Close()
}

// ADC is the Grove Base Hat's analog chip. It reads the way Seeed's grove.py does: register 0x10 plus the channel is
// the reading as a number from 0 to 1000 (the "ratio"), two bytes, low byte first.
//
// NOT tried on a real Base Hat yet (docs/pilight.md).
type ADC struct {
	chip    Chip
	channel byte
	lim     guard
	Addr    uint16
}

// OpenADC finds the Base Hat (trying each address in turn) and checks it answers.
func OpenADC(open OpenChip, addrs []uint16, channel int) (*ADC, error) {
	if channel < 0 || channel > 7 {
		return nil, fmt.Errorf("the Base Hat's analog channels are 0 to 7 (ports A0, A2, A4, A6)")
	}
	var first error
	for _, addr := range addrs {
		chip, err := open(addr)
		if err != nil {
			if first == nil {
				first = err
			}
			continue
		}
		a := &ADC{chip: chip, channel: byte(channel), Addr: addr}
		if _, err := a.Read(); err != nil {
			chip.Close()
			if first == nil {
				first = err
			}
			continue
		}
		return a, nil
	}
	if first == nil {
		first = errors.New("no Base Hat address to try")
	}
	return nil, first
}

// Read is how bright it is: 0 (dark) to 999 (bright).
func (a *ADC) Read() (int, error) {
	var w uint16
	err := a.lim.do(callLimit, func() (err error) {
		w, err = a.chip.ReadWord(0x10 + a.channel)
		return err
	})
	if err != nil {
		return 0, err
	}
	return clamp(int(w), 0, 999), nil
}

func (a *ADC) Close() { a.chip.Close() }
