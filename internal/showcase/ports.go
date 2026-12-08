package showcase

import (
	"sort"
	"strconv"
	"strings"
)

// A Windows COM port, from the registry (HKLM\HARDWARE\DEVICEMAP\SERIALCOMM): its device name (such as
// \Device\USBSER000) and its port name (COM3).
type comPort struct{ device, name string }

// rankCOMPorts puts the likeliest Arduino ports first and leaves out ports that can't be one: an Arduino Uno is
// usbser (Windows' own driver); clones use CH340 (wch), FTDI (VCP) or CP210x (Silabser) chips. Bluetooth ports are
// left out: opening one can hang while Windows looks for the device.
func rankCOMPorts(ports []comPort) []string {
	rank := func(device string) int {
		d := strings.ToLower(device)
		switch {
		case strings.Contains(d, "bth") || strings.Contains(d, "bluetooth"):
			return -1
		case strings.Contains(d, "usbser"):
			return 0
		case strings.Contains(d, "ch34") || strings.Contains(d, "wch") || strings.Contains(d, "vcp") ||
			strings.Contains(d, "silab") || strings.Contains(d, "usb"):
			return 1
		}
		return 2
	}
	num := func(name string) int {
		n, _ := strconv.Atoi(strings.TrimPrefix(strings.ToUpper(name), "COM"))
		return n
	}
	var keep []comPort
	for _, p := range ports {
		if rank(p.device) >= 0 && strings.HasPrefix(strings.ToUpper(p.name), "COM") {
			keep = append(keep, p)
		}
	}
	sort.SliceStable(keep, func(i, j int) bool {
		if ri, rj := rank(keep[i].device), rank(keep[j].device); ri != rj {
			return ri < rj
		}
		return num(keep[i].name) < num(keep[j].name)
	})
	out := make([]string, 0, len(keep))
	for _, p := range keep {
		out = append(out, strings.ToUpper(p.name))
	}
	return out
}

// USBDevice is a USB serial device the computer can see: an Arduino, or a clone's USB chip (CH340, FTDI or CP210x).
// Windows only (elsewhere, USBDevices is empty). It shows the teacher which port is which, and spots a board plugged
// in without its driver (a CH340 clone on a new laptop, often): it then has no COM port at all.
type USBDevice struct {
	Name     string `json:"name"`           // what Windows calls it ("USB-SERIAL CH340 (COM5)")
	Port     string `json:"port,omitempty"` // "COM5"; "" when it has none
	Chip     string `json:"chip"`           // arduino, ch340, ftdi, cp210x or seeed
	NoDriver bool   `json:"no_driver,omitempty"`
}

// USBDevices lists the USB serial devices plugged in now (Windows).
func USBDevices() []USBDevice { return usbDevices() }

// usbChips: the USB vendor IDs of the boards (and USB chips) a bin's Arduino could be.
var usbChips = map[string]string{"2341": "arduino", "2A03": "arduino", "1A86": "ch340", "0403": "ftdi", "10C4": "cp210x", "2886": "seeed"}

// chipOf reads a device's hardware IDs ("USB\VID_1A86&PID_7523&REV_0264", ...): which chip it is, or "".
func chipOf(hardwareIDs []string) string {
	for _, id := range hardwareIDs {
		up := strings.ToUpper(id)
		if i := strings.Index(up, "VID_"); i >= 0 && len(up) >= i+8 {
			if chip, ok := usbChips[up[i+4:i+8]]; ok {
				return chip
			}
		}
	}
	return ""
}

// portIn finds "COM5" in a name such as "USB-SERIAL CH340 (COM5)".
func portIn(name string) string {
	i := strings.LastIndex(strings.ToUpper(name), "(COM")
	if i < 0 {
		return ""
	}
	j := strings.Index(name[i:], ")")
	if j < 0 {
		return ""
	}
	p := strings.ToUpper(name[i+1 : i+j])
	if _, err := strconv.Atoi(p[3:]); err != nil {
		return ""
	}
	return p
}

// mergePorts puts the ports of the boards it can see first, then the rest (and adds a board's port the registry's
// list missed).
func mergePorts(ranked []string, devices []USBDevice) []string {
	out := []string{}
	seen := map[string]bool{}
	for _, d := range devices {
		if d.Port != "" && !seen[d.Port] {
			seen[d.Port] = true
			out = append(out, d.Port)
		}
	}
	for _, p := range ranked {
		if !seen[p] {
			seen[p] = true
			out = append(out, p)
		}
	}
	return out
}
