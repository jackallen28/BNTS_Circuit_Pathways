// The Light Monitor's OLED: the page's picture of the screen draws the very same dots as the Pi does. Both read
// tests/fixtures/pilight-cases.json (internal/pilight/pilight_test.go is the other half), and the font on the Pi is made
// from the one the page uses (tools/make_oled_font.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { ROOT } from "./sim/helpers.js";
import { CHIPS, wrap, cleanHello, helloScreen, helloLetters, meterScreen, noticeScreen, isOn, band, render } from "../../site/js/pilight/oled.js";
import { source, OUT } from "../../tools/make_oled_font.mjs";

const fx = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/fixtures/pilight-cases.json"), "utf8"));
const hash = (f) => createHash("sha256").update(f.pix).digest("hex").slice(0, 16);

function build(c) {
  const g = CHIPS[c.chip];
  if (c.kind === "hello") return helloScreen(g, c.text, c.shown ?? 0);
  if (c.kind === "meter") return meterScreen(g, c.word, c.level ?? 0, c.marks ?? [], c.foot);
  return noticeScreen(g, c.title, c.detail);
}

test("every screen in the shared cases is drawn with the same dots as on the Pi", () => {
  assert.ok(fx.screens.length >= 12);
  for (const c of fx.screens) {
    assert.ok(c.hash, `${c.name} has no hash`);
    assert.equal(hash(render(build(c))), c.hash, c.name);
  }
});

test("wrapping, cleaning a message, ON and OFF, and DARK DIM BRIGHT agree with the Pi", () => {
  for (const c of fx.wrap) assert.deepEqual(wrap(c.text, c.width), c.lines, JSON.stringify(c.text));
  for (const c of fx.clean) assert.equal(cleanHello(c.in), c.out, JSON.stringify(c.in));
  for (const c of fx.on) assert.equal(isOn(c.was, c.level, c.threshold), c.on, JSON.stringify(c));
  for (const c of fx.band) assert.equal(band(c.was, c.level, c.dark, c.bright), c.band, JSON.stringify(c));
});

test("Hello world takes two lines of ten, and is written a letter at a time", () => {
  const g = CHIPS.sh1107;
  assert.deepEqual(helloScreen(g, "Hello world!", 99).lines.map((l) => l.text), ["Hello", "world!"]);
  assert.equal(helloLetters(g, "Hello world!"), 11);
  assert.deepEqual(helloScreen(g, "Hello world!", 3).lines.map((l) => l.text), ["Hel", ""]);
  assert.deepEqual(helloScreen(g, "Hello world!", 8).lines.map((l) => l.text), ["Hello", "wor"]);
});

test("every line of every screen fits across the screen", () => {
  for (const g of Object.values(CHIPS)) {
    const screens = [
      helloScreen(g, "Hi from the Pi lab at BNTS", 99),
      ...["ON", "OFF", "DARK", "DIM", "BRIGHT"].map((w) => meterScreen(g, w, 999, [250, 650], "Cover the sensor!")),
      meterScreen(g, "ON", 500, [500], "ON above 998"),
      noticeScreen(g, "No sensor", "Check port A0"),
    ];
    for (const s of screens) {
      for (const l of s.lines) {
        assert.ok(l.x >= 0 && l.x + 6 * l.size * l.text.length <= s.w, `${l.text}: too wide for ${g.chip}`);
        assert.ok(l.y + 8 * l.size <= s.h, `${l.text}: off the bottom of ${g.chip}`);
      }
    }
  }
});

test("the Pi's font file is made from the page's font", () => {
  assert.equal(fs.readFileSync(OUT, "utf8"), source(), "run: node tools/make_oled_font.mjs");
});
