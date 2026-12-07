// The OLED screen on the page: the same plan the Pi draws, drawn the same way, dot for dot. The Go program
// (internal/pilight/screen.go and frame.go) makes a plan of the screen (words and a bar, where they go) and draws it with
// the real screen's chip; this does the same sums for the pictures on the page. tests/js/pilight-oled.test.js checks the
// two give the very same dots for every case in tests/fixtures/pilight-cases.json. Change one, change the other.

import { glyph } from "../../arduinopath/js/sim/libraries/font5x7.js";

export const CHIPS = {
  sh1107: { chip: "sh1107", w: 128, h: 128 },   // Grove OLED 1.12"
  ssd1306: { chip: "ssd1306", w: 128, h: 64 },  // Grove OLED 0.96"
};

export const MAX_HELLO = 24;
export const HELLO_COLUMNS = 10;
export const DEFAULTS = { threshold: 500, dark: 250, bright: 650, gap: 30 };
export const BANDS = ["DARK", "DIM", "BRIGHT"];

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

/** Breaks a message into lines of at most `width` letters, at spaces where it can. */
export function wrap(text, width) {
  const lines = [];
  let cur = "";
  const flush = () => { if (cur) { lines.push(cur); cur = ""; } };
  for (let w of text.split(/\s+/).filter(Boolean)) {
    while (w.length > width) { flush(); lines.push(w.slice(0, width)); w = w.slice(width); }
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= width) cur += " " + w;
    else { flush(); cur = w; }
  }
  flush();
  return lines;
}

/** A visitor's message made safe for the screen: plain letters, one space between words, 24 at most; empty is Hello world!. */
export function cleanHello(s) {
  let out = "";
  let space = true;
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (c >= 33 && c <= 126) { out += ch; space = false; }
    else if (!space && out.length > 0) { out += " "; space = true; }
  }
  out = out.trim();
  if (out.length > MAX_HELLO) out = out.slice(0, MAX_HELLO).trim();
  return out || "Hello world!";
}

const lines = (g, text) => wrap(text, HELLO_COLUMNS).slice(0, Math.floor(g.h / 16));

/** The message with `shown` of its letters written so far (the screen writes a letter at a time). */
export function helloScreen(g, text, shown) {
  const rows = lines(g, text);
  const top = Math.trunc((g.h - 16 * rows.length) / 2);
  const s = { w: g.w, h: g.h, lines: [] };
  rows.forEach((full, i) => {
    const l = shown < full.length ? full.slice(0, Math.max(0, shown)) : full;
    shown -= full.length;
    s.lines.push({ x: 0, y: top + 16 * i, size: 2, text: l });
  });
  return s;
}

/** How many letters helloScreen writes in all. */
export const helloLetters = (g, text) => lines(g, text).reduce((n, l) => n + l.length, 0);

const centre = (g, text, size) => Math.max(0, Math.trunc((g.w - 6 * size * text.length) / 2));

/** The light monitor: a big word, the level, the bar (with a tick at each mark) and a line of words under it. */
export function meterScreen(g, word, level, marks, foot) {
  level = clamp(level, 0, 999);
  const number = `Level ${level}`;
  if (g.h >= 128) {
    return {
      w: g.w, h: g.h,
      lines: [
        { x: centre(g, "LIGHT MONITOR", 1), y: 4, size: 1, text: "LIGHT MONITOR" },
        { x: centre(g, word, 3), y: 24, size: 3, text: word },
        { x: centre(g, number, 2), y: 58, size: 2, text: number },
        { x: centre(g, foot, 1), y: 112, size: 1, text: foot },
      ],
      bar: { x: 0, y: 82, w: g.w, h: 16, level, marks },
    };
  }
  return {
    w: g.w, h: g.h,
    lines: [
      { x: 0, y: 0, size: 2, text: word },
      { x: 0, y: 18, size: 1, text: number },
      { x: 0, y: 56, size: 1, text: foot },
    ],
    bar: { x: 0, y: 30, w: g.w, h: 14, level, marks },
  };
}

export function noticeScreen(g, title, detail) {
  const top = Math.trunc(g.h / 2) - 16;
  return { w: g.w, h: g.h, lines: [
    { x: centre(g, title, 2), y: top, size: 2, text: title },
    { x: centre(g, detail, 1), y: top + 22, size: 1, text: detail },
  ] };
}

/** ON or OFF, with a gap: the level has to get past the threshold by 30 to change it. */
export function isOn(wasOn, level, threshold) {
  return wasOn ? level >= threshold - DEFAULTS.gap : level > threshold + DEFAULTS.gap;
}

/** 0 DARK, 1 DIM or 2 BRIGHT, given the one it was in (-1 for the first time). */
export function band(was, level, dark = DEFAULTS.dark, bright = DEFAULTS.bright) {
  if (was < 0 || was > 2) return level < dark ? 0 : level < bright ? 1 : 2;
  const gap = DEFAULTS.gap;
  for (;;) {
    if (was === 0 && level >= dark + gap) was = 1;
    else if (was === 1 && level < dark - gap) was = 0;
    else if (was === 1 && level >= bright + gap) was = 2;
    else if (was === 2 && level < bright - gap) was = 1;
    else return was;
  }
}

// ------------------------------------------------------------------ drawing

/** The dots of a screen plan, packed like the chip wants them: pages of 8 rows, bit 0 on top. */
export function render(s) {
  const pix = new Uint8Array((s.w * s.h) / 8);
  const set = (x, y) => { if (x >= 0 && y >= 0 && x < s.w && y < s.h) pix[Math.floor(y / 8) * s.w + x] |= 1 << (y % 8); };
  for (const l of s.lines) {
    for (let i = 0; i < l.text.length; i++) {
      let c = l.text.charCodeAt(i);
      if (c < 32 || c > 126) c = 63;
      const g = glyph(c);
      for (let col = 0; col < 5; col++) {
        for (let row = 0; row < 7; row++) {
          if (!(g[col] & (1 << row))) continue;
          for (let dx = 0; dx < l.size; dx++) for (let dy = 0; dy < l.size; dy++) set(l.x + (i * 6 + col) * l.size + dx, l.y + row * l.size + dy);
        }
      }
    }
  }
  const b = s.bar;
  if (b) {
    for (let i = 0; i < b.w; i++) { set(b.x + i, b.y); set(b.x + i, b.y + b.h - 1); }
    for (let j = 0; j < b.h; j++) { set(b.x, b.y + j); set(b.x + b.w - 1, b.y + j); }
    const inner = b.w - 4;
    const fill = Math.floor((inner * clamp(b.level, 0, 999)) / 999);
    for (let x = 0; x < fill; x++) for (let y = b.y + 2; y < b.y + b.h - 2; y++) set(b.x + 2 + x, y);
    for (const m of b.marks ?? []) {
      const x = b.x + 2 + Math.floor((inner * clamp(m, 0, 999)) / 999);
      for (let y = b.y - 3; y < b.y + b.h + 3; y++) set(x, y);
    }
  }
  return { w: s.w, h: s.h, pix };
}

/** Is this dot lit? */
export const lit = (f, x, y) => x >= 0 && y >= 0 && x < f.w && y < f.h && (f.pix[Math.floor(y / 8) * f.w + x] & (1 << (y % 8))) !== 0;

/** Draws a screen plan on a <canvas> (one dot is one canvas pixel: CSS scales it up, sharp). */
export function paint(canvas, s) {
  canvas.width = s.w;
  canvas.height = s.h;
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(s.w, s.h);
  const f = render(s);
  for (let y = 0; y < s.h; y++) {
    for (let x = 0; x < s.w; x++) {
      const on = lit(f, x, y);
      const i = (y * s.w + x) * 4;
      img.data[i] = on ? 235 : 4;
      img.data[i + 1] = on ? 245 : 6;
      img.data[i + 2] = on ? 255 : 10;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}
