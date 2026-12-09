// The start screen: welcome (name, class, microcontroller), then Free play, Getting started projects or a course.
// It never asks for an account. Everything is kept in this browser, on this Pi.

import { loadSprites, h, clear } from "/arduinopath/js/dom.js";
import { readDevice, takeWhoFromUrl, boardById } from "/shared/device.js";
import { arduinoOnly } from "/shared/edition.js";
import { takePiFromUrl, adoptPiId } from "/shared/thispi.js";
import { welcomeScreen, boardScreen } from "./welcome.js";
import { homeScreen, menuDialog } from "./home.js";
import { addCourseScreen, courseScreen, guideScreen } from "./courses.js";
import { resetScreen, saveWork } from "./reset.js";

takePiFromUrl(); // opened from the Pi's own shortcut
takeWhoFromUrl(); // ...which also says who is logged in, when the Pi knows (a classroom system)
const root = document.getElementById("app");

function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

async function route() {
  const dev = readDevice();
  const hash = location.hash || "#/";
  if (!dev) {
    welcomeScreen(root, { done: () => go("#/") });
    if (hash !== "#/welcome") history.replaceState(null, "", "#/welcome");
    return;
  }
  const openMenu = () => menuDialog({ go, onSave: () => saveWork(dev) });
  const ctx = { dev, openMenu, go };
  if (arduinoOnly && boardById(dev.board)?.family !== "arduino" && hash !== "#/board") return go("#/board"); // only Arduino boards here
  const parts = hash.replace(/^#\//, "").split("/").filter(Boolean).map(decodeURIComponent);
  switch (parts[0]) {
    case "add": return addCourseScreen(root, ctx);
    case "board": return boardScreen(root, { dev, done: () => go("#/"), cancel: () => go("#/") });
    case "reset": return resetScreen(root, ctx);
    case "course":
      if (parts[2]) return guideScreen(root, { ...ctx, id: parts[1], task: parts[2] });
      if (parts[1]) return courseScreen(root, { ...ctx, id: parts[1] });
      return go("#/");
    case "welcome": return go("#/");
    default:
      return homeScreen(root, ctx);
  }
}

async function start() {
  await loadSprites(["/arduinopath/img/icons.svg"]);
  await adoptPiId();
  window.addEventListener("hashchange", route);
  try {
    await route();
  } catch (err) {
    clear(root).append(h("div", { class: "note error", role: "alert" }, `Circuit Pathways couldn't start: ${err.message}`));
  }
}

start();
