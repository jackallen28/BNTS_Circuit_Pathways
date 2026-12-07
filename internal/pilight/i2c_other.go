//go:build !linux

package pilight

import "errors"

// Only a Raspberry Pi (Linux) has the I2C bus: elsewhere the Light Monitor showcase uses its pretend hardware (-dev).
func openI2C(bus string, addr uint16) (Chip, error) {
	return nil, errors.New("the Light Monitor showcase needs a Raspberry Pi (Linux) for its screen and light sensor")
}
