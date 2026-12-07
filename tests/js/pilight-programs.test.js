// The Light Monitor's two programs are real Python: run in PiPath's simulator (real Pyodide, with its simulated grove
// and luma libraries), the finished ones do what the slides say. And every answer a visitor can type is checked: the
// right ones pass (in any tidy way of writing them), and the wrong ones give the clue the slide shows.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./sim/helpers.js";
import { getEngine } from "./pipath/engine.js";
import { CHIPS } from "../../site/js/pilight/oled.js";
import { helloCode, helloProgram, HELLO_ANSWERS, HELLO_FORGOT, lightCode, lightProgram, LIGHT_ANSWERS, levelsCode } from "../../site/js/pilight/programs.js";
import { checkMethod, checkMessage, checkSensorLine, checkReadLine, checkIfLine, fillIn } from "../../site/js/pilight/answers.js";

const oledLog = (engine) => JSON.parse(engine.py.runPython("import json\nfrom cpsim import core\njson.dumps(core.oled)"));

for (const chip of ["sh1107", "ssd1306"]) {
  const g = CHIPS[chip];

  test(`Hello world (${chip}) runs in PiPath's simulator and writes the message`, async () => {
    const engine = await getEngine();
    const result = engine.run({ code: helloProgram(g, HELLO_ANSWERS), seconds: 5 });
    assert.equal(result.rc, 0, result.stderr);
    assert.deepEqual(oledLog(engine), [["Hello world!"]]);
  });

  test(`the light monitor (${chip}) says ON in the light and OFF in the dark, with the level`, async () => {
    const engine = await getEngine();
    const code = lightProgram(g, LIGHT_ANSWERS);
    const result = engine.run({ code, seconds: 3, events: ["0.3 analog 0 900", "1.5 analog 0 40"] });
    assert.ok(result.rc === 0 || result.stopped, result.stderr);
    const log = oledLog(engine);
    assert.ok(log.length > 10, "it draws again and again");
    assert.deepEqual(log[0].length, 2);
    const first = log.find((f) => f[1] === "Level 900");
    const last = log[log.length - 1];
    assert.deepEqual(first, ["ON", "Level 900"]);
    assert.deepEqual(last, ["OFF", "Level 40"]);
  });

  test(`the DARK, DIM and BRIGHT version (${chip}) runs too`, async () => {
    const engine = await getEngine();
    const result = engine.run({ code: levelsCode(g), seconds: 4, events: ["0.2 analog 0 900", "1.2 analog 0 400", "2.2 analog 0 20"] });
    assert.ok(result.rc === 0 || result.stopped, result.stderr);
    const words = new Set(oledLog(engine).map((f) => f[0]));
    assert.deepEqual([...words].sort(), ["BRIGHT", "DARK", "DIM"]);
  });
}

test("the levels of help: advanced is blank, moderate is the plan, beginner has the gaps", () => {
  const h = helloCode();
  assert.doesNotMatch(h.advanced, /import/);
  assert.doesNotMatch(h.moderate, /___/);
  assert.equal((h.beginner.match(/___/g) ?? []).length, 2);
  const l = lightCode();
  assert.doesNotMatch(l.advanced, /import/);
  assert.match(l.moderate, /^\s*@sensor$/m);
  assert.match(l.moderate, /^# 1\./m);
});

test("every answer the slides expect passes its own check", () => {
  assert.equal(checkMethod(HELLO_ANSWERS[0]).ok, true);
  assert.equal(checkMessage(HELLO_ANSWERS[1]).value, "Hello world!");
  const s = checkSensorLine(LIGHT_ANSWERS[0]);
  assert.deepEqual(s, { ok: true, value: { name: "sensor", port: 0 } });
  assert.equal(checkReadLine(LIGHT_ANSWERS[1], { sensor: "sensor" }).value, "light");
  assert.equal(checkIfLine(LIGHT_ANSWERS[2]).value, 500);
});

test("answers are checked kindly: spaces, quote marks, and answers that mean the same", () => {
  assert.equal(checkMessage("  'Hello world!'  ").value, "Hello world!");
  assert.equal(checkMessage('"  Hi   there "').value, "Hi there");
  assert.equal(checkMethod("  text  ").ok, true);
  assert.equal(checkMethod("text()").ok, true);
  assert.equal(checkSensorLine("sensor=GroveLightSensor( 0 )").ok, true);
  assert.equal(checkSensorLine("  light_sensor = GroveLightSensor(0)  ").value.name, "light_sensor");
  assert.equal(checkReadLine("level=sensor.light", { sensor: "sensor" }).ok, true);
  assert.equal(checkReadLine("level = light_sensor.light", { sensor: "light_sensor" }).ok, true);
  assert.equal(checkIfLine("if level>500:").value, 500);
  assert.equal(checkIfLine("if   level  >=  300 :").value, 300);
  assert.equal(checkIfLine("if level > 1:").ok, true);
  assert.equal(checkIfLine("if level > 998:").ok, true);
});

test("wrong tries get a clue, with the words the slide shows", () => {
  const clue = (r) => (assert.equal(r.ok, false), r.clue);
  assert.equal(clue(checkMessage('"Hello world!')).id, "quote", "the forgotten closing quote");
  assert.equal(clue(checkMessage(HELLO_FORGOT)).id, "quote");
  assert.equal(clue(checkMessage("Hello")).id, "name", "words need quotes");
  assert.equal(clue(checkMessage("Hello")).vars.name, "Hello");
  assert.equal(clue(checkMessage("")).id, "empty");
  assert.equal(clue(checkMessage('""')).id, "empty");
  assert.equal(clue(checkMessage(`"${"x".repeat(25)}"`)).id, "long");
  assert.deepEqual(clue(checkMethod("print")).vars, { t: "ImageDraw", attr: "print", line: 1 });
  assert.equal(clue(checkSensorLine("sensor = GroveLightSensor(A0)")).id, "name", "A0 is the Hat's name for channel 0");
  assert.equal(clue(checkSensorLine("sensor = GroveLightSensor(A0)")).vars.name, "A0");
  assert.equal(clue(checkSensorLine("sensor = GroveLightSensor(2)")).id, "port");
  assert.equal(clue(checkSensorLine("sensor = GroveLightSensor()")).id, "noport");
  assert.equal(clue(checkSensorLine("sensor = GroveLightSensor")).id, "shape");
  assert.equal(clue(checkReadLine("level = sensor.read", { sensor: "sensor" })).id, "attr");
  assert.deepEqual(clue(checkReadLine("level = sensor.read", { sensor: "sensor", line: 14 })).vars, { t: "GroveLightSensor", attr: "read", line: 14 });
  assert.equal(clue(checkReadLine("level = sensor.Light", { sensor: "sensor" })).id, "attr", "capital letters matter to Python");
  assert.equal(clue(checkReadLine("level = sensor.light()", { sensor: "sensor" })).id, "brackets");
  assert.equal(clue(checkReadLine("x = sensor.light", { sensor: "sensor", useLine: 18 })).vars.line, 18, "the clue is about the line that uses level");
  assert.equal(clue(checkReadLine("level = lamp.light", { sensor: "sensor" })).vars.name, "lamp");
  assert.equal(clue(checkIfLine("if level > 500")).id, "colon");
  assert.equal(clue(checkIfLine("if level < 500:")).id, "compare");
  assert.equal(clue(checkIfLine("if level > high:")).id, "name");
  assert.equal(clue(checkIfLine("if level > 5000:")).id, "range");
  assert.equal(clue(checkIfLine("if level > 0:")).id, "range");
  assert.equal(clue(checkIfLine("if light > 500:")).vars.name, "light");
});

test("clues fill in their words", () => {
  assert.equal(fillIn("On line {line} you used `{name}`.", { line: 14, name: "A0" }), "On line 14 you used `A0`.");
  assert.equal(fillIn("{unknown} stays", {}), "{unknown} stays");
});

test("what a visitor types is never run: the checks only compare text", () => {
  const src = fs.readFileSync(path.join(ROOT, "site/js/pilight/answers.js"), "utf8");
  assert.doesNotMatch(src, /\beval\s*\(|new Function|\.innerHTML|import\(/);
});
