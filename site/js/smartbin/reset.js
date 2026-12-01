// Reset: put this Pi back to the welcome screen. Everything the student did (both apps' work, what they picked) is
// deleted from this browser, on this Pi. It can be reached from every screen, including inside the apps.

import { h, icon } from "/arduinopath/js/dom.js";
import { openDialog } from "/arduinopath/js/widgets/window.js";
import { wipeWork } from "/js/shell/progress.js";

const PREFIXES = ["circuitpathways.", "pipath.", "arduinopath."];

/** Deletes everything this student kept in this browser. */
export async function forgetEverything() {
  await wipeWork();
  for (const store of [globalThis.localStorage, globalThis.sessionStorage]) {
    try {
      for (const k of Object.keys(store)) if (PREFIXES.some((p) => k.startsWith(p))) store.removeItem(k);
    } catch { /* fine */ }
  }
}

/** Asks first. Resolves true if everything was deleted. */
export function resetDialog() {
  const d = openDialog({
    title: "Reset", iconName: "warn",
    content: h("div", {},
      h("div", { class: "instruction", text: "Start again?" }),
      h("p", { text: "This deletes everything you've made on this Pi and takes you back to the start." })),
    buttons: [
      h("button", { class: "btn default", type: "button", id: "reset-cancel", onclick: () => d.close(false) }, "Keep my work"),
      h("button", { class: "btn danger", type: "button", id: "reset-go", onclick: () => d.close(true) }, icon("warn"), "Start again"),
    ],
  });
  return d.result.then(async (yes) => {
    if (yes !== true) return false;
    await forgetEverything();
    return true;
  });
}
