// The home screen: Free play, Getting started projects, Add course, and the courses this student has added.

import { h, icon, fill } from "/arduinopath/js/dom.js";
import { openDialog, messageBox } from "/arduinopath/js/widgets/window.js";
import { boardById, HARDWARE_NAMES } from "/shared/device.js";
import { frame, showAbout, openApp } from "./chrome.js";
import { listCourses, getCourse } from "./api.js";
import { workDone, courseProgress } from "./progress.js";
import { courseCard, levelBadge } from "./courses.js";
import { here, arduinoOnly } from "/shared/edition.js";

const MAKECODE = "https://makecode.microbit.org/";

function freePlay(dev) {
  const b = boardById(dev.board);
  if (b.family === "microbit") return window.open(MAKECODE, "_blank", "noopener");
  openApp(b.app === "pipath" ? "/pipath/#/free" : "/arduinopath/#/freeplay");
}

function gettingStarted(dev) {
  const b = boardById(dev.board);
  openApp(b.app === "pipath" ? "/pipath/#/activities" : "/arduinopath/#/projects");
}

function bigTile({ id, name, text, iconName, onclick, disabled = false, note, className = "" }) {
  return h("button", { class: ["big-tile", className, disabled && "disabled"], id, type: "button", onclick, disabled, "aria-describedby": `${id}-text` },
    h("span", { class: "big-tile-icon", "aria-hidden": "true" }, icon(iconName, "icon-48")),
    h("span", { class: "big-tile-body" },
      h("span", { class: "big-tile-name", text: name }),
      h("span", { class: "big-tile-text", id: `${id}-text`, text: text }),
      note ? h("span", { class: "big-tile-note", text: note }) : null));
}

export function homeScreen(root, { dev, openMenu, go }) {
  const b = boardById(dev.board);
  const mine = h("div", { class: "course-list", id: "my-courses" }, h("p", { class: "muted", text: "Looking for your courses..." }));
  const micro = b.family === "microbit";

  frame(root, dev, {
    menu: openMenu,
    body: h("div", { class: "home" },
      h("h1", { class: "home-title", text: `Hi ${dev.names[0]}! What would you like to do?` }),
      h("p", { class: "home-lead", text: micro ? "A micro:bit is programmed in MakeCode. Add a course and it gives you the steps." : `You're using ${b.name}.` }),
      h("div", { class: "big-tiles" },
        bigTile({
          id: "tile-free", name: "Free play", iconName: "freeplay", className: "tile-free",
          text: micro ? "Open MakeCode and build anything you like." : "Build anything you like. No steps: just you and your ideas.",
          note: micro ? "Needs the internet" : null,
          onclick: () => freePlay(dev),
        }),
        bigTile({
          id: "tile-started", name: "Getting started projects", iconName: "parts", className: "tile-started",
          text: micro ? "These are for Raspberry Pi, Arduino and ESP boards." : "Your first circuits and programs, one step at a time.",
          disabled: micro, onclick: () => gettingStarted(dev),
        }),
        bigTile({
          id: "tile-add", name: "Add course", iconName: "plus", className: "tile-add",
          text: "Follow a course from your teacher, like the Smart Bin.",
          onclick: () => go("#/add"),
        })),
      h("section", { class: "my-courses", "aria-labelledby": "my-courses-title" },
        h("h2", { id: "my-courses-title", text: "My courses" }),
        mine)),
  });

  (async () => {
    let list = [];
    try { list = await listCourses(); } catch (err) {
      fill(mine, h("div", { class: "note error", role: "alert" }, icon("warn"), h("span", { text: err.message })));
      return;
    }
    const mineList = dev.courses.map((id) => list.find((c) => c.id === id)).filter(Boolean);
    if (!mineList.length) {
      fill(mine, h("p", { class: "muted empty", id: "no-courses", text: "You haven't added a course yet. Press Add course to pick one." }));
      return;
    }
    const work = await workDone(dev);
    const cards = [];
    for (const sum of mineList) {
      let prog = null;
      try { prog = courseProgress(await getCourse(sum.id), dev, work); } catch { /* a course that can't be read still shows */ }
      cards.push(courseCard(sum, { dev, progress: prog, onOpen: () => go(`#/course/${sum.id}`), open: true }));
    }
    fill(mine, cards);
  })();
}

/** The Menu: change board, save my work, reset, about. */
export function menuDialog({ go, onSave }) {
  let d;
  const item = (id, iconName, name, text, fn) => h("button", { class: "menu-item", id, type: "button", onclick: () => { d.close(true); fn(); } },
    icon(iconName, "icon-32"), h("span", { class: "option-text" }, h("span", { class: "option-name", text: name }), h("span", { class: "option-desc", text })));
  d = openDialog({
    title: "Menu", iconName: "settings",
    content: h("div", { class: "menu-list" },
      item("menu-board", "board", "Change my microcontroller", arduinoOnly ? "Switch between Arduino Uno, Nano and Mega." : "Switch between Raspberry Pi, Arduino, ESP and micro:bit.", () => go("#/board")),
      item("menu-save", "save", "Save my work to a file", "A copy you can put on a USB stick.", onSave),
      item("menu-reset", "warn", "Reset", `Start again, or get ${here} ready for the next student.`, () => go("#/reset")),
      item("menu-about", "about", "About Circuit Pathways", "Who made it, and what it keeps.", showAbout)),
    buttons: [h("button", { class: "btn default", type: "button", onclick: () => d.close(true) }, "Close")],
  });
}

export { messageBox, levelBadge, HARDWARE_NAMES };
