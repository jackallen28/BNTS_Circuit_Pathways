// The Smart Bin showcase: a guided tour of Circuit Pathways for teachers, built around the smart bin. Its words are
// in /smartbin/copy.json.
//
//   #/          the screensaver (the bin runs its demo: a hand opens it, and its OLED screen says hello)
//   #/build     students build the bin, and learn systems thinking
//   #/hello     Circuit Pathways and Hello world on the bin's OLED screen: the three levels, then a beginner's hints,
//               gaps and a clue, then Upload (an arrow points at the real screen)
//   #/bin       the bin's own program at the moderate level: a missing library, then the closed loop in code
//   #/more      where the smart bin goes next
//
// After Begin, it's slides: one click anywhere moves on (the visitor never types). The guide's text box at the
// bottom says what's happening, and little flashing markers point at the parts it's about.
//
// It keeps nothing about anyone: there are no names, no saves and no accounts. Finish, or a few minutes with nobody
// touching it, goes back to the screensaver and puts the bin back on its demo.

import { loadSprites, h, clear } from "/arduinopath/js/dom.js";
import { connect, onBin, setMode } from "./link.js";
import { loadCopy } from "./copy.js";
import { unspot } from "./ui.js";
import { screensaver, buildScreen, moreScreen } from "./screens.js";
import { helloTour, binTour } from "./console.js";

const root = document.getElementById("app");
const IDLE_MS = 180_000;

let visit = 0; // goes up each time the route changes, so a tour that's still running knows it's been left

function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

function finish() {
  unspot();
  setMode("demo");
  go("#/");
}

async function route() {
  const me = ++visit;
  unspot();
  const part = (location.hash || "#/").replace(/^#\//, "").split("/")[0];
  const left = () => me !== visit; // the visitor has moved on
  const onExit = finish;
  const after = (hash) => () => { if (!left()) go(hash); };
  switch (part) {
    case "build": return buildScreen(root, { next: after("#/hello"), onExit });
    case "pathways": case "led": return go("#/hello"); // (older links)
    case "hello": return helloTour(root, { next: after("#/bin"), onExit });
    case "bin": return binTour(root, { next: after("#/more"), onExit });
    case "more": return moreScreen(root, { finish, onExit });
    default:
      setMode("demo");
      return screensaver(root, { begin: () => go("#/build") });
  }
}

// back to the screensaver when nobody has touched it for a while (the bin saying something counts: someone's there)
let idle = 0;
function awake() {
  clearTimeout(idle);
  idle = setTimeout(() => { if ((location.hash || "#/") !== "#/") finish(); }, IDLE_MS);
}

async function start() {
  try {
    await Promise.all([loadSprites(["/arduinopath/img/icons.svg"]), loadCopy()]);
    connect();
    for (const ev of ["pointerdown", "keydown", "wheel", "touchstart"]) window.addEventListener(ev, awake, { passive: true });
    onBin((e) => { if (e.type === "line" && !e.line.startsWith("DIST")) awake(); });
    awake();
    window.addEventListener("hashchange", () => { awake(); route(); });
    // a touch screen: a long press opens no menu, and pictures don't drag
    window.addEventListener("contextmenu", (e) => { if (!e.target.closest?.("input")) e.preventDefault(); });
    window.addEventListener("dragstart", (e) => e.preventDefault());
    await route();
  } catch (err) {
    clear(root).append(h("div", { class: "note error", role: "alert" }, `The showcase couldn't start: ${err.message}`));
  }
}

start();
