// Package pilight is the Light Monitor showcase's own hardware: a Raspberry Pi with a Grove Base Hat, a Grove light
// sensor (analog, port A0) and a Grove OLED screen (I2C). There is no Arduino and no serial port: this program reads
// the sensor and draws on the screen itself, over the Pi's I2C bus (/dev/i2c-1), and tells the showcase page what it
// sees (server-sent events), as internal/showcase does for the Smart Bin.
//
// It never runs anything a visitor types. The page checks what they type against the answers it expects, and then
// asks this program to run its own, built-in "program": hello (write a message), light (ON or OFF) or levels (DARK,
// DIM or BRIGHT). Nothing here is kept about anyone: a message is shown and then gone.
//
// I2C can hang when a cable is loose, so every call has a time limit, the program says it is ready before it touches the
// screen, a missing screen or sensor is reported (and tried again every few seconds) instead of waited for, and nothing
// else on the Pi uses this bus while the showcase runs.
package pilight

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Modes the showcase can be in. "demo" is what it does by itself (the levels, inviting people to cover the sensor).
var Modes = []string{"demo", "hello", "light", "levels"}

const (
	helloStep = 140 * time.Millisecond // one letter of the message
	// A visitor who walks away leaves a test running: after this it goes back to its demo by itself.
	modeLimit = 10 * time.Minute
	smoothing = 5 // the light is the average of this many readings (10 a second), so the number doesn't jitter
)

// Event is one thing the page hears: a line (like the bin's: MODE, LIGHT, OLED...), a change of status, or a change on
// the screen.
type Event struct {
	Type   string  `json:"type"` // "line", "status" or "screen"
	Line   string  `json:"line,omitempty"`
	Screen *Screen `json:"screen,omitempty"`
	At     int64   `json:"at"` // milliseconds since 1970
}

// Status is how the screen and the sensor are.
type Status struct {
	Screen        bool   `json:"screen"` // the OLED answers
	Sensor        bool   `json:"sensor"` // the light sensor answers
	Ready         bool   `json:"ready"`  // both do
	ScreenProblem string `json:"screen_problem,omitempty"`
	SensorProblem string `json:"sensor_problem,omitempty"`
	Problem       string `json:"problem,omitempty"` // what to do, in plain words ("" when it is ready)
	Chip          string `json:"chip"`
	Width         int    `json:"width"`
	Height        int    `json:"height"`
	Mode          string `json:"mode"`
	Light         int    `json:"light"`     // 0 to 999 (-1: no reading)
	Threshold     int    `json:"threshold"` // where ON starts, in the light test
	Fake          bool   `json:"fake,omitempty"`
	Shown         Screen `json:"shown"` // what the screen is showing now
}

// Options for New.
type Options struct {
	Hardware Hardware // nil: the real I2C bus (/dev/i2c-1), unless Fake
	Chip     string   // the OLED's chip: sh1107 (default) or ssd1306
	Port     int      // the analog channel of the light sensor: 0 for port A0 (default)
	Fake     bool     // pretend hardware, for -dev and the tests
	Log      *slog.Logger
	Tick     time.Duration // how often it looks (default 100 ms)
	Retry    time.Duration // how often it looks again for a missing screen or sensor (default 3 s)
	Dark     int           // where DARK ends (default DefaultDark)
	Bright   int           // where BRIGHT starts (default DefaultBright)
	Bus      string        // the I2C bus (default /dev/i2c-1)
	OLEDAddr uint16        // the screen's address (default 0x3C)
}

// Device is the showcase's hardware, and the page's link to it.
type Device struct {
	log          *slog.Logger
	hw           Hardware
	geo          Geometry
	tick, retry  time.Duration
	dark, bright int

	mu          sync.Mutex
	status      Status
	subs        map[chan Event]struct{}
	fake        *fakeHW
	mode        string
	text        string // hello: the message
	threshold   int
	modeSince   time.Time
	announced   bool // hello: the "OLED <message>" line has been said
	wake        chan struct{}
	lastPublish struct {
		at      time.Time // the last LIGHT line
		light   int
		scr     string    // the last screen the page was told about
		scrAt   time.Time // and when
		showKey string    // what was last put on the real screen
		showAt  time.Time
	}
	reset bool // the mode changed: the ON/OFF and DARK/DIM/BRIGHT start again from the level
	on    bool
	hadOn bool
	band  int

	// only the loop touches these
	sensor            Sensor
	display           Display
	lastTry           time.Time
	ring              []int
	sensorBad, scrBad int // readings or writes that failed one after another
}

// New makes the device. Call Run to start it.
func New(o Options) (*Device, error) {
	chip := o.Chip
	if chip == "" {
		chip = DefaultChip
	}
	geo, ok := Chips[chip]
	if !ok {
		return nil, fmt.Errorf("the OLED chip %q isn't one I know: use sh1107 (the 1.12\" screen) or ssd1306 (the 0.96\" one)", chip)
	}
	d := &Device{log: o.Log, hw: o.Hardware, geo: geo, tick: o.Tick, retry: o.Retry, dark: o.Dark, bright: o.Bright,
		subs: map[chan Event]struct{}{}, mode: "demo", threshold: DefaultThreshold, wake: make(chan struct{}, 1), band: -1, modeSince: time.Now()}
	if d.log == nil {
		d.log = slog.Default()
	}
	if d.tick == 0 {
		d.tick = 100 * time.Millisecond
	}
	if d.retry == 0 {
		d.retry = 3 * time.Second
	}
	if d.dark == 0 {
		d.dark = DefaultDark
	}
	if d.bright == 0 {
		d.bright = DefaultBright
	}
	if d.dark >= d.bright {
		return nil, errors.New("where DARK ends has to be less than where BRIGHT starts")
	}
	if o.Fake {
		d.fake = newFakeHW()
		d.hw = d.fake
	} else if d.hw == nil {
		bus := o.Bus
		if bus == "" {
			bus = "/dev/i2c-1"
		}
		addr := o.OLEDAddr
		if addr == 0 {
			addr = 0x3C
		}
		d.hw = NewI2C(bus, o.Port, addr)
	}
	d.status = Status{Chip: geo.Chip, Width: geo.W, Height: geo.H, Mode: "demo", Light: -1, Threshold: d.threshold, Fake: o.Fake,
		Problem: "Looking for the screen and the light sensor...", Shown: d.compose(-1, false, time.Now())}
	return d, nil
}

// Geometry is the screen's chip and size.
func (d *Device) Geometry() Geometry { return d.geo }

// Status is how it is now.
func (d *Device) Status() Status {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.status
}

// Subscribe gets every event from now on. Call the function it returns to stop.
func (d *Device) Subscribe() (<-chan Event, func()) {
	ch := make(chan Event, 64)
	d.mu.Lock()
	d.subs[ch] = struct{}{}
	d.mu.Unlock()
	return ch, func() {
		d.mu.Lock()
		if _, ok := d.subs[ch]; ok {
			delete(d.subs, ch)
			close(ch)
		}
		d.mu.Unlock()
	}
}

func (d *Device) publish(e Event) {
	if e.At == 0 {
		e.At = time.Now().UnixMilli()
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	for ch := range d.subs {
		select {
		case ch <- e:
		default: // a slow page misses a line rather than holding the loop up
		}
	}
}

func (d *Device) line(s string) { d.publish(Event{Type: "line", Line: s}) }

// SetMode chooses what the screen does. text is the message for "hello", threshold is where ON starts for "light"
// (1 to 998). Both are cleaned: whatever the page sends, only plain letters reach the screen.
func (d *Device) SetMode(mode, text string, threshold int) error {
	mode = strings.ToLower(strings.TrimSpace(mode))
	known := false
	for _, m := range Modes {
		known = known || m == mode
	}
	if !known {
		return errors.New("the mode should be demo, hello, light or levels")
	}
	if threshold < 1 || threshold > 998 {
		threshold = DefaultThreshold
	}
	d.mu.Lock()
	d.mode, d.modeSince, d.announced = mode, time.Now(), false
	d.text = CleanHello(text)
	d.threshold = threshold
	d.status.Mode, d.status.Threshold = mode, threshold
	d.reset = true
	d.mu.Unlock()
	d.line("MODE " + strings.ToUpper(mode))
	d.publish(Event{Type: "status"})
	select {
	case d.wake <- struct{}{}:
	default:
	}
	return nil
}

// Pretend says a line as if the pretend hardware had: "LIGHT 800" (the sensor sees this much), "SENSOR OFF" or
// "SCREEN OFF" (unplugged), "SENSOR ON" or "SCREEN ON". It does nothing for the real hardware.
func (d *Device) Pretend(line string) bool {
	if d.fake == nil {
		return false
	}
	f := strings.Fields(line)
	if len(f) != 2 {
		return false
	}
	switch f[0] {
	case "LIGHT":
		n, err := strconv.Atoi(f[1])
		if err != nil || n < 0 || n > 999 {
			return false
		}
		d.fake.setLight(n)
	case "SENSOR":
		d.fake.setSensor(f[1] != "OFF")
	case "SCREEN":
		d.fake.setScreen(f[1] != "OFF")
	default:
		return false
	}
	return true
}

// IsFake reports whether this is the pretend hardware.
func (d *Device) IsFake() bool { return d.fake != nil }

// Run keeps it going until ctx ends. It says it is ready first and only then looks for the screen and the sensor.
func (d *Device) Run(ctx context.Context) {
	d.line("READY PILIGHT-SHOWCASE")
	t := time.NewTicker(d.tick)
	defer t.Stop()
	defer d.closeAll()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		case <-d.wake:
		}
		if ctx.Err() != nil { // (select picks any ready case: a step that took long shouldn't be followed by another)
			return
		}
		d.step(time.Now())
	}
}

func (d *Device) closeAll() {
	if d.display != nil {
		d.display.Close()
		d.display = nil
	}
	if d.sensor != nil {
		d.sensor.Close()
		d.sensor = nil
	}
}

// step is one look: find what is missing, read the light, work out the screen, and show it.
func (d *Device) step(now time.Time) {
	d.mu.Lock()
	if d.mode != "demo" && now.Sub(d.modeSince) > modeLimit {
		d.mode, d.status.Mode, d.modeSince = "demo", "demo", now
		d.mu.Unlock()
		d.line("MODE DEMO")
		d.publish(Event{Type: "status"})
	} else {
		d.mu.Unlock()
	}
	if (d.sensor == nil || d.display == nil) && now.Sub(d.lastTry) >= d.retry {
		d.lastTry = now
		d.open()
	}
	level, haveLight := -1, false
	if d.sensor != nil {
		if v, err := d.sensor.Read(); err != nil {
			if d.sensorBad++; d.sensorBad >= 3 {
				d.lose("sensor", err)
			}
		} else {
			d.sensorBad = 0
			d.ring = append(d.ring, v)
			if len(d.ring) > smoothing {
				d.ring = d.ring[len(d.ring)-smoothing:]
			}
			sum := 0
			for _, r := range d.ring {
				sum += r
			}
			level, haveLight = sum/len(d.ring), true
		}
	}
	d.mu.Lock()
	d.status.Light = level
	d.mu.Unlock()
	d.publishLight(level, now)
	scr := d.compose(level, haveLight, now)
	d.publishScreen(scr, now)
	d.sayHello(now)
	if d.display != nil {
		key := fmt.Sprint(scr)
		d.mu.Lock()
		due := key != d.lastPublish.showKey && (d.mode == "hello" || now.Sub(d.lastPublish.showAt) >= 200*time.Millisecond)
		d.mu.Unlock()
		// a picture is sent when it changes, and no more than 5 times a second (except while a message is written)
		if due {
			if err := d.display.Show(Render(scr)); err != nil {
				if d.scrBad++; d.scrBad >= 3 {
					d.lose("screen", err)
				}
			} else {
				d.scrBad = 0
				d.mu.Lock()
				d.lastPublish.showKey, d.lastPublish.showAt = key, now
				d.mu.Unlock()
			}
		}
	}
}

// open tries to find whichever of the sensor and the screen is missing.
func (d *Device) open() {
	if d.sensor == nil {
		s, err := d.hw.OpenSensor()
		if err != nil {
			d.setPart("sensor", false, Why(err))
		} else {
			d.sensor, d.ring, d.sensorBad = s, nil, 0
			d.setPart("sensor", true, "")
		}
	}
	if d.display == nil {
		disp, err := d.hw.OpenDisplay(d.geo)
		if err != nil {
			d.setPart("screen", false, Why(err))
		} else {
			d.display, d.scrBad = disp, 0
			d.mu.Lock()
			d.lastPublish.showKey = "" // (a new screen has nothing on it yet)
			d.mu.Unlock()
			d.setPart("screen", true, "")
		}
	}
}

// lose drops a sensor or screen that stopped answering (it is looked for again in a few seconds).
func (d *Device) lose(which string, err error) {
	d.log.Warn("pilight: lost the "+which, "err", err)
	if which == "sensor" && d.sensor != nil {
		d.sensor.Close()
		d.sensor = nil
	}
	if which == "screen" && d.display != nil {
		d.display.Close()
		d.display = nil
	}
	d.setPart(which, false, Why(err))
}

func (d *Device) setPart(which string, ok bool, problem string) {
	d.mu.Lock()
	changed := false
	if which == "screen" {
		changed = d.status.Screen != ok || d.status.ScreenProblem != problem
		d.status.Screen, d.status.ScreenProblem = ok, problem
	} else {
		changed = d.status.Sensor != ok || d.status.SensorProblem != problem
		d.status.Sensor, d.status.SensorProblem = ok, problem
	}
	was := d.status.Ready
	d.status.Ready = d.status.Screen && d.status.Sensor
	switch {
	case d.status.Ready:
		d.status.Problem = ""
	case !d.status.Screen && !d.status.Sensor:
		d.status.Problem = "Neither the screen nor the light sensor answers. " + problem
	case !d.status.Screen:
		d.status.Problem = "The screen (OLED) doesn't answer. " + d.status.ScreenProblem
	default:
		d.status.Problem = "The light sensor doesn't answer. " + d.status.SensorProblem
	}
	d.mu.Unlock()
	if !changed && was == d.status.Ready {
		return
	}
	name := strings.ToUpper(strings.Replace(which, "screen", "OLED", 1))
	if ok {
		d.line(name + " OK")
	} else {
		d.line(name + " MISSING")
	}
	d.publish(Event{Type: "status"})
}

// compose is what the screen should show now.
func (d *Device) compose(level int, haveLight bool, now time.Time) Screen {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.reset {
		d.hadOn, d.band, d.reset = false, -1, false
	}
	if d.mode == "hello" {
		return HelloScreen(d.geo, d.text, int(now.Sub(d.modeSince)/helloStep))
	}
	if !haveLight {
		return NoticeScreen(d.geo, "No sensor", "Check port A0")
	}
	if d.mode == "light" {
		if d.hadOn {
			d.on = IsOn(d.on, level, d.threshold)
		} else {
			d.on, d.hadOn = level > d.threshold, true // (the first time there is nothing to keep, so no gap)
		}
		word := "OFF"
		if d.on {
			word = "ON"
		}
		return MeterScreen(d.geo, word, level, []int{d.threshold}, fmt.Sprintf("ON above %d", d.threshold))
	}
	d.band = Band(d.band, level, d.dark, d.bright)
	foot := "Cover the sensor!"
	if d.mode == "levels" {
		foot = "Dark Dim Bright"
	}
	return MeterScreen(d.geo, Bands[d.band], level, []int{d.dark, d.bright}, foot)
}

// publishLight tells the page the light, when it changes (by 2 or more) and no more than 5 times a second.
func (d *Device) publishLight(level int, now time.Time) {
	if level < 0 {
		return
	}
	d.mu.Lock()
	last := d.lastPublish
	d.mu.Unlock()
	diff := level - last.light
	if diff < 0 {
		diff = -diff
	}
	if (last.at.IsZero() || diff >= 2) && now.Sub(last.at) >= 200*time.Millisecond {
		d.mu.Lock()
		d.lastPublish.at, d.lastPublish.light = now, level
		d.mu.Unlock()
		d.line("LIGHT " + strconv.Itoa(level))
	}
}

// publishScreen tells the page what is on the screen, when it changes (no more than 5 times a second, except while
// a message is being written).
func (d *Device) publishScreen(s Screen, now time.Time) {
	key := fmt.Sprint(s)
	d.mu.Lock()
	if key == d.lastPublish.scr || (d.mode != "hello" && now.Sub(d.lastPublish.scrAt) < 200*time.Millisecond) {
		d.mu.Unlock()
		return
	}
	d.lastPublish.scr, d.lastPublish.scrAt = key, now
	d.status.Shown = s
	d.mu.Unlock()
	d.publish(Event{Type: "screen", Screen: &s})
}

// sayHello says "OLED <message>" once the message has all been written (as the bin's screen did).
func (d *Device) sayHello(now time.Time) {
	d.mu.Lock()
	if d.mode != "hello" || d.announced {
		d.mu.Unlock()
		return
	}
	text := d.text
	done := int(now.Sub(d.modeSince)/helloStep) >= HelloLetters(d.geo, text)
	if done {
		d.announced = true
	}
	d.mu.Unlock()
	if done {
		d.line("OLED " + text)
	}
}
