//go:build linux

package pilight

import (
	"fmt"
	"os"
	"syscall"
	"unsafe"
)

// The Pi's I2C bus, through the kernel's /dev/i2c-N files (the program's user needs the i2c group, and I2C turned
// on: docs/pilight.md).
const (
	i2cSlave = 0x0703 // I2C_SLAVE: the next reads and writes go to this address
	i2cSMBus = 0x0720 // I2C_SMBUS: one SMBus transfer

	smbusRead     = 1
	smbusWordData = 3
)

type i2cFile struct{ f *os.File }

// i2cSMBusData is the kernel's struct i2c_smbus_ioctl_data.
type i2cSMBusData struct {
	readWrite uint8
	command   uint8
	size      uint32
	data      unsafe.Pointer
}

func openI2C(bus string, addr uint16) (Chip, error) {
	f, err := os.OpenFile(bus, os.O_RDWR, 0)
	if err != nil {
		return nil, err
	}
	if _, _, e := syscall.Syscall(syscall.SYS_IOCTL, f.Fd(), i2cSlave, uintptr(addr)); e != 0 {
		f.Close()
		return nil, fmt.Errorf("choosing address 0x%02x: %w", addr, e)
	}
	return &i2cFile{f}, nil
}

func (c *i2cFile) Write(b []byte) error {
	n, err := c.f.Write(b)
	if err == nil && n != len(b) {
		err = fmt.Errorf("only %d of %d bytes went", n, len(b))
	}
	return err
}

func (c *i2cFile) ReadWord(reg byte) (uint16, error) {
	var word [34]byte // the kernel's union i2c_smbus_data (a block is up to 34 bytes)
	args := i2cSMBusData{readWrite: smbusRead, command: reg, size: smbusWordData, data: unsafe.Pointer(&word[0])}
	if _, _, e := syscall.Syscall(syscall.SYS_IOCTL, c.f.Fd(), i2cSMBus, uintptr(unsafe.Pointer(&args))); e != 0 {
		return 0, e
	}
	return uint16(word[0]) | uint16(word[1])<<8, nil
}

func (c *i2cFile) Close() error { return c.f.Close() }
