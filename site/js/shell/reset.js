// The Reset menu: save my work, start my work again, take away courses, or get this Pi ready for the next student.
// Everything a student keeps is in this browser, on this Pi; the only thing the program itself keeps is any course
// files that were added.

import { h, icon, download } from "/arduinopath/js/dom.js";
import { openDialog, messageBox } from "/arduinopath/js/widgets/window.js";
import { frame } from "./chrome.js";
import { exportWork, wipeWork } from "./progress.js";
import { resetPi } from "./api.js";
import { readDevice, writeDevice } from "/shared/device.js";
import { here, arduinoOnly } from "/shared/edition.js";

/** Keys the apps keep in this browser's localStorage (everything about a student). */
const PREFIXES = ["circuitpathways.", "pipath.", "arduinopath."];

function forgetBrowserKeys({ keepDevice }) {
  const dev = keepDevice ? readDevice() : null;
  for (const store of [globalThis.localStorage, globalThis.sessionStorage]) {
    try {
      for (const k of Object.keys(store)) if (PREFIXES.some((p) => k.startsWith(p))) store.removeItem(k);
    } catch { /* fine */ }
  }
  if (dev) {
    // keep who they are and what they picked, but not their progress through the courses
    writeDevice({ ...dev, guide: {}, pendingHelp: undefined });
  }
}

/** Saves this student's work as one zip. Returns false if there was nothing to save. */
export async function saveWork(dev) {
  const f = await exportWork(dev);
  if (!f) {
    await messageBox({ title: "Circuit Pathways", instruction: "There's nothing to save yet.", text: "Your work is saved here once you've started a project." });
    return false;
  }
  download(new Blob([f.bytes], { type: "application/zip" }), f.name);
  return true;
}

function confirmTyped({ title, instruction, text, word, button }) {
  const input = h("input", { class: "input big", id: "confirm-word", autocomplete: "off", "aria-label": `Type ${word} in capital letters` });
  const go = h("button", { class: "btn danger", type: "button", id: "confirm-go", disabled: true, onclick: () => d.close(true) }, button);
  input.addEventListener("input", () => { go.disabled = input.value !== word; });
  const d = openDialog({
    title, iconName: "warn",
    content: h("div", {}, h("div", { class: "instruction", text: instruction }), h("p", { text }),
      h("div", { class: "field" }, h("label", { for: "confirm-word", text: `Type ${word} in capital letters to go ahead` }), input)),
    buttons: [h("button", { class: "btn default", type: "button", onclick: () => d.close(false) }, "Cancel"), go],
  });
  return d.result.then((v) => v === true);
}

export function resetScreen(root, { dev, openMenu, go }) {
  const card = (id, iconName, name, text, button, onclick, danger = false) =>
    h("section", { class: "reset-card" },
      icon(iconName, "icon-32"),
      h("div", { class: "reset-text" }, h("h2", { text: name }), h("p", { text })),
      h("button", { class: ["btn", danger && "danger"], type: "button", id, onclick }, button));

  async function startAgain() {
    if (!(await confirmTyped({ title: "Start my work again", instruction: "Delete all your work?", text: `Your projects, code, progress and settings are deleted from ${here}. Your name, class, microcontroller and courses stay. This can't be undone.`, word: "RESET", button: "Delete my work" }))) return;
    await wipeWork();
    forgetBrowserKeys({ keepDevice: true });
    await messageBox({ title: "Circuit Pathways", instruction: "Your work is gone.", text: "You're ready to start again." });
    go("#/");
  }

  async function removeCourses() {
    if (!(await confirmTyped({ title: "Remove my courses", instruction: "Take all courses away?", text: `Your list of courses is cleared, and any course files that were added to ${here} are deleted. The courses that come with Circuit Pathways are still there to add again.`, word: "REMOVE", button: "Remove courses" }))) return;
    try { await resetPi({ added_courses: true }); } catch (err) { return messageBox({ title: "Circuit Pathways", kind: "error", instruction: "That didn't work.", text: err.message }); }
    const d = readDevice();
    if (d) writeDevice({ ...d, courses: [], guide: {} });
    go("#/");
  }

  async function nextStudent() {
    if (!(await confirmTyped({ title: "Get ready for the next student", instruction: arduinoOnly ? "Clear Circuit Pathways for someone new?" : "Wipe this Pi for someone new?", text: `This deletes the name, class, microcontroller, every project and every course added to ${here}. The next student starts from the welcome screen. This can't be undone.`, word: "WIPE", button: arduinoOnly ? "Clear it all" : "Wipe this Pi" }))) return;
    try { await resetPi({ added_courses: true }); } catch { /* the Pi's own courses folder is the only thing that can fail: carry on */ }
    await wipeWork();
    forgetBrowserKeys({ keepDevice: false });
    location.href = "/#/welcome";
    location.reload();
  }

  frame(root, dev, {
    menu: openMenu, title: "Reset", crumbs: [{ label: "Home", href: "#/" }, { label: "Reset" }],
    body: h("div", { class: "reset" },
      h("h1", { text: "Reset" }),
      h("p", { class: "home-lead", text: `Everything you do is saved on ${here}. Use these to start again, or to get ${here} ready for someone else.` }),
      card("reset-save", "save", "Save my work first", "Make a copy of all your work as a file you can keep on a USB stick. Do this before you reset anything.", "Save my work to a file", () => saveWork(dev)),
      card("reset-work", "back", "Start my work again", "Deletes your projects, code and progress. You stay signed in as you.", "Start my work again...", startAgain, true),
      card("reset-courses", "parts", "Remove my courses", `Clears your course list and deletes course files that were added to ${here}.`, "Remove my courses...", removeCourses, true),
      card("reset-all", "warn", "Next student", `Wipes everything: name, class, microcontroller, work and added courses. For when someone else will use ${here}.`, arduinoOnly ? "Clear it all..." : "Wipe this Pi...", nextStudent, true)),
  });
}
