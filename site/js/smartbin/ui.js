// Pieces every showcase screen uses: the frame (the steps, the bin's status, Finish), Vista windows, the guide that
// points at one part of the screen with a note, the code view with its colour-coded gaps, and the bin drawing made
// from the bin's CAD model.

import { h, icon, clear } from "/arduinopath/js/dom.js";
import { onBin, binStatus } from "./link.js";
import { t } from "./copy.js";

export const STEPS = ["build", "pathways", "led", "bin", "more"];

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The bin's status: does this Pi have the bin's Arduino? */
function binChip() {
  const chip = h("span", { class: "sb-chip", id: "bin-chip", role: "status" });
  const draw = (st) => {
    const ok = st.connected && st.firmware;
    chip.className = ["sb-chip", ok ? "ok" : "off", st.fake ? "fake" : ""].join(" ");
    chip.replaceChildren(icon(ok && !st.fake ? "check" : "warn"), ok ? (st.fake ? t("bar.bin.fake") : t("bar.bin.ok")) : t("bar.bin.off"));
    chip.title = ok ? `${st.port ?? ""}` : (st.problem || "");
  };
  draw(binStatus());
  const stop = onBin((e, st) => {
    if (!chip.isConnected) return stop(); // its screen has gone
    if (e.type === "status") draw(st);
  });
  return chip;
}

/** A Vista window: a glass title bar over a white body. */
export function vistaWindow(title, { id, cls = "" } = {}, ...body) {
  return h("div", { class: ["window", "sb-window", cls], id },
    h("div", { class: "titlebar" }, icon("app", "app-icon"), h("span", { class: "title", text: title })),
    h("div", { class: "window-body sb-body" }, ...body));
}

/** The frame around every screen after the screensaver. */
export function frame(root, { step, body, onExit }) {
  const at = STEPS.indexOf(step);
  const steps = h("ol", { class: "sb-steps", "aria-label": "The showcase" }, STEPS.flatMap((s, i) => [
    i ? h("li", { class: "sb-sep", "aria-hidden": "true", text: "›" }) : null,
    h("li", { class: ["sb-step", i < at && "done", i === at && "now"], "aria-current": i === at ? "step" : null },
      `${i + 1}. ${t(`bar.step.${s}`)}`)].filter(Boolean)));
  const page = h("div", { class: "sb-page" },
    h("header", { class: "sb-top" },
      h("img", { class: "sb-mark", src: "/img/bnts-mark.svg", alt: "" }),
      h("span", { class: "sb-brand", text: t("bar.title") }),
      steps,
      binChip(),
      h("button", { class: "btn sb-exit", type: "button", id: "sb-exit", onclick: onExit }, t("bar.finish"))),
    h("main", { class: "sb-main", id: "main" }, body));
  clear(root).append(page);
  return page;
}

// ------------------------------------------------------------------ the guide

let spot = null;
let hole = null;
let follow = 0;

/** Clears the guide's note and highlight. */
export function unspot() {
  document.querySelectorAll(".sb-focus").forEach((el) => el.classList.remove("sb-focus"));
  spot?.remove();
  spot = null;
  cancelAnimationFrame(follow);
  hole?.remove();
  hole = null;
}

/** The highlight over the element (everything else is dimmed). It follows the element as the page changes. */
function lightUp(el) {
  hole = h("div", { class: "sb-hole", "aria-hidden": "true" });
  document.body.append(hole);
  const me = hole;
  const track = () => {
    if (hole !== me) return;
    const r = el.getBoundingClientRect();
    me.style.left = `${r.left - 4}px`;
    me.style.top = `${r.top - 4}px`;
    me.style.width = `${r.width + 8}px`;
    me.style.height = `${r.height + 8}px`;
    follow = requestAnimationFrame(track);
  };
  track();
}

/**
 * Points at an element with a note (a Vista balloon) beside it. Resolves when its button is pressed or, with auto,
 * after that many milliseconds. button: false shows no button. place: below, above, left, right, center, or a corner
 * of the screen (bl, br) so the note covers nothing that matters.
 */
export function spotlight(el, { title, text, button = t("console.next"), auto = 0, place = "below" } = {}) {
  return new Promise((resolve) => {
    if (!el?.isConnected) return resolve(); // a tour that's been left: show nothing (it waits on clicks that won't come)
    unspot();
    el.classList.add("sb-focus");
    el.scrollIntoView?.({ block: "nearest" });
    lightUp(el);
    const done = () => { unspot(); resolve(); };
    const note = h("div", { class: ["sb-note", `sb-note-${place}`], role: "dialog", "aria-label": title || "Note" },
      title ? h("div", { class: "sb-note-title" }, icon("about"), h("span", { text: title })) : null,
      ...(Array.isArray(text) ? text : [text]).filter(Boolean).map((x) => h("p", { text: x })),
      button ? h("div", { class: "sb-note-actions" }, h("button", { class: "btn default", type: "button", id: "note-next", onclick: done }, button)) : null,
      auto ? h("div", { class: "progress sb-timer", "aria-hidden": "true" }, h("span", {})) : null);
    document.body.append(note);
    spot = note;
    placeNote(note, el, place);
    if (auto) {
      note.querySelector(".sb-timer span").style.animationDuration = `${auto}ms`;
      setTimeout(() => { if (spot === note) done(); }, auto);
    }
    note.querySelector("button")?.focus({ preventScroll: true });
  });
}

function placeNote(note, el, place) {
  const r = el.getBoundingClientRect();
  const w = Math.min(380, window.innerWidth - 24);
  note.style.width = `${w}px`;
  let left = Math.max(12, Math.min(window.innerWidth - w - 12, r.left + r.width / 2 - w / 2));
  let top = place === "above" ? r.top - 12 : r.bottom + 12;
  if (place === "right") { left = Math.min(window.innerWidth - w - 12, r.right + 14); top = r.top + 8; }
  if (place === "left") { left = Math.max(12, r.left - w - 14); top = r.top + 8; }
  if (place === "center") { top = r.top + r.height / 2; note.style.transform = "translateY(-50%)"; }
  if (place === "bl" || place === "br") {
    left = place === "bl" ? 18 : window.innerWidth - w - 18;
    top = window.innerHeight - 18;
    note.style.transform = "translateY(-100%)";
  }
  note.style.left = `${left}px`;
  note.style.top = `${Math.max(12, top)}px`;
  if (place === "above") note.style.transform = "translateY(-100%)";
  if (place === "bl" || place === "br" || place === "center") return;
  // keep it on the screen
  requestAnimationFrame(() => {
    const n = note.getBoundingClientRect();
    if (n.bottom > window.innerHeight - 8) note.style.top = `${Math.max(12, window.innerHeight - n.height - 12)}px`;
    if (n.top < 8) { note.style.transform = "none"; note.style.top = "12px"; }
  });
}

// ------------------------------------------------------------------ code

const KEYWORDS = new Set(["void", "int", "long", "const", "if", "else", "bool", "return", "unsigned", "while", "for", "true", "false", "HIGH", "LOW", "INPUT", "OUTPUT"]);
const CALLS = /^(pinMode|digitalRead|digitalWrite|delay|delayMicroseconds|pulseIn|readCm|attach|write|Serial|println|print|begin|millis)$/;

/**
 * The code, coloured, with its gaps. A gap is ___ in the text, and each gap has its own colour (gap-c0, gap-c1, ...)
 * that matches its card in the side panel. mode is "blank" (the coloured ___), "fill" (a box to type in) or "done"
 * (the answer). Returns { el, inputs }.
 */
export function codeView(code, { gaps = [], mode = "blank" } = {}) {
  const pre = h("pre", { class: "sb-code", "aria-label": "The program" });
  const inputs = [];
  let gap = 0;
  code.replace(/\n$/, "").split("\n").forEach((lineText, n) => {
    const src = h("span", { class: "sb-src" });
    const row = h("div", { class: "sb-line" }, h("span", { class: "sb-ln", "aria-hidden": "true", text: String(n + 1) }), src);
    for (const part of lineText.split(/(___)/)) {
      if (part === "___") {
        const g = gaps[gap] ?? { answer: "", label: "" };
        const i = gap++;
        if (mode === "fill") {
          const inp = h("input", { class: ["sb-gap-input", `gap-c${i}`], "aria-label": g.label || `Gap ${i + 1}`, autocomplete: "off", spellcheck: "false", inputmode: "numeric", size: Math.max(2, String(g.answer).length), "data-gap": i });
          inputs.push(inp);
          src.append(inp);
        } else {
          src.append(h("span", { class: ["sb-gap", `gap-c${i}`, mode === "done" && "done"], "data-gap": i, text: mode === "done" ? String(g.answer) : "___" }));
        }
      } else {
        src.append(...colour(part));
      }
    }
    pre.append(row);
  });
  return { el: pre, inputs };
}

function colour(text) {
  const out = [];
  const comment = text.indexOf("//");
  const code = comment >= 0 ? text.slice(0, comment) : text;
  for (const tok of code.split(/(\b\w+\b|"[^"]*")/)) {
    if (!tok) continue;
    if (/^"/.test(tok)) out.push(h("span", { class: "tk-str", text: tok }));
    else if (/^\d+$/.test(tok)) out.push(h("span", { class: "tk-num", text: tok }));
    else if (KEYWORDS.has(tok)) out.push(h("span", { class: "tk-kw", text: tok }));
    else if (CALLS.test(tok)) out.push(h("span", { class: "tk-fn", text: tok }));
    else out.push(document.createTextNode(tok));
  }
  if (comment >= 0) out.push(h("span", { class: "tk-com", text: text.slice(comment) }));
  return out;
}

// ------------------------------------------------------------------ the bin drawing (from its CAD model)

let binSvg = null;

/** The bin, drawn from its CAD model, one group per part (so its parts can fly together). */
export async function binDrawing() {
  if (!binSvg) {
    try { binSvg = await (await fetch("/smartbin/bin-parts.svg")).text(); } catch { binSvg = ""; }
  }
  const box = h("div", { class: "sb-bin-drawing" });
  box.innerHTML = binSvg; // our own file, from tools/step_to_svg.py
  return box;
}

/** Plays the build: each part flies in, in the order students put it together. */
export function playBuild(box) {
  const svg = box.querySelector("svg");
  if (!svg) return;
  svg.classList.remove("play");
  void svg.getBoundingClientRect(); // restart the animation
  svg.classList.add("play");
}

export { h, icon };
