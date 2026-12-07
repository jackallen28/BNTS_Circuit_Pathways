// The showcase's story screens: the start screen (the screen is alive: the real OLED screen is mirrored here, and the
// light level moves), meeting the kit and the idea of scaffolds, and where it goes next. Every word is in copy.json.

import { h, icon, clear, frame, vistaWindow, slides } from "./ui.js";
import { onKit, kitStatus } from "./link.js";
import { t, tf } from "./copy.js";
import { CHIPS, paint } from "./oled.js";

const geo = () => {
  const s = kitStatus();
  return CHIPS[s.chip] ?? CHIPS.sh1107;
};

/** A canvas showing what the real OLED screen shows now (from the Pi's own reports). */
function mirror(id) {
  const g = geo();
  const canvas = h("canvas", { class: "pl-oled-canvas", id, width: g.w, height: g.h, role: "img", "aria-label": t("home.mirror") });
  const shown = kitStatus().shown;
  paint(canvas, shown?.lines?.length ? shown : { w: g.w, h: g.h, lines: [] });
  return canvas;
}

/** The start screen: titles, the live screen and light level, and Begin. */
export function homeScreen(root, { begin }) {
  const canvas = mirror("home-oled");
  const live = h("p", { class: "pl-live-line", id: "home-live", "aria-live": "polite" });
  const setup = h("div", { class: "pl-setup", id: "kit-setup", "aria-live": "polite" });
  // the big word on the screen (the line with the biggest letters)
  const bigWord = (s) => (s?.lines ?? []).reduce((a, l) => (l.size > (a?.size ?? 0) ? l : a), null)?.text ?? "";
  const sayLight = (st) => {
    if (!st.ready || st.light < 0) { live.textContent = t("home.live.none"); return; }
    live.textContent = tf("home.live", { n: st.light, word: bigWord(st.shown) });
  };
  const sayKit = (st) => {
    if (st.ready && !st.fake) { setup.replaceChildren(); return; }
    const key = st.fake ? "fake" : !st.screen && !st.sensor ? "none" : !st.screen ? "screen" : "sensor";
    setup.replaceChildren(h("div", { class: ["note", st.fake ? "info" : "safety", "pl-setup-note"] }, icon(st.fake ? "about" : "warn"),
      h("p", { text: t(`home.setup.${key}`) }), !st.fake && st.problem ? h("p", { class: "pl-setup-why", text: st.problem }) : null));
  };
  clear(root).append(h("div", { class: "logon pl-saver", id: "saver" },
    h("header", { class: "logon-brand" },
      h("img", { class: "brand-mark", src: "/img/bnts-mark.svg", alt: "" }),
      h("div", {}, h("div", { class: "logon-title", text: "Circuit Pathways" }), h("div", { class: "logon-school", text: t("home.school") }))),
    h("main", { class: "pl-hero", id: "main" },
      h("div", { class: "pl-hero-text" },
        h("h1", { class: "pl-title", text: t("home.title") }),
        h("p", { class: "pl-subtitle", text: t("home.subtitle") }),
        h("p", { class: "pl-lead", text: t("home.lead") }),
        live,
        h("button", { class: "pill big default pl-go", type: "button", id: "begin", onclick: begin }, t("home.begin")),
        h("p", { class: "pl-hint-esc", text: t("home.escHint") }),
        setup),
      h("div", { class: "pl-hero-art" },
        h("div", { class: "pl-oled-frame pl-oled-big" }, canvas),
        h("p", { class: "pl-oled-cap", text: t("home.mirror") }))),
    h("img", { class: "bnts-pixels", src: "/arduinopath/img/bnts-pixels.svg", alt: "" })));
  const st = kitStatus();
  sayLight(st);
  sayKit(st);
  const stop = onKit((e, now) => {
    if (!canvas.isConnected) return stop();
    if (e.type === "screen" && e.screen?.lines) { paint(canvas, e.screen); sayLight({ ...now, shown: e.screen }); }
    if (e.type === "line" && e.line.startsWith("LIGHT ")) sayLight(now);
    if (e.type === "status") { sayKit(now); sayLight(now); if (now.shown?.lines?.length) paint(canvas, now.shown); }
  });
  root.querySelector("#begin")?.focus();
}

// ------------------------------------------------------------------ step 1: the kit, and what a scaffold is

const PARTS = ["pi", "hat", "sensor", "screen"];

/** A simple picture of the kit: the Pi, its Grove Base Hat, and the two Grove modules on their ports. */
function kitPicture() {
  const part = (key, cls, ...extra) => h("figure", { class: ["pl-part", cls], id: `part-${key}` },
    h("div", { class: "pl-part-box" }, h("b", { text: t(`kit.part.${key}`) }), h("span", { text: t(`kit.part.${key}.what`) })),
    ...extra);
  const found = h("span", { class: "pl-found", id: "found-screen" });
  const foundSensor = h("span", { class: "pl-found", id: "found-sensor" });
  const draw = (st) => {
    found.textContent = st.screen ? t("kit.found") : t("kit.notfound");
    found.classList.toggle("ok", !!st.screen);
    foundSensor.textContent = st.sensor ? t("kit.found") : t("kit.notfound");
    foundSensor.classList.toggle("ok", !!st.sensor);
  };
  const body = h("div", { class: "pl-kit", id: "kit" },
    h("div", { class: "pl-stack" },
      part("hat", "pl-hat"),
      part("pi", "pl-pi")),
    h("div", { class: "pl-wires", "aria-hidden": "true" }, h("span", { text: "A0" }), h("span", { text: "I2C" })),
    h("div", { class: "pl-modules" },
      part("sensor", "pl-sensor", foundSensor),
      part("screen", "pl-screen", found)));
  draw(kitStatus());
  const stop = onKit((e, st) => { if (!body.isConnected) return stop(); if (e.type === "status") draw(st); });
  return body;
}

/** The three levels, as a ladder: what a student starts with, and how much help they get. */
function ladder() {
  const rung = (level) => h("div", { class: ["pl-rung", `pl-rung-${level}`], id: `rung-${level}` },
    h("b", { text: t(`console.level.${level}`) }),
    h("span", { text: t(`kit.rung.${level}`) }));
  return h("div", { class: "pl-ladder", id: "ladder" }, ["advanced", "moderate", "beginner"].map(rung));
}

export function kitScreen(root, { next, onExit }) {
  const picture = kitPicture();
  const steps = ladder();
  steps.hidden = true;
  const win = vistaWindow(t("kit.window"), { id: "kit-window", cls: "pl-kit-window" }, picture, steps);
  const page = frame(root, { step: "kit", onExit, body: win });
  const part = (k) => picture.querySelector(`#part-${k}`);
  slides(page, [
    {
      title: t("kit.s1.title"), text: t("kit.s1.text"),
      items: [1, 2, 3, 4].map((n) => t(`kit.s1.item.${n}`)),
      marks: () => PARTS.map((k, i) => ({ el: part(k), n: i + 1 })),
    },
    {
      title: t("kit.s2.title"), text: t("kit.s2.text"),
      show: () => { steps.hidden = false; },
      marks: () => [...steps.children],
    },
    {
      title: t("kit.s3.title"), text: t("kit.s3.text"),
      items: [1, 2, 3].map((n) => t(`kit.s3.item.${n}`)),
      marks: () => [page.querySelector("#guide-next"), page.querySelector("#pl-exit")],
    },
  ], { onDone: next, last: t("kit.s3.button") });
}

// ------------------------------------------------------------------ the last step

export function moreScreen(root, { finish, onExit }) {
  const cards = [1, 2, 3, 4].map((n) => h("fieldset", { class: "groupbox pl-more", id: `more-${n}` },
    h("legend", { text: t(`more.card.${n}.tag`) }),
    h("h3", { text: t(`more.card.${n}.title`) }),
    h("p", { text: t(`more.card.${n}.text`) })));
  const win = vistaWindow(t("more.window"), { id: "more-window", cls: "pl-more-window" },
    h("h2", { class: "pl-heading", text: t("more.heading") }),
    h("p", { class: "pl-big", text: t("more.intro") }),
    h("div", { class: "pl-mores" }, cards),
    h("div", { class: "pl-actions" }, h("button", { class: "btn default", type: "button", id: "finish", onclick: finish }, t("more.finish"))));
  const page = frame(root, { step: "more", onExit, body: win });
  page.querySelector("#finish")?.focus();
}
