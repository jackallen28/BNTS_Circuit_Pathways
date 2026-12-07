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

const sw = (at, v) => ({ at_ms: at, set: { digital: { 2: v } } }); // the lid switch: 0 pressed (lid shut), 1 not
const SHUT = sw(0, 0);

test("it starts as the demo and says so, with a welcome on the screen; a shut lid is left alone", () => {
  const r = run(SKETCH, { ms: 400, events: [pulse(0, FAR), SHUT, say(200, "PING")] });
  assert.equal(lines(r)[0], "READY SMARTBIN-SHOWCASE 4");
  assert.ok(lines(r).includes("PONG SMARTBIN-SHOWCASE 4 MODE DEMO"));
  assert.ok(lines(r).includes("OLED Smart bin"), lines(r).join(" | "));
  assert.ok(lines(r).includes("HOME CLOSED"));
  assert.ok(!lines(r).includes("OLED MISSING"));
  assert.match(screens(r)[0], /Smart bin\s+Wave at the bin!/);
  assert.deepEqual(servoAngles(r), [], "the servo doesn't move: the switch says the lid is shut");
  assert.match(SKETCH, /pinMode\(SWITCH_PIN, INPUT_PULLUP\)/);
});

test("it starts with the lid open (switch not pressed): it closes it slowly until the switch is pressed", () => {
  const r = run(SKETCH, { ms: 1500, events: [pulse(0, FAR), sw(0, 1), sw(500, 0)] });
  const moves = servoAngles(r);
  assert.equal(moves[0], 90, "from open");
  assert.ok(moves.every((a, i) => i === 0 || a === moves[i - 1] - 1), "down one degree at a time");
  const home = lines(r).find((l) => l.startsWith("HOME "));
  assert.match(home, /^HOME \d+$/);
  const at = Number(home.split(" ")[1]);
  assert.ok(at > 20 && at < 80, `stopped at ${at}`);
  assert.equal(moves.at(-1), at, "and stops there");
});

test("the demo: a hand opens the lid 90 degrees up from home, and it closes 5 seconds after the hand goes, until the switch", () => {
  // shut at the start; the hand comes at 500 ms (the switch lets go as the lid lifts) and goes at 1000 ms; the switch is
  // pressed again at 6600 ms, partway down
  const r = run(SKETCH, { ms: 8000, events: [pulse(0, FAR), SHUT, pulse(500, HAND), sw(700, 1), pulse(1000, FAR), sw(6600, 0)] });
  const l = lines(r);
  assert.ok(l.includes("LID OPEN") && l.includes("LID CLOSED"), l.join(" | "));
  assert.ok(l.indexOf("OLED Thank you!") > l.indexOf("LID OPEN"));
  assert.ok(l.lastIndexOf("OLED Smart bin") > l.indexOf("LID CLOSED"), "the welcome comes back");
  const servo = r.events.filter((e) => e.type === "servo" && e.pin === 5);
  assert.equal(Math.round(servo[0].angle), 90, "up 90 degrees (from 0, where a shut lid is until the switch says)");
  const closing = servo.filter((e) => e.t > 1000);
  assert.ok(closing[0].t >= 5900 && closing[0].t <= 6300, `starts closing at ${closing[0].t} ms`);
  assert.ok(closing.every((e, i) => i === 0 || Math.round(e.angle) === Math.round(closing[i - 1].angle) - 1), "down 1 degree at a time");
  const home = Number(l.find((x) => /^HOME \d+$/.test(x)).split(" ")[1]);
  assert.equal(Math.round(closing.at(-1).angle), home, "it stops where the switch is pressed");
  assert.ok(home > 0 && home < 90);

  // the next time, it opens 90 degrees up from there, smoothly
  const r2 = run(SKETCH, { ms: 9000, events: [pulse(0, FAR), SHUT, pulse(500, HAND), sw(700, 1), pulse(1000, FAR), sw(6600, 0), pulse(8000, HAND), sw(8100, 1)] });
  const again = r2.events.filter((e) => e.type === "servo" && e.pin === 5 && e.t > 8000).map((e) => Math.round(e.angle));
  const home2 = Number(lines(r2).find((x) => /^HOME \d+$/.test(x)).split(" ")[1]);
  assert.equal(again.at(-1), home2 + 90);
  assert.ok(again.every((a, i) => i === 0 || Math.abs(a - again[i - 1]) <= 3), "no jumps");
});

test("closing with the switch never pressed: it stops at the end and says so", () => {
  const r = run(SKETCH, { ms: 2000, events: [pulse(0, FAR), sw(0, 1)] });
  assert.ok(lines(r).includes("HOME FAILED"), lines(r).join(" | "));
  assert.equal(servoAngles(r).at(-1), 0);
});

test("a hand while it is closing opens it again", () => {
  const r = run(SKETCH, { ms: 7500, events: [pulse(0, FAR), SHUT, pulse(500, HAND), sw(700, 1), pulse(1000, FAR), pulse(6400, HAND)] });
  const after = r.events.filter((e) => e.type === "servo" && e.pin === 5 && e.t > 6400).map((e) => Math.round(e.angle));
  assert.equal(Math.max(...after), 90);
  assert.ok(!lines(r).some((l) => l.startsWith("HOME ") && l !== "HOME CLOSED"));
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

test("the switch on D2 is reported once it settles", () => {
  // pressed = LOW; a little bounce at first
  const r = run(SKETCH, { ms: 1200, events: [pulse(0, FAR), SHUT, sw(300, 1), sw(305, 0), sw(310, 1), sw(800, 0)] });
  const l = lines(r);
  assert.deepEqual(l.filter((x) => x.startsWith("SWITCH")), ["SWITCH PRESSED", "SWITCH RELEASED", "SWITCH PRESSED"]);
  assert.ok(!l.includes("LID OPEN"), "the switch doesn't open the lid");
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
