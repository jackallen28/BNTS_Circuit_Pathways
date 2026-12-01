// PiPath in the browser: signs in the student from the start screen (no login), routing and start-up.
import "/shared/smartbin-bar.js";
import { h, fill } from "./dom.js";
import { state } from "./state.js";
import { api, catalog, config, storageIsTemporary } from "./api.js";
import { takePiFromUrl, adoptPiId } from "/shared/thispi.js";
import { readDevice, takePendingHelp, signInDevice, getReturn, boardById, startUrl } from "/shared/device.js";

takePiFromUrl(); // opened from a Raspberry Pi's own shortcut
import { pickerScreen } from "./screens/picker.js";
import { workspaceScreen } from "./screens/workspace.js";
import { openSettings } from "./dialogs/settings.js";
import { messageBox } from "./widgets/window.js";
import { warmUp } from "./runtime/shared.js";
import { lessonKey } from "./progress.js";

const root = document.getElementById("app");
const dev = readDevice();
let cleanup = null;

function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

const goStart = () => { location.href = getReturn() || "/"; };

async function loadProgress() {
  // (a course's lessons aren't in the catalogue, but their progress is kept all the same)
  state.progress = Object.fromEntries((await api.progress()).map((p) => [lessonKey(p.project_id), p.data]));
}

async function route() {
  cleanup?.();
  cleanup = null;
  const hash = location.hash || "#/";
  document.documentElement.style.setProperty("--code-size", `${state.me?.settings?.code_size ?? 15}px`);
  const common = {
    openSettings: (opts) => openSettings({ ...opts, onChanged: () => {} }),
    logOut: goStart,
    onHome: () => { loadProgress().finally(() => go("#/activities")); },
  };
  if (hash === "#/free") {
    cleanup = await workspaceScreen(root, { lessonId: null, ...common, onHome: goStart });
    return;
  }
  const m = /^#\/activity\/([a-z0-9_]+)$/.exec(hash);
  if (m) {
    const id = m[1];
    const inList = state.catalog.projects.some((p) => p.id === id);
    cleanup = await workspaceScreen(root, {
      lessonId: id, ...common,
      // a lesson from the Getting started list goes back to that list; a course's lesson goes back to its course
      onHome: inList ? common.onHome : goStart,
      openSettings: () => openSettings({ startTab: "help", projectId: inList ? id : null }),
      nextActivity: (open) => {
        if (!inList) return null;
        const i = state.catalog.projects.findIndex((p) => p.id === id);
        const next = state.catalog.projects.slice(i + 1).find((p) => p.status === "ready");
        if (open && next) loadProgress().finally(() => go(`#/activity/${next.id}`));
        return next;
      },
    });
    return;
  }
  warmUp();
  if (hash !== "#/activities") history.replaceState(null, "", "#/activities");
  pickerScreen(root, {
    openActivity: (id) => go(`#/activity/${id}`),
    openSettings: () => openSettings({ onChanged: route }),
    goHome: () => { location.href = "/"; },
  });
  document.title = "PiPath";
}

/** What the start screen decided: the help a course asked for (once), and a sensible start. */
function applyDevice(s) {
  const asked = takePendingHelp();
  return { ...s, help_level: asked || s.help_level || "beginner" };
}

async function start() {
  if (!dev || boardById(dev.board)?.app !== "pipath") {
    // nobody has started yet, or the microcontroller isn't a Raspberry Pi: the start screen sorts that out
    location.replace(startUrl());
    return;
  }
  await adoptPiId();
  try {
    [state.catalog, state.config] = await Promise.all([catalog(), config()]);
  } catch (err) {
    fill(root, h("main", { class: "desktop" }, h("div", { class: "note error", text: `PiPath can't start: ${err.message}` })));
    return;
  }
  try {
    state.me = await signInDevice(api, dev, { applySettings: applyDevice });
    await loadProgress();
  } catch (err) {
    await messageBox({ instruction: "Your profile couldn't be opened.", text: err.message });
    location.href = "/";
    return;
  }
  window.addEventListener("hashchange", route);
  route();
  if (await storageIsTemporary()) {
    messageBox({ instruction: "Your browser isn't keeping your work", text: ["This browser window can't save your work between visits (a private window does this).", "Use Settings > My work > Save my work before you close it, or open Circuit Pathways in a normal window."] });
  }
}

start();
