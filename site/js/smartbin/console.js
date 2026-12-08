// The programming window: a much-simplified ArduinoPath window, shown as slides (one click moves on; the visitor never
// types). The guide's text box says what's happening and little flashing markers point at the part it's about.
//
//   Hello world: what Circuit Pathways is; the three levels (advanced: a blank canvas, moderate: the plan, beginner:
//   a scaffold with gaps); then a beginner at work on every coder's first program, on the bin's OLED screen: a hint,
//   the text size and println, the message with its closing " forgotten (a clue), the fix and the checklist; the
//   simulator; then Upload, and a little arrow pointing down to the real OLED screen (on the Arduino's Grove shield,
//   beside the bin), which writes Hello world!.
//   Smart bin program (the authentic challenge): the moderate level. The student writes setup() but forgets the
//   library; the clue points to #include <Servo.h>; then a hint, and the closed loop in code (measure, decide, act);
//   the simulator; the real bin.
//
// The clues are ArduinoPath's own (content/arduinopath/errors.json). "Upload" doesn't compile anything:
// the showcase program is already on the bin's Arduino, and this tells it which test to run (so there's no waiting).
// Every word is in copy.json; the programs are here.

import { h, icon, fill } from "/arduinopath/js/dom.js";
import { frame, codeView, slides, sleep, attention } from "./ui.js";
import { setMode, onBin, binReady } from "./link.js";
import { t } from "./copy.js";

const LEVELS = ["advanced", "moderate", "beginner"];
const PARTS = "/arduinopath/parts"; // the Fritzing parts ArduinoPath already uses (CC BY-SA 3.0, see content/arduinopath/parts/LICENSE-fritzing.md)

// ------------------------------------------------------------------ the two programs

// The beginner's Hello world is the one on the slides: it compiles for an Uno and writes Hello world! on the Grove
// OLED (tests/js/showcase-copy.test.js runs it in ArduinoPath's simulator).
const HELLO_CODE = {
  advanced: "// Goal: make the OLED screen say Hello world!\n\nvoid setup() {\n\n}\n\nvoid loop() {\n\n}\n",
  moderate: "#include <Adafruit_SSD1306.h>   // the screen's library\n\nAdafruit_SSD1306 screen(128, 64);   // 128 x 64 dots\n\nvoid setup() {\n  // 1. switch the screen on (its address is 0x3C)\n  // 2. wipe it clean, and choose the colour and size\n  // 3. write Hello on one line and world! on the next\n  // 4. show it\n}\n\nvoid loop() {\n}\n",
  beginner: "#include <Adafruit_SSD1306.h>   // the screen's library\n\nAdafruit_SSD1306 screen(128, 64);   // 128 x 64 dots\n\nvoid setup() {\n  screen.begin(SSD1306_SWITCHCAPVCC, 0x3C);   // switch it on\n  screen.clearDisplay();        // wipe it clean\n  screen.setTextColor(WHITE);\n  screen.setTextSize(___);        // how big: 1, 2 or 3\n  screen.setCursor(0, 16);      // where to start\n  screen.___(\"Hello\");        // line 1\n  screen.println(___);          // line 2: your message\n  screen.display();             // show it!\n}\n\nvoid loop() {\n}\n",
};
export const HELLO_ANSWERS = ["2", "println", "\"world!\""];
const HELLO_SHOWN = "Hello\nworld!"; // what the screen shows: size 2 letters are 12 dots wide, so it takes two lines

const BIN_CODE = {
  advanced: "// Goal: when a hand is closer than 15 cm, open the lid,\n// wait 5 seconds, then close it.\n\nvoid setup() {\n\n}\n\nvoid loop() {\n\n}\n",
  moderate: "// 1. use the Servo library\n@include\nconst int RANGER_PIN = 7;   // sensor: port D7\nconst int SERVO_PIN = 5;    // lid servo: port D5\n// 2. make a servo called lid\n@object\nlong readCm(int pin) { ... }   // given: measures cm\n\nvoid setup() {\n  // 3. attach the servo, then close the lid (90)\n@setup\n}\n\nvoid loop() {\n  // 4. measure the distance\n  // 5. under 15 cm? open (0), wait 5 s, close (90)\n@loop\n}\n",
};

// ------------------------------------------------------------------ the window

function consoleWindow(id, code) {
  const levelBtns = LEVELS.map((l) => h("span", { class: "tool sb-level", "data-level": l, "aria-pressed": "false", text: t(`console.level.${l}`) }));
  const ui = {
    levelBar: h("div", { class: "sb-levels", role: "group", "aria-label": t("console.levelLabel") }, h("span", { class: "sb-level-label", text: t("console.levelLabel") }), levelBtns),
    check: h("span", { class: "tool", id: "check" }, icon("check"), t("console.check")),
    upload: h("span", { class: "tool", id: "upload" }, icon("upload"), t("console.upload")),
    goal: h("div", { class: "sb-goal" }),
    checklist: h("ul", { class: "sb-checklist", id: "checklist" }, [1, 2, 3].map((n) => h("li", { text: t(`${id}.check.${n}`) }))),
    hints: h("fieldset", { class: "groupbox sb-hints", id: "hints" }),
    code: h("div", { class: "sb-code-box", id: "code" }),
    helper: h("section", { class: "groupbox sb-helper", id: "helper", hidden: true }),
    sim: h("section", { class: "groupbox sb-sim", id: "sim", "aria-label": t("console.sim") }),
    status: h("span", { class: "cell grow", id: "console-status" }),
  };
  ui.instructions = h("section", { class: "sb-pane sb-instructions", id: "instructions", "aria-label": t("console.instructions") },
    h("div", { class: "sb-pane-title", text: t("console.instructions") }), ui.goal,
    h("fieldset", { class: "groupbox" }, h("legend", { text: t("console.checklist") }), ui.checklist), ui.hints);
  ui.codePane = h("section", { class: "sb-pane sb-code-pane", id: "code-pane", "aria-label": "Code" },
    h("div", { class: "sb-pane-title" }, h("span", { text: t(`${id}.file`) }), h("span", { class: "sb-pane-sub", text: "C++ · Arduino Uno" })), ui.code);
  ui.side = h("section", { class: "sb-pane sb-side", id: "side" }, ui.helper, ui.sim);
  ui.win = h("div", { class: "window sb-console", id: "console" },
    h("div", { class: "titlebar" }, icon("app", "app-icon"), h("span", { class: "title", text: t(`${id}.window`) })),
    h("div", { class: "toolbar sb-toolbar" }, ui.check, ui.upload, h("span", { class: "spacer" }), ui.levelBar),
    h("div", { class: "sb-panes", id: "panes" }, ui.instructions, h("div", { class: "sb-work", id: "work" }, ui.codePane, ui.side)),
    h("div", { class: "statusbar" }, h("span", { class: "cell", text: "Arduino Uno" }), ui.status));
  /** Shows the level: what a student starts with. */
  ui.setLevel = (level) => {
    levelBtns.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.level === level)));
    ui.level = levelBtns.find((b) => b.dataset.level === level);
    fill(ui.goal, h("p", { class: "sb-level-now" }, `${t("console.levelNow")} `, h("b", { text: t(`console.level.${level}`) })), h("p", { text: t(`${id}.task.${level}`) }));
    fill(ui.hints, h("legend", { text: t("console.hints") }), h("p", { class: "sb-locked" }, icon(level === "beginner" ? "about" : "warn"), h("span", { text: t(`${id}.hints.${level}`) })));
    ui.hintList = h("ol", { class: "sb-hint-list" });
    ui.hints.append(ui.hintList);
    ui.view = codeView(code[level]);
    fill(ui.code, ui.view.el);
    ui.code.classList.remove("sb-fade");
    void ui.code.offsetWidth;
    ui.code.classList.add("sb-fade");
    markChecks(ui, 0);
  };
  return ui;
}

/** A hint opens in the instructions (the newest one glows). Returns it. */
function openHint(ui, text) {
  ui.hintList.querySelectorAll("li").forEach((li) => li.classList.remove("new"));
  const li = h("li", { class: "new", text });
  ui.hintList.append(li);
  li.scrollIntoView?.({ block: "nearest" });
  return li;
}

/** The side panel's top box: a clue, a pass, or the test with the real bin. Hides the simulator while it shows. */
function helper(ui, legend, ...body) {
  fill(ui.helper, h("legend", { text: legend }), ...body);
  ui.helper.hidden = false;
  ui.sim.hidden = true;
  attention(ui.helper);
  return ui.helper;
}

function clue(ui, title, text, hint) {
  return helper(ui, t("console.clues"),
    h("div", { class: "note sb-clue", id: "clue" }, icon("warn"),
      h("div", {}, h("b", { text: title }), h("p", { text }), hint ? h("p", { class: "sb-clue-hint" }, h("b", { text: `${t("console.hint")}: ` }), hint) : null)));
}

function passed(ui) {
  return helper(ui, t("console.clues"), h("div", { class: "note sb-worked" }, icon("check"), h("span", { text: t("console.noClues") })));
}

/** A toolbar button being pressed (by the student we're watching). */
async function press(btn, ctx) {
  btn.classList.add("sb-press");
  await ctx.pause(450);
  btn.classList.remove("sb-press");
}

function markChecks(ui, n) {
  [...ui.checklist.children].forEach((li, i) => li.classList.toggle("ok", i < n));
}

async function tickAll(ui, ctx) {
  for (let i = 1; i <= 3; i++) { markChecks(ui, i); await ctx.pause(350); }
  ui.status.textContent = t("console.checked");
}

// ------------------------------------------------------------------ the simulators (a view of what the program will do)

/** A Grove module: a generic Fritzing part on a Grove board, with its port. */
function grove(part, label, cls = "") {
  return h("figure", { class: ["grove-mod", cls] },
    h("div", { class: "grove-board" }, h("img", { src: `${PARTS}/${part}/breadboard.svg`, alt: "" }), h("span", { class: "grove-glow", "aria-hidden": "true" })),
    h("figcaption", { text: label }));
}

function simShell(...modules) {
  return h("div", { class: "sim-view" },
    h("img", { class: "sim-uno", src: `${PARTS}/boards/uno/breadboard.svg`, alt: "Arduino Uno" }),
    h("div", { class: "sim-mods" }, ...modules));
}

const readings = (pairs) => h("dl", { class: "sim-readings" }, pairs.flatMap(([name, el]) => [h("dt", { text: name }), h("dd", {}, el)]));
const simLegend = () => h("legend", {}, t("console.sim"), h("span", { class: "sb-pane-sub", text: ` (${t("console.simSub")})` }));

/** Runs fn again and again while the simulator is on the screen. */
async function loop(el, fn) {
  while (el.isConnected && !el.closest("[hidden]")) await fn();
}

/** A Grove OLED screen: black glass on a Grove board, with words on it (white, like the real one). */
function oledScreen(id) {
  const words = h("span", { class: "oled-words", id });
  return { el: h("div", { class: "oled-glass" }, words), words };
}

/** Writes the message on a screen one letter at a time, as the real OLED screen does. */
async function writeOn(words, text, ms = 140) {
  for (let n = 0; n <= text.length && words.isConnected; n++) {
    words.textContent = text.slice(0, n);
    await sleep(ms);
  }
}

function helloSim(ui) {
  const screen = oledScreen("sim-oled");
  const mod = h("figure", { class: "grove-mod sim-oled-mod" },
    h("div", { class: "grove-board oled-board" }, screen.el),
    h("figcaption", { text: t("hello.sim.oled") }));
  fill(ui.sim, simLegend(), simShell(mod));
  return {
    play: () => loop(ui.sim, async () => { await writeOn(screen.words, HELLO_SHOWN); await sleep(2600); screen.words.textContent = ""; await sleep(500); }),
  };
}

function binSim(ui) {
  const ranger = grove("hc-sr04", t("bin.sim.ranger"), "sim-ranger-mod");
  ranger.id = "sim-ranger";
  const servo = grove("servo", t("bin.sim.servo"), "sim-servo-mod");
  const dist = h("span", { class: "sim-val", id: "sim-distance", text: "52 cm" });
  const lid = h("span", { class: "sim-val", id: "sim-lid", text: t("bin.sim.closed") });
  fill(ui.sim, simLegend(), simShell(ranger, servo), readings([[t("bin.sim.distance"), dist], [t("bin.sim.lid"), lid]]));
  // a hand: the sensor sees it, the lid opens; the hand goes, and 5 seconds later the lid closes
  return {
    play: () => loop(ui.sim, async () => {
      ranger.classList.add("on");
      dist.textContent = "8 cm";
      await sleep(250);
      lid.textContent = t("bin.sim.open");
      servo.classList.add("on");
      await sleep(1300);
      ranger.classList.remove("on");
      dist.textContent = "52 cm";
      await sleep(5000);
      lid.textContent = t("bin.sim.closed");
      servo.classList.remove("on");
      await sleep(1400);
    }),
  };
}

// ------------------------------------------------------------------ sending it to the bin, and testing it

async function upload(ui, mode, ctx) {
  await press(ui.upload, ctx);
  ui.status.textContent = t("console.uploading");
  if (!binReady()) {
    // no bin (or it isn't ready): the tour carries on just the same, with the simulator's run in the test panel.
    // The top bar's chip says the bin isn't connected; nobody is asked to check anything.
    await ctx.pause(600);
    ui.status.textContent = t("console.uploadedSim");
    return { ok: false, offline: true };
  }
  const res = await setMode(mode);
  ui.status.textContent = res.ok ? t("console.uploaded") : t("console.uploadedSim");
  return res;
}

/**
 * The test with the real bin: what to do, and live readings. It says so when it works. With no bin, the same panel
 * plays what the real one would do (the same steps and values), and asks nobody to check anything.
 */
function testPanel(ui, id, worked) {
  const real = binReady();
  const cells = id === "hello"
    ? [["screen", t("hello.live.screen"), t("hello.live.blank")]]
    : [["dist", t("bin.live.distance"), "–"], ["lid", t("bin.live.lid"), t("live.closed")]];
  const vals = Object.fromEntries(cells.map(([k, , v]) => [k, h("span", { class: "sb-live-val", id: `live-${k}`, text: v })]));
  const result = h("div", { class: "sb-test-result", role: "status" });
  // with no bin, the simulator's drawing plays it too (the board and its parts), so there's still something to watch
  let picture = null, screen = null, ranger = null, servo = null;
  if (!real) {
    if (id === "hello") {
      screen = oledScreen("test-oled");
      picture = simShell(h("figure", { class: "grove-mod sim-oled-mod" },
        h("div", { class: "grove-board oled-board" }, screen.el), h("figcaption", { text: t("hello.sim.oled") })));
    } else {
      ranger = grove("hc-sr04", t("bin.sim.ranger"), "sim-ranger-mod");
      servo = grove("servo", t("bin.sim.servo"), "sim-servo-mod");
      picture = simShell(ranger, servo);
    }
    picture.classList.add("sb-test-picture");
  }
  const box = helper(ui, t(real ? "test.title" : "test.titleSim"),
    h("div", { class: "note info sb-test-prompt" }, icon("about"), h("span", { text: t(real ? `${id}.test.prompt` : `${id}.test.promptSim`) })),
    picture,
    h("dl", { class: "sb-live" }, cells.flatMap(([k, name]) => [h("dt", { text: name }), h("dd", {}, vals[k])])),
    result);
  box.classList.add("sb-test");
  const set = (k, text, lit) => {
    if (vals[k]) { vals[k].textContent = text.replace("\n", " "); vals[k].classList.toggle("lit", lit); }
    if (k === "screen" && screen) screen.words.textContent = text;
    if (k === "dist" && ranger) ranger.classList.toggle("on", lit);
    if (k === "lid" && servo) servo.classList.toggle("on", lit);
  };
  let done = false;
  const stop = onBin((e) => {
    if (!box.isConnected) return stop();
    if (e.type !== "line") return;
    const l = e.line;
    if (l.startsWith("OLED ") && l !== "OLED MISSING") set("screen", l.slice(5), true);
    if (l === "OLED MISSING") fill(result, h("div", { class: "note safety" }, icon("warn"), h("span", { text: t("hello.test.missing") })));
    if (l.startsWith("DIST ")) set("dist", `${l.slice(5)} cm`, Number(l.slice(5)) < 15);
    if (l === "LID OPEN") set("lid", t("live.open"), true);
    if (l === "LID CLOSED") set("lid", t("live.closed"), false);
    if (!done && l === worked) {
      done = true;
      fill(result, h("div", { class: "note sb-worked" }, icon("check"), h("span", { text: t(`${id}.test.worked`) })));
    }
  });
  if (!real) {
    const say = (text) => fill(result, h("div", { class: "note sb-worked" }, icon("check"), h("span", { text })));
    (async () => {
      const here = () => box.isConnected && !done;
      if (id === "hello") {
        await sleep(400);
        for (let n = 1; n <= HELLO_SHOWN.length && here(); n++) { set("screen", HELLO_SHOWN.slice(0, n), true); await sleep(140); }
      } else {
        await sleep(600);
        if (here()) { set("dist", "52 cm", false); await sleep(900); }
        if (here()) { set("dist", "8 cm", true); await sleep(250); }
        if (here()) { set("lid", t("live.open"), true); await sleep(1300); }
        if (here()) { set("dist", "52 cm", false); await sleep(5000); }
        if (here()) set("lid", t("live.closed"), false);
      }
      if (here()) { done = true; say(t(`${id}.test.workedSim`)); }
    })();
  }
  return box;
}

// ------------------------------------------------------------------ the tours

const slide = (id, n, more) => ({ title: t(`${id}.s${n}.title`), text: t(`${id}.s${n}.text`), ...more });

/**
 * A little hand-drawn arrow in the guide's text box, pointing down at the real OLED screen (plugged into the Grove
 * shield, under this display), with a few words: the visitor's cue to look at it. It goes with the slide.
 */
function pointAtBin(page) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 60 74");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("sb-point-arrow");
  for (const d of ["M33 4 C 25 20, 39 36, 30 66", "M17 52 C 23 58, 27 63, 30 68 C 34 62, 39 57, 45 52"]) {
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  const el = h("div", { class: "sb-point", id: "point-at-bin", role: "note" }, h("span", { class: "sb-point-words", text: t("hello.arrow") }), svg);
  const guide = page.querySelector("#guide");
  guide.insertBefore(el, guide.querySelector(".sb-guide-go"));
  guide.classList.add("sb-guide-pointing");
  attention(el);
  return el;
}

/** Hello world: Circuit Pathways, the three levels, then a beginner writes every coder's first program. */
export function helloTour(root, { next, onExit }) {
  const ui = consoleWindow("hello", HELLO_CODE);
  const page = frame(root, { step: "hello", onExit, body: ui.win });
  ui.setLevel("advanced");
  const sim = helloSim(ui);
  const gap = (i) => ui.view.gap(i);
  let hint = null;
  let found = null;
  slides(page, [
    slide("hello", 1, {
      items: [1, 2, 3, 4].map((n) => t(`hello.s1.item.${n}`)),
      marks: () => [{ el: ui.instructions, n: 1 }, { el: ui.codePane, n: 2 }, { el: ui.sim, n: 3 }, { el: ui.levelBar, n: 4 }],
    }),
    slide("hello", 2, {
      // the levels, one after another: what each student starts with
      show: async (ctx) => {
        for (const level of LEVELS) {
          ui.setLevel(level);
          if (level !== "beginner") await ctx.pause(1700);
        }
      },
      marks: () => [ui.levelBar, ui.codePane],
    }),
    slide("hello", 3, { marks: () => [ui.view.line("#include"), gap(0), gap(1), gap(2), ui.hints] }),
    slide("hello", 4, { show: () => { hint = openHint(ui, t("hello.hint.1")); }, marks: () => [hint, gap(0), gap(1)] }),
    slide("hello", 5, {
      show: async (ctx) => { await ui.view.typeGap(0, HELLO_ANSWERS[0], ctx); await ui.view.typeGap(1, HELLO_ANSWERS[1], ctx); },
      marks: () => [gap(0), gap(1)],
    }),
    slide("hello", 6, {
      show: async (ctx) => {
        await ui.view.typeGap(2, HELLO_ANSWERS[2].slice(0, -1), ctx); // the closing " is forgotten
        await press(ui.check, ctx);
        gap(2).classList.add("wrong");
        found = ui.view.line("// line 2");
        found?.classList.add("sb-clue-line");
        clue(ui, t("hello.clue.title"), t("hello.clue.text"), t("hello.clue.hint"));
        ui.status.textContent = t("console.clueFound");
      },
      marks: () => [ui.helper.querySelector("#clue"), gap(2)],
    }),
    slide("hello", 7, {
      show: async (ctx) => {
        await ui.view.typeGap(2, HELLO_ANSWERS[2], ctx);
        found?.classList.remove("sb-clue-line");
        await press(ui.check, ctx);
        passed(ui);
        await tickAll(ui, ctx);
      },
      marks: () => [ui.checklist, gap(2)],
    }),
    slide("hello", 8, {
      show: () => { ui.helper.hidden = true; ui.sim.hidden = false; sim.play(); },
      marks: () => [ui.sim],
    }),
    slide("hello", 9, { marks: () => [ui.upload] }),
    slide("hello", 10, {
      show: async (ctx) => {
        await upload(ui, "hello", ctx);
        testPanel(ui, "hello", "OLED Hello world!");
        if (binReady()) pointAtBin(page); // (only when there's a real screen to look at)
      },
      marks: () => [ui.helper.querySelector(".sb-test-prompt")],
    }),
  ], { onDone: next, last: t("hello.s10.button") });
}

/** The smart bin program, at the moderate level: a library, then the closed loop in code. */
export function binTour(root, { next, onExit }) {
  const ui = consoleWindow("bin", BIN_CODE);
  const page = frame(root, { step: "bin", onExit, body: ui.win });
  ui.setLevel("moderate");
  const sim = binSim(ui);
  let lines = [];
  let hint = null;
  let found = null;
  slides(page, [
    slide("bin", 1, {
      marks: () => [ui.level, ui.view.line("// 1."), ui.view.line("// 3."), ui.view.line("readCm(int pin)")],
    }),
    slide("bin", 2, {
      show: async (ctx) => {
        lines = await ui.view.typeLines("object", ["Servo lid;"], ctx);
        lines.push(...await ui.view.typeLines("setup", ["  lid.attach(SERVO_PIN);", "  lid.write(90);"], ctx));
      },
      marks: () => lines,
    }),
    slide("bin", 3, {
      show: async (ctx) => {
        await press(ui.check, ctx);
        found = ui.view.line("Servo lid;");
        found?.classList.add("sb-clue-line");
        clue(ui, t("bin.clue.title"), t("bin.clue.text"), t("bin.clue.hint"));
        ui.status.textContent = t("console.clueFound");
      },
      marks: () => [ui.helper.querySelector("#clue"), found, ui.view.line("// 1.")],
    }),
    slide("bin", 4, {
      show: async (ctx) => {
        lines = await ui.view.typeLines("include", ["#include <Servo.h>"], ctx);
        found?.classList.remove("sb-clue-line");
        await press(ui.check, ctx);
        passed(ui);
        markChecks(ui, 2);
        ui.status.textContent = "";
      },
      marks: () => [...lines, ui.checklist.children[1]],
    }),
    slide("bin", 5, { show: () => { hint = openHint(ui, t("bin.hint.1")); }, marks: () => [hint, ui.view.line("// 4."), ui.view.line("// 5.")] }),
    slide("bin", 6, {
      show: async (ctx) => {
        lines = await ui.view.typeLines("loop", [
          "  long cm = readCm(RANGER_PIN);",
          "  if (cm > 0 && cm < 15) {",
          "    lid.write(0);      // open",
          "    delay(5000);       // wait 5 seconds",
          "    lid.write(90);     // close",
          "  }",
        ], ctx);
        await press(ui.check, ctx);
        await tickAll(ui, ctx);
      },
      marks: () => [lines[1], ui.checklist],
    }),
    slide("bin", 7, {
      show: () => { ui.helper.hidden = true; ui.sim.hidden = false; sim.play(); },
      marks: () => [ui.sim],
    }),
    slide("bin", 8, {
      show: async (ctx) => { await upload(ui, "bin", ctx); testPanel(ui, "bin", "LID OPEN"); },
      marks: () => [ui.helper.querySelector(".sb-test-prompt")],
    }),
  ], { onDone: next, last: t("bin.s8.button") });
}
