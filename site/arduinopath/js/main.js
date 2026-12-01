// ArduinoPath's web app: starts up, signs in the student from the start screen (no login), then shows the right
// screen for the address (#/projects, #/project/<id>, #/freeplay).

import "/shared/smartbin-bar.js";
import { api, storageIsTemporary } from "./api.js";
import { takePiFromUrl, adoptPiId } from "/shared/thispi.js";
import { readDevice, takePendingHelp, signInDevice, getReturn, boardById, startUrl } from "/shared/device.js";

takePiFromUrl(); // opened from a Raspberry Pi's own shortcut
import { h, clear, loadSprites } from "./dom.js";
import { state } from "./state.js";
import { messageBox } from "./widgets/window.js";
import { pickerScreen } from "./screens/picker.js";
import { workspaceScreen } from "./screens/workspace.js";
import { openSettings } from "./dialogs/settings.js";

const root = document.getElementById("app");
let cleanup = null;
let routing = Promise.resolve();
const dev = readDevice();

const goStart = () => { location.href = getReturn() || "/"; };

function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

async function leaveScreen() {
  const fn = cleanup;
  cleanup = null;
  if (fn) {
    try {
      await fn();
    } catch {
      // Leaving must never get stuck.
    }
  }
}

function route() {
  routing = routing.then(async () => {
    await leaveScreen();
    const hash = location.hash || "#/";
    const [, page, id] = hash.split("/");
    switch (page) {
      case "project":
      case "freeplay": {
        const pid = page === "freeplay" ? "freeplay" : decodeURIComponent(id || "");
        // a project from the Getting started list goes back to that list; a course's project goes back to its course
        const fromList = pid === "freeplay" ? false : state.catalogue.projects.some((p) => p.id === pid);
        cleanup = workspaceScreen(root, {
          projectId: pid,
          openSettings,
          back: () => (fromList ? go("#/projects") : goStart()),
        });
        break;
      }
      default:
        if (hash !== "#/projects") history.replaceState(null, "", "#/projects");
        cleanup = pickerScreen(root, {
          openSettings,
          goHome: () => { location.href = "/"; },
          openProject: (pid) => go(`#/project/${encodeURIComponent(pid)}`),
        });
    }
    document.title = "ArduinoPath";
  });
  return routing;
}

/** What the start screen decided: the board, and (once) the help a course asked for. */
function applyDevice(s) {
  const asked = takePendingHelp();
  const next = { ...s, help_level: asked || s.help_level || "beginner", coding: s.coding || "text" };
  if (state.catalogue.boards.some((b) => b.id === dev.board) && next.board !== dev.board) {
    next.board = dev.board;
    next.board_variant = "";
  }
  return next;
}

async function start() {
  if (!dev || boardById(dev.board)?.app !== "arduinopath") {
    // nobody has started yet, or the board is a Raspberry Pi or micro:bit: the start screen sorts that out
    location.replace(startUrl());
    return;
  }
  await loadSprites(["img/icons.svg"]);
  await adoptPiId();
  try {
    [state.info, state.catalogue] = await Promise.all([api.info(), api.catalogue()]);
  } catch (err) {
    clear(root).append(h("div", { class: "logon" },
      h("main", { class: "logon-stage" },
        h("h1", { text: "ArduinoPath can't start" }),
        h("p", { class: "logon-lead", text: err.message }),
        h("button", { class: "pill", type: "button", onclick: () => location.reload() }, "Try again"))));
    return;
  }
  try {
    state.me = await signInDevice(api, dev, { applySettings: applyDevice });
  } catch (err) {
    await messageBox({ kind: "error", instruction: "Your profile couldn't be opened.", text: err.message });
    location.href = "/";
    return;
  }
  window.addEventListener("hashchange", route);
  route();
  if (await storageIsTemporary()) {
    messageBox({
      kind: "info",
      instruction: "Your browser isn't keeping your work",
      text: ["This browser window can't save your work between visits (a private window does this).",
        "Use Settings > Save my work before you close it, or open Circuit Pathways in a normal window."],
    });
  }
}

start();
