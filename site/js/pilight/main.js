// The Light Monitor showcase: a guided tour of Circuit Pathways for teachers, built around the Raspberry Pi itself,
// with a Grove light sensor and a Grove OLED screen on its Base Hat. Its words are in /pilight/copy.json.
//
//   #/        the start screen (the real OLED screen runs its demo; the page mirrors it)
//   #/kit     meet the kit, and what a scaffold is
//   #/hello   Hello world on the OLED screen: the three levels, then type it (or press Next)
//   #/light   the light monitor: three lines of Python, the simulator, then the real sensor and screen
//   #/more    where it goes next
//
// Each step is slides. Every slide can be passed with Next, or the visitor can type the answer (nothing typed is ever
// run). Esc: the first one leaves a text box, the next goes back to the start screen (Esc on the start screen does
// nothing: Alt+F4 closes the kiosk). After 30 seconds with nobody there, a box counts down 5 seconds and goes back to the
// start screen. It keeps nothing about anyone: no names, no saves, no accounts.

import { loadSprites, h, clear } from "/arduinopath/js/dom.js";
import { connect, setMode } from "./link.js";
import { loadCopy } from "./copy.js";
import { createIdle } from "./idle.js";
import { unspot, useIdle, isTyping } from "./ui.js";
import { homeScreen, kitScreen, moreScreen } from "./screens.js";
import { helloTour, lightTour } from "./console.js";

const root = document.getElementById("app");

let visit = 0; // goes up each time the route changes, so a tour that's still running knows it's been left

const atHome = () => (location.hash || "#/") === "#/";

function go(hash) {
  if (location.hash === hash || (hash === "#/" && atHome())) route();
  else location.hash = hash;
}

const idle = createIdle({ onTimeout: () => finish(), enabled: () => !atHome() });
useIdle(idle.hold);

/** Back to the start: the screen goes back to its demo, and everything typed goes (it is only on the page). */
function finish() {
  unspot();
  setMode("demo");
  go("#/");
}

async function route() {
  const me = ++visit;
  unspot();
  idle.touch();
  const part = (location.hash || "#/").replace(/^#\//, "").split("/")[0];
  const left = () => me !== visit; // the visitor has moved on
  const onExit = finish;
  const after = (hash) => () => { if (!left()) go(hash); };
  switch (part) {
    case "kit": return kitScreen(root, { next: after("#/hello"), onExit });
    case "hello": return helloTour(root, { next: after("#/light"), onExit });
    case "light": return lightTour(root, { next: after("#/more"), onExit });
    case "more": return moreScreen(root, { finish, onExit });
    default:
      idle.stop();
      setMode("demo");
      return homeScreen(root, { begin: () => go("#/kit") });
  }
}

/** Esc: leave the text box; then go back to the start screen. On the start screen it does nothing. */
function onEscape(e) {
  if (e.key !== "Escape") return;
  e.preventDefault();
  if (idle.asking()) { idle.touch(); return; }
  const el = document.activeElement;
  if (isTyping(el)) { el.blur(); return; }
  if (!atHome()) finish();
}

async function start() {
  try {
    await Promise.all([loadSprites(["/arduinopath/img/icons.svg"]), loadCopy()]);
    connect();
    window.addEventListener("keydown", onEscape, true);
    window.addEventListener("hashchange", route);
    // a mouse and a kiosk: no right-click menu (except in a box you type in), and pictures don't drag
    window.addEventListener("contextmenu", (e) => { if (!e.target.closest?.("input")) e.preventDefault(); });
    window.addEventListener("dragstart", (e) => e.preventDefault());
    await route();
  } catch (err) {
    clear(root).append(h("div", { class: "note error", role: "alert" }, `The showcase couldn't start: ${err.message}`));
  }
}

start();
