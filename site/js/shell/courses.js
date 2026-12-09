// Courses: the "Add course" list, a course's page, and the guide player for tasks that are steps to follow.

import { h, icon, fill } from "/arduinopath/js/dom.js";
import { render } from "/arduinopath/js/markdown.js";
import { messageBox } from "/arduinopath/js/widgets/window.js";
import { boardById, courseSuits, addCourse, removeCourse, guideDone, setGuideStep, readDevice, HARDWARE_NAMES } from "/shared/device.js";
import { frame, openApp } from "./chrome.js";
import { listCourses, getCourse, addCourseFile } from "./api.js";
import { workDone, courseProgress } from "./progress.js";
import { here } from "/shared/edition.js";

const LEVELS = { beginner: "Beginner", moderate: "Moderate", advanced: "Advanced" };

export const levelBadge = (level) => h("span", { class: ["badge", `level-${level}`], text: LEVELS[level] ?? level });

function bar(fraction) {
  const inner = h("span");
  inner.style.width = `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%`;
  return h("span", { class: "progress" }, inner);
}

export function courseCard(sum, { dev, progress, onOpen, onAdd, open = false }) {
  const added = dev.courses.includes(sum.id);
  const fits = courseSuits(sum, dev.board);
  const action = open || added
    ? h("button", { class: "pill", type: "button", "data-course": sum.id, onclick: onOpen }, progress?.done ? "Open" : progress?.done === 0 ? "Start" : "Continue")
    : h("button", { class: "pill purple", type: "button", "data-course": sum.id, onclick: onAdd, disabled: !fits }, icon("plus"), "Add this course");
  return h("article", { class: ["course-card", !fits && "unsuited"], "aria-label": sum.title },
    h("div", { class: "card-top" },
      levelBadge(sum.level),
      h("span", { class: "card-minutes" }, icon("clock"), `About ${sum.minutes >= 90 ? `${Math.round(sum.minutes / 60)} hours` : `${sum.minutes} minutes`}`),
      h("span", { class: "card-minutes" }, `${sum.tasks} tasks`),
      sum.source === "added" ? h("span", { class: "badge source-added", text: "From a course file" }) : null),
    h("h3", { class: "card-title", text: sum.title }),
    sum.subtitle ? h("div", { class: "card-sub", text: sum.subtitle }) : null,
    h("p", { class: "card-intro", text: sum.summary }),
    h("div", { class: "card-parts" }, icon("board"), h("span", { text: `For ${sum.hardware.map((x) => HARDWARE_NAMES[x] ?? x).join(" or ")}` })),
    progress ? h("div", { class: "card-progress" }, bar(progress.total ? progress.done / progress.total : 0),
      h("span", { class: "small", text: progress.done >= progress.total ? "Finished!" : `${progress.done} of ${progress.total} tasks` })) : null,
    h("div", { class: "card-actions" }, action));
}

/** Add course: pick one course for the microcontroller picked on the start screen, or add a course file. */
export function addCourseScreen(root, { dev, openMenu, go }) {
  const b = boardById(dev.board);
  const list = h("div", { class: "course-list", id: "course-choices" }, h("p", { class: "muted", text: "Looking for courses..." }));
  const msg = h("div", { class: "note", role: "status", hidden: true });
  const file = h("input", { type: "file", accept: ".json,application/json", class: "visually-hidden", id: "course-file", "aria-label": "Choose a course file" });

  frame(root, dev, {
    menu: openMenu, title: "Add course", crumbs: [{ label: "Home", href: "#/" }, { label: "Add course" }],
    body: h("div", { class: "add-course" },
      h("h1", { text: "Pick a course" }),
      h("p", { class: "home-lead" }, "Showing courses for ", h("b", { text: b.name }), ". ", h("a", { href: "#/board", text: "Not the right microcontroller?" })),
      list,
      msg,
      h("section", { class: "from-file" },
        h("h2", { text: "Have a course file?" }),
        h("p", { text: "Your teacher may give you a course as a file (it ends in .json). Put it on a USB stick or in Downloads, then add it here." }),
        h("button", { class: "btn", type: "button", id: "add-file", onclick: () => file.click() }, icon("open"), "Add a course file..."),
        file)),
  });

  function say(text, kind = "info") {
    msg.hidden = false;
    msg.className = `note ${kind}`;
    msg.replaceChildren(icon(kind === "error" ? "warn" : "check"), h("span", { text }));
  }

  async function draw() {
    let all = [];
    try { all = await listCourses(); } catch (err) { fill(list, h("div", { class: "note error", role: "alert" }, icon("warn"), h("span", { text: err.message }))); return; }
    const mine = all.filter((c) => courseSuits(c, dev.board));
    if (!mine.length) {
      fill(list, h("p", { class: "muted", text: `There aren't any courses for ${b.name} on ${here} yet. Ask your teacher for a course file.` }));
      return;
    }
    fill(list, mine.map((sum) => courseCard(sum, {
      dev: { ...dev, courses: dev.courses }, progress: null,
      onOpen: () => go(`#/course/${sum.id}`),
      onAdd: () => { addCourse(sum.id, sum.level); go(`#/course/${sum.id}`); },
    })));
  }

  file.addEventListener("change", async () => {
    const f = file.files?.[0];
    file.value = "";
    if (!f) return;
    if (f.size > 4 << 20) return say("That file is too big to be a course.", "error");
    try {
      const sum = await addCourseFile(await f.text());
      const fits = courseSuits(sum, dev.board);
      say(fits ? `"${sum.title}" was added. Press Add this course to start it.` : `"${sum.title}" was added, but it's for ${sum.hardware.map((x) => HARDWARE_NAMES[x] ?? x).join(" or ")}. Change your microcontroller to use it.`, "info");
      await draw();
    } catch (err) {
      say(err.message, "error");
    }
  });
  draw();
}

const KIND_NAMES = { guide: "Steps to follow", project: "Wiring and code", lesson: "Python lesson" };

/** A course's page: the stages, the tasks, how far the student has got. */
export async function courseScreen(root, { dev, openMenu, go, id }) {
  let course;
  try {
    course = await getCourse(id);
  } catch (err) {
    frame(root, dev, { menu: openMenu, crumbs: [{ label: "Home", href: "#/" }], body: h("div", { class: "note error", role: "alert" }, icon("warn"), h("span", { text: `That course couldn't be opened. ${err.message}` })) });
    return;
  }
  const work = await workDone(dev);
  const prog = courseProgress(course, dev, work);
  const fits = courseSuits(course, dev.board);

  function taskRow(key, i) {
    const t = course.items[key];
    const st = prog.status[key];
    const next = prog.next === key;
    return h("li", { class: ["task", `task-${st}`, next && "task-next"] },
      h("span", { class: "task-mark", "aria-hidden": "true" }, st === "done" ? "✓" : String(i + 1)),
      h("div", { class: "task-text" },
        h("div", { class: "task-title" }, h("span", { text: t.title }), h("span", { class: "chip", text: KIND_NAMES[t.kind] })),
        t.summary ? h("div", { class: "task-summary", text: t.summary }) : null),
      h("button", { class: ["pill", !next && "purple"], type: "button", "data-task": key, onclick: () => openTask(course, key), disabled: !fits },
        st === "done" ? "Do it again" : st === "started" ? "Continue" : "Start"));
  }

  let n = 0;
  const stages = course.sections.map((s) => h("section", { class: "stage", "aria-labelledby": `stage-${s.id}` },
    h("h2", { id: `stage-${s.id}` }, s.title, s.minutes ? h("span", { class: "stage-min", text: `  ·  ${s.minutes} min` }) : null),
    s.blurb ? h("p", { class: "stage-blurb", text: s.blurb }) : null,
    h("ol", { class: "task-list", start: n + 1 }, s.items.map((k) => taskRow(k, n++)))));

  frame(root, dev, {
    menu: openMenu, title: course.title, crumbs: [{ label: "Home", href: "#/" }, { label: course.title }],
    body: h("div", { class: "course-page" },
      h("header", { class: "course-head" },
        h("div", { class: "card-top" }, levelBadge(course.level), h("span", { class: "card-minutes" }, icon("clock"), `About ${course.minutes >= 90 ? `${Math.round(course.minutes / 60)} hours` : `${course.minutes} minutes`}`),
          course.author ? h("span", { class: "card-minutes", text: course.author }) : null),
        h("h1", { text: course.title }),
        course.subtitle ? h("div", { class: "card-sub", text: course.subtitle }) : null,
        h("p", { class: "home-lead", text: course.summary }),
        !fits ? h("div", { class: "note error", role: "alert" }, icon("warn"), h("span", { text: `This course is for ${course.hardware.map((x) => HARDWARE_NAMES[x] ?? x).join(" or ")}. You picked ${boardById(dev.board).name}: change your microcontroller to use it.` })) : null,
        h("div", { class: "course-progress" }, bar(prog.total ? prog.done / prog.total : 0), h("span", { class: "small", text: prog.done >= prog.total ? "You finished the course!" : `${prog.done} of ${prog.total} tasks done` }))),
      course.learning_intention ? h("div", { class: "note info intention" }, icon("about"), h("span", {}, h("b", { text: "Learning intention: " }), course.learning_intention)) : null,
      course.kit?.length ? h("details", { class: "kit" }, h("summary", { text: "What you need" }), h("ul", {}, course.kit.map((k) => h("li", { text: k })))) : null,
      stages,
      h("div", { class: "course-foot" },
        h("button", { class: "btn", type: "button", id: "remove-course", onclick: async () => {
          const a = await messageBox({ title: "Circuit Pathways", kind: "question", instruction: "Take this course off your list?", text: "Your work on it is kept. You can add the course again any time.",
            buttons: [{ id: "yes", label: "Take it off" }, { id: "no", label: "Cancel", default: true, cancel: true }] });
          if (a !== "yes") return;
          removeCourse(course.id);
          go("#/");
        } }, "Take this course off my list"))),
  });

  function openTask(c, key) {
    const t = c.items[key];
    if (t.kind === "guide") return go(`#/course/${c.id}/${key}`);
    const back = `/#/course/${c.id}`;
    if (t.kind === "project") return openApp(`/arduinopath/#/project/${encodeURIComponent(t.project.id)}`, back);
    return openApp(`/pipath/#/activity/${encodeURIComponent(t.lesson.id)}`, back);
  }
}

/** The guide player: follow the steps one at a time and tick them off. */
export async function guideScreen(root, { dev, openMenu, go, id, task }) {
  let course;
  try { course = await getCourse(id); } catch (err) { return go(`#/course/${id}`); }
  const item = course.items[task];
  if (!item || item.kind !== "guide") return go(`#/course/${id}`);
  const steps = item.guide.steps;
  let cur = Math.max(0, steps.findIndex((_, i) => !guideDone(dev, id, task).has(i)));
  if (cur < 0) cur = 0;
  const done = () => guideDone(readDevice(), id, task);

  const list = h("ol", { class: "guide-steps", "aria-label": "Steps" });
  const pane = h("article", { class: "guide-pane", "aria-live": "polite" });
  frame(root, dev, {
    menu: openMenu, title: item.title, crumbs: [{ label: "Home", href: "#/" }, { label: course.title, href: `#/course/${id}` }, { label: item.title }],
    body: h("div", { class: "guide" }, h("nav", { class: "guide-nav" }, h("h2", { text: item.title }), list), pane),
  });

  function draw() {
    const d = done();
    fill(list, steps.map((s, i) => h("li", {},
      h("button", { class: ["guide-step", i === cur && "current", d.has(i) && "ticked"], type: "button", "aria-current": i === cur ? "step" : null, onclick: () => { cur = i; draw(); } },
        h("span", { class: "tick", "aria-hidden": "true", text: d.has(i) ? "✓" : String(i + 1) }), h("span", { text: s.title })))));
    const s = steps[cur];
    const last = cur === steps.length - 1;
    const tick = h("label", { class: "check guide-check" },
      h("input", { type: "checkbox", id: "step-done", checked: d.has(cur), onchange: (e) => { setGuideStep(id, task, cur, e.target.checked); draw(); } }),
      h("span", { text: s.check || "I've done this step" }));
    fill(pane,
      h("div", { class: "small muted", text: `Step ${cur + 1} of ${steps.length}` }),
      h("h1", { text: s.title }),
      h("div", { class: "md" }, render(s.text, h)),
      s.tip ? h("div", { class: "note info" }, icon("about"), h("span", {}, h("b", { text: "Tip: " }), s.tip)) : null,
      cur === 0 && item.guide.links?.length ? h("div", { class: "guide-links" }, item.guide.links.map((l) => h("a", { class: "pill", href: l.url, target: "_blank", rel: "noopener" }, icon("open"), `${l.label} (${new URL(l.url).host})`))) : null,
      tick,
      h("div", { class: "guide-buttons" },
        h("button", { class: "btn", type: "button", disabled: cur === 0, onclick: () => { cur--; draw(); } }, "Back"),
        last
          ? h("button", { class: "btn default", type: "button", id: "guide-finish", onclick: () => { if (!done().has(cur)) setGuideStep(id, task, cur, true); go(`#/course/${id}`); } }, "Finish and go back to the course")
          : h("button", { class: "btn default", type: "button", id: "guide-next", onclick: () => { if (!done().has(cur)) setGuideStep(id, task, cur, true); cur++; draw(); } }, "Done: next step")));
    pane.scrollTop = 0;
  }
  draw();
}
