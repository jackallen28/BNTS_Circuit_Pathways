// The courses that come with Circuit Pathways (content/courses/*.json, built from content/courses-src): every
// ArduinoPath task's step runs its model answer (demo) in the simulator on every board the project suits, and passes
// its own checks, just as for the Getting started projects. Guides and lessons are checked for their shape here;
// the Python lessons are run for real in Pyodide by tests/js/pipath/courses.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT, boards } from "./sim/helpers.js";
import { runHeadless } from "../../site/arduinopath/js/sim/headless.js";
import { expandPins, projectSuits } from "../../site/arduinopath/js/sim/pins.js";
import { evaluate, isAutomatic } from "../../site/arduinopath/js/sim/checks.js";
import { withGrove } from "../../site/shared/grove/grove.js";

const grove = JSON.parse(fs.readFileSync(path.join(ROOT, "site/shared/grove/grove.json"), "utf8"));

const CLOCK = Date.UTC(2026, 9, 22, 3, 4, 5);
const dir = path.join(ROOT, "content/courses");
const courses = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
// A Grove project says which modules go in which ports, and the app works out the circuit when it opens it: do the same.
for (const c of courses) for (const it of Object.values(c.items)) if (it.kind === "project" && it.project.grove) it.project = withGrove(it.project, grove);

function checkStep(project, step, board) {
  const code = expandPins(step.demo, project, board);
  const result = runHeadless(code, { board, project, ms: step.sim_ms ?? 5000, events: step.sim_events ?? [], clock: CLOCK });
  if (!result.ok) return [`doesn't run: ${result.message ?? JSON.stringify(result.errors)}`];
  const checks = (step.checks ?? []).filter(isAutomatic);
  return evaluate(checks, { code, board, project, result }).filter((c) => !c.ok).map((c) => `check failed: ${c.label} (${c.type})`);
}

test("there are five courses, one for each way the day runs", () => {
  assert.deepEqual(courses.filter((c) => !c.edition).map((c) => c.id).sort(), [
    "smart-bin-arduino", "smart-bin-esp-guided", "smart-bin-esp-inquiry", "smart-bin-microbit", "smart-bin-pi-ml",
  ]);
});

test("the Smart Bin beta has one course for each of Arduino, ESP and the Raspberry Pi, and no others", () => {
  assert.deepEqual(courses.filter((c) => c.edition === "smartbin").map((c) => c.id).sort(), ["smartbin-arduino", "smartbin-esp", "smartbin-pi"]);
});

for (const course of courses) {
  test(`${course.id}: every task is in a stage, and every guide, project and lesson has what it needs`, () => {
    const listed = course.sections.flatMap((s) => s.items);
    assert.deepEqual([...listed].sort(), Object.keys(course.items).sort());
    for (const [key, it] of Object.entries(course.items)) {
      assert.ok(it.title, `${key} needs a title`);
      if (it.kind === "guide") {
        assert.ok(it.guide.steps.length >= 1, `${key}: a guide needs steps`);
        for (const s of it.guide.steps) assert.ok(s.title && s.text, `${key}: every guide step needs a title and text`);
      } else if (it.kind === "project") {
        assert.equal(it.project.id, `${course.id}-${key}`);
        assert.ok(it.project.steps.length >= 1, `${key}: a project needs steps`);
        assert.ok(it.project.circuit && it.project.wiring_steps?.length, `${key}: a project needs a circuit and wiring steps`);
      } else {
        assert.equal(it.lesson.id, `${course.id.replaceAll("-", "_")}_${key}`);
      }
    }
  });

  for (const [key, it] of Object.entries(course.items)) {
    if (it.kind !== "project") continue;
    const project = it.project;
    // a Grove project only suits the boards its shield fits (the ESP32 adapter is for the ESP32, not the C3 SuperMini)
    const fits = (b) => !project.grove || grove.shields[project.grove.shield].boards.includes(b.id);
    const suits = Object.values(boards).filter((b) => projectSuits(project, b) && fits(b));
    project.steps.forEach((step, i) => {
      test(`${course.id}/${key} step ${i + 1} (${step.title}): the demo passes its checks on ${suits.map((b) => b.id).join(", ")}`, () => {
        const problems = [];
        for (const board of suits) for (const p of checkStep(project, step, board)) problems.push(`${board.id}: ${p}`);
        assert.deepEqual(problems, []);
      });
    });
  }
}
