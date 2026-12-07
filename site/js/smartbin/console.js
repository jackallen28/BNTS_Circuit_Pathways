// The programming window: a much-simplified ArduinoPath window, shown as slides (one click moves on; the visitor never
// types). The guide's text box says what's happening and little flashing markers point at the part it's about.
//
//   Button and LED: what Circuit Pathways is; what students get at each level (advanced: a blank canvas, moderate:
//   the plan, beginner: a scaffold with gaps); then a beginner at work: a hint, the pin numbers, then real code words
//   (OUTPUT, digitalWrite), a spelling clue for digitalwrite, the fix and the checklist; the simulator; the real bin.
//   Smart bin program: the moderate level. The student writes setup() but forgets the library; the clue points to
//   #include <Servo.h>; then a hint, and the closed loop in code (measure, decide, act); the simulator; the real bin.
//
// The clues are ArduinoPath's own (content/arduinopath/errors.json). "Upload to the bin" doesn't compile anything:
// the showcase program is already on the bin's Arduino, and this tells it which test to run (so there's no waiting).
// Every word is in copy.json; the programs are here.

import { h, icon, fill } from "/arduinopath/js/dom.js";
import { frame, codeView, slides, sleep } from "./ui.js";
import { setMode, onBin, binReady, binStatus } from "./link.js";
import { t } from "./copy.js";

const LEVELS = ["advanced", "moderate", "beginner"];
const PARTS = "/arduinopath/parts"; // the Fritzing parts ArduinoPath already uses (CC BY-SA 3.0, see content/arduinopath/parts/LICENSE-fritzing.md)

// ------------------------------------------------------------------ the two programs

const LED_CODE = {
  advanced: "// Goal: the LED is on while the button is held down.\n\nvoid setup() {\n\n}\n\nvoid loop() {\n\n}\n",
  moderate: "const int BUTTON_PIN = 2;   // the button is in port D2\nconst int LED_PIN = 4;      // the LED is in port D4\n\nvoid setup() {\n  // set the button as an input and the LED as an output\n}\n\nvoid loop() {\n  // if the button reads HIGH, turn the LED on\n  // otherwise, turn the LED off\n}\n",
  beginner: "const int BUTTON_PIN = ___;   // button: port D2\nconst int LED_PIN = ___;      // LED: port D4\n\nvoid setup() {\n  pinMode(BUTTON_PIN, INPUT);\n  pinMode(LED_PIN, ___);\n}\n\nvoid loop() {\n  if (digitalRead(BUTTON_PIN) == HIGH) {\n    ___(LED_PIN, HIGH);   // on\n  } else {\n    digitalWrite(LED_PIN, LOW);    // off\n  }\n}\n",
};

const BIN_CODE = {
  advanced: "// Goal: when a hand is closer than 15 cm, open the lid,\n// wait 3 seconds, then close it.\n\nvoid setup() {\n\n}\n\nvoid loop() {\n\n}\n",
  moderate: "// 1. use the Servo library\n@include\nconst int RANGER_PIN = 7;   // sensor: port D7\nconst int SERVO_PIN = 5;    // lid servo: port D5\n// 2. make a servo called lid\n@object\nlong readCm(int pin) { ... }   // given: measures cm\n\nvoid setup() {\n  // 3. attach the servo, then close the lid (90)\n@setup\n}\n\nvoid loop() {\n  // 4. measure the distance\n  // 5. under 15 cm? open (0), wait 3 s, close (90)\n@loop\n}\n",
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

function ledSim(ui) {
  const button = grove("button", t("led.sim.button"), "sim-button-mod");
  const led = grove("led", t("led.sim.led"), "sim-led-mod");
  led.id = "sim-led";
  const btnVal = h("span", { class: "sim-val", id: "sim-button", text: t("live.released") });
  const ledVal = h("span", { class: "sim-val", id: "sim-led-val", text: t("live.off") });
  fill(ui.sim, simLegend(), simShell(button, led), readings([[t("led.live.button"), btnVal], [t("led.live.led"), ledVal]]));
  const set = (on) => {
    led.classList.toggle("on", on);
    button.classList.toggle("on", on);
    btnVal.textContent = on ? t("live.pressed") : t("live.released");
    ledVal.textContent = on ? t("live.on") : t("live.off");
  };
  return {
    play: () => loop(ui.sim, async () => { set(true); await sleep(1500); set(false); await sleep(1100); }),
  };
}

function binSim(ui) {
  const ranger = grove("hc-sr04", t("bin.sim.ranger"), "sim-ranger-mod");
  ranger.id = "sim-ranger";
  const servo = grove("servo", t("bin.sim.servo"), "sim-servo-mod");
  const dist = h("span", { class: "sim-val", id: "sim-distance", text: "52 cm" });
  const lid = h("span", { class: "sim-val", id: "sim-lid", text: t("bin.sim.closed") });
  fill(ui.sim, simLegend(), simShell(ranger, servo), readings([[t("bin.sim.distance"), dist], [t("bin.sim.lid"), lid]]));
  // a hand: the sensor sees it, the lid opens; the hand goes, and 3 seconds later the lid closes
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
      await sleep(3000);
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
  const res = await setMode(mode);
  ui.status.textContent = res.ok ? t("console.uploaded") : res.message;
  return res;
}

/** The test with the real bin: what to do, and live readings. It says so when it works. */
function testPanel(ui, id, worked) {
  const cells = id === "led"
    ? [["button", t("led.live.button"), t("live.released")], ["led", t("led.live.led"), t("live.off")]]
    : [["dist", t("bin.live.distance"), "–"], ["lid", t("bin.live.lid"), t("live.closed")]];
  const vals = Object.fromEntries(cells.map(([k, , v]) => [k, h("span", { class: "sb-live-val", id: `live-${k}`, text: v })]));
  const result = h("div", { class: "sb-test-result", role: "status" });
  const box = helper(ui, t("test.title"),
    h("div", { class: "note info sb-test-prompt" }, icon("about"), h("span", { text: t(`${id}.test.prompt`) })),
    h("dl", { class: "sb-live" }, cells.flatMap(([k, name]) => [h("dt", { text: name }), h("dd", {}, vals[k])])),
    result);
  box.classList.add("sb-test");
  const set = (k, text, lit) => { if (vals[k]) { vals[k].textContent = text; vals[k].classList.toggle("lit", lit); } };
  let done = false;
  const stop = onBin((e) => {
    if (!box.isConnected) return stop();
    if (e.type !== "line") return;
    const l = e.line;
    if (l === "BUTTON DOWN") set("button", t("live.pressed"), true);
    if (l === "BUTTON UP") set("button", t("live.released"), false);
    if (l === "LED ON") set("led", t("live.on"), true);
    if (l === "LED OFF") set("led", t("live.off"), false);
    if (l.startsWith("DIST ")) set("dist", `${l.slice(5)} cm`, Number(l.slice(5)) < 15);
    if (l === "LID OPEN") set("lid", t("live.open"), true);
    if (l === "LID CLOSED") set("lid", t("live.closed"), false);
    if (!done && l === worked) {
      done = true;
      fill(result, h("div", { class: "note sb-worked" }, icon("check"), h("span", { text: t(`${id}.test.worked`) })));
    }
  });
  if (!binReady()) {
    fill(result, h("div", { class: "note safety" }, icon("warn"), h("span", { text: `${t("test.notConnected")} ${binStatus().problem ?? ""}`.trim() })));
  }
  return box;
}

// ------------------------------------------------------------------ the tours

const slide = (id, n, more) => ({ title: t(`${id}.s${n}.title`), text: t(`${id}.s${n}.text`), ...more });

/** Button and LED: Circuit Pathways, the three levels, then a beginner at work. */
export function ledTour(root, { next, onExit }) {
  const ui = consoleWindow("led", LED_CODE);
  const page = frame(root, { step: "led", onExit, body: ui.win });
  ui.setLevel("advanced");
  const sim = ledSim(ui);
  const gap = (i) => ui.view.gap(i);
  let hint = null;
  let found = null;
  slides(page, [
    slide("led", 1, {
      items: [1, 2, 3, 4].map((n) => t(`led.s1.item.${n}`)),
      marks: () => [{ el: ui.instructions, n: 1 }, { el: ui.codePane, n: 2 }, { el: ui.sim, n: 3 }, { el: ui.levelBar, n: 4 }],
    }),
    slide("led", 2, { show: () => ui.setLevel("advanced"), marks: () => [ui.level, ui.codePane, ui.hints] }),
    slide("led", 3, { show: () => ui.setLevel("moderate"), marks: () => [ui.level, ui.view.line("// if the button"), ui.view.line("// set the button")] }),
    slide("led", 4, { show: () => ui.setLevel("beginner"), marks: () => [ui.level, gap(0), gap(1), gap(2), gap(3), ui.hints] }),
    slide("led", 5, { show: () => { hint = openHint(ui, t("led.hint.1")); }, marks: () => [hint, gap(0), gap(1)] }),
    slide("led", 6, {
      show: async (ctx) => { await ui.view.typeGap(0, "2", ctx); await ui.view.typeGap(1, "4", ctx); },
      marks: () => [gap(0), gap(1)],
    }),
    slide("led", 7, { show: () => { hint = openHint(ui, t("led.hint.2")); }, marks: () => [hint, gap(2), gap(3)] }),
    slide("led", 8, {
      show: async (ctx) => {
        await ui.view.typeGap(2, "OUTPUT", ctx);
        await ui.view.typeGap(3, "digitalwrite", ctx);
        await press(ui.check, ctx);
        gap(3).classList.add("wrong");
        found = ui.view.line("(LED_PIN, HIGH)");
        found?.classList.add("sb-clue-line");
        clue(ui, t("led.clue.title"), t("led.clue.text"));
        ui.status.textContent = t("console.clueFound");
      },
      marks: () => [ui.helper.querySelector("#clue"), gap(3)],
    }),
    slide("led", 9, {
      show: async (ctx) => {
        await ui.view.typeGap(3, "digitalWrite", ctx);
        found?.classList.remove("sb-clue-line");
        await press(ui.check, ctx);
        passed(ui);
        await tickAll(ui, ctx);
      },
      marks: () => [ui.checklist, gap(3)],
    }),
    slide("led", 10, {
      show: () => { ui.helper.hidden = true; ui.sim.hidden = false; sim.play(); },
      marks: () => [ui.sim],
    }),
    slide("led", 11, {
      show: async (ctx) => { await upload(ui, "led", ctx); testPanel(ui, "led", "LED ON"); },
      marks: () => [ui.helper.querySelector(".sb-test-prompt")],
    }),
  ], { onDone: next, last: t("led.s11.button") });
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
          "    delay(3000);       // wait 3 seconds",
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
