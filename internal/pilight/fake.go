package pilight

import (
	"errors"
	"sync"
)

// fakeHW is pretend hardware: a light sensor whose reading is set by hand and a screen that only remembers what it was
// shown. It stands in when there is no Pi (-dev) and for the tests. A person at the real kit covers the sensor; here
// "LIGHT 100" is the same thing (POST /api/pilight/pretend).
type fakeHW struct {
	mu        sync.Mutex
	light     int
	hasSensor bool
	hasScreen bool
	frame     *Frame
	shows     int
}

func newFakeHW() *fakeHW { return &fakeHW{light: 600, hasSensor: true, hasScreen: true} }

func (f *fakeHW) setLight(n int) {
	f.mu.Lock()
	f.light = n
	f.mu.Unlock()
}
func (f *fakeHW) setSensor(on bool) { f.mu.Lock(); f.hasSensor = on; f.mu.Unlock() }
func (f *fakeHW) setScreen(on bool) { f.mu.Lock(); f.hasScreen = on; f.mu.Unlock() }

// Shown is the last picture the pretend screen was given (nil if none yet).
func (d *Device) Shown() *Frame {
	if d.fake == nil {
		return nil
	}
	d.fake.mu.Lock()
	defer d.fake.mu.Unlock()
	return d.fake.frame
}

var errUnplugged = errors.New("nothing answers at that address")

func (f *fakeHW) OpenSensor() (Sensor, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if !f.hasSensor {
		return nil, errUnplugged
	}
	return &fakeSensor{f}, nil
}

func (f *fakeHW) OpenDisplay(g Geometry) (Display, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if !f.hasScreen {
		return nil, errUnplugged
	}
	return &fakeDisplay{f}, nil
}

type fakeSensor struct{ f *fakeHW }

func (s *fakeSensor) Read() (int, error) {
	s.f.mu.Lock()
	defer s.f.mu.Unlock()
	if !s.f.hasSensor {
		return 0, errUnplugged
	}
	return s.f.light, nil
}
func (s *fakeSensor) Close() {}

type fakeDisplay struct{ f *fakeHW }

func (d *fakeDisplay) Show(fr *Frame) error {
	d.f.mu.Lock()
	defer d.f.mu.Unlock()
	if !d.f.hasScreen {
		return errUnplugged
	}
	d.f.frame = &Frame{W: fr.W, H: fr.H, Pix: append([]byte(nil), fr.Pix...)}
	d.f.shows++
	return nil
}
func (d *fakeDisplay) Close() {}
