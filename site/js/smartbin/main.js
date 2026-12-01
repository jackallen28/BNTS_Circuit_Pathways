// The Smart Bin beta (the locked-down Circuit Pathways): welcome, microcontroller, how coding feels, then the projects.
// It never asks for a name or a class. The same device record Circuit Pathways keeps is used, so PiPath and
// ArduinoPath sign in by themselves and the work stays in this browser, on this Pi.

import { loadSprites, h, clear } from "/arduinopath/js/dom.js";
import { readDevice, startDevice, setBoard, addCourse, writeDevice } from "/shared/device.js";
import { takePiFromUrl, adoptPiId } from "/shared/thispi.js";
import { choiceByBoard } from "./boards.js";
import { welcomeScreen, pickScreen, confidenceScreen, CONFIDENCE } from "./welcome.js";
import { homeScreen } from "./home.js";
import { resetDialog } from "./reset.js";

takePiFromUrl();
const root = document.getElementById("app");

// Nobody types a name here: the device record just needs something to be valid.
const WHO = { names: ["Maker"], klass: "Smart Bin" };

function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

/** Tells the apps where the help should start, from how coding feels. They pick it up once, and adapt from there. */
function startHelp(dev) {
  const level = CONFIDENCE.find((c) => c.id === dev.confidence)?.level ?? "beginner";
  const choice = choiceByBoard(dev.board);
  if (choice) addCourse(choice.course, level);
}

async function route() {
  const dev = readDevice();
  const choice = dev ? choiceByBoard(dev.board) : null;
  const hash = location.hash || "#/";
  const part = hash.replace(/^#\//, "").split("/")[0];

  if (part === "reset") { // from inside an app: ask, then start again
    history.replaceState(null, "", "#/home");
    if (await resetDialog()) return go("#/");
    return history.length > 1 ? history.back() : route(); // not now: back to where they were
  }
  if (!dev || !choice || !dev.confidence) {
    if (part === "pick") return pick(dev);
    if (part === "feel" && dev?.board) return feel(dev);
    return welcomeScreen(root, { next: () => go("#/pick") });
  }
  switch (part) {
    case "pick": return pick(dev);
    case "feel": return feel(dev);
    default:
      return homeScreen(root, { choice, dev, go, afterReset: () => go("#/") });
  }
}

function pick(dev) {
  pickScreen(root, {
    value: dev ? choiceByBoard(dev.board)?.id : "",
    back: dev ? () => go("#/home") : () => go("#/"),
    chosen: (c) => {
      const now = readDevice();
      if (now) setBoard(c.board);
      else startDevice({ ...WHO, board: c.board });
      const d = readDevice();
      if (d && !d.confidence) return go("#/feel");
      startHelp(readDevice());
      go("#/home");
    },
  });
}

function feel(dev) {
  confidenceScreen(root, {
    value: dev.confidence,
    back: () => go("#/pick"),
    chosen: (c) => {
      const d = readDevice();
      writeDevice({ ...d, confidence: c.id });
      startHelp(readDevice());
      go("#/home");
    },
  });
}

async function start() {
  await loadSprites(["/arduinopath/img/icons.svg"]);
  await adoptPiId();
  window.addEventListener("hashchange", route);
  try {
    await route();
  } catch (err) {
    clear(root).append(h("div", { class: "note error", role: "alert" }, `Smart Bin couldn't start: ${err.message}`));
  }
}

start();
