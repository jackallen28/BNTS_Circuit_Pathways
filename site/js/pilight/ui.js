// Pieces every showcase screen uses: the frame (the steps, the kit's status, Finish, and the guide's text box at the
// bottom), the slides (Next, or click anywhere on a slide with nothing to type), little flashing markers that point at
// a part of the screen, and a Vista window.
//
// Typing: a key press or a click inside a box the visitor types in never moves the slide on, and a slide with
// something to type ignores clicks anywhere else too: it only moves on with its Next button.

import { h, icon, clear, fill } from "/arduinopath/js/dom.js";
import { onKit, kitStatus } from "./link.js";
import { t } from "./copy.js";

export const STEPS = ["kit", "hello", "light", "more"];

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Where the idle clock is told what is playing (set by main.js). */
let idleHold = () => () => {};
export const useIdle = (hold) => { idleHold = hold; };

/** The kit's status: does the Pi see the screen and the light sensor? */
function kitChip() {
  const chip = h("span", { class: "pl-chip", id: "kit-chip", role: "status" });
  const draw = (st) => {
    const key = st.fake ? "fake" : st.ready ? "ok" : !st.screen && !st.sensor ? "none" : !st.screen ? "screen" : "sensor";
    chip.className = ["pl-chip", st.ready ? "ok" : "off", st.fake ? "fake" : ""].join(" ");
    chip.replaceChildren(icon(st.ready && !st.fake ? "check" : "warn"), t(`bar.kit.${key}`));
    chip.title = st.ready ? "" : (st.problem || "");
  };
  draw(kitStatus());
  const stop = onKit((e, st) => {
    if (!chip.isConnected) return stop(); // its screen has gone
    if (e.type === "status") draw(st);
  });
  return chip;
}

/** A Vista window: a glass title bar over a white body. */
export function vistaWindow(title, { id, cls = "" } = {}, ...body) {
  return h("div", { class: ["window", "pl-window", cls], id },
    h("div", { class: "titlebar" }, icon("app", "app-icon"), h("span", { class: "title", text: title })),
    h("div", { class: "window-body pl-body" }, ...body));
}

/** The frame around every screen after the home screen: the top bar, the screen, and the guide's text box. */
export function frame(root, { step, body, onExit }) {
  const at = STEPS.indexOf(step);
  const steps = h("ol", { class: "pl-steps", "aria-label": "The showcase" }, STEPS.flatMap((s, i) => [
    i ? h("li", { class: "pl-sep", "aria-hidden": "true", text: "›" }) : null,
    h("li", { class: ["pl-step", i < at && "done", i === at && "now"], "aria-current": i === at ? "step" : null },
      `${i + 1}. ${t(`bar.step.${s}`)}`)].filter(Boolean)));
  const page = h("div", { class: "pl-page" },
    h("header", { class: "pl-top" },
      h("img", { class: "pl-mark", src: "/img/bnts-mark.svg", alt: "" }),
      h("span", { class: "pl-brand", text: t("bar.title") }),
      steps,
      kitChip(),
      h("span", { class: "pl-esc", text: t("bar.esc") }),
      h("button", { class: "btn pl-exit", type: "button", id: "pl-exit", onclick: onExit }, t("bar.finish"))),
    h("main", { class: "pl-main", id: "main" }, body),
    h("footer", { class: "pl-guide", id: "guide", "aria-live": "polite" }));
  clear(root).append(page);
  return page;
}

// ------------------------------------------------------------------ the markers (little flashing dots)

let markers = [];
let follow = 0;

function clearMarkers() {
  cancelAnimationFrame(follow);
  for (const m of markers) { m.dot.remove(); m.el.classList.remove("pl-flash"); }
  markers = [];
}

/** Puts a flashing marker on each element (with its number, if it has one), and makes the element glow. */
export function mark(list) {
  clearMarkers();
  for (const item of list.filter(Boolean)) {
    const { el, n } = item instanceof Element ? { el: item } : item;
    if (!el?.isConnected) continue;
    el.classList.add("pl-flash");
    const dot = h("span", { class: ["pl-marker", n ? "numbered" : ""], "aria-hidden": "true", text: n ? String(n) : "" });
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

/** Is this where somebody types (or presses a button)? Then a key press or a click there belongs to it, not to the slides. */
export const isTyping = (el) => !!el?.closest?.("input, textarea, select, [contenteditable]");
const isControl = (el) => !!el?.closest?.("input, textarea, select, button, a, label, [contenteditable], .pl-top, .pl-idle");

/**
 * Runs a screen's slides. Each slide: { title, text, items, tap, show(ctx), before(ctx), marks() }.
 *   show:   does what the slide does when it comes up (it can take its time: ctx.pause(ms), and ctx.hurried() is
 *           true once the visitor has clicked, so it can finish at once).
 *   before: runs when the visitor asks to move on; return false to stay (a step that fills in the answer first).
 *   tap:    false when the slide has something to type: only its Next button (or Space, Enter or → outside a box) moves on.
 *   marks:  the elements to put markers on, after show ({ el, n } for a numbered one, to match items).
 * Everything a slide does stops the idle clock, so nothing goes back to the start while it is playing.
 */
export function slides(page, list, { onDone, last = t("guide.next") }) {
  unspot();
  const guide = page.querySelector("#guide");
  let i = -1;
  let busy = false;
  let hurry = false;
  let lastGo = 0;
  const ctx = {
    page,
    hurried: () => hurry,
    async pause(ms) {
      const end = Date.now() + ms;
      while (!hurry && Date.now() < end && page.isConnected) await sleep(30);
    },
  };
  async function run(fn) {
    busy = true;
    hurry = false;
    const release = idleHold();
    try {
      return await fn();
    } finally {
      release();
      busy = false;
      hurry = false;
    }
  }
  async function next() {
    if (!page.isConnected) return stop();
    if (busy) { hurry = true; return; }
    if (Date.now() - lastGo < 350) return; // a double click is one click
    lastGo = Date.now();
    if (i >= 0 && list[i].before) {
      const cur = list[i];
      const go = await run(() => cur.before(ctx));
      if (go === false) {
        if (page.isConnected && list[i] === cur) mark(cur.marks?.() ?? []);
        return;
      }
    }
    i += 1;
    if (i >= list.length) { stop(); onDone(); return; }
    const s = list[i];
    clearMarkers();
    const isLast = i === list.length - 1;
    guide.replaceChildren(
      h("div", { class: "pl-guide-count", "aria-label": `${i + 1} of ${list.length}` }, h("b", { text: String(i + 1) }), h("span", { text: `/${list.length}` })),
      h("div", { class: "pl-guide-words" },
        h("h2", { class: "pl-guide-title", id: "guide-title", text: s.title }),
        h("p", { class: "pl-guide-text", text: s.text }),
        s.items ? h("ol", { class: "pl-guide-items" }, s.items.map((x, n) => h("li", {}, h("span", { class: "pl-marker numbered still", "aria-hidden": "true", text: String(n + 1) }), h("span", { text: x })))) : null),
      h("div", { class: "pl-guide-go" },
        h("button", { class: "btn default", type: "button", id: "guide-next", onclick: () => next() }, isLast ? last : t("guide.next"), " ›"),
        h("span", { class: "pl-guide-tap", text: s.tap === false ? t("guide.type") : t("guide.tap") })));
    guide.classList.remove("pl-guide-new", "pl-guide-pointing");
    void guide.offsetWidth;
    guide.classList.add("pl-guide-new");
    await run(() => s.show?.(ctx));
    if (page.isConnected && list[i] === s) mark(s.marks?.() ?? []);
  }
  const onClick = (e) => {
    if (e.button !== 0 || isControl(e.target)) return;
    const s = list[i];
    if (!s || s.tap === false) return; // a slide with something to type only moves on with Next
    next();
  };
  const onKey = (e) => {
    if (![" ", "Enter", "ArrowRight", "PageDown"].includes(e.key) || isControl(e.target) || document.getElementById("idle")) return;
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

export { h, icon, clear, fill };
