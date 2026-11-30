// How far a student has got, read from the work PiPath and ArduinoPath keep in this browser.
// (PiPath's lesson ids use underscores; its save keys use dashes. A course's project ids and lesson keys line up.)

import { openStore } from "/shared/local/store.js";
import { nameKey } from "/shared/local/validate.js";
import { createLocalApi } from "/shared/local/localapi.js";
import { FORMAT, OLD_FORMAT } from "/shared/local/savefile.js";
import { writeZip } from "/shared/local/zip.js";
import { guideDone } from "/shared/device.js";

const DBS = { arduinopath: "circuitpathways-arduinopath", pipath: "circuitpathways-pipath" };
const SCHOOL = "Banyule Nillumbik Tech School";
const APPS = {
  arduinopath: { name: "ArduinoPath", format: FORMAT, ext: "circuit", school: SCHOOL, oldFormats: [OLD_FORMAT] },
  pipath: { name: "PiPath", format: "pipath-save", ext: "pipath", school: SCHOOL, oldFormats: [] },
};

async function studentIn(store, dev) {
  const key = nameKey(dev.names, dev.klass);
  return (await store.listStudents()).find((s) => s.name_key === key) ?? null;
}

/** project id → { done, step } for everything this student has started in either app. */
export async function workDone(dev) {
  const out = new Map();
  for (const [app, db] of Object.entries(DBS)) {
    try {
      const store = await openStore(db);
      const st = await studentIn(store, dev);
      if (!st) continue;
      for (const p of await store.listProgress(st.id)) {
        const d = p.data ?? {};
        out.set(p.project_id, { done: app === "pipath" ? d.status === "complete" : Boolean(d.completed), step: Number(d.step) || 0 });
      }
    } catch { /* an app that has never been opened has nothing yet */ }
  }
  return out;
}

/** How many of a course's tasks are done (guides: every step ticked), and which one is next. */
export function courseProgress(course, dev, work) {
  const tasks = course.sections.flatMap((s) => s.items.map((key) => ({ key, ...course.items[key] })));
  let done = 0;
  let next = null;
  const status = {};
  for (const t of tasks) {
    let state = "todo";
    if (t.kind === "guide") {
      const n = guideDone(dev, course.id, t.key).size;
      const total = t.guide.steps.length;
      state = n >= total ? "done" : n > 0 ? "started" : "todo";
    } else {
      const id = t.kind === "project" ? t.project.id : t.lesson.id.replace(/_/g, "-");
      const w = work.get(id);
      state = w?.done ? "done" : w ? "started" : "todo";
    }
    status[t.key] = state;
    if (state === "done") done++;
    else if (!next) next = t.key;
  }
  return { total: tasks.length, done, next, status };
}

/** Everything this student has saved in either app, as one zip of save files. */
export async function exportWork(dev) {
  const files = [];
  for (const [app, db] of Object.entries(DBS)) {
    const store = await openStore(db);
    const st = await studentIn(store, dev);
    if (!st) continue;
    const api = createLocalApi({ store, catalogue: async () => ({}), session: { get: () => st.id, set() {} }, app: APPS[app] });
    const { bytes, name } = await api.exportMyWork();
    files.push({ name, data: bytes });
  }
  if (!files.length) return null;
  const who = dev.names.join("_").replace(/[^\p{L}\p{N}_-]+/gu, "");
  return { bytes: writeZip(files, Date.now()), name: `${who || "My"}_Circuit_Pathways_work_${new Date().toISOString().slice(0, 10)}.zip` };
}

/** Deletes every student, project and piece of work in both apps (the stores stay, empty). */
export async function wipeWork() {
  for (const db of Object.values(DBS)) {
    try { await (await openStore(db)).wipe(); } catch { /* nothing there */ }
  }
}
