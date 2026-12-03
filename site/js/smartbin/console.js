// "Explore Circuit Pathways": a much-simplified ArduinoPath window, with a guide that points at each part.
//
//   The button and LED: a look around the window, the same project at three levels (advanced, moderate, then
//   beginner, by itself), then the visitor fills the colour-coded gaps one at a time, checks the code, watches it in
//   the simulator, sends it to the bin and tests it with the real button.
//   The smart bin program: the same idea without typing: the levels, each gap explained in turn, the simulator, then
//   the bin and a real hand.
//
// "Upload to the bin" doesn't compile anything: the showcase program is already on the bin's Arduino, and this tells
// it which test to run (so there's no waiting). Every word is in copy.json; the programs are here.

import { h, icon, fill } from "/arduinopath/js/dom.js";
import { frame, vistaWindow, codeView, spotlight, unspot, sleep } from "./ui.js";
import { setMode, waitForLine, onBin, binReady, binStatus } from "./link.js";
import { t } from "./copy.js";

const LEVEL_MS = 2600;
const LEVELS = ["advanced", "moderate", "beginner"];
const PARTS = "/arduinopath/parts"; // the Fritzing parts ArduinoPath already uses (CC BY-SA 3.0, see content/arduinopath/parts/LICENSE-fritzing.md)

// ------------------------------------------------------------------ the two programs

const LED_CODE = {
  advanced: "// Goal: the LED is on while the button is held down.\n\nvoid setup() {\n\n}\n\nvoid loop() {\n\n}\n",
  moderate: "const int BUTTON_PIN = 2;   // the button is in port D2\nconst int LED_PIN = 4;      // the LED is in port D4\n\nvoid setup() {\n  // set the button as an input and the LED as an output\n}\n\nvoid loop() {\n  // if the button reads HIGH, turn the LED on\n  // otherwise, turn the LED off\n}\n",
  beginner: "const int BUTTON_PIN = ___;   // the button is in port D2\nconst int LED_PIN = ___;      // the LED is in port D4\n\nvoid setup() {\n  pinMode(BUTTON_PIN, INPUT);\n  pinMode(LED_PIN, OUTPUT);\n}\n\nvoid loop() {\n  if (digitalRead(BUTTON_PIN) == HIGH) {\n    digitalWrite(LED_PIN, HIGH);   // on\n  } else {\n    digitalWrite(LED_PIN, LOW);    // off\n  }\n}\n",
};

const READ_CM = "long readCm(int pin) { ... }      // measures distance (provided)";
const BIN_CODE = {
  advanced: "#include <Servo.h>\n\n// Goal: when a hand is closer than 15 cm, open the lid,\n// wait 3 seconds, then close it.\n\nvoid setup() {\n\n}\n\nvoid loop() {\n\n}\n",
  moderate: `#include <Servo.h>\n\nconst int RANGER_PIN = 7;   // the ultrasonic sensor is in port D7\nconst int SERVO_PIN = 5;    // the lid's servo is in port D5\nServo lid;\n\n${READ_CM}\n\nvoid setup() {\n  // attach the servo, then close the lid (90 degrees)\n}\n\nvoid loop() {\n  // measure the distance\n  // if it is less than 15 cm: open (0), wait 3 seconds, close (90)\n}\n`,
  beginner: `#include <Servo.h>\n\nconst int RANGER_PIN = ___;   // the ultrasonic sensor is in port D7\nconst int SERVO_PIN = ___;    // the lid's servo is in port D5\nServo lid;\n\n${READ_CM}\n\nvoid setup() {\n  lid.attach(SERVO_PIN);\n  lid.write(90);                 // closed\n}\n\nvoid loop() {\n  long cm = readCm(RANGER_PIN);\n  if (cm > 0 && cm < ___) {      // a hand is close\n    lid.write(0);                // open\n    delay(3000);                 // wait 3 seconds\n    lid.write(90);               // close\n  }\n  delay(100);\n}\n`,
};

const project = (id) => ({
  id,
  mode: id,
  code: id === "led" ? LED_CODE : BIN_CODE,
  answers: id === "led" ? ["2", "4"] : ["7", "5", "15"],
  hints: id === "led" ? 3 : 2,
  gaps() { return this.answers.map((answer, i) => ({ answer, label: t(`${id}.gap.${i + 1}.label`), why: t(`${id}.gap.${i + 1}.why`) })); },
});

// ------------------------------------------------------------------ the window

function consoleWindow(p) {
  const levelBtns = LEVELS.map((l) => h("button", { class: "tool sb-level", type: "button", "data-level": l, "aria-pressed": "false", tabindex: -1, text: t(`console.level.${l}`) }));
  const ui = {
    levelBar: h("div", { class: "sb-levels", role: "group", "aria-label": t("console.levelLabel") }, h("span", { class: "sb-level-label", text: t("console.levelLabel") }), levelBtns),
    check: h("button", { class: "tool", type: "button", id: "check", disabled: true }, icon("check"), t("console.check")),
    upload: h("button", { class: "tool", type: "button", id: "upload", disabled: true }, icon("upload"), t("console.upload")),
    goal: h("div", { class: "sb-goal" }),
    checklist: h("ul", { class: "sb-checklist" }, [1, 2, 3].map((n) => h("li", { text: t(`${p.id}.check.${n}`) }))),
    hints: h("fieldset", { class: "groupbox sb-hints" }, h("legend", { text: t("console.hints") })),
    code: h("div", { class: "sb-code-box" }),
    helper: h("section", { class: "groupbox sb-helper", "aria-label": t("console.gaps") }),
    sim: h("section", { class: "groupbox sb-sim", "aria-label": t("console.sim") }),
    status: h("span", { class: "cell grow", id: "console-status" }),
  };
  ui.instructions = h("section", { class: "sb-pane sb-instructions", id: "instructions", "aria-label": t("console.instructions") },
    h("div", { class: "sb-pane-title", text: t("console.instructions") }), ui.goal,
    h("fieldset", { class: "groupbox" }, h("legend", { text: t("console.checklist") }), ui.checklist), ui.hints);
  ui.codePane = h("section", { class: "sb-pane sb-code-pane", id: "code-pane", "aria-label": "Code" },
    h("div", { class: "sb-pane-title" }, h("span", { text: t(`${p.id}.file`) }), h("span", { class: "sb-pane-sub", text: "C++ · Arduino Uno" })), ui.code);
  ui.side = h("section", { class: "sb-pane sb-side", id: "side" }, ui.helper, ui.sim);
  ui.work = h("div", { class: "sb-work", id: "work" }, ui.codePane, ui.side);
  ui.panes = h("div", { class: "sb-panes", id: "panes" }, ui.instructions, ui.work);
  ui.win = h("div", { class: "window sb-console", id: "console" },
    h("div", { class: "titlebar" }, icon("app", "app-icon"), h("span", { class: "title", text: t(`${p.id}.window`) })),
    h("div", { class: "toolbar sb-toolbar" }, ui.check, ui.upload, h("span", { class: "spacer" }), ui.levelBar),
    ui.panes,
    h("div", { class: "statusbar" }, h("span", { class: "cell", text: "Arduino Uno" }), ui.status));
  ui.setLevel = (level, { gapMode = "blank" } = {}) => {
    levelBtns.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.level === level)));
    ui.win.dataset.level = level;
    fill(ui.goal, h("p", { class: "sb-level-now" }, `${t("console.levelNow")} `, h("b", { text: t(`console.level.${level}`) })), h("p", { text: t(`${p.id}.task.${level}`) }));
    fill(ui.hints, h("legend", { text: t("console.hints") }), level !== "beginner"
      ? h("p", { class: "sb-locked" }, icon("warn"), h("span", { text: t(`${p.id}.hints.${level}`) }))
      : h("ol", {}, Array.from({ length: p.hints }, (_, i) => h("li", { text: t(`${p.id}.hint.${i + 1}`) }))));
    const view = codeView(p.code[level], { gaps: level === "beginner" ? p.gaps() : [], mode: gapMode });
    fill(ui.code, view.el);
    ui.inputs = view.inputs;
    ui.code.classList.remove("sb-fade");
    void ui.code.offsetWidth;
    ui.code.classList.add("sb-fade");
  };
  return ui;
}

/** The side panel's gap cards: each gap, in its colour, and what goes in it. */
function gapCards(ui, gaps) {
  fill(ui.helper,
    h("legend", {}, t("console.gaps"), h("span", { class: "sb-pane-sub", text: ` (${t("console.gapsSub")})` })),
    h("ol", { class: "sb-answers" }, gaps.map((g, i) => h("li", { class: `gap-c${i}`, "data-gap": i },
      h("span", { class: "sb-answer", text: g.answer }), h("span", {}, h("b", { text: g.label }), h("br"), g.why)))));
}

function cardState(ui, i, state) {
  ui.helper.querySelectorAll("li[data-gap]").forEach((li) => li.classList.remove("now"));
  const li = ui.helper.querySelector(`li[data-gap="${i}"]`);
  li?.classList.add(state);
}

function markChecks(ui, n) {
  [...ui.checklist.children].forEach((li, i) => li.classList.toggle("ok", i < n));
}

// ------------------------------------------------------------------ the simulators (a view of what the program will do)

/** A Grove module: a generic Fritzing part on a Grove board, with its port. */
function grove(part, label, cls = "") {
  return h("figure", { class: ["grove-mod", cls] },
    h("div", { class: "grove-board" }, h("img", { src: `${PARTS}/${part}/breadboard.svg`, alt: "" }), h("span", { class: "grove-glow", "aria-hidden": "true" })),
    h("figcaption", { text: label }));
}

function simShell(ui, ...modules) {
  return h("div", { class: "sim-view" },
    h("img", { class: "sim-uno", src: `${PARTS}/boards/uno/breadboard.svg`, alt: "Arduino Uno" }),
    h("div", { class: "sim-mods" }, ...modules));
}

function ledSim(ui) {
  const button = grove("button", t("led.sim.button"), "sim-button-mod");
  const led = grove("led", t("led.sim.led"), "sim-led-mod");
  led.id = "sim-led";
  const press = h("button", { class: "btn", type: "button", id: "sim-press", disabled: true }, t("led.sim.press"));
  const note = h("p", { class: "sim-note", text: t("led.sim.wait") });
  fill(ui.sim, h("legend", {}, t("console.sim"), h("span", { class: "sb-pane-sub", text: ` (${t("console.simSub")})` })),
    simShell(ui, button, led), h("div", { class: "sim-controls" }, press), note);
  let pressedOnce = null;
  const pressed = new Promise((r) => { pressedOnce = r; });
  const set = (on) => {
    led.classList.toggle("on", on);
    button.classList.toggle("on", on);
    if (on) pressedOnce();
  };
  press.addEventListener("pointerdown", () => set(true));
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) press.addEventListener(ev, () => set(false));
  press.addEventListener("keydown", (e) => { if (e.key === " " || e.key === "Enter") set(true); });
  press.addEventListener("keyup", () => set(false));
  return {
    enable() { press.disabled = false; note.textContent = t("led.sim.ready"); },
    pressed,
  };
}

function binSim(ui) {
  const ranger = grove("hc-sr04", t("bin.sim.ranger"), "sim-ranger-mod");
  ranger.id = "sim-ranger";
  const servo = grove("servo", t("bin.sim.servo"), "sim-servo-mod");
  const dist = h("span", { class: "sim-val", id: "sim-distance", text: "52 cm" });
  const lid = h("span", { class: "sim-val", id: "sim-lid", text: t("bin.sim.closed") });
  const sense = h("button", { class: "btn", type: "button", id: "sim-sense" }, t("bin.sim.sense"));
  fill(ui.sim, h("legend", {}, t("console.sim"), h("span", { class: "sb-pane-sub", text: ` (${t("console.simSub")})` })),
    simShell(ui, ranger, servo),
    h("dl", { class: "sim-readings" }, h("dt", { text: t("bin.sim.distance") }), h("dd", {}, dist), h("dt", { text: t("bin.sim.lid") }), h("dd", {}, lid)),
    h("div", { class: "sim-controls" }, sense));
  let closeTimer = 0;
  let awayTimer = 0;
  const run = () => {
    // a hand: the sensor sees it, the lid opens; the hand goes after a moment, and 3 seconds later the lid closes
    ranger.classList.add("on");
    dist.textContent = "8 cm";
    lid.textContent = t("bin.sim.open");
    servo.classList.add("on");
    clearTimeout(closeTimer);
    clearTimeout(awayTimer);
    awayTimer = setTimeout(() => {
      ranger.classList.remove("on");
      dist.textContent = "52 cm";
      closeTimer = setTimeout(() => { lid.textContent = t("bin.sim.closed"); servo.classList.remove("on"); }, 3000);
    }, 1200);
  };
  sense.addEventListener("click", run);
  return { sense: run, button: sense };
}

// ------------------------------------------------------------------ sending it to the bin, and testing it

async function upload(ui, p) {
  ui.upload.disabled = true;
  ui.status.replaceChildren(t("console.uploading"), " ", h("span", { class: "progress sb-upload-bar" }, h("span", {})));
  const [res] = await Promise.all([setMode(p.mode), sleep(1300)]);
  ui.status.textContent = res.ok ? t("console.uploaded") : res.message;
  return res;
}

/** The test with the real bin: live readings, and a prompt. Resolves when the visitor moves on. */
function testPanel(ui, p, { waitFor }) {
  const cells = p.id === "led"
    ? [["button", t("led.live.button"), t("live.released")], ["led", t("led.live.led"), t("live.off")]]
    : [["dist", t("bin.live.distance"), "–"], ["lid", t("bin.live.lid"), t("live.closed")]];
  const vals = Object.fromEntries(cells.map(([k, , v]) => [k, h("span", { class: "sb-live-val", id: `live-${k}`, text: v })]));
  const result = h("div", { class: "sb-test-result", role: "status" });
  const carry = h("button", { class: "btn", type: "button", id: "carry-on" }, t("test.skip"));
  fill(ui.helper,
    h("legend", { text: t("test.title") }),
    h("div", { class: "note info sb-test-prompt" }, icon("about"), h("span", { text: t(`${p.id}.test.prompt`) })),
    h("dl", { class: "sb-live" }, cells.flatMap(([k, name]) => [h("dt", { text: name }), h("dd", {}, vals[k])])),
    result, h("div", { class: "sb-actions" }, carry));
  ui.helper.classList.add("sb-test");
  ui.helper.id = "test";
  ui.sim.hidden = true; // the real bin now
  const set = (k, text, lit) => { if (vals[k]) { vals[k].textContent = text; vals[k].classList.toggle("lit", lit); } };
  const stop = onBin((e) => {
    if (e.type !== "line") return;
    const l = e.line;
    if (l === "BUTTON DOWN") set("button", t("live.pressed"), true);
    if (l === "BUTTON UP") set("button", t("live.released"), false);
    if (l === "LED ON") set("led", t("live.on"), true);
    if (l === "LED OFF") set("led", t("live.off"), false);
    if (l.startsWith("DIST ")) set("dist", `${l.slice(5)} cm`, Number(l.slice(5)) < 15);
    if (l === "LID OPEN") set("lid", t("live.open"), true);
    if (l === "LID CLOSED") set("lid", t("live.closed"), false);
  });
  if (!binReady()) {
    fill(result, h("div", { class: "note safety" }, icon("warn"), h("span", { text: `${t("test.notConnected")} ${binStatus().problem ?? ""}`.trim() })));
  }
  return new Promise((resolve) => {
    carry.onclick = () => { stop(); resolve(); };
    waitFor().then((ok) => {
      if (!ok || !carry.isConnected) return;
      fill(result, h("div", { class: "note sb-worked" }, icon("check"), h("span", { text: t(`${p.id}.test.worked`) })));
      carry.textContent = t(`${p.id}.test.next`);
      carry.className = "btn default";
      carry.focus();
    });
  });
}

// ------------------------------------------------------------------ the tours

async function cycleLevels(ui, p) {
  await spotlight(ui.levelBar, { title: t("console.levels.title"), text: t("console.levels.text"), button: t("console.levels.button"), place: "below" });
  for (const level of LEVELS) {
    ui.setLevel(level);
    await spotlight(ui.win, { title: t(`console.level.${level}`), text: t(`${p.id}.level.${level}`), button: false, auto: LEVEL_MS, place: "bl" });
  }
}

const clickOf = (el) => new Promise((resolve) => { el.onclick = resolve; });

/** The button and LED: the whole process, with the visitor typing. */
export async function ledTour(root, { next, onExit }) {
  const p = project("led");
  const ui = consoleWindow(p);
  frame(root, { step: "led", onExit, body: ui.win });
  ui.setLevel("advanced");
  const gaps = p.gaps();
  gapCards(ui, gaps);
  ui.helper.hidden = true;
  const sim = ledSim(ui);

  await spotlight(ui.win, { title: t("led.intro.title"), text: t("led.intro.text"), place: "center" });
  await spotlight(ui.instructions, { title: t("led.tour.instructions.title"), text: t("led.tour.instructions.text"), place: "right" });
  await spotlight(ui.hints, { title: t("led.tour.hints.title"), text: t("led.tour.hints.text"), place: "right" });
  await spotlight(ui.codePane, { title: t("led.tour.code.title"), text: t("led.tour.code.text"), place: "below" });
  await spotlight(ui.sim, { title: t("led.tour.sim.title"), text: t("led.tour.sim.text"), place: "left" });
  await cycleLevels(ui, p);

  // the visitor fills the gaps, one at a time, each in its own colour
  ui.setLevel("beginner", { gapMode: "fill" });
  ui.helper.hidden = false;
  ui.inputs.forEach((inp) => { inp.disabled = true; });
  for (let i = 0; i < gaps.length; i++) {
    const inp = ui.inputs[i];
    inp.disabled = false;
    inp.classList.add("now");
    cardState(ui, i, "now");
    spotlight(ui.work, { title: `${t("led.gapNote.title")}: ${i + 1}/${gaps.length}`, text: t(`led.gap.${i + 1}.note`), button: false, place: "bl" });
    inp.focus();
    await new Promise((resolve) => {
      inp.addEventListener("input", function typed() {
        const v = inp.value.trim();
        const right = v === gaps[i].answer;
        inp.classList.toggle("wrong", v !== "" && !right && v.length >= gaps[i].answer.length);
        ui.status.textContent = inp.classList.contains("wrong") ? t("console.notQuite") : "";
        if (right) { inp.removeEventListener("input", typed); resolve(); }
      });
    });
    inp.classList.remove("now", "wrong");
    inp.classList.add("right");
    inp.readOnly = true;
    cardState(ui, i, "done");
  }
  unspot();

  // check the code
  ui.check.disabled = false;
  spotlight(ui.check, { title: t("led.checkNote.title"), text: t("led.checkNote.text"), button: false, place: "below" });
  await clickOf(ui.check);
  unspot();
  ui.check.disabled = true;
  for (let i = 1; i <= 3; i++) { markChecks(ui, i); await sleep(350); }
  ui.status.textContent = t("console.checked");

  // watch it in the simulator
  sim.enable();
  spotlight(ui.sim, { title: t("led.simNote.title"), text: t("led.simNote.text"), button: false, place: "left" });
  await sim.pressed;
  await sleep(900);
  unspot();

  // send it to the bin, then test it
  ui.upload.disabled = false;
  spotlight(ui.upload, { title: t("led.uploadNote.title"), text: t("led.uploadNote.text"), button: false, place: "below" });
  await clickOf(ui.upload);
  unspot();
  await upload(ui, p);
  await testPanel(ui, p, { waitFor: () => waitForLine((l) => l === "LED ON") });
  next();
}

/** The smart bin program: the same process, shown rather than typed. */
export async function binTour(root, { next, onExit }) {
  const p = project("bin");
  const ui = consoleWindow(p);
  frame(root, { step: "bin", onExit, body: ui.win });
  ui.setLevel("advanced");
  const sim = binSim(ui);
  const gaps = p.gaps();
  gapCards(ui, gaps);
  ui.helper.hidden = true;

  await spotlight(ui.win, { title: t("bin.intro.title"), text: t("bin.intro.text"), place: "center" });
  await cycleLevels(ui, p);

  // each gap in turn: what it is, then its answer
  ui.helper.hidden = false;
  for (let i = 0; i < gaps.length; i++) {
    const gap = ui.code.querySelector(`.sb-gap[data-gap="${i}"]`);
    gap?.classList.add("now");
    cardState(ui, i, "now");
    await spotlight(ui.work, { title: `${t("bin.gapNote.title")}: ${i + 1}/${gaps.length}`, text: t(`bin.gap.${i + 1}.note`), place: "bl" });
    if (gap) { gap.textContent = gaps[i].answer; gap.classList.remove("now"); gap.classList.add("done"); }
    cardState(ui, i, "done");
  }
  for (let i = 1; i <= 3; i++) { markChecks(ui, i); await sleep(300); }

  // the simulator: a hand
  spotlight(ui.sim, { title: t("bin.simNote.title"), text: t("bin.simNote.text"), button: false, place: "left" });
  await clickOf(sim.button); // (the button runs the simulator itself)
  await sleep(1800);
  unspot();

  ui.upload.disabled = false;
  spotlight(ui.upload, { title: t("bin.uploadNote.title"), text: t("bin.uploadNote.text"), button: false, place: "below" });
  await clickOf(ui.upload);
  unspot();
  await upload(ui, p);
  await testPanel(ui, p, { waitFor: () => waitForLine((l) => l === "LID OPEN") });
  next();
}
