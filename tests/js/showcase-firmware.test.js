// The Smart Bin showcase program on the bin's Arduino: it starts as the demo, and the Pi switches it between the
// Hello world test (on the OLED screen) and the ultrasonic bin test with one line over USB. Run in ArduinoPath's own
// simulator.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT, run } from "./sim/helpers.js";

const SKETCH = fs.readFileSync(path.join(ROOT, "firmware/smartbin_showcase/smartbin_showcase.ino"), "utf8");
const FAR = 5800; // the ranger's echo time in microseconds: 100 cm
const HAND = 580; // 10 cm
const pulse = (at, us) => ({ at_ms: at, set: { pulse: { 7: us } } });
const say = (at, text) => ({ at_ms: at, serial: `${text}\n` });
const servoAngles = (r) => r.events.filter((e) => e.type === "servo" && e.pin === 5).map((e) => Math.round(e.angle));
const lines = (r) => r.serial.split("\n").filter(Boolean);
const screens = (r) => r.events.filter((e) => e.type === "display_text").map((e) => e.text);

test("it starts as the demo and says so, with a welcome on the screen", () => {
  const r = run(SKETCH, { ms: 400, events: [pulse(0, FAR), say(200, "PING")] });
  assert.equal(lines(r)[0], "READY SMARTBIN-SHOWCASE 3");
  assert.ok(lines(r).includes("PONG SMARTBIN-SHOWCASE 3 MODE DEMO"));
  assert.ok(lines(r).includes("OLED Smart bin"), lines(r).join(" | "));
  assert.ok(!lines(r).includes("OLED MISSING"));
  assert.match(screens(r)[0], /Smart bin\s+Wave at the bin!/);
  assert.deepEqual(servoAngles(r).slice(-1), [90], "the lid starts closed");
});

test("the demo: a hand opens the lid (the screen says thank you), and it closes 5 seconds after the hand goes", () => {
  const r = run(SKETCH, { ms: 8000, events: [pulse(0, FAR), pulse(500, HAND), pulse(1000, FAR)] });
  const l = lines(r);
  assert.ok(l.includes("LID OPEN") && l.includes("LID CLOSED"), l.join(" | "));
  assert.ok(l.indexOf("OLED Thank you!") > l.indexOf("LID OPEN"));
  assert.ok(l.lastIndexOf("OLED Smart bin") > l.indexOf("LID CLOSED"), "the welcome comes back");
  const closedAt = r.events.find((e) => e.type === "servo" && e.pin === 5 && Math.round(e.angle) === 90 && e.t > 1000)?.t;
  // 5 s after the hand goes, then a gentle close (about 0.9 s)
  assert.ok(closedAt >= 6400 && closedAt <= 7400, `closed at ${closedAt} ms`);
  // it moves smoothly: brisk open, gentle close, never a jump
  const moves = r.events.filter((e) => e.type === "servo" && e.pin === 5 && e.t > 100).map((e) => Math.round(e.angle));
  assert.ok(moves.length > 60, `${moves.length} small steps`);
  assert.ok(moves.every((a, i) => i === 0 || Math.abs(a - moves[i - 1]) <= 3), "no jumps of more than 3 degrees");
});

test("on its own (no computer at all), the demo just works; a single stray echo doesn't open the lid", () => {
  const r = run(SKETCH, { ms: 3000, events: [pulse(0, FAR), pulse(1000, HAND), pulse(1080, FAR)] }); // one 80 ms blip
  assert.ok(!lines(r).includes("LID OPEN"), lines(r).join(" | "));
  const r2 = run(SKETCH, { ms: 3000, events: [pulse(0, FAR), pulse(1000, HAND)] });
  assert.ok(lines(r2).includes("LID OPEN"), "a hand that stays opens it, with nothing said to it over USB");
});

test("MODE HELLO: the screen writes Hello world! one letter at a time, and the sensor is ignored", () => {
  const r = run(SKETCH, { ms: 3500, events: [pulse(0, FAR), say(100, "MODE HELLO"), pulse(300, HAND)] });
  const l = lines(r);
  const afterMode = l.slice(l.indexOf("MODE HELLO"));
  assert.ok(afterMode.includes("OLED Hello world!"), afterMode.join(" | "));
  assert.ok(!afterMode.includes("LID OPEN"), "a hand doesn't open the lid in this test");
  const words = screens(r).map((w) => w.replace(/\s+/g, " "));
  const hello = words.slice(words.indexOf("H"));
  assert.deepEqual(hello.slice(0, 3), ["H", "He", "Hel"], "one letter at a time");
  assert.equal(words.at(-1), "Hello world!");
  // about 140 ms a letter: the whole thing takes under 2.5 seconds
  const done = r.events.find((e) => e.type === "display_text" && e.text.replace(/\s+/g, " ") === "Hello world!");
  assert.ok(done.text.split("\n").every((l) => l.trim().length <= 10), "each line fits the screen (10 letters at size 2)");
  assert.ok(done.t < 100 + 400 + 13 * 140 + 300, `finished at ${done.t} ms`);
});

test("the switch on D2 (to GND, with the pin's own pull-up) is reported once it settles, and moves nothing", () => {
  const sw = (at, v) => ({ at_ms: at, set: { digital: { 2: v } } });
  // pressed = LOW; a little bounce at first
  const r = run(SKETCH, { ms: 1200, events: [pulse(0, FAR), sw(0, 1), sw(300, 0), sw(305, 1), sw(310, 0), sw(800, 1)] });
  const l = lines(r);
  assert.deepEqual(l.filter((x) => x.startsWith("SWITCH")), ["SWITCH PRESSED", "SWITCH RELEASED"]);
  assert.ok(!l.includes("LID OPEN"), "the switch doesn't open the lid");
  assert.match(SKETCH, /pinMode\(SWITCH_PIN, INPUT_PULLUP\)/);
});

test("MODE BIN: a hand opens the lid, it closes by itself, and the distance is reported", () => {
  const r = run(SKETCH, { ms: 7000, events: [pulse(0, FAR), say(100, "MODE BIN"), pulse(1000, HAND), pulse(2000, FAR)] });
  const l = lines(r);
  const afterMode = l.slice(l.indexOf("MODE BIN"));
  assert.ok(afterMode.includes("LID OPEN") && afterMode.includes("LID CLOSED"), afterMode.join(" | "));
  assert.ok(afterMode.some((x) => /^DIST 100$/.test(x)) && afterMode.some((x) => /^DIST 10$/.test(x)), "it reports far and near");
  assert.ok(!afterMode.includes("OLED Thank you!"), "the student's program doesn't use the screen");
});

test("going back to the demo closes the lid; nonsense is answered, not obeyed", () => {
  const r = run(SKETCH, { ms: 2000, events: [pulse(0, FAR), say(100, "MODE BIN"), pulse(300, HAND), say(700, "MODE DEMO"), pulse(700, FAR), say(900, "OPEN SESAME")] });
  const l = lines(r);
  const i = l.indexOf("MODE DEMO");
  assert.ok(i > l.indexOf("LID OPEN"));
  assert.ok(l.slice(l.indexOf("LID OPEN"), i).includes("LID CLOSED"), "the lid closes before the demo starts");
  assert.ok(l.slice(i).includes("OLED Smart bin"), "the welcome is back on the screen");
  assert.ok(l.includes("ERROR UNKNOWN"));
});
