//go:build !linux && !windows

package showcase

import "errors"

// OpenSerial is for Linux (the Raspberry Pi) and Windows. Elsewhere, try the screens with the pretend bin (-bin fake).
func OpenSerial(path string) (Port, error) {
	return nil, errors.New("the bin link needs Linux or Windows; use -bin fake to try the screens")
}

// OpenBoot is for Linux and Windows too.
func OpenBoot(path string, baud int) (BootPort, error) {
	return nil, errors.New("putting a program on the board needs Linux or Windows")
}

func findPorts() []string { return nil }

func usbDevices() []USBDevice { return nil }
