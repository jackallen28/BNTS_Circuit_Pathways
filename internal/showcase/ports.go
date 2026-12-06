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
