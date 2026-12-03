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

test("the ids the tours build from parts are all there", () => {
  const need = [];
  for (const p of ["led", "bin"]) {
    need.push(`${p}.window`, `${p}.file`, `${p}.intro.title`, `${p}.intro.text`, `${p}.gapNote.title`, `${p}.uploadNote.title`, `${p}.uploadNote.text`,
      `${p}.test.prompt`, `${p}.test.worked`, `${p}.test.next`);
    for (const level of ["advanced", "moderate", "beginner"]) need.push(`${p}.level.${level}`, `${p}.task.${level}`, `console.level.${level}`);
    for (const level of ["advanced", "moderate"]) need.push(`${p}.hints.${level}`);
    for (let n = 1; n <= 3; n++) need.push(`${p}.check.${n}`);
  }
  for (let n = 1; n <= 2; n++) need.push(`led.gap.${n}.label`, `led.gap.${n}.why`, `led.gap.${n}.note`);
  for (let n = 1; n <= 3; n++) need.push(`led.hint.${n}`, `bin.gap.${n}.label`, `bin.gap.${n}.why`, `bin.gap.${n}.note`);
  for (let n = 1; n <= 2; n++) need.push(`bin.hint.${n}`);
  for (let n = 1; n <= 6; n++) need.push(`build.part.${n}`);
  for (const k of ["build", "pathways", "led", "bin", "more"]) need.push(`bar.step.${k}`);
  for (const k of ["open", "closed"]) need.push(`build.${k}.name`, `build.${k}.note`, `build.${k}.in`, `build.${k}.in.sub`);
  for (let n = 1; n <= 3; n++) need.push(`pathways.f${n}.title`, `pathways.f${n}.text`);
  for (const k of ["mb", "ar", "esp", "pi"]) need.push(`more.${k}.board`, `more.${k}.title`, `more.${k}.text`);
  for (const id of need) assert.ok(ids.has(id), `missing from copy.json: ${id}`);
});
