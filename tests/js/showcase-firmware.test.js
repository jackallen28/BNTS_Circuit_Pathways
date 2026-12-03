// The Smart Bin showcase program on the bin's Arduino: it starts as the demo, and the Pi switches it between the
// push-button-and-LED test and the ultrasonic bin test with one line over USB. Run in ArduinoPath's own simulator.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT, run } from "./sim/helpers.js";

const SKETCH = fs.readFileSync(path.join(ROOT, "firmware/smartbin_showcase/smartbin_showcase.ino"), "utf8");
const FAR = 5800; // the ranger's echo time in microseconds: 100 cm
const HAND = 580; // 10 cm
const pulse = (at, us) => ({ at_ms: at, set: { pulse: { 7: us } } });
const button = (at, v) => ({ at_ms: at, set: { digital: { 2: v } } });
const say = (at, text) => ({ at_ms: at, serial: `${text}\n` });
const servoAngles = (r) => r.events.filter((e) => e.type === "servo" && e.pin === 5).map((e) => Math.round(e.angle));
const lines = (r) => r.serial.split("\n").filter(Boolean);

test("it starts as the demo and says so", () => {
  const r = run(SKETCH, { ms: 400, events: [pulse(0, FAR), say(200, "PING")] });
  assert.equal(lines(r)[0], "READY SMARTBIN-SHOWCASE 1");
  assert.ok(lines(r).includes("PONG SMARTBIN-SHOWCASE 1 MODE DEMO"));
  assert.deepEqual(servoAngles(r).slice(-1), [90], "the lid starts closed");
});

test("the demo: a hand opens the lid, and it closes 3 seconds after the hand goes", () => {
  const r = run(SKETCH, { ms: 5500, events: [pulse(0, FAR), pulse(500, HAND), pulse(1000, FAR)] });
  const l = lines(r);
  assert.ok(l.includes("LID OPEN") && l.includes("LID CLOSED"), l.join(" | "));
  assert.ok(l.indexOf("LED ON") > 0 && l.indexOf("LED OFF") > l.indexOf("LED ON"), "the LED shows the lid is open");
  const closedAt = r.events.find((e) => e.type === "servo" && e.pin === 5 && Math.round(e.angle) === 90 && e.t > 1000)?.t;
  assert.ok(closedAt >= 3900 && closedAt <= 4400, `closed at ${closedAt} ms`);
});

test("the demo: the button opens the lid and keeps it open until it is pressed again", () => {
  const r = run(SKETCH, { ms: 6000, events: [pulse(0, FAR), button(0, 0), button(300, 1), button(500, 0), button(5000, 1), button(5200, 0)] });
  const l = lines(r);
  assert.deepEqual(l.filter((x) => x.startsWith("LID")), ["LID OPEN", "LID CLOSED"]);
  const closedAt = r.events.find((e) => e.type === "servo" && Math.round(e.angle) === 90 && e.t > 1000)?.t;
  assert.ok(closedAt >= 5000, "it stayed open until the second press");
});

test("MODE LED: the LED is on while the button is held, and the sensor is ignored", () => {
  const r = run(SKETCH, { ms: 2500, events: [pulse(0, HAND), say(100, "MODE LED"), button(800, 1), button(1400, 0)] });
  const l = lines(r);
  assert.ok(l.includes("MODE LED"));
  const afterMode = l.slice(l.indexOf("MODE LED"));
  assert.deepEqual(afterMode.filter((x) => /^(LED|BUTTON|LID)/.test(x)), ["BUTTON DOWN", "LED ON", "BUTTON UP", "LED OFF"]);
});

test("MODE BIN: a hand opens the lid, it closes by itself, and the distance is reported", () => {
  const r = run(SKETCH, { ms: 7000, events: [pulse(0, FAR), say(100, "MODE BIN"), pulse(1000, HAND), pulse(2000, FAR)] });
  const l = lines(r);
  const afterMode = l.slice(l.indexOf("MODE BIN"));
  assert.ok(afterMode.includes("LID OPEN") && afterMode.includes("LID CLOSED"), afterMode.join(" | "));
  assert.ok(afterMode.some((x) => /^DIST 100$/.test(x)) && afterMode.some((x) => /^DIST 10$/.test(x)), "it reports far and near");
  // the button does nothing to the lid in this test
  const r2 = run(SKETCH, { ms: 1500, events: [pulse(0, FAR), say(100, "MODE BIN"), button(500, 1), button(700, 0)] });
  assert.ok(!lines(r2).includes("LID OPEN"));
});

test("going back to the demo closes the lid; nonsense is answered, not obeyed", () => {
  const r = run(SKETCH, { ms: 2000, events: [pulse(0, FAR), say(100, "MODE BIN"), pulse(300, HAND), say(700, "MODE DEMO"), pulse(700, FAR), say(900, "OPEN SESAME")] });
  const l = lines(r);
  const i = l.indexOf("MODE DEMO");
  assert.ok(i > l.indexOf("LID OPEN"));
  assert.ok(l.slice(l.indexOf("LID OPEN"), i).includes("LID CLOSED"), "the lid closes before the demo starts");
  assert.ok(l.includes("ERROR UNKNOWN"));
});
