// The first screen on a new Pi: who are you (first name and class), and which microcontroller are you using?
// The same board picker is used again by "Change my microcontroller".

import { h, icon, clear, fill } from "/arduinopath/js/dom.js";
import { BOARDS, startDevice, setBoard, validateWho, readWho, DeviceError } from "/shared/device.js";
import { here, arduinoOnly } from "/shared/edition.js";

/** The boards a student can pick (the Arduino app: just the Arduino boards). */
export const pickable = () => BOARDS.filter((b) => !arduinoOnly || b.family === "arduino");

export function boardPicker({ value, onChange }) {
  const cards = pickable().map((b) => {
    const input = h("input", { type: "radio", name: "board", value: b.id, checked: b.id === value, class: "visually-hidden", "data-board": b.id });
    const card = h("label", { class: ["board-card", "selectable", b.id === value && "selected"], "data-family": b.family },
      input,
      h("span", { class: "board-art", "aria-hidden": "true" }, icon(b.family === "pi" ? "app" : b.family === "microbit" ? "freeplay" : b.family === "esp" ? "wifi" : "board", "icon-32")),
      h("span", { class: "option-text" },
        h("span", { class: "option-name", text: b.name }),
        h("span", { class: "option-desc", text: b.text }),
        h("span", { class: "chips" }, b.chips.map((c) => h("span", { class: "chip", text: c })))));
    input.addEventListener("change", () => {
      cards.forEach((c) => c.classList.toggle("selected", c === card));
      onChange(b.id);
    });
    return card;
  });
  return h("div", { class: "board-cards", role: "radiogroup", "aria-label": "Your microcontroller" }, cards);
}

/** A window on the Aero login background. */
function stage(root, title, body, buttons) {
  const win = h("section", { class: "window wizard shell-wizard", "aria-labelledby": "wiz-title" },
    h("div", { class: "titlebar" }, icon("app", "app-icon"), h("span", { class: "title", id: "wiz-title", text: title })),
    h("div", { class: "window-body" }, body, h("div", { class: "dialog-buttons" }, buttons)));
  clear(root).append(h("div", { class: "logon shell-logon" },
    h("header", { class: "logon-brand" },
      h("img", { class: "brand-mark", src: "/img/bnts-mark.svg", alt: "" }),
      h("div", {}, h("div", { class: "logon-title", text: "Circuit Pathways" }), h("div", { class: "logon-school", text: "Banyule Nillumbik Tech School" }))),
    h("main", { class: "logon-stage", id: "main" }, win),
    h("img", { class: "bnts-pixels", src: "/arduinopath/img/bnts-pixels.svg", alt: "" })));
  const focus = win.querySelector("[autofocus]") || win.querySelector("input, button");
  focus?.focus();
}

/** First run: name and class, then the microcontroller. Calls done() when the student has started. */
export function welcomeScreen(root, { done }) {
  const names = [""];
  let klass = "";
  let board = "";
  const known = readWho(); // the Pi's login already knows this student (a classroom system): skip `Who's using ${here}?`
  if (known) {
    names.splice(0, names.length, ...known.names);
    klass = known.klass;
  }

  function pageWho(error = "") {
    const list = h("div", { class: "name-list" });
    const addBtn = h("button", { class: "link-button", type: "button", onclick: () => { names.push(""); renderNames(); list.querySelector("div:last-child input")?.focus(); } },
      `+ Add another name (sharing ${here})`);
    function renderNames() {
      fill(list, names.map((n, i) => h("div", { class: "name-row" },
        h("input", {
          class: "input big", value: n, maxlength: 30, autocomplete: "off", spellcheck: "false", id: i === 0 ? "first-name" : null,
          "aria-label": i === 0 ? "First name" : `First name ${i + 1}`, autofocus: i === names.length - 1 ? true : null,
          oninput: (e) => { names[i] = e.target.value; },
        }),
        names.length > 1 ? h("button", { class: "btn remove-name", type: "button", "aria-label": "Remove this name", title: "Remove", onclick: () => { names.splice(i, 1); renderNames(); } }, "✕") : null)));
      addBtn.hidden = names.length >= 4;
    }
    renderNames();
    const next = h("button", { class: "btn default", type: "submit", form: "who-form", id: "who-next" }, "Next");
    const form = h("form", {
      id: "who-form",
      onsubmit: (e) => {
        e.preventDefault();
        const filled = names.map((n) => n.trim()).filter(Boolean);
        if (!filled.length) return pageWho("Type your first name.");
        try {
          validateWho({ names: filled, klass }); // (the real save is on the last page)
        } catch (err) {
          if (err instanceof DeviceError) return pageWho(err.message);
          throw err;
        }
        names.splice(0, names.length, ...filled);
        pageBoard();
      },
    },
    h("h2", { text: `Welcome! Who's using ${here}?` }),
    h("div", { class: "field" },
      h("label", { for: "first-name", text: "Your first name" }),
      list,
      h("div", { class: "small muted", text: "Just first names, no last names." }),
      addBtn),
    h("div", { class: "field" },
      h("label", { for: "class-name", text: "Your class" }),
      h("input", { class: "input big", id: "class-name", maxlength: 30, autocomplete: "off", placeholder: "for example 9B", value: klass, oninput: (e) => { klass = e.target.value; } })),
    h("p", { class: "small muted", text: `Your name and class stay on ${here}. Nothing is sent anywhere.` }),
    error ? h("div", { class: "note error", role: "alert" }, icon("warn"), h("span", { text: error })) : null);
    stage(root, "Welcome to Circuit Pathways", form, [next]);
  }

  function pageBoard(error = "") {
    const go = h("button", { class: "btn default", type: "button", id: "board-go", onclick: finish }, "Let's go!");
    const body = h("div", {},
      h("h2", { text: "Which microcontroller are you using today?" }),
      h("p", { class: "small muted", text: "Pick the one on your desk. You can change it later from the menu." }),
      boardPicker({ value: board, onChange: (id) => { board = id; go.disabled = false; } }),
      error ? h("div", { class: "note error", role: "alert" }, icon("warn"), h("span", { text: error })) : null);
    go.disabled = !board;
    stage(root, "Pick your microcontroller", body, [h("button", { class: "btn", type: "button", onclick: () => pageWho() }, "Back"), go]);
    if (known) body.prepend(h("p", { class: "small muted", id: "known-who", text: `Hello, ${names.join(" and ")}!` }));
    function finish() {
      try {
        startDevice({ names, klass, board });
      } catch (err) {
        if (err instanceof DeviceError) return pageBoard(err.message);
        throw err;
      }
      done();
    }
  }

  if (known) pageBoard();
  else pageWho();
}

/** "Change my microcontroller" from the menu. */
export function boardScreen(root, { dev, done, cancel }) {
  let board = pickable().some((b) => b.id === dev.board) ? dev.board : "";
  const save = h("button", { class: "btn default", type: "button", id: "board-save", onclick: () => { setBoard(board); done(); } }, "Save");
  const body = h("div", {},
    h("h2", { text: "Which microcontroller are you using?" }),
    h("p", { class: "small muted", text: "Your work stays safe. Projects and courses for the other microcontrollers are hidden until you change back." }),
    boardPicker({ value: board, onChange: (id) => { board = id; save.disabled = false; } }));
  save.disabled = !board;
  stage(root, "Change my microcontroller", body, [board ? h("button", { class: "btn", type: "button", onclick: cancel }, "Cancel") : null, save]);
}
