// The Light Monitor showcase's words live in site/pilight/copy.json (editable without code). Every id the screens ask
// for must be there, ids must be unique, every entry must have some text, and the clues that are PiPath's own words
// must still be PiPath's words (content/pipath/errors.toml).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { ROOT } from "./sim/helpers.js";

const copy = JSON.parse(fs.readFileSync(path.join(ROOT, "site/pilight/copy.json"), "utf8"));
const entries = copy.sections.flatMap((s) => s.entries);
const text = new Map(entries.map((e) => [e.id, e.text]));
const read = (f) => fs.readFileSync(path.join(ROOT, "site/js/pilight", f), "utf8");
const JS = ["screens.js", "console.js", "ui.js", "idle.js", "main.js", "answers.js"].map(read).join("\n");

test("ids are unique, and every entry has text and says where it shows", () => {
  assert.equal(text.size, entries.length, "an id is used twice");
  for (const e of entries) {
    assert.ok(e.text.trim(), `${e.id} has no text`);
    assert.ok(e.where?.trim(), `${e.id} doesn't say where it shows`);
  }
});

test("every literal id the screens use is in copy.json", () => {
  const used = [...JS.matchAll(/\bt[f]?\("([a-zA-Z0-9.]+)"\)/g), ...JS.matchAll(/\btf\("([a-zA-Z0-9.]+)"/g)].map((m) => m[1]);
  assert.ok(used.length > 40, `only ${used.length} ids found`);
  for (const id of used) assert.ok(text.has(id), `copy.json has no ${id}`);
  // ids named in a prompt: "hello.prompt.method" and so on
  for (const m of JS.matchAll(/prompt: "([a-zA-Z0-9.]+)"/g)) assert.ok(text.has(m[1]), `copy.json has no ${m[1]}`);
});

test("the ids that are built up (bar.kit.<state>, hello.s<n>.title ...) are all there", () => {
  const need = [];
  for (const s of ["kit", "hello", "light", "more"]) need.push(`bar.step.${s}`);
  for (const s of ["ok", "fake", "none", "screen", "sensor"]) need.push(`bar.kit.${s}`);
  for (const s of ["fake", "none", "screen", "sensor"]) need.push(`home.setup.${s}`);
  for (const l of ["advanced", "moderate", "beginner"]) need.push(`console.level.${l}`, `kit.rung.${l}`, `hello.task.${l}`, `hello.hints.${l}`);
  for (const l of ["advanced", "moderate"]) need.push(`light.task.${l}`, `light.hints.${l}`);
  for (const [id, n] of [["hello", 7], ["light", 7], ["kit", 3]]) for (let i = 1; i <= n; i++) need.push(`${id}.s${i}.title`, `${id}.s${i}.text`);
  for (const id of ["hello", "light"]) for (let i = 1; i <= 3; i++) need.push(`${id}.check.${i}`);
  for (let i = 1; i <= 4; i++) need.push(`hello.s1.item.${i}`, `kit.s1.item.${i}`, `more.card.${i}.tag`, `more.card.${i}.title`, `more.card.${i}.text`);
  for (let i = 1; i <= 3; i++) need.push(`kit.s3.item.${i}`);
  for (const p of ["pi", "hat", "sensor", "screen"]) need.push(`kit.part.${p}`, `kit.part.${p}.what`);
  for (const id of ["hello", "light"]) need.push(`${id}.window`, `${id}.file`, `${id}.test.prompt`, `${id}.test.worked`);
  for (const id of need) assert.ok(text.has(id), `copy.json has no ${id}`);
});

test("every clue the answers can give has its words", () => {
  const answers = read("answers.js");
  const ids = new Set([...answers.matchAll(/fail\("(\w+)"/g)].map((m) => m[1]));
  assert.ok(ids.size >= 8);
  for (const id of ids) {
    const own = text.has(`own.${id}.title`);
    const pipath = text.has(`clue.${id}.title`);
    assert.ok(own || pipath, `no words for the clue ${id}`);
    if (own) assert.ok(text.has(`own.${id}.text`), `own.${id}.text`);
    if (pipath) for (const k of ["text", "hint"]) assert.ok(text.has(`clue.${id}.${k}`), `clue.${id}.${k}`);
  }
  for (const m of answers.matchAll(/"(nudge\.\w+)"/g)) assert.ok(text.has(m[1]), `copy.json has no ${m[1]}`);
});

test("PiPath's own clues keep PiPath's words", () => {
  const out = execFileSync("python3", ["-I", "-c", `
import json, tomllib
d = tomllib.load(open(${JSON.stringify(path.join(ROOT, "content/pipath/errors.toml"))}, "rb"))
print(json.dumps({e["id"]: e for e in d["error"]}))
`], { encoding: "utf8" });
  const errors = JSON.parse(out);
  const plain = (s) => s.replace(/[`*]/g, "");
  const same = { quote: "unterminated_string", attr: "attr_generic", name: "name_not_defined", colon: "missing_colon" };
  for (const [id, source] of Object.entries(same)) {
    const e = errors[source];
    assert.ok(e, `PiPath has no ${source}`);
    assert.equal(text.get(`clue.${id}.title`), plain(e.title), `${id} title`);
    assert.equal(text.get(`clue.${id}.text`), plain(e.explain), `${id} text`);
    assert.equal(text.get(`clue.${id}.hint`), plain(e.hints[0]), `${id} hint`);
  }
});

test("plain English: Australian spelling, no jargon that should not be there", () => {
  const american = /\b(color|colors|center|gray|favorite|organize|recognize|neighbor)\b/i;
  for (const e of entries) {
    assert.ok(!american.test(e.text), `${e.id}: ${e.text}`);
    assert.ok(!/\bAI\b|\bcloud\b|\bcookie/i.test(e.text), `${e.id} mentions something the showcase doesn't use`);
  }
});

test("the 30 second box says what it should", () => {
  assert.match(text.get("idle.text"), /Going back to the start in/);
  assert.equal(text.get("idle.button"), "Keep going");
});
