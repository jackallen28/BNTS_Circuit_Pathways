// The programming window: a much-simplified PiPath window, shown as slides. Every step has two ways on:
//   NEXT    the visitor presses Next (or clicks anywhere on a slide with nothing to type), and the showcase types the
//           answer for them, as a student would, and moves on; or
//   TYPE    the visitor types the answer in the box in the code (Enter checks it), and gets a clue if it isn't right.
// Nothing a visitor types is ever run: answers.js only compares it with the answer. The Pi then runs its own program
// ("Run on the Pi" sets the screen to the test the visitor just wrote). Every word is in copy.json; the programs are in
// programs.js.
//
//   Hello world: the three levels, then a beginner writes the first program every coder writes, on the OLED screen.
//   The light monitor (the moderate level): three lines, then the simulator, then the real sensor and screen.

import { h, icon, fill, frame, slides, sleep, mark } from "./ui.js";
import { codeView } from "./code.js";
import { setMode, onKit, kitReady, kitStatus, screenGeometry } from "./link.js";
import { t } from "./copy.js";
import { CHIPS, DEFAULTS, cleanHello, helloScreen, helloLetters, meterScreen, isOn, band, paint, BANDS } from "./oled.js";
import { helloCode, lightCode, levelsCode, HELLO_ANSWERS, HELLO_FORGOT, LIGHT_ANSWERS, helloProgram, lightProgram } from "./programs.js";
import { checkMethod, checkMessage, checkSensorLine, checkReadLine, checkIfLine, fillIn } from "./answers.js";

const geometry = () => {
  const g = screenGeometry();
  return CHIPS[g.chip] ?? CHIPS.sh1107;
};

// ------------------------------------------------------------------ the window

function consoleWindow(id, levels, codeFor) {
  const levelBtns = levels.map((l) => h("span", { class: "tool pl-level", "data-level": l, "aria-pressed": "false", text: t(`console.level.${l}`) }));
  const ui = {
    levelBar: h("div", { class: "pl-levels", role: "group", "aria-label": t("console.levelLabel") }, h("span", { class: "pl-level-label", text: t("console.levelLabel") }), levelBtns),
    check: h("button", { class: "tool pl-tool", type: "button", id: "check" }, icon("check"), t("console.check")),
    run: h("button", { class: "tool pl-tool", type: "button", id: "run-pi" }, icon("upload"), t("console.run")),
    goal: h("div", { class: "pl-goal" }),
    checklist: h("ul", { class: "pl-checklist", id: "checklist" }, [1, 2, 3].map((n) => h("li", { text: t(`${id}.check.${n}`) }))),
    hints: h("fieldset", { class: "groupbox pl-hints", id: "hints" }),
    code: h("div", { class: "pl-code-box", id: "code" }),
    helper: h("section", { class: "groupbox pl-helper", id: "helper", hidden: true }),
    sim: h("section", { class: "groupbox pl-sim", id: "sim", "aria-label": t("console.sim") }),
    status: h("span", { class: "cell grow", id: "console-status", role: "status" }),
    onCheck: null,
    onRun: null,
  };
  ui.check.addEventListener("click", () => ui.onCheck?.());
  ui.run.addEventListener("click", () => ui.onRun?.());
  ui.instructions = h("section", { class: "pl-pane pl-instructions", id: "instructions", "aria-label": t("console.instructions") },
    h("div", { class: "pl-pane-title", text: t("console.instructions") }), ui.goal,
    h("fieldset", { class: "groupbox" }, h("legend", { text: t("console.checklist") }), ui.checklist), ui.hints);
  ui.codePane = h("section", { class: "pl-pane pl-code-pane", id: "code-pane", "aria-label": "Code" },
    h("div", { class: "pl-pane-title" }, h("span", { text: t(`${id}.file`) }), h("span", { class: "pl-pane-sub", text: "Python · Raspberry Pi" })), ui.code);
  ui.side = h("section", { class: "pl-pane pl-side", id: "side" }, ui.helper, ui.sim);
  ui.win = h("div", { class: "window pl-console", id: "console" },
    h("div", { class: "titlebar" }, icon("app", "app-icon"), h("span", { class: "title", text: t(`${id}.window`) })),
    h("div", { class: "toolbar pl-toolbar" }, ui.check, ui.run, h("span", { class: "spacer" }), ui.levelBar),
    h("div", { class: "pl-panes", id: "panes" }, ui.instructions, h("div", { class: "pl-work", id: "work" }, ui.codePane, ui.side)),
    h("div", { class: "statusbar" }, h("span", { class: "cell", text: "Raspberry Pi" }), ui.status));
  /** Shows the level: what a student starts with. */
  ui.setLevel = (level, code = codeFor()[level]) => {
    levelBtns.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.level === level)));
    ui.level = levelBtns.find((b) => b.dataset.level === level);
    fill(ui.goal, h("p", { class: "pl-level-now" }, `${t("console.levelNow")} `, h("b", { text: t(`console.level.${level}`) })), h("p", { text: t(`${id}.task.${level}`) }));
    fill(ui.hints, h("legend", { text: t("console.hints") }), h("p", { class: "pl-locked" }, icon(level === "beginner" ? "about" : "warn"), h("span", { text: t(`${id}.hints.${level}`) })));
    ui.hintList = h("ol", { class: "pl-hint-list" });
    ui.hints.append(ui.hintList);
    ui.view = codeView(code, { onInput: () => { ui.status.textContent = ""; } });
    for (const f of ui.view.fields) ui.view.enable(f.el, false);
    fill(ui.code, ui.view.el);
    ui.code.classList.remove("pl-fade");
    void ui.code.offsetWidth;
    ui.code.classList.add("pl-fade");
    markChecks(ui, 0);
  };
  return ui;
}

function openHint(ui, text) {
  ui.hintList.querySelectorAll("li").forEach((li) => li.classList.remove("new"));
  const li = h("li", { class: "new", text });
  ui.hintList.append(li);
  li.scrollIntoView?.({ block: "nearest" });
  return li;
}

/** The side panel's top box: a clue, a pass, or the test on the real Pi. Hides the simulator while it shows. */
function helper(ui, legend, ...body) {
  fill(ui.helper, h("legend", { text: legend }), ...body);
  ui.helper.hidden = false;
  ui.sim.hidden = true;
  return ui.helper;
}

/** Back to the simulator. */
function showSim(ui) {
  ui.helper.hidden = true;
  ui.sim.hidden = false;
}

function passed(ui) {
  return helper(ui, t("console.clues"), h("div", { class: "note pl-worked", id: "passed" }, icon("check"), h("span", { text: t("console.noClues") })));
}

function markChecks(ui, n) {
  [...ui.checklist.children].forEach((li, i) => li.classList.toggle("ok", i < n));
}

/** A toolbar button being pressed (by the showcase typing for the visitor). */
async function press(btn, ctx) {
  btn.classList.add("pl-press");
  await ctx.pause(450);
  btn.classList.remove("pl-press");
}

// ------------------------------------------------------------------ a clue

/** The words of a clue: PiPath's own (clue.<id>.*) or one of the showcase's own (own.<id>.*). */
export function clueWords(clue) {
  const base = clue.own ? `own.${clue.id}` : `clue.${clue.id}`;
  return {
    title: fillIn(t(`${base}.title`), clue.vars),
    text: fillIn(t(`${base}.text`), clue.vars),
    hint: clue.own ? null : fillIn(t(`${base}.hint`), clue.vars),
    nudge: clue.nudge ? t(clue.nudge) : null,
  };
}

function showClue(ui, clue, { onShow } = {}) {
  const w = clueWords(clue);
  const box = helper(ui, t("console.clues"),
    h("div", { class: "note pl-clue", id: "clue", role: "alert" }, icon("warn"),
      h("div", {},
        h("b", { text: w.title }),
        h("p", { text: w.text }),
        w.nudge ? h("p", { class: "pl-clue-nudge", text: w.nudge }) : null,
        w.hint ? h("p", { class: "pl-clue-hint" }, h("b", { text: `${t("console.hint")}: ` }), w.hint) : null,
        h("div", { class: "pl-clue-extra" }))));
  onShow?.(box.querySelector(".pl-clue-extra"));
  return box;
}

// ------------------------------------------------------------------ the typing task

/**
 * A slide where the visitor types one answer (a gap, or a whole line) and Next types it for them.
 *   field    which box in the code (its index)
 *   check    (raw, { line }) => { ok, value } | { ok: false, clue }   (answers.js)
 *   answer   what Next types
 *   demo     (optional) a wrong try Next shows first, once, so the visitor sees what a clue looks like
 *   ticks    how many checklist boxes are ticked when it is right
 *   opts     (optional) extra things the check needs (the first line's name for the sensor, say)
 *   done     (optional) async (value, ctx) => runs when it is right
 */
function typeSlide(ui, spec, more = {}) {
  const st = { ok: false, tries: 0, seenClue: false, value: null };
  let f = null;
  let row = null;
  const lineNo = () => ui.view.lineOf(f.el);
  const markLine = (on) => { (row ??= f.el.closest(".pl-line"))?.classList.toggle("pl-clue-line", on); };

  async function attempt(raw, ctx) {
    if (st.ok) return true;
    const res = spec.check(raw, { line: lineNo(), ...(spec.opts?.() ?? {}) });
    if (res.ok) {
      st.ok = true;
      st.value = res.value;
      markLine(false);
      ui.view.setState(f.el, "done");
      ui.view.enable(f.el, false);
      ui.view.solidify(f);
      spec.value?.(res.value);
      passed(ui);
      markChecks(ui, spec.ticks);
      ui.status.textContent = t("console.checked");
      await spec.done?.(res.value, ctx);
      return true;
    }
    st.tries += 1;
    st.seenClue = true;
    ui.view.setState(f.el, "wrong");
    markLine(true);
    ui.status.textContent = t("console.clueFound");
    showClue(ui, res.clue, {
      onShow: (extra) => {
        if (st.tries < 2) return;
        extra.append(h("button", { class: "btn pl-showme", type: "button", id: "show-me", onclick: () => showMe() }, t("console.showMe")));
      },
    });
    mark([{ el: ui.helper.querySelector("#clue") }, { el: f.el }]);
    return false;
  }

  let pending = Promise.resolve();
  async function showMe() {
    const ctx = { hurried: () => false, pause: (ms) => sleep(ms) };
    pending = pending.then(async () => {
      if (st.ok) return;
      await ui.view.typeInto(f.el, spec.answer, ctx);
      await attempt(spec.answer, ctx);
      f.el.closest(".pl-line")?.classList.remove("pl-clue-line");
    });
    await pending;
  }

  const onKey = (e) => {
    if (e.key === "Enter" && !st.ok) {
      e.preventDefault();
      e.stopPropagation();
      attempt(f.el.value, { hurried: () => false, pause: (ms) => sleep(ms) });
    }
  };

  return {
    ...more,
    tap: false,
    show: async (ctx) => {
      f = ui.view.field(spec.field);
      row = null;
      ui.view.enable(f.el, true);
      f.el.addEventListener("keydown", onKey);
      ui.onCheck = () => attempt(f.el.value, ctx);
      if (!st.ok) {
        helper(ui, t("console.clues"), h("div", { class: "note info pl-prompt", id: "prompt" }, icon("about"), h("span", { text: t(spec.prompt) })));
      }
      f.el.scrollIntoView?.({ block: "nearest" });
      f.el.focus({ preventScroll: true });
      await more.show?.(ctx);
    },
    // Next: type the answer for the visitor (once, after showing a clue the first time if there's a demo), then on
    before: async (ctx) => {
      ui.onCheck = null;
      if (!st.ok) {
        const wrong = ctx.hurried();
        if (spec.demo && !st.seenClue && !wrong) {
          await ui.view.typeInto(f.el, spec.demo, ctx);
          await press(ui.check, ctx);
          await attempt(spec.demo, ctx);
          await ctx.pause(2800);
          markLine(false);
        }
        await ui.view.typeInto(f.el, spec.answer, ctx);
        await attempt(spec.answer, ctx);
        await ctx.pause(900);
      }
      f.el.removeEventListener("keydown", onKey);
      return true;
    },
    marks: () => (more.marks ? more.marks() : [f?.el]),
    state: st,
  };
}

// ------------------------------------------------------------------ the simulators

/** The OLED, drawn on a canvas: black glass, white dots (the same dots the real screen shows). */
function oledGlass(g, id) {
  const canvas = h("canvas", { class: "pl-oled-canvas", id, width: g.w, height: g.h, "aria-label": t("console.sim.screen"), role: "img" });
  paint(canvas, { w: g.w, h: g.h, lines: [] });
  return canvas;
}

const simLegend = () => h("legend", {}, t("console.sim"), h("span", { class: "pl-pane-sub", text: ` (${t("console.simSub")})` }));

/** Runs fn again and again while the simulator is on the screen. */
async function loop(el, fn) {
  while (el.isConnected && !el.closest("[hidden]")) await fn();
}

function helloSim(ui, g) {
  const canvas = oledGlass(g, "sim-oled");
  fill(ui.sim, simLegend(), h("div", { class: "pl-sim-view" },
    h("div", { class: "pl-oled-frame" }, canvas),
    h("p", { class: "pl-sim-note", text: t("hello.sim.oled") })));
  return {
    play: (text) => loop(ui.sim, async () => {
      const total = helloLetters(g, text);
      for (let n = 0; n <= total && canvas.isConnected; n++) { paint(canvas, helloScreen(g, text, n)); await sleep(130); }
      await sleep(2600);
      paint(canvas, { w: g.w, h: g.h, lines: [] });
      await sleep(500);
    }),
  };
}

/** The light monitor in the simulator: a slider is the light, and the screen does what the program says. */
function lightSim(ui, g, state) {
  const canvas = oledGlass(g, "sim-oled");
  const slider = h("input", { type: "range", min: "0", max: "999", step: "1", value: "620", id: "sim-light", class: "pl-slider", "aria-label": t("light.sim.slider") });
  const level = h("span", { class: "pl-sim-val", id: "sim-level" });
  const word = h("span", { class: "pl-sim-val", id: "sim-word" });
  let on = false;
  const draw = () => {
    const n = Number(slider.value);
    const th = state.threshold;
    on = isOn(on, n, th);
    const w = state.bands ? BANDS[state.band = band(state.band ?? 1, n)] : (on ? "ON" : "OFF");
    level.textContent = String(n);
    word.textContent = w;
    paint(canvas, meterScreen(g, w, n, state.bands ? [DEFAULTS.dark, DEFAULTS.bright] : [th], state.bands ? "Dark Dim Bright" : `ON above ${th}`));
  };
  slider.addEventListener("input", draw);
  fill(ui.sim, simLegend(), h("div", { class: "pl-sim-view" },
    h("div", { class: "pl-oled-frame" }, canvas),
    h("label", { class: "pl-slider-label", for: "sim-light" }, t("light.sim.slider"), slider),
    h("dl", { class: "pl-readings" }, h("dt", { text: t("light.sim.level") }), h("dd", {}, level), h("dt", { text: t("light.sim.word") }), h("dd", {}, word))));
  draw();
  return { draw, slider };
}

// ------------------------------------------------------------------ running it on the Pi, and testing it

/** Tells the Pi which test to run (nothing is compiled or uploaded: the Pi's own program does it). */
async function runOnPi(ui, mode, extra, ctx) {
  await press(ui.run, ctx);
  ui.status.textContent = t("console.running");
  const res = await setMode(mode, extra);
  ui.status.textContent = res.ok ? t("console.ran") : res.message;
  return res;
}

/** The test on the real kit: what to do, and what the real screen shows now, from the Pi's own reports. */
function testPanel(ui, id, g, worked) {
  const canvas = oledGlass(g, "live-oled");
  const lineVal = h("span", { class: "pl-live-val", id: "live-level", text: kitStatus().light >= 0 ? String(kitStatus().light) : "–" });
  const wordVal = h("span", { class: "pl-live-val", id: "live-word", text: "–" });
  const result = h("div", { class: "pl-test-result", role: "status" });
  const cells = id === "hello" ? [] : [[t("light.live.level"), lineVal], [t("light.live.word"), wordVal]];
  const box = helper(ui, t("test.title"),
    h("div", { class: "note info pl-test-prompt" }, icon("about"), h("span", { text: t(`${id}.test.prompt`) })),
    h("div", { class: "pl-live-screen" }, canvas, h("span", { class: "pl-live-cap", text: t("test.mirror") })),
    cells.length ? h("dl", { class: "pl-live" }, cells.flatMap(([name, el]) => [h("dt", { text: name }), h("dd", {}, el)])) : null,
    result);
  box.classList.add("pl-test");
  const draw = (s) => { if (s?.lines) paint(canvas, s); };
  draw(kitStatus().shown);
  let done = false;
  const stop = onKit((e, st) => {
    if (!box.isConnected) return stop();
    if (e.type === "screen") {
      draw(e.screen);
      const first = e.screen?.lines?.find((l) => l.size >= 2 && /^[A-Z ]+$/.test(l.text) && l.text.trim());
      if (first && id === "light") wordVal.textContent = first.text;
    }
    if (e.type === "line" && e.line.startsWith("LIGHT ")) lineVal.textContent = e.line.slice(6);
    if (e.type === "line" && (e.line === "OLED MISSING" || e.line === "SENSOR MISSING")) {
      fill(result, h("div", { class: "note safety" }, icon("warn"), h("span", { text: t(e.line === "OLED MISSING" ? "test.missingScreen" : "test.missingSensor") })));
    }
    if (!done && e.type === "line" && worked(e.line, st)) {
      done = true;
      fill(result, h("div", { class: "note pl-worked", id: "test-worked" }, icon("check"), h("span", { text: t(`${id}.test.worked`) })));
    }
  });
  if (!kitReady()) {
    fill(result, h("div", { class: "note safety" }, icon("warn"), h("span", { text: `${t("test.notConnected")} ${kitStatus().problem ?? ""}`.trim() })));
  }
  return box;
}

// ------------------------------------------------------------------ the tours

/** A little hand-drawn arrow in the guide's text box pointing down at the real screen (under this display). */
function pointDown(page, words) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 60 74");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("pl-point-arrow");
  for (const d of ["M33 4 C 25 20, 39 36, 30 66", "M17 52 C 23 58, 27 63, 30 68 C 34 62, 39 57, 45 52"]) {
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  const el = h("div", { class: "pl-point", id: "point-at-kit", role: "note" }, h("span", { class: "pl-point-words", text: words }), svg);
  const guide = page.querySelector("#guide");
  guide.insertBefore(el, guide.querySelector(".pl-guide-go"));
  guide.classList.add("pl-guide-pointing");
  return el;
}

const slide = (id, n, more = {}) => ({ id: `${id}.s${n}`, title: t(`${id}.s${n}.title`), text: t(`${id}.s${n}.text`), ...more });

/** Hello world: Circuit Pathways, the three levels, then a beginner writes every coder's first program. */
export function helloTour(root, { next, onExit }) {
  const g = geometry();
  const code = helloCode(g);
  const ui = consoleWindow("hello", ["advanced", "moderate", "beginner"], () => code);
  const page = frame(root, { step: "hello", onExit, body: ui.win });
  ui.setLevel("advanced");
  const sim = helloSim(ui, g);
  let hint = null;
  let message = "Hello world!";
  const answers = [];
  const method = typeSlide(ui, {
    field: 0, check: checkMethod, answer: HELLO_ANSWERS[0], ticks: 2, prompt: "hello.prompt.method",
    value: (v) => { answers[0] = v; },
  }, slide("hello", 4, { marks: () => [ui.view.field(0)?.el, hint] }));
  const text = typeSlide(ui, {
    field: 1, check: checkMessage, answer: HELLO_ANSWERS[1], demo: HELLO_FORGOT, ticks: 3, prompt: "hello.prompt.message",
    value: (v) => { message = cleanHello(v); answers[1] = `"${v}"`; },
  }, slide("hello", 5, { marks: () => [ui.view.field(1)?.el] }));
  const slideList = [
    slide("hello", 1, {
      items: [1, 2, 3, 4].map((n) => t(`hello.s1.item.${n}`)),
      marks: () => [{ el: ui.instructions, n: 1 }, { el: ui.codePane, n: 2 }, { el: ui.sim, n: 3 }, { el: ui.levelBar, n: 4 }],
    }),
    slide("hello", 2, {
      // the levels, one after another: what each student starts with
      show: async (ctx) => {
        for (const level of ["advanced", "moderate", "beginner"]) {
          ui.setLevel(level);
          if (level !== "beginner") await ctx.pause(1900);
        }
      },
      marks: () => [ui.levelBar, ui.codePane],
    }),
    slide("hello", 3, {
      show: () => { hint = openHint(ui, t("hello.hint.1")); },
      marks: () => [ui.view.field(0)?.el, ui.view.field(1)?.el, ui.hints].filter(Boolean),
    }),
    method,
    text,
    slide("hello", 6, {
      show: async (ctx) => {
        await press(ui.check, ctx);
        passed(ui);
        markChecks(ui, 3);
        showSim(ui);
        sim.play(message);
      },
      marks: () => [ui.checklist, ui.sim],
    }),
    slide("hello", 7, {
      show: async (ctx) => {
        await runOnPi(ui, "hello", { text: message }, ctx);
        ui.onRun = () => runOnPi(ui, "hello", { text: message }, { pause: sleep });
        testPanel(ui, "hello", g, (line) => line === `OLED ${message}`);
        pointDown(page, t("test.arrow"));
        // the real screen is writing the message: the 30 second clock waits for it (a click ends the wait)
        if (kitReady()) {
          let wrote = false;
          const stop = onKit((e) => { if (e.type === "line" && e.line === `OLED ${message}`) wrote = true; });
          for (const end = Date.now() + 20_000; !wrote && !ctx.hurried() && Date.now() < end && page.isConnected;) await sleep(100);
          stop();
        }
      },
      marks: () => [ui.helper.querySelector(".pl-test-prompt")],
    }),
  ];
  ui.onRun = null;
  slides(page, slideList, { onDone: next, last: t("hello.s7.button") });
}

/** The light monitor at the moderate level: three lines of Python, then the simulator, then the real sensor and screen. */
export function lightTour(root, { next, onExit }) {
  const g = geometry();
  const code = lightCode(g);
  const ui = consoleWindow("light", ["advanced", "moderate"], () => code);
  const page = frame(root, { step: "light", onExit, body: ui.win });
  ui.setLevel("advanced");
  const state = { threshold: DEFAULTS.threshold, bands: false, sensorName: "sensor", sensorLine: 1 };
  const lines = [];
  let sim = null;
  const sensor = typeSlide(ui, {
    field: 0, check: checkSensorLine, answer: LIGHT_ANSWERS[0], ticks: 1, prompt: "light.prompt.sensor",
    value: (v) => { state.sensorName = v.name; lines[0] = ui.view.lineOf(ui.view.field(0).el); },
  }, slide("light", 2, { marks: () => [ui.view.field(0)?.el, ui.view.line("# 1.")] }));
  const read = typeSlide(ui, {
    field: 1, check: checkReadLine, answer: LIGHT_ANSWERS[1], ticks: 2, prompt: "light.prompt.read",
    opts: () => ({ sensor: state.sensorName, useLine: ui.view.lineOf(ui.view.fields[1].el) }),
  }, slide("light", 3, { marks: () => [ui.view.field(1)?.el, ui.view.line("# 2.")] }));
  const decide = typeSlide(ui, {
    field: 2, check: checkIfLine, answer: LIGHT_ANSWERS[2], ticks: 3, prompt: "light.prompt.decide",
    value: (v) => { state.threshold = v; },
  }, slide("light", 4, { marks: () => [ui.view.field(2)?.el, ui.view.line("# 3.")] }));
  let hint = null;
  slides(page, [
    slide("light", 1, {
      show: async (ctx) => {
        ui.setLevel("advanced");
        await ctx.pause(1700);
        ui.setLevel("moderate");
        for (const f of ui.view.fields) ui.view.enable(f.el, false);
      },
      marks: () => [ui.level, ui.view.line("# 1."), ui.view.line("# 2."), ui.view.line("# 3.")],
    }),
    sensor,
    read,
    decide,
    slide("light", 5, {
      show: async (ctx) => {
        await press(ui.check, ctx);
        passed(ui);
        markChecks(ui, 3);
        await ctx.pause(500);
        showSim(ui);
        sim = lightSim(ui, g, state);
      },
      marks: () => [ui.sim.querySelector("#sim-light"), ui.sim.querySelector(".pl-oled-frame")],
    }),
    slide("light", 6, {
      show: async (ctx) => {
        await runOnPi(ui, "light", { threshold: state.threshold }, ctx);
        ui.onRun = () => runOnPi(ui, "light", { threshold: state.threshold }, { pause: sleep });
        testPanel(ui, "light", g, (line) => line.startsWith("LIGHT "));
        pointDown(page, t("test.arrow"));
      },
      marks: () => [ui.helper.querySelector(".pl-test-prompt")],
    }),
    slide("light", 7, {
      // a bigger step: three words (dark, dim, bright) with a function
      show: async (ctx) => {
        ui.helper.hidden = true;
        ui.sim.hidden = false;
        state.bands = true;
        ui.setLevel("moderate", levelsCode(g));
        for (const f of ui.view.fields) ui.view.enable(f.el, false);
        hint = openHint(ui, t("light.hint.levels"));
        sim = lightSim(ui, g, state);
        await runOnPi(ui, "levels", {}, ctx);
      },
      marks: () => [ui.view.line("def describe"), ui.sim.querySelector("#sim-light")],
    }),
  ], { onDone: next, last: t("light.s7.button") });
}

export { helloProgram, lightProgram };
