// The showcase's story screens: the screensaver (while nobody is exploring, the bin runs its demo), building the bin
// and systems thinking, what Circuit Pathways is, and where the smart bin goes next. Every word is in copy.json.

import { h, icon, clear } from "/arduinopath/js/dom.js";
import { frame, vistaWindow, binDrawing, playBuild, sleep } from "./ui.js";
import { onBin, binStatus, appInfo, flashBin, quitApp } from "./link.js";
import { t } from "./copy.js";

/** The screensaver: the titles, the bin, and Begin. The real bin runs its demo. */
export async function screensaver(root, { begin }) {
  const [drawing, info] = await Promise.all([binDrawing(), appInfo()]);
  const setup = h("div", { class: "sb-setup", id: "bin-setup", "aria-live": "polite" });
  const lidNote = h("p", { class: "ss-live", id: "ss-live", "aria-live": "polite" });
  clear(root).append(h("div", { class: "logon sb-saver", id: "saver" },
    h("header", { class: "logon-brand" },
      h("img", { class: "brand-mark", src: "/img/bnts-mark.svg", alt: "" }),
      h("div", {}, h("div", { class: "logon-title", text: "Circuit Pathways" }), h("div", { class: "logon-school", text: t("saver.school") }))),
    h("main", { class: "sb-hero", id: "main" },
      h("div", { class: "sb-hero-text" },
        h("h1", { class: "sb-title", text: t("saver.title") }),
        h("p", { class: "sb-subtitle", text: t("saver.subtitle") }),
        h("p", { class: "sb-lead", text: t("saver.lead") }),
        lidNote,
        h("button", { class: "pill big default sb-go", type: "button", id: "begin", onclick: begin }, t("saver.begin")),
        setup),
      h("div", { class: "sb-hero-art" }, drawing)),
    h("img", { class: "bnts-pixels", src: "/arduinopath/img/bnts-pixels.svg", alt: "" }),
    info.desktop ? closeButton() : null));
  // the drawing builds itself again now and then
  playBuild(drawing);
  const again = setInterval(() => { if (drawing.isConnected) playBuild(drawing); else clearInterval(again); }, 16_000);
  // say what the real bin is doing (and, in the laptop app, what it needs)
  let flashed = false;
  const showSetup = (st) => { if (info.desktop) flashed = binSetup(setup, st, info, flashed); };
  showSetup(binStatus());
  const stop = onBin((e, st) => {
    if (!lidNote.isConnected) return stop();
    if (e.line === "LID OPEN") lidNote.textContent = t("saver.lidOpen");
    if (e.line === "LID CLOSED") lidNote.textContent = "";
    if (e.type === "status") showSetup(st);
  });
  root.querySelector("#begin")?.focus();
}

/**
 * The laptop app: what the bin needs, in a Vista note under Begin. Nothing when the bin is ready (or pretend).
 * Returns whether the program has just been put on (so "it's on" stays until the bin is ready).
 */
function binSetup(box, st, info, flashed) {
  const note = (kind, ...body) => box.replaceChildren(h("div", { class: ["note", kind, "sb-setup-note"] }, ...body));
  const button = (label) => h("button", {
    class: "btn default", type: "button", id: "flash",
    onclick: async (ev) => {
      ev.currentTarget.disabled = true;
      const r = await flashBin();
      if (!r.ok) note("error", h("p", { text: r.message }));
    },
  }, label);
  if (st.fake) {
    box.replaceChildren();
  } else if (st.flash_step) {
    note("info", h("p", { text: st.flash_step }), h("span", { class: "progress sb-setup-bar" }, h("span", {})));
    return true;
  } else if (st.flash_error) {
    note("error", h("p", { text: st.flash_error }), info.can_flash ? button(t("saver.setup.retry")) : null);
    return false;
  } else if (st.connected && st.firmware) {
    if (flashed) note("info", h("p", { text: t("saver.setup.done") }));
    else box.replaceChildren();
  } else if (st.no_firmware) {
    note("safety", h("p", { text: t("saver.setup.noProgram") }), info.can_flash ? button(t("saver.setup.button")) : null);
  } else if (!st.connected && !flashed) {
    note("safety", h("p", { text: t("saver.setup.unplugged") }));
  }
  return flashed;
}

/** The laptop app: closes the showcase. It takes two taps, so a bump doesn't close it. */
function closeButton() {
  let armed = 0;
  const btn = h("button", {
    class: "btn sb-close", type: "button", id: "close-app",
    onclick: () => {
      if (!armed) {
        btn.textContent = t("saver.closeSure");
        btn.classList.add("armed");
        armed = setTimeout(() => { armed = 0; btn.textContent = t("saver.close"); btn.classList.remove("armed"); }, 4000);
        return;
      }
      clearTimeout(armed);
      btn.disabled = true;
      quitApp();
    },
  }, t("saver.close"));
  return btn;
}

/** Students build the bin, and learn systems thinking: open and closed loops. */
export async function buildScreen(root, { next, onExit }) {
  const drawing = await binDrawing();
  const steps = h("ol", { class: "build-steps" }, [1, 2, 3, 4, 5, 6, 7].map((n) => h("li", { text: t(`build.part.${n}`) })));
  frame(root, {
    step: "build", onExit,
    body: vistaWindow(t("build.window"), { cls: "sb-wide" },
      h("div", { class: "sb-split" },
        h("section", { class: "build-art", "aria-label": t("build.heading") },
          drawing,
          steps,
          h("button", { class: "btn", type: "button", id: "replay", onclick: () => run() }, icon("run"), t("build.replay"))),
        h("section", { class: "sb-words" },
          h("h1", { class: "sb-heading", text: t("build.heading") }),
          h("p", { text: t("build.body") }),
          h("p", { text: t("build.systems") }),
          loops())),
      h("div", { class: "sb-actions" }, h("button", { class: "btn default", type: "button", id: "next", onclick: next }, t("build.next")))),
  });
  // light up each step's name as its parts land (the times come from the drawing: data-arrive, in ms)
  const svg = drawing.querySelector("svg");
  const arrive = (svg?.dataset.arrive || "").split(",").map(Number).filter((n) => n >= 0);
  async function run() {
    playBuild(drawing);
    const items = [...steps.children];
    items.forEach((li) => li.classList.remove("on", "seen"));
    let at = 0;
    for (let i = 0; i < items.length; i++) {
      const when = (arrive[i] ?? at + 850) + 350; // halfway through its flight
      await sleep(Math.max(0, when - at));
      at = when;
      if (!steps.isConnected) return;
      items.forEach((li, j) => li.classList.toggle("on", j === i));
      items[i].classList.add("seen");
    }
  }
  run();
}

/** Open and closed loops, drawn as Vista group boxes: the open loop is a line, the closed loop a cycle (its feedback goes back to the sensor). */
function loops() {
  const box = (cls, title, text) => h("div", { class: ["loop-box", cls] }, h("b", { text: title }), h("span", { text }));
  const arrow = (cls, text = "→") => h("span", { class: ["loop-arrow", cls], "aria-hidden": "true", text });
  const chain = (input, inputSub, cls, ...addOn) => h("div", { class: ["loop-chain", cls] },
    ...addOn,
    box("in", t(input), t(inputSub)), arrow("a1"), box("pro", t("build.pro"), t("build.pro.sub")), arrow("a2"), box("out", t("build.out"), t("build.out.sub")));
  const row = (kind, diagram, ...extra) => h("fieldset", { class: ["groupbox", "loop-row", kind] },
    h("legend", { text: t(`build.${kind}.name`) }),
    diagram,
    h("p", { class: "loop-note", text: t(`build.${kind}.note`) }),
    ...extra);
  return h("div", { class: "loops" },
    row("open", chain("build.open.in", "build.open.in.sub")),
    row("closed",
      h("div", { class: "loop-flow" },
        chain("build.closed.in", "build.closed.in.sub", "cycle",
          // an add-on (purple, dashed): a second sensor, under the lid, into the Arduino
          box("add", t("build.closed.add"), t("build.closed.add.sub")), arrow("down", "↓")),
        // the feedback: from the servo, back round to the sensor
        h("div", { class: "loop-back" }, h("span", { class: "loop-back-label", text: t("build.closed.back") }))),
      h("p", { class: "loop-note loop-add-note", text: t("build.closed.add.note") })));
}

/** What Circuit Pathways is. */
export function pathwaysScreen(root, { next, onExit }) {
  const card = (iconName, n, extra = null) => h("fieldset", { class: "groupbox sb-feature" },
    h("legend", {}, icon(iconName), h("span", { text: t(`pathways.f${n}.title`) })),
    h("p", { text: t(`pathways.f${n}.text`) }), extra);
  const boards = t("pathways.boards").split(",").map((b) => b.trim()).filter(Boolean);
  frame(root, {
    step: "pathways", onExit,
    body: vistaWindow(t("pathways.window"), { cls: "sb-wide" },
      h("h1", { class: "sb-heading", text: t("pathways.heading") }),
      h("p", { class: "sb-big", text: t("pathways.body") }),
      h("div", { class: "sb-features" },
        card("user", 1),
        card("users", 2),
        card("board", 3, h("ul", { class: "sb-boards" }, boards.map((b) => h("li", { text: b }))))),
      h("div", { class: "sb-actions" },
        h("button", { class: "btn default", type: "button", id: "next", onclick: next }, t("pathways.explore")))),
  });
  root.querySelector("#next")?.focus();
}

/** Where the smart bin goes next. */
export function moreScreen(root, { finish, onExit }) {
  const card = (key) => h("fieldset", { class: ["groupbox", "sb-more", key] },
    h("legend", { text: t(`more.${key}.board`) }),
    h("h3", { text: t(`more.${key}.title`) }),
    h("p", { text: t(`more.${key}.text`) }));
  frame(root, {
    step: "more", onExit,
    body: vistaWindow(t("more.window"), { cls: "sb-wide" },
      h("h1", { class: "sb-heading", text: t("more.heading") }),
      h("p", { class: "sb-big", text: t("more.body") }),
      h("div", { class: "sb-mores" }, ["mb", "ar", "esp", "pi"].map(card)),
      h("div", { class: "sb-actions" },
        h("button", { class: "btn default", type: "button", id: "finish", onclick: finish }, t("more.finish")))),
  });
  root.querySelector("#finish")?.focus();
}
