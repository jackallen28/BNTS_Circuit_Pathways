package pilight

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type fixtureScreen struct {
	Name   string `json:"name"`
	Chip   string `json:"chip"`
	Kind   string `json:"kind"`
	Text   string `json:"text,omitempty"`
	Shown  int    `json:"shown,omitempty"`
	Word   string `json:"word,omitempty"`
	Level  int    `json:"level,omitempty"`
	Marks  []int  `json:"marks,omitempty"`
	Foot   string `json:"foot,omitempty"`
	Title  string `json:"title,omitempty"`
	Detail string `json:"detail,omitempty"`
	Hash   string `json:"hash,omitempty"`
}

type fixtures struct {
	About   string          `json:"about"`
	Screens []fixtureScreen `json:"screens"`
	Wrap    []struct {
		Text  string   `json:"text"`
		Width int      `json:"width"`
		Lines []string `json:"lines"`
	} `json:"wrap"`
	Clean []struct{ In, Out string } `json:"clean"`
	On    []struct {
		Was              bool
		Level, Threshold int
		On               bool
	} `json:"on"`
	Band []struct {
		Was, Level, Dark, Bright, Band int
	} `json:"band"`
}

const fixturePath = "../../tests/fixtures/pilight-cases.json"

func loadFixtures(t *testing.T) (fixtures, []byte) {
	t.Helper()
	raw, err := os.ReadFile(fixturePath)
	if err != nil {
		t.Fatal(err)
	}
	var f fixtures
	if err := json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	return f, raw
}

func (c fixtureScreen) screen() Screen {
	g := Chips[c.Chip]
	switch c.Kind {
	case "hello":
		return HelloScreen(g, c.Text, c.Shown)
	case "meter":
		return MeterScreen(g, c.Word, c.Level, c.Marks, c.Foot)
	}
	return NoticeScreen(g, c.Title, c.Detail)
}

// The picture of the screen on the page (site/js/pilight/oled.js) must draw the very same dots: both read these cases
// (tests/js/pilight-oled.test.js is the other half).
func TestGolden(t *testing.T) {
	f, raw := loadFixtures(t)
	if os.Getenv("PILIGHT_WRITE_GOLDEN") != "" {
		var doc map[string]json.RawMessage
		json.Unmarshal(raw, &doc)
		for i := range f.Screens {
			f.Screens[i].Hash = Render(f.Screens[i].screen()).Hash()
		}
		doc["screens"], _ = json.Marshal(f.Screens)
		out, _ := json.MarshalIndent(doc, "", "  ")
		// keep the file readable: one case a line
		out = bytes.ReplaceAll(out, []byte("\r"), nil)
		if err := os.WriteFile(fixturePath, append(compact(out), '\n'), 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	for _, c := range f.Screens {
		if c.Hash == "" {
			t.Errorf("%s: no hash (run with PILIGHT_WRITE_GOLDEN=1)", c.Name)
			continue
		}
		if got := Render(c.screen()).Hash(); got != c.Hash {
			t.Errorf("%s: the dots are %s, the fixture says %s", c.Name, got, c.Hash)
		}
	}
}

// compact puts every case in the fixture on one line again (json.MarshalIndent spreads them out).
func compact(b []byte) []byte {
	var doc map[string]any
	json.Unmarshal(b, &doc)
	var out strings.Builder
	out.WriteString("{\n  \"about\": " + mustJSON(doc["about"]) + ",\n")
	keys := []string{"screens", "wrap", "clean", "on", "band"}
	for i, k := range keys {
		out.WriteString("  \"" + k + "\": [\n")
		list := doc[k].([]any)
		for j, item := range list {
			out.WriteString("    " + orderedJSON(k, item))
			if j < len(list)-1 {
				out.WriteString(",")
			}
			out.WriteString("\n")
		}
		out.WriteString("  ]")
		if i < len(keys)-1 {
			out.WriteString(",")
		}
		out.WriteString("\n")
	}
	out.WriteString("}")
	return []byte(out.String())
}

func mustJSON(v any) string { b, _ := json.Marshal(v); return string(b) }

// orderedJSON writes one case with its keys in a readable order.
func orderedJSON(kind string, item any) string {
	m := item.(map[string]any)
	order := map[string][]string{
		"screens": {"name", "chip", "kind", "text", "shown", "word", "level", "marks", "foot", "title", "detail", "hash"},
		"wrap":    {"text", "width", "lines"},
		"clean":   {"in", "out"},
		"on":      {"was", "level", "threshold", "on"},
		"band":    {"was", "level", "dark", "bright", "band"},
	}[kind]
	var parts []string
	for _, k := range order {
		if v, ok := m[k]; ok {
			parts = append(parts, mustJSON(k)+": "+mustJSON(v))
		}
	}
	return "{ " + strings.Join(parts, ", ") + " }"
}

func TestWrapCleanOnAndBand(t *testing.T) {
	f, _ := loadFixtures(t)
	for _, c := range f.Wrap {
		got := Wrap(c.Text, c.Width)
		if strings.Join(got, "|") != strings.Join(c.Lines, "|") {
			t.Errorf("Wrap(%q, %d) = %q, want %q", c.Text, c.Width, got, c.Lines)
		}
	}
	for _, c := range f.Clean {
		if got := CleanHello(c.In); got != c.Out {
			t.Errorf("CleanHello(%q) = %q, want %q", c.In, got, c.Out)
		}
	}
	for _, c := range f.On {
		if got := IsOn(c.Was, c.Level, c.Threshold); got != c.On {
			t.Errorf("IsOn(%v, %d, %d) = %v, want %v", c.Was, c.Level, c.Threshold, got, c.On)
		}
	}
	for _, c := range f.Band {
		if got := Band(c.Was, c.Level, c.Dark, c.Bright); got != c.Band {
			t.Errorf("Band(%d, %d) = %d, want %d", c.Was, c.Level, got, c.Band)
		}
	}
}

// Every word on every screen has to fit: size 2 is 12 dots a letter, so 10 across; size 1 is 21.
func TestEveryLineFitsTheScreen(t *testing.T) {
	f, _ := loadFixtures(t)
	for _, c := range f.Screens {
		s := c.screen()
		for _, l := range s.Lines {
			if w := l.X + 6*l.Size*len(l.Text); w > s.W {
				t.Errorf("%s: %q is %d dots wide on a %d dot screen", c.Name, l.Text, w, s.W)
			}
			if l.Y+8*l.Size > s.H {
				t.Errorf("%s: %q is off the bottom of the screen", c.Name, l.Text)
			}
		}
	}
	for _, g := range Chips {
		for _, w := range []string{"ON", "OFF", "DARK", "DIM", "BRIGHT"} {
			s := MeterScreen(g, w, 500, []int{250, 650}, "Cover the sensor!")
			for _, l := range s.Lines {
				if l.X < 0 || l.X+6*l.Size*len(l.Text) > g.W {
					t.Errorf("%s %s: %q doesn't fit", g.Chip, w, l.Text)
				}
			}
		}
	}
}

func TestRenderPacksDotsLikeTheChip(t *testing.T) {
	f := NewFrame(Chips["sh1107"])
	f.Set(0, 0)
	f.Set(5, 9)
	f.Set(127, 127)
	if f.Pix[0] != 0x01 || f.Pix[128+5] != 0x02 || f.Pix[15*128+127] != 0x80 {
		t.Errorf("page bytes are wrong: %x %x %x", f.Pix[0], f.Pix[128+5], f.Pix[15*128+127])
	}
	if f.Lit(200, 3) || f.Lit(-1, 0) {
		t.Error("dots off the screen can't be lit")
	}
	f.Text(0, 0, 1, "I") // the font's I has a bar down the middle (column 2)
	if !f.Lit(2, 3) {
		t.Error("the letter I wasn't drawn")
	}
}

// ---- the screen over a pretend I2C bus

type fakeChip struct {
	mu       sync.Mutex
	writes   [][]byte
	word     uint16
	readErr  error
	writeErr error
	hang     chan struct{} // a call waits here (a loose cable)
	closed   bool
}

func (c *fakeChip) Write(b []byte) error {
	if c.hang != nil {
		<-c.hang
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.writeErr != nil {
		return c.writeErr
	}
	c.writes = append(c.writes, append([]byte(nil), b...))
	return nil
}
func (c *fakeChip) ReadWord(reg byte) (uint16, error) {
	if c.hang != nil {
		<-c.hang
	}
	return c.word, c.readErr
}
func (c *fakeChip) Close() error { c.closed = true; return nil }

func TestOLEDSetUpAndOnlyChangedPages(t *testing.T) {
	chip := &fakeChip{}
	open := func(addr uint16) (Chip, error) {
		if addr != 0x3C {
			t.Errorf("the screen is at 0x3C, not 0x%02x", addr)
		}
		return chip, nil
	}
	g := Chips["sh1107"]
	o, err := OpenOLED(open, g, 0x3C)
	if err != nil {
		t.Fatal(err)
	}
	if got := chip.writes[0]; got[0] != 0x00 || got[1] != 0xAE || got[len(got)-1] != 0xAF {
		t.Errorf("the first write isn't the set-up (off ... on): % x", got)
	}
	f := NewFrame(g)
	f.Text(0, 0, 2, "Hi")
	chip.writes = nil
	if err := o.Show(f); err != nil {
		t.Fatal(err)
	}
	// the first picture goes out whole: a page address, then 1 + 128 bytes of dots, for each of the 16 pages
	if len(chip.writes) != 16*2 {
		t.Fatalf("the first picture took %d writes, want 32", len(chip.writes))
	}
	if w := chip.writes[1]; len(w) != 129 || w[0] != 0x40 {
		t.Errorf("a page of dots should be 0x40 and 128 bytes, it is %d long, starts %x", len(w), w[0])
	}
	if w := chip.writes[2]; w[1] != 0xB1 {
		t.Errorf("the second page should be 0xB1, it is %x", w[1])
	}
	chip.writes = nil
	o.Show(f)
	if len(chip.writes) != 0 {
		t.Errorf("the same picture again sent %d writes", len(chip.writes))
	}
	f.Set(3, 20) // only page 2 changes
	o.Show(f)
	if len(chip.writes) != 2 || chip.writes[0][1] != 0xB2 {
		t.Errorf("one changed page should send that page only: %v", chip.writes)
	}
	if _, err := OpenOLED(open, Geometry{Chip: "ssd1327", W: 96, H: 96}, 0x3C); err == nil {
		t.Error("a chip it can't drive should be refused")
	}
}

func TestADCFindsTheHatAtEitherAddress(t *testing.T) {
	tried := []uint16{}
	chip := &fakeChip{word: 731}
	open := func(addr uint16) (Chip, error) {
		tried = append(tried, addr)
		if addr == 0x04 {
			return nil, errors.New("nothing at 0x04")
		}
		return chip, nil
	}
	a, err := OpenADC(open, DefaultADCAddrs, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(tried) != 2 || a.Addr != 0x08 {
		t.Errorf("it should try 0x04 then 0x08: %v, found %#x", tried, a.Addr)
	}
	if v, _ := a.Read(); v != 731 {
		t.Errorf("read %d, want 731", v)
	}
	chip.word = 1000
	if v, _ := a.Read(); v != 999 {
		t.Errorf("1000 should be %d, 999", v)
	}
	if _, err := OpenADC(func(uint16) (Chip, error) { return nil, errors.New("no") }, DefaultADCAddrs, 0); err == nil {
		t.Error("with no Hat it should say so")
	}
}

// A cable that is loose can leave an I2C call waiting for ever. The Arduino showcase froze this way: here the call is
// given up on after its time limit, and nothing is sent to that device until it comes back.
func TestAnI2CCallThatNeverReturnsTimesOut(t *testing.T) {
	chip := &fakeChip{hang: make(chan struct{})}
	defer close(chip.hang)
	a := &ADC{chip: chip, channel: 0}
	start := time.Now()
	_, err := a.Read()
	if !errors.Is(err, ErrTimeout) || time.Since(start) > 2*time.Second {
		t.Fatalf("a hanging read should time out within a second or so: %v after %v", err, time.Since(start))
	}
	start = time.Now()
	if _, err := a.Read(); !errors.Is(err, ErrTimeout) || time.Since(start) > 100*time.Millisecond {
		t.Errorf("while the first call is stuck the next should be refused at once: %v after %v", err, time.Since(start))
	}
}

func TestWhy(t *testing.T) {
	if !strings.Contains(Why(os.ErrNotExist), "raspi-config") || !strings.Contains(Why(os.ErrPermission), "i2c group") || !strings.Contains(Why(ErrTimeout), "cable") {
		t.Error("the plain-words problems should say what to do")
	}
}

// ---- the device, with pretend hardware

func startDevice(t *testing.T, o Options) *Device {
	t.Helper()
	o.Fake = true
	o.Tick, o.Retry = 10*time.Millisecond, 30*time.Millisecond
	d, err := New(o)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { d.Run(ctx); close(done) }()
	t.Cleanup(func() {
		cancel()
		select {
		case <-done:
		case <-time.After(2 * time.Second):
			t.Error("Run didn't stop")
		}
	})
	return d
}

func eventually(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for end := time.Now().Add(3 * time.Second); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		if ok() {
			return
		}
	}
	t.Fatalf("gave up waiting for %s", what)
}

func TestDemoShowsTheLevelAndWordsFollowTheLight(t *testing.T) {
	d := startDevice(t, Options{})
	eventually(t, "ready", func() bool { return d.Status().Ready })
	d.Pretend("LIGHT 800")
	eventually(t, "BRIGHT", func() bool { return strings.Contains(d.Status().Shown.Text(), "BRIGHT") })
	d.Pretend("LIGHT 400")
	eventually(t, "DIM", func() bool { return strings.Contains(d.Status().Shown.Text(), "DIM") })
	d.Pretend("LIGHT 5")
	eventually(t, "DARK", func() bool { return strings.Contains(d.Status().Shown.Text(), "DARK") })
	eventually(t, "the real screen to be drawn", func() bool {
		f := d.Shown()
		return f != nil && f.Hash() == Render(d.Status().Shown).Hash()
	})
	if st := d.Status(); st.Mode != "demo" || st.Light < 0 || st.Light > 20 {
		t.Errorf("status: %+v", st)
	}
}

func TestLightModeUsesTheVisitorsThreshold(t *testing.T) {
	d := startDevice(t, Options{})
	eventually(t, "ready", func() bool { return d.Status().Ready })
	d.Pretend("LIGHT 300")
	if err := d.SetMode("light", "", 250); err != nil {
		t.Fatal(err)
	}
	eventually(t, "ON above 250", func() bool {
		s := d.Status().Shown
		return len(s.Lines) > 1 && s.Lines[1].Text == "ON" && strings.Contains(s.Text(), "ON above 250")
	})
	d.Pretend("LIGHT 100")
	eventually(t, "OFF", func() bool { return d.Status().Shown.Lines[1].Text == "OFF" })
	if err := d.SetMode("nonsense", "", 0); err == nil {
		t.Error("an unknown mode should be refused")
	}
	d.SetMode("light", "", 5000) // out of range: the default
	if d.Status().Threshold != DefaultThreshold {
		t.Errorf("a silly threshold should become %d, it is %d", DefaultThreshold, d.Status().Threshold)
	}
}

func TestHelloWritesALetterAtATimeThenSaysSo(t *testing.T) {
	d := startDevice(t, Options{})
	eventually(t, "ready", func() bool { return d.Status().Ready })
	events, stop := d.Subscribe()
	defer stop()
	start := time.Now()
	d.SetMode("hello", "  Hello   world!  ", 0)
	heard := ""
	for end := time.Now().Add(5 * time.Second); heard == "" && time.Now().Before(end); {
		select {
		case e := <-events:
			if strings.HasPrefix(e.Line, "OLED ") {
				heard = e.Line
			}
		case <-time.After(100 * time.Millisecond):
		}
	}
	if heard != "OLED Hello world!" {
		t.Fatalf("heard %q", heard)
	}
	if took := time.Since(start); took < 1200*time.Millisecond {
		t.Errorf("it said so after %v: the letters should be written one at a time (about 1.7 s for 12)", took)
	}
	if got := d.Status().Shown.Text(); got != "Hello\nworld!" {
		t.Errorf("the screen says %q", got)
	}
	d.SetMode("demo", "", 0)
	eventually(t, "back to the demo", func() bool { return strings.Contains(d.Status().Shown.Text(), "LIGHT MONITOR") })
}

func TestMissingScreenAndSensorAreReportedAndFoundLater(t *testing.T) {
	d := startDevice(t, Options{})
	eventually(t, "ready", func() bool { return d.Status().Ready })
	events, stop := d.Subscribe()
	defer stop()
	d.Pretend("SCREEN OFF")
	d.Pretend("SENSOR OFF")
	eventually(t, "both missing", func() bool { st := d.Status(); return !st.Screen && !st.Sensor })
	st := d.Status()
	if st.Ready || !strings.Contains(st.Problem, "Neither") {
		t.Errorf("status: %+v", st)
	}
	eventually(t, "the screen to say there's no sensor", func() bool { return strings.Contains(d.Status().Shown.Text(), "No sensor") })
	var lines []string
	for len(lines) < 2 {
		select {
		case e := <-events:
			if e.Type == "line" && strings.HasSuffix(e.Line, "MISSING") {
				lines = append(lines, e.Line)
			}
		case <-time.After(3 * time.Second):
			t.Fatalf("heard only %v", lines)
		}
	}
	d.Pretend("SENSOR ON")
	eventually(t, "the sensor found again", func() bool { return d.Status().Sensor && !d.Status().Screen })
	if p := d.Status().Problem; !strings.Contains(p, "screen") {
		t.Errorf("only the screen is missing now: %q", p)
	}
	d.Pretend("SCREEN ON")
	eventually(t, "ready again", func() bool { return d.Status().Ready && d.Status().Problem == "" })
}

func TestLightLinesAreOnlyForChangesAndNotTooMany(t *testing.T) {
	d := startDevice(t, Options{})
	eventually(t, "ready", func() bool { return d.Status().Ready })
	d.Pretend("LIGHT 500")
	time.Sleep(700 * time.Millisecond) // (the average catches up)
	events, stop := d.Subscribe()
	defer stop()
	var n atomic.Int32
	done := make(chan struct{})
	go func() {
		defer close(done)
		for e := range events {
			if strings.HasPrefix(e.Line, "LIGHT ") {
				n.Add(1)
			}
		}
	}()
	time.Sleep(600 * time.Millisecond)
	if n.Load() != 0 {
		t.Errorf("a steady light said %d lines", n.Load())
	}
	for i := 0; i < 20; i++ {
		d.Pretend("LIGHT 100")
		time.Sleep(25 * time.Millisecond)
		d.Pretend("LIGHT 900")
		time.Sleep(25 * time.Millisecond)
	}
	stop()
	<-done
	if got := n.Load(); got == 0 || got > 12 {
		t.Errorf("a light that jumps about for a second said %d lines: it should be some, but at most 5 a second", got)
	}
}

func TestStopsWhenAskedEvenIfTheBusHangs(t *testing.T) {
	chip := &fakeChip{hang: make(chan struct{})}
	defer close(chip.hang)
	hw := &I2C{Open: func(uint16) (Chip, error) { return chip, nil }, ADCAddrs: []uint16{0x04}, OLEDAddr: 0x3C}
	d, err := New(Options{Hardware: hw, Tick: 10 * time.Millisecond, Retry: 20 * time.Millisecond})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { d.Run(ctx); close(done) }()
	events, stop := d.Subscribe()
	defer stop()
	select { // it says READY before it touches anything
	case e := <-events:
		_ = e
	case <-time.After(time.Second):
		t.Fatal("it should say it's ready at once, not wait for the screen")
	}
	if st := d.Status(); st.Ready || st.Problem == "" {
		t.Errorf("a bus that hangs isn't ready, and should say why: %+v", st)
	}
	time.Sleep(100 * time.Millisecond)
	cancel()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("a hanging bus kept it from stopping")
	}
}

func TestNewRefusesAChipItCannotDrive(t *testing.T) {
	if _, err := New(Options{Chip: "ssd1327", Fake: true}); err == nil {
		t.Error("ssd1327 isn't supported")
	}
	if _, err := New(Options{Fake: true, Dark: 700, Bright: 600}); err == nil {
		t.Error("DARK has to end before BRIGHT starts")
	}
}
