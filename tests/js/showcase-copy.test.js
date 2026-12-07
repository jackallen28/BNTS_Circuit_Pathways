// The Smart Bin showcase's words live in site/smartbin/copy.json (editable without code). Every id the screens ask
// for must be there, ids must be unique, and every entry must have some text.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./sim/helpers.js";

const copy = JSON.parse(fs.readFileSync(path.join(ROOT, "site/smartbin/copy.json"), "utf8"));
const entries = copy.sections.flatMap((s) => s.entries);
const ids = new Set(entries.map((e) => e.id));
const JS = ["screens.js", "console.js", "ui.js"].map((f) => fs.readFileSync(path.join(ROOT, "site/js/smartbin", f), "utf8")).join("\n");

test("ids are unique, and every entry has text and says where it shows", () => {
  assert.equal(ids.size, entries.length, "an id is used twice");
  for (const e of entries) {
    assert.ok(e.text.trim(), `${e.id} has no text`);
    assert.ok(e.where?.trim(), `${e.id} doesn't say where it shows`);
  }
});

test("every literal id the screens use is in copy.json", () => {
  const used = [...JS.matchAll(/\bt\("([a-zA-Z0-9.]+)"\)/g)].map((m) => m[1]);
  assert.ok(used.length > 30);
  for (const id of used) assert.ok(ids.has(id), `missing from copy.json: ${id}`);
});

test("the ids the slides build from parts are all there", () => {
  const need = [];
  const slides = { build: 3, led: 11, bin: 8, more: 1 };
  for (const [screen, n] of Object.entries(slides)) {
    for (let i = 1; i <= n; i++) need.push(`${screen}.s${i}.title`, `${screen}.s${i}.text`);
  }
  for (let n = 1; n <= 4; n++) need.push(`led.s1.item.${n}`, `build.part.${n}`);
  for (const p of ["led", "bin"]) {
    need.push(`${p}.window`, `${p}.file`, `${p}.test.prompt`, `${p}.test.worked`, `${p}.clue.title`, `${p}.clue.text`);
    for (const level of ["advanced", "moderate", "beginner"]) need.push(`${p}.task.${level}`, `${p}.hints.${level}`, `console.level.${level}`);
    for (let n = 1; n <= 3; n++) need.push(`${p}.check.${n}`);
  }
  for (const k of ["build", "led", "bin", "more"]) need.push(`bar.step.${k}`);
  for (const k of ["open", "closed"]) need.push(`build.${k}.name`, `build.${k}.in`, `build.${k}.in.sub`);
  for (const k of ["mb", "ar", "esp", "pi"]) need.push(`more.${k}.board`, `more.${k}.title`, `more.${k}.text`);
  for (const id of need) assert.ok(ids.has(id), `missing from copy.json: ${id}`);
});

test("the clues the slides show are ArduinoPath's own", () => {
  const errors = JSON.parse(fs.readFileSync(path.join(ROOT, "content/arduinopath/errors.json"), "utf8")).errors;
  const text = (id) => entries.find((e) => e.id === id).text;
  const fillIn = (s, ...v) => s.replace(/\{(\d)\}/g, (_, n) => v[n - 1]);
  const spelling = errors.find((e) => e.id === "misspelt-function");
  assert.equal(text("led.clue.title"), fillIn(spelling.title, "digitalwrite"));
  assert.equal(text("led.clue.text"), fillIn(spelling.explain, "digitalwrite", "digitalWrite"));
  const type = errors.find((e) => e.id === "does-not-name-a-type");
  assert.equal(text("bin.clue.title"), fillIn(type.title, "Servo"));
  assert.equal(text("bin.clue.text"), fillIn(type.explain, "Servo"));
});
