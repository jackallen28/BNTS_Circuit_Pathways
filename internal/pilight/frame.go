package pilight

import (
	"crypto/sha256"
	"encoding/hex"
)

// Frame is the dots on the screen, packed the way these OLED chips want them: a page is 8 rows of dots, a page's
// bytes go left to right, and bit 0 of a byte is its top dot. (H/8 pages of W bytes.)
type Frame struct {
	W, H int
	Pix  []byte
}

// NewFrame is a blank screen.
func NewFrame(g Geometry) *Frame { return &Frame{W: g.W, H: g.H, Pix: make([]byte, g.W*g.H/8)} }

// Pages is how many pages (rows of 8 dots) the screen has.
func (f *Frame) Pages() int { return f.H / 8 }

// Page is the bytes of one page.
func (f *Frame) Page(p int) []byte { return f.Pix[p*f.W : (p+1)*f.W] }

// Set lights a dot (anything off the screen is left out).
func (f *Frame) Set(x, y int) {
	if x < 0 || y < 0 || x >= f.W || y >= f.H {
		return
	}
	f.Pix[(y/8)*f.W+x] |= 1 << (y % 8)
}

// Lit says whether a dot is on.
func (f *Frame) Lit(x, y int) bool {
	if x < 0 || y < 0 || x >= f.W || y >= f.H {
		return false
	}
	return f.Pix[(y/8)*f.W+x]&(1<<(y%8)) != 0
}

// Hash is a short fingerprint of the dots (the tests compare it with the page's picture).
func (f *Frame) Hash() string {
	sum := sha256.Sum256(f.Pix)
	return hex.EncodeToString(sum[:8])
}

// Text writes words with the 5x7 font, each dot made size by size dots big; a letter takes 6*size across (the last
// column is the gap), and anything that isn't plain ASCII is drawn as a ?.
func (f *Frame) Text(x, y, size int, text string) {
	for i := 0; i < len(text); i++ {
		c := text[i]
		if c < 32 || c > 126 {
			c = '?'
		}
		g := font5x7[int(c-32)*5 : int(c-32)*5+5]
		for col := 0; col < 5; col++ {
			for row := 0; row < 7; row++ {
				if g[col]&(1<<row) == 0 {
					continue
				}
				for dx := 0; dx < size; dx++ {
					for dy := 0; dy < size; dy++ {
						f.Set(x+(i*6+col)*size+dx, y+row*size+dy)
					}
				}
			}
		}
	}
}

// Box draws the outline of a box.
func (f *Frame) Box(x, y, w, h int) {
	for i := 0; i < w; i++ {
		f.Set(x+i, y)
		f.Set(x+i, y+h-1)
	}
	for j := 0; j < h; j++ {
		f.Set(x, y+j)
		f.Set(x+w-1, y+j)
	}
}

// Render draws a Screen's plan.
func Render(s Screen) *Frame {
	f := NewFrame(Geometry{W: s.W, H: s.H})
	for _, l := range s.Lines {
		f.Text(l.X, l.Y, l.Size, l.Text)
	}
	if b := s.Bar; b != nil {
		f.Box(b.X, b.Y, b.W, b.H)
		inner := b.W - 4
		fill := inner * clamp(b.Level, 0, 999) / 999
		for x := 0; x < fill; x++ {
			for y := b.Y + 2; y < b.Y+b.H-2; y++ {
				f.Set(b.X+2+x, y)
			}
		}
		for _, m := range b.Marks {
			x := b.X + 2 + inner*clamp(m, 0, 999)/999
			for y := b.Y - 3; y < b.Y+b.H+3; y++ {
				f.Set(x, y)
			}
		}
	}
	return f
}
