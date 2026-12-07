package pilight

import (
	"strconv"
	"strings"
)

// Geometry is the OLED screen's chip and size. The kit's screen is the Grove OLED 1.12" (128 x 128, SH1107); the
// older Grove OLED 0.96" (128 x 64, SSD1306 or SSD1315) works too. docs/pilight.md says which is which.
type Geometry struct {
	Chip string `json:"chip"`
	W    int    `json:"width"`
	H    int    `json:"height"`
}

// Chips are the OLED chips this program can drive (CP_OLED, or -oled).
var Chips = map[string]Geometry{
	"sh1107":  {Chip: "sh1107", W: 128, H: 128},
	"ssd1306": {Chip: "ssd1306", W: 128, H: 64},
}

// DefaultChip is the chip of the Grove OLED 1.12" in the kit.
const DefaultChip = "sh1107"

// Line is some words on the screen: Size 1 is 6 dots a letter across and 8 down; size 2 is 12 by 16; size 3 is 18 by 24.
type Line struct {
	X    int    `json:"x"`
	Y    int    `json:"y"`
	Size int    `json:"size"`
	Text string `json:"text"`
}

// Bar is the level bar: a box that fills from the left as the light goes up (Level, 0 to 999), with a tick at each
// of the Marks (the places where the words change).
type Bar struct {
	X     int   `json:"x"`
	Y     int   `json:"y"`
	W     int   `json:"w"`
	H     int   `json:"h"`
	Level int   `json:"level"`
	Marks []int `json:"marks,omitempty"`
}

// Screen is what is on the OLED, as a plan: the words and the bar, where they go. The real screen is drawn from it
// (Render) and so is the picture of it on the page (site/js/pilight/oled.js does the same sums: a test checks that
// the two draw the very same dots).
type Screen struct {
	W     int    `json:"w"`
	H     int    `json:"h"`
	Lines []Line `json:"lines"`
	Bar   *Bar   `json:"bar,omitempty"`
}

// Text is every word on the screen, one line each (for the tests, and the status).
func (s Screen) Text() string {
	var out []string
	for _, l := range s.Lines {
		out = append(out, l.Text)
	}
	return strings.Join(out, "\n")
}

// The widest message the Hello world step takes (it comes from what the visitor types).
const MaxHello = 24

// DefaultHello is what the screen writes when nobody typed anything.
const DefaultHello = "Hello world!"

// CleanHello makes a visitor's message safe for the screen: plain letters, digits and punctuation only, one space
// between words, and no more than MaxHello of them. An empty message becomes Hello world!.
func CleanHello(s string) string {
	var b strings.Builder
	space := true
	for _, r := range s {
		switch {
		case r >= 33 && r <= 126:
			b.WriteRune(r)
			space = false
		case !space && b.Len() > 0: // any other character (a space, a tab, an emoji) is one space
			b.WriteByte(' ')
			space = true
		}
	}
	out := strings.TrimSpace(b.String())
	if len(out) > MaxHello {
		out = strings.TrimSpace(out[:MaxHello])
	}
	if out == "" {
		return DefaultHello
	}
	return out
}

// Wrap breaks a message into lines of at most width letters, at spaces where it can (a word that is too long is cut).
// At size 2 the screen takes 10 letters a line.
func Wrap(text string, width int) []string {
	var lines []string
	cur := ""
	flush := func() {
		if cur != "" {
			lines = append(lines, cur)
			cur = ""
		}
	}
	for _, w := range strings.Fields(text) {
		for len(w) > width {
			flush()
			lines = append(lines, w[:width])
			w = w[width:]
		}
		switch {
		case cur == "":
			cur = w
		case len(cur)+1+len(w) <= width:
			cur += " " + w
		default:
			flush()
			cur = w
		}
	}
	flush()
	return lines
}

// HelloColumns is how many letters fit across the screen at size 2.
const HelloColumns = 10

// HelloScreen is the message on the screen with `shown` of its letters written so far (the screen writes a letter at a
// time). The lines are laid out for the whole message, so nothing jumps about as it is written.
func HelloScreen(g Geometry, text string, shown int) Screen {
	lines := Wrap(text, HelloColumns)
	if max := g.H / 16; len(lines) > max {
		lines = lines[:max]
	}
	top := (g.H - 16*len(lines)) / 2
	s := Screen{W: g.W, H: g.H}
	for i, l := range lines {
		if shown < len(l) {
			l = l[:max0(shown)]
		}
		shown -= len(lines[i])
		s.Lines = append(s.Lines, Line{X: 0, Y: top + 16*i, Size: 2, Text: l})
	}
	return s
}

// HelloLetters is how many letters HelloScreen writes in all (the ones that fit on the screen).
func HelloLetters(g Geometry, text string) int {
	lines := Wrap(text, HelloColumns)
	if max := g.H / 16; len(lines) > max {
		lines = lines[:max]
	}
	n := 0
	for _, l := range lines {
		n += len(l)
	}
	return n
}

func max0(n int) int {
	if n < 0 {
		return 0
	}
	return n
}

// centre is the x that puts a line of text in the middle of the screen.
func centre(g Geometry, text string, size int) int {
	x := (g.W - 6*size*len(text)) / 2
	if x < 0 {
		return 0
	}
	return x
}

// MeterScreen is the light monitor: a big word (ON, OFF, DARK, DIM or BRIGHT), the level, the bar, and a line of
// words under it. marks are where the bar's ticks go.
func MeterScreen(g Geometry, word string, level int, marks []int, foot string) Screen {
	s := Screen{W: g.W, H: g.H}
	level = clamp(level, 0, 999)
	number := "Level " + strconv.Itoa(level)
	if g.H >= 128 {
		s.Lines = []Line{
			{X: centre(g, "LIGHT MONITOR", 1), Y: 4, Size: 1, Text: "LIGHT MONITOR"},
			{X: centre(g, word, 3), Y: 24, Size: 3, Text: word},
			{X: centre(g, number, 2), Y: 58, Size: 2, Text: number},
			{X: centre(g, foot, 1), Y: 112, Size: 1, Text: foot},
		}
		s.Bar = &Bar{X: 0, Y: 82, W: g.W, H: 16, Level: level, Marks: marks}
		return s
	}
	s.Lines = []Line{
		{X: 0, Y: 0, Size: 2, Text: word},
		{X: 0, Y: 18, Size: 1, Text: number},
		{X: 0, Y: 56, Size: 1, Text: foot},
	}
	s.Bar = &Bar{X: 0, Y: 30, W: g.W, H: 14, Level: level, Marks: marks}
	return s
}

// NoticeScreen is a short message in the middle of the screen (the sensor can't be found, for one).
func NoticeScreen(g Geometry, title, detail string) Screen {
	top := g.H/2 - 16
	return Screen{W: g.W, H: g.H, Lines: []Line{
		{X: centre(g, title, 2), Y: top, Size: 2, Text: title},
		{X: centre(g, detail, 1), Y: top + 22, Size: 1, Text: detail},
	}}
}

func clamp(n, lo, hi int) int {
	if n < lo {
		return lo
	}
	if n > hi {
		return hi
	}
	return n
}

// The words the light monitor can show, and where its levels change. Calibrate them in the room (docs/pilight.md).
const (
	DefaultThreshold = 500 // light is ON above this (the step where the visitor types it)
	DefaultDark      = 250 // below this it is DARK...
	DefaultBright    = 650 // ...above this it is BRIGHT, and DIM between
	Gap              = 30  // the gap each change has to clear, so the word doesn't flicker at the edge
)

// IsOn says whether the light is on: above the threshold, with a gap (it must get Gap past the threshold to change).
func IsOn(wasOn bool, level, threshold int) bool {
	if wasOn {
		return level >= threshold-Gap
	}
	return level > threshold+Gap
}

// Bands are the words for Band's results.
var Bands = []string{"DARK", "DIM", "BRIGHT"}

// Band is which of DARK (0), DIM (1) and BRIGHT (2) the level is, given the one it was in (or -1 for the first time):
// each change has to clear Gap, so the word stays put when the level hovers on an edge.
func Band(was int, level, dark, bright int) int {
	if was < 0 || was > 2 {
		switch {
		case level < dark:
			return 0
		case level < bright:
			return 1
		}
		return 2
	}
	for {
		switch {
		case was == 0 && level >= dark+Gap:
			was = 1
		case was == 1 && level < dark-Gap:
			was = 0
		case was == 1 && level >= bright+Gap:
			was = 2
		case was == 2 && level < bright-Gap:
			was = 1
		default:
			return was
		}
	}
}
