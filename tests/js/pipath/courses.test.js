// The Python lessons in the courses that come with Circuit Pathways: every step's model answer (its demo) runs in
// real Pyodide, in the simulator, with its simulated presses and camera objects, and passes the step's own checks,
// judged by PiPath's own check engine (the same as tests/js/pipath/activities.test.js does for the activities).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { getEngine } from "./engine.js";

const DEMO_FILES = new URL("../../../site/pipath/data/demo_files/", import.meta.url).pathname;
const COURSES = new URL("../../../content/courses/", import.meta.url).pathname;

function demoFiles(rels) {
  const out = {};
  for (const rel of rels ?? []) {
    const p = DEMO_FILES + rel;
    const base = rel.split("/").pop();
    if (statSync(p).isDirectory()) {
      for (const f of readdirSync(p, { recursive: true, withFileTypes: true })) {
        if (f.isFile()) out[`${base}/${(f.parentPath + "/" + f.name).slice(p.length + 1)}`] = readFileSync(`${f.parentPath}/${f.name}`);
      }
    } else {
      out[base] = readFileSync(p);
    }
  }
  return out;
}

for (const file of readdirSync(COURSES).filter((f) => f.endsWith(".json"))) {
  const course = JSON.parse(readFileSync(COURSES + file, "utf8"));
  for (const [key, item] of Object.entries(course.items)) {
    if (item.kind !== "lesson") continue;
    const lesson = item.lesson;
    test(`${course.id}/${key}: every step's model answer passes its checks`, async () => {
      const e = await getEngine();
      const failures = [];
      for (const [i, step] of lesson.steps.entries()) {
        assert.ok(step.demo, `step ${i + 1} needs a demo`);
        const result = e.run({
          code: step.demo, filename: lesson.file_name ?? "student.py",
          events: step.demo_events, seconds: step.demo_seconds, stdin: step.demo_input ?? "",
          files: demoFiles(step.demo_files),
        });
        const checks = e.evaluate({ checks: step.checks, code: step.demo, result, runs: 3 });
        const bad = checks.filter((c) => !c.passed).map((c) => c.label);
        if (bad.length) failures.push(`step ${i + 1} (${step.title}): failed [${bad.join("; ")}]\n--- stdout:\n${result.stdout.slice(0, 600)}\n--- stderr:\n${result.stderr.slice(0, 600)}`);
      }
      assert.equal(failures.length, 0, failures.join("\n\n"));
    });
  }
}
