//go:build !linux

package showcase

import "errors"

// OpenSerial is only for Linux (the Raspberry Pi). Elsewhere, try the screens with the pretend bin (-bin fake).
func OpenSerial(path string) (Port, error) {
	return nil, errors.New("the bin link needs Linux (a Raspberry Pi); use -bin fake to try the screens")
}
