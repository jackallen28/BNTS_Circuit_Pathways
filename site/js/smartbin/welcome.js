// The Smart Bin beta's first screens: an animated welcome, which microcontroller, and how it feels to code.
// Nothing about the student is asked (no name, no class): only those two choices, and they're kept on this Pi.

import { h, icon, clear } from "/arduinopath/js/dom.js";
import { CHOICES } from "./boards.js";
import { binArt, sparks } from "./art.js";

/** How confident the student feels about coding. It only sets where the help starts: the program adapts from there. */
export const CONFIDENCE = [
  { id: "new", name: "I'm new to coding", text: "Show me how it works first.", level: "beginner" },
  { id: "some", name: "I've tried a bit", text: "Give me a hand when I need it.", level: "moderate" },
  { id: "confident", name: "I like to code", text: "Let me work it out.", level: "advanced" },
];

function stage(root, className, ...children) {
  clear(root).append(h("div", { class: ["logon", "sb-stage", className] }, sparks(), ...children));
}

/** The animated welcome. */
export function welcomeScreen(root, { next }) {
  stage(root, "sb-welcome",
    h("header", { class: "logon-brand" },
      h("img", { class: "brand-mark", src: "/img/bnts-mark.svg", alt: "" }),
      h("div", {}, h("div", { class: "logon-title", text: "Circuit Pathways" }), h("div", { class: "logon-school", text: "Banyule Nillumbik Tech School" }))),
    h("main", { class: "sb-hero", id: "main" },
      h("div", { class: "sb-hero-text" },
        h("p", { class: "sb-kicker", text: "Smart Bin beta" }),
        h("h1", { class: "sb-title", text: "Try Circuit Pathways" }),
        h("p", { class: "sb-lead", text: "Code a bin that thinks for itself. Start with a blinking light, then teach your bin to open, sense and see." }),
        h("button", { class: "pill default sb-go", type: "button", id: "sb-start", onclick: next }, "Let's go")),
      h("div", { class: "sb-hero-art" }, binArt())),
    h("img", { class: "bnts-pixels", src: "/arduinopath/img/bnts-pixels.svg", alt: "" }));
  root.querySelector("#sb-start")?.focus();
}

/** Which microcontroller: Arduino, ESP or Raspberry Pi. */
export function pickScreen(root, { value, chosen, back }) {
  const cards = CHOICES.map((c) => {
    const card = h("button", { class: ["sb-choice", c.id === value && "selected"], type: "button", id: `pick-${c.id}`, "data-board": c.id, onclick: () => chosen(c) },
      h("span", { class: "sb-choice-art", "aria-hidden": "true" }, icon(c.id === "pi" ? "app" : c.id === "esp" ? "wifi" : "board", "icon-48")),
      h("span", { class: "sb-choice-name", text: c.name }),
      h("span", { class: "sb-choice-text", text: c.text }),
      h("span", { class: "chips" }, c.chips.map((x) => h("span", { class: "chip", text: x }))));
    return card;
  });
  stage(root, "sb-pick",
    h("main", { class: "sb-pick-main", id: "main" },
      h("h1", { class: "sb-heading", text: "Which microcontroller are you using?" }),
      h("div", { class: "sb-choices", role: "group", "aria-label": "Your microcontroller" }, cards),
      back ? h("button", { class: "pill", type: "button", id: "sb-back", onclick: back }, "Back") : null));
  root.querySelector(".sb-choice.selected, .sb-choice")?.focus();
}

/** How does coding feel? (The only thing about the student the program asks.) */
export function confidenceScreen(root, { value, chosen, back }) {
  const cards = CONFIDENCE.map((c) => h("button", { class: ["sb-choice", "sb-feel", c.id === value && "selected"], type: "button", id: `feel-${c.id}`, "data-feel": c.id, onclick: () => chosen(c) },
    h("span", { class: "sb-choice-name", text: c.name }),
    h("span", { class: "sb-choice-text", text: c.text })));
  stage(root, "sb-pick",
    h("main", { class: "sb-pick-main", id: "main" },
      h("h1", { class: "sb-heading", text: "How does coding feel right now?" }),
      h("div", { class: "sb-choices", role: "group", "aria-label": "How coding feels" }, cards),
      back ? h("button", { class: "pill", type: "button", id: "sb-back", onclick: back }, "Back") : null));
  root.querySelector(".sb-choice.selected, .sb-choice")?.focus();
}
