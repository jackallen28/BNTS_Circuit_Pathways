// Pieces every showcase screen uses: the frame (the steps, the bin's status, Finish, and the guide's text box at the
// bottom), the slides (one click anywhere moves on), little flashing markers that point at a part of the screen,
// the code view (colour-coded gaps, and lines that type themselves) and the bin drawing made from the bin's CAD model.

import { h, icon, clear } from "/arduinopath/js/dom.js";
import { onBin, binStatus } from "./link.js";
import { t } from "./copy.js";

export const STEPS = ["build", "hello", "bin", "more"];

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A touch screen (the laptop app on a Surface, say): "tap" rather than "click", and bigger things to tap. */
export const touchy = () => window.matchMedia?.("(any-pointer: coarse)").matches ?? false;

let readingAt = "";

/**
 * Where to read next has moved (the guide's box at the bottom, a panel on the right, the arrow to the screen): the
 * words there bounce a few times, so the eye follows. where: "guide" for the guide's box (it bounces only when the
 * reading was somewhere else), anything else for a new place.
 */
export function attention(el, where = "elsewhere") {
  if (!el || (where === "guide" && readingAt === "guide")) return;
  readingAt = where;
  el.classList.remove("sb-bounce");
  void el.offsetWidth;
  el.classList.add("sb-bounce");
  const done = (e) => {
    if (e.target !== el || e.animationName !== "sb-bounce") return;
    el.classList.remove("sb-bounce");
    el.removeEventListener("animationend", done);
  };
  el.addEventListener("animationend", done);
}

/** The reading starts again somewhere else (the screensaver): the guide's box bounces when it next shows. */
export function readingElsewhere() { readingAt = ""; }

/** The bin's status: does this computer have the bin's Arduino? */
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

/** The frame around every screen after the screensaver: the top bar, the screen, and the guide's text box. */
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
    h("main", { class: "sb-main", id: "main" }, body),
    h("footer", { class: "sb-guide", id: "guide", "aria-live": "polite" }));
  clear(root).append(page);
  return page;
}

// ------------------------------------------------------------------ the markers (little flashing dots)

let markers = [];
let follow = 0;

function clearMarkers() {
  cancelAnimationFrame(follow);
  for (const m of markers) { m.dot.remove(); m.el.classList.remove("sb-flash"); }
  markers = [];
}

/** Puts a flashing marker on each element (with its number, if it has one), and makes the element glow. */
export function mark(list) {
  clearMarkers();
  for (const item of list.filter(Boolean)) {
    const { el, n } = item instanceof Element ? { el: item } : item;
    if (!el?.isConnected) continue;
    el.classList.add("sb-flash");
    const dot = h("span", { class: ["sb-marker", n ? "numbered" : ""], "aria-hidden": "true", text: n ? String(n) : "" });
    document.body.append(dot);
    markers.push({ el, dot });
  }
  const track = () => {
    for (const { el, dot } of markers) {
      const r = el.getBoundingClientRect();
      dot.hidden = !el.isConnected || r.width === 0;
      dot.style.left = `${Math.max(4, r.left - 9)}px`;
      dot.style.top = `${Math.max(4, r.top - 9)}px`;
    }
    if (markers.length) follow = requestAnimationFrame(track);
  };
  track();
}

// ------------------------------------------------------------------ the slides

let deck = null;

/** Stops the slides and clears the markers (when the visitor leaves a screen). */
export function unspot() {
  deck?.stop();
  deck = null;
  clearMarkers();
}

/**
 * Runs a screen's slides. One click anywhere (or Space, Enter or →) moves on; a click while something is still
 * happening (code typing itself) finishes it at once instead. Each slide: { title, text, items, show(ctx), marks() }.
 *   show: does what the slide does (it can take its time: ctx.pause(ms) and ctx.hurried() end early on a click).
 *   marks: the elements to put markers on, after show ({ el, n } for a numbered one, to match items).
 * onDone runs after the last slide.
 */
export function slides(page, list, { onDone, last = t("guide.next") }) {
  unspot();
  const guide = page.querySelector("#guide");
  let i = -1;
  let busy = false;
  let hurry = false;
  let lastGo = 0;
  const ctx = {
    hurried: () => hurry,
    async pause(ms) {
      const end = Date.now() + ms;
      while (!hurry && Date.now() < end && page.isConnected) await sleep(30);
    },
  };
  async function next() {
    if (!page.isConnected) return stop();
    if (busy) { hurry = true; return; }
    if (Date.now() - lastGo < 350) return; // a double click is one click
    lastGo = Date.now();
    i += 1;
    if (i >= list.length) { stop(); onDone(); return; }
    const s = list[i];
    clearMarkers();
    const isLast = i === list.length - 1;
    guide.replaceChildren(
      h("div", { class: "sb-guide-count", "aria-label": `${i + 1} of ${list.length}` }, h("b", { text: String(i + 1) }), h("span", { text: `/${list.length}` })),
      h("div", { class: "sb-guide-words" },
        h("h2", { class: "sb-guide-title", id: "guide-title", text: s.title }),
        h("p", { class: "sb-guide-text", text: s.text }),
        s.items ? h("ol", { class: "sb-guide-items" }, s.items.map((x, n) => h("li", {}, h("span", { class: "sb-marker numbered still", "aria-hidden": "true", text: String(n + 1) }), h("span", { text: x })))) : null),
      h("div", { class: "sb-guide-go" },
        h("button", { class: "btn default", type: "button", id: "guide-next" }, isLast ? last : t("guide.next"), " ›"),
        h("span", { class: "sb-guide-tap", text: t(touchy() ? "guide.tapTouch" : "guide.tap") })));
    guide.classList.remove("sb-guide-new", "sb-guide-pointing");
    void guide.offsetWidth;
    guide.classList.add("sb-guide-new");
    attention(guide.querySelector(".sb-guide-words"), "guide");
    busy = true;
    hurry = false;
    try {
      await s.show?.(ctx);
    } finally {
      busy = false;
      hurry = false;
    }
    if (page.isConnected && list[i] === s) mark(s.marks?.() ?? []);
  }
  const onClick = (e) => {
    if (e.button !== 0 || e.target.closest?.(".sb-top, .sb-close")) return;
    next();
  };
  const onKey = (e) => {
    if (![" ", "Enter", "ArrowRight", "PageDown"].includes(e.key) || e.target.closest?.(".sb-top")) return;
    e.preventDefault();
    next();
  };
  document.addEventListener("click", onClick);
  document.addEventListener("keydown", onKey);
  function stop() {
    document.removeEventListener("click", onClick);
    document.removeEventListener("keydown", onKey);
  }
  deck = { stop };
  next();
}

// ------------------------------------------------------------------ code

const KEYWORDS = new Set(["void", "int", "long", "const", "if", "else", "bool", "return", "unsigned", "while", "for", "true", "false", "HIGH", "LOW", "INPUT", "OUTPUT", "WHITE"]);
const CALLS = /^(pinMode|digitalRead|digitalWrite|delay|delayMicroseconds|pulseIn|readCm|attach|write|Serial|println|print|begin|millis|clearDisplay|setTextColor|setTextSize|setCursor|display)$/;

/**
 * The code, coloured. A gap is ___ in the text: each has its own colour (gap-c0, gap-c1, ...). A line that is just
 * @name is a slot: it shows nothing until lines are typed into it. Returns the view and what can be done to it.
 */
export function codeView(code) {
  const pre = h("pre", { class: "sb-code", "aria-label": "The program" });
  const gaps = [];
  const slots = new Map();
  const row = (content) => h("div", { class: "sb-line" }, h("span", { class: "sb-ln", "aria-hidden": "true" }), h("span", { class: "sb-src" }, ...content));
  code.replace(/\n$/, "").split("\n").forEach((lineText) => {
    const slot = lineText.match(/^\s*@(\w+)$/);
    if (slot) {
      const at = h("div", { class: "sb-slot", hidden: true });
      slots.set(slot[1], at);
      pre.append(at);
      return;
    }
    const parts = [];
    for (const part of lineText.split(/(___)/)) {
      if (part === "___") {
        const i = gaps.length;
        const g = h("span", { class: ["sb-gap", `gap-c${i}`], "data-gap": i, text: "___" });
        gaps.push(g);
        parts.push(g);
      } else {
        parts.push(...colour(part));
      }
    }
    pre.append(row(parts));
  });
  const renumber = () => {
    let n = 0;
    for (const ln of pre.querySelectorAll(".sb-line .sb-ln")) ln.textContent = String(++n);
  };
  renumber();
  const show = (el) => el.scrollIntoView?.({ block: "nearest" });
  return {
    el: pre,
    gap: (i) => gaps[i],
    /** The line that has this text in it. */
    line: (text) => [...pre.querySelectorAll(".sb-line")].find((r) => r.textContent.includes(text)),
    /** Types text into a gap. What was there is rubbed out back to where it differs (so adding a " types just that). */
    async typeGap(i, text, ctx) {
      const g = gaps[i];
      g.classList.remove("done", "wrong");
      g.classList.add("typing");
      show(g);
      let s = g.textContent === "___" ? "" : g.textContent;
      for (; s.length && !text.startsWith(s); s = s.slice(0, -1)) {
        g.textContent = s;
        if (!ctx.hurried()) await ctx.pause(40);
      }
      for (let n = s.length + 1; n <= text.length; n++) {
        g.textContent = text.slice(0, n);
        if (!ctx.hurried()) await ctx.pause(95);
      }
      g.textContent = text;
      g.classList.remove("typing");
      g.classList.add("done");
    },
    /** Types whole lines where the slot is. Returns the new lines. */
    async typeLines(name, lines, ctx) {
      const at = slots.get(name);
      const made = [];
      for (const text of lines) {
        const src = h("span", { class: "sb-typing" });
        const r = row([src]);
        r.classList.add("sb-new");
        at.before(r);
        made.push(r);
        renumber();
        show(r);
        for (let n = 1; n <= text.length; n++) {
          src.textContent = text.slice(0, n);
          if (!ctx.hurried()) await ctx.pause(text[n - 1] === " " ? 8 : 34);
        }
        r.querySelector(".sb-src").replaceChildren(...colour(text));
      }
      return made;
    },
  };
}

function colour(text) {
  const out = [];
  const comment = text.indexOf("//");
  const code = comment >= 0 ? text.slice(0, comment) : text;
  for (const tok of code.split(/(\b\w+\b|"[^"]*"|<\w+\.h>)/)) {
    if (!tok) continue;
    if (/^"|^</.test(tok)) out.push(h("span", { class: "tk-str", text: tok }));
    else if (/^\d+$/.test(tok)) out.push(h("span", { class: "tk-num", text: tok }));
    else if (KEYWORDS.has(tok)) out.push(h("span", { class: "tk-kw", text: tok }));
    else if (CALLS.test(tok)) out.push(h("span", { class: "tk-fn", text: tok }));
    else if (tok === "include") out.push(h("span", { class: "tk-kw", text: tok }));
    else out.push(document.createTextNode(tok));
  }
  if (comment >= 0) out.push(h("span", { class: "tk-com", text: text.slice(comment) }));
  return out;
}

// ------------------------------------------------------------------ the bin drawing (from its CAD model)

let binSvg = null;

/** The bin, drawn from its CAD model, one group per part (so its parts can slide together). */
export async function binDrawing() {
  if (!binSvg) {
    try { binSvg = await (await fetch("/smartbin/bin-parts.svg")).text(); } catch { binSvg = ""; }
  }
  const box = h("div", { class: "sb-bin-drawing" });
  box.innerHTML = binSvg; // our own file, from tools/step_to_svg.py
  return box;
}

/** Plays the build: the base, the sides, the front and back, then the lid, in the order students put it together. */
export function playBuild(box) {
  const svg = box.querySelector("svg");
  if (!svg) return;
  svg.classList.remove("play");
  void svg.getBoundingClientRect(); // restart the animation
  svg.classList.add("play");
}

export { h, icon };
