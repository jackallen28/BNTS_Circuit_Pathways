// The Smart Bin home: Free play, then the projects in order. The first is the LED, as a getting started. Every project
// is open from the start: nothing is locked. Each shows the four stages of help it goes through, from "watch it work"
// to "on your own", and how far the student has got.

import { h, icon, fill } from "/arduinopath/js/dom.js";
import { openApp } from "/js/shell/chrome.js";
import { getCourse } from "/js/shell/api.js";
import { workDone, courseProgress } from "/js/shell/progress.js";
import { STAGES } from "./boards.js";
import { resetDialog } from "./reset.js";

const HOME = "/smartbin/#/home";

function freePlay(choice) {
  openApp(choice.app === "pipath" ? "/pipath/#/free" : "/arduinopath/#/freeplay", HOME);
}

function openTask(item) {
  if (item.kind === "project") return openApp(`/arduinopath/#/project/${encodeURIComponent(item.project.id)}`, HOME);
  return openApp(`/pipath/#/activity/${encodeURIComponent(item.lesson.id)}`, HOME);
}

/** The shell around every screen after the welcome: the board, and a Reset that is always there. */
function frame(root, choice, { change, reset, body }) {
  const bar = h("div", { class: "shell-bar sb-bar" },
    h("a", { class: "brand-link", href: "#/home", "aria-label": "Smart Bin home" }, h("img", { class: "brand-mark", src: "/img/bnts-mark.svg", alt: "" }), h("span", { class: "brand-name", text: "Smart Bin" }), h("span", { class: "sb-beta", text: "beta" })),
    h("span", { class: "spacer" }),
    h("button", { class: "board-chip", type: "button", id: "board-chip", title: "Change my microcontroller", onclick: change }, icon("board"), ` ${choice.name}`),
    h("button", { class: "btn sb-reset", type: "button", id: "reset-btn", onclick: reset }, icon("warn"), "Reset"));
  const win = h("div", { class: "window shell-window" },
    h("div", { class: "titlebar" }, icon("app", "app-icon"), h("span", { class: "title", text: "Smart Bin · Circuit Pathways" })),
    bar,
    h("main", { class: "window-body shell-body", id: "main" }, body));
  fill(root, h("div", { class: "shell-desktop" }, win, h("img", { class: "bnts-pixels", src: "/arduinopath/img/bnts-pixels.svg", alt: "" })));
}

function pips(item, work, state) {
  const steps = (item.project ?? item.lesson).steps ?? [];
  const w = work.get((item.project?.id ?? item.lesson?.id?.replace(/_/g, "-")));
  const reached = state === "done" ? steps.length : Math.min(steps.length, w?.step ?? 0);
  return h("ol", { class: "sb-pips", "aria-label": "The stages" }, steps.map((s, i) => h("li", { class: ["sb-pip", i < reached ? "done" : i === reached && state !== "todo" ? "now" : ""] },
    h("span", { class: "sb-pip-dot", "aria-hidden": "true", text: i < reached ? "✓" : String(i + 1) }),
    h("span", { class: "sb-pip-name", text: STAGES[i] ?? s.title }))));
}

export async function homeScreen(root, { choice, dev, go, afterReset }) {
  const list = h("div", { class: "sb-ladder", id: "sb-ladder" }, h("p", { class: "muted", text: "Getting your projects ready..." }));
  frame(root, choice, {
    change: () => go("#/pick"),
    reset: async () => { if (await resetDialog()) afterReset(); },
    body: h("div", { class: "home sb-home" },
      h("div", { class: "sb-top" },
        h("div", {}, h("h1", { class: "home-title", text: "Your smart bin" }), h("p", { class: "home-lead", text: "Pick any project. They get a little harder as you go." })),
        h("button", { class: "big-tile tile-free sb-free", id: "tile-free", type: "button", onclick: () => freePlay(choice) },
          h("span", { class: "big-tile-icon", "aria-hidden": "true" }, icon("freeplay", "icon-48")),
          h("span", { class: "big-tile-body" }, h("span", { class: "big-tile-name", text: "Free play" }), h("span", { class: "big-tile-text", text: "Build anything you like." })))),
      list),
  });

  let course;
  try {
    course = await getCourse(choice.course);
  } catch (err) {
    fill(list, h("div", { class: "note error", role: "alert" }, icon("warn"), h("span", { text: `The projects couldn't be opened. ${err.message}` })));
    return;
  }
  const work = await workDone(dev);
  const prog = courseProgress(course, dev, work);
  let n = 0;
  fill(list, course.sections.map((s) => h("section", { class: "sb-section", "aria-labelledby": `sb-${s.id}` },
    h("h2", { id: `sb-${s.id}`, text: s.title }),
    h("ol", { class: "sb-projects", start: n + 1 }, s.items.map((key) => {
      const item = course.items[key];
      const st = prog.status[key];
      const i = ++n;
      return h("li", { class: ["sb-project", `sb-${st}`, prog.next === key && "sb-next"], "data-task": key },
        h("span", { class: "sb-num", "aria-hidden": "true", text: st === "done" ? "✓" : String(i) }),
        h("div", { class: "sb-project-text" },
          h("h3", { text: item.title }),
          h("p", { text: item.summary ?? "" }),
          pips(item, work, st)),
        h("button", { class: ["pill", prog.next !== key && "purple"], type: "button", id: `start-${key}`, onclick: () => openTask(item) },
          st === "done" ? "Do it again" : st === "started" ? "Continue" : "Start"));
    })))));
}
