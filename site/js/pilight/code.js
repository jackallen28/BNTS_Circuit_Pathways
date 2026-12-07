// The code view: read-only Python, coloured, with places the visitor can type. Nothing typed here is ever run: the
// checks only compare it with the expected answer (answers.js).
//
//   ___       a gap in a line: a small box to type in (each gap has its own colour)
//   @name     a line that is only this: a whole line to type (a slot). Once it is right it turns into an ordinary,
//             coloured line of the program.
//
// The boxes are plain <input>s (no editor library, nothing from the internet). A visitor can type, or the program can
// type for them (typeInto), one letter at a time, as the Smart Bin showcase's programs do.

import { h } from "/arduinopath/js/dom.js";

const KEYWORDS = new Set(["from", "import", "as", "while", "if", "elif", "else", "for", "in", "def", "return", "with", "and", "or", "not", "pass", "break", "continue", "True", "False", "None"]);
const CALLS = /^(sleep|canvas|text|str|print|range|i2c|sh1107|ssd1306|GroveLightSensor|describe|light)$/;

/** Python, coloured: strings, numbers, keywords, the names of things, and # comments. */
export function colour(text) {
  const out = [];
  const push = (cls, s) => out.push(cls ? h("span", { class: cls, text: s }) : document.createTextNode(s));
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "#") { push("tk-com", text.slice(i)); break; }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== c) j++;
      push("tk-str", text.slice(i, j + 1));
      i = j + 1;
    } else if (/\d/.test(c)) {
      const m = text.slice(i).match(/^(0x[0-9a-fA-F]+|\d+(\.\d+)?)/);
      push("tk-num", m[0]);
      i += m[0].length;
    } else if (/[A-Za-z_]/.test(c)) {
      const m = text.slice(i).match(/^\w+/)[0];
      push(KEYWORDS.has(m) ? "tk-kw" : CALLS.test(m) ? "tk-fn" : "", m);
      i += m.length;
    } else {
      let j = i + 1;
      while (j < text.length && !/[A-Za-z_\d"'#]/.test(text[j])) j++;
      push("", text.slice(i, j));
      i = j;
    }
  }
  return out;
}

/**
 * The code, as rows. Returns the view and what can be done to it.
 *   fields: every box to type in, in order: { el, kind: "gap" | "line", name }
 */
export function codeView(code, { onInput } = {}) {
  const pre = h("pre", { class: "pl-code", "aria-label": "The program" });
  const fields = [];
  const row = (content) => h("div", { class: "pl-line" }, h("span", { class: "pl-ln", "aria-hidden": "true" }), h("span", { class: "pl-src" }, ...content));
  const box = (kind, n, label, text = "") => {
    const el = h("input", {
      type: "text", class: ["pl-gap", `gap-c${n % 4}`, kind === "line" ? "pl-line-input" : ""], spellcheck: "false", autocomplete: "off", autocapitalize: "off", autocorrect: "off",
      maxlength: kind === "line" ? "60" : "40", "aria-label": label, "data-n": String(n), value: text,
    });
    el.addEventListener("input", () => { size(el); el.classList.remove("wrong", "done"); onInput?.(el); });
    size(el);
    return el;
  };
  const size = (el) => {
    const min = el.classList.contains("pl-line-input") ? 24 : 4;
    el.style.width = `${Math.max(min, el.value.length + 2)}ch`; // (CSSOM: no inline style in the page's own HTML)
  };
  code.replace(/\n$/, "").split("\n").forEach((text) => {
    const slot = text.match(/^(\s*)@(\w+)$/);
    if (slot) {
      const f = { kind: "line", name: slot[2], el: box("line", fields.length, `Type line ${fields.length + 1} of the program`) };
      fields.push(f);
      f.row = row([document.createTextNode(slot[1]), f.el]);
      f.row.classList.add("pl-slot");
      f.indent = slot[1];
      pre.append(f.row);
      return;
    }
    const parts = [];
    for (const part of text.split(/(___)/)) {
      if (part === "___") {
        const f = { kind: "gap", name: `gap${fields.length}`, el: box("gap", fields.length, `Gap ${fields.length + 1}: type the missing word`) };
        f.el.placeholder = "___";
        fields.push(f);
        parts.push(f.el);
      } else {
        parts.push(...colour(part));
      }
    }
    pre.append(row(parts));
  });
  const rows = () => [...pre.querySelectorAll(".pl-line")];
  const renumber = () => rows().forEach((r, n) => { r.querySelector(".pl-ln").textContent = String(n + 1); });
  renumber();
  const view = {
    el: pre,
    fields,
    field: (i) => fields[i],
    /** The line number a box is on (for a clue's "on line 14"). */
    lineOf: (el) => rows().findIndex((r) => r.contains(el)) + 1,
    /** The row with this text in it. */
    line: (text) => rows().find((r) => r.textContent.includes(text)),
    rows,
    /** Types text into a box, one letter at a time (what is there is rubbed out first, back to where it differs). */
    async typeInto(el, text, ctx) {
      el.classList.remove("done", "wrong");
      el.classList.add("typing");
      el.scrollIntoView?.({ block: "nearest" });
      let s = el.value;
      for (; s.length && !text.startsWith(s); s = s.slice(0, -1)) {
        el.value = s;
        size(el);
        if (!ctx.hurried()) await ctx.pause(35);
      }
      for (let n = s.length + 1; n <= text.length; n++) {
        el.value = text.slice(0, n);
        size(el);
        if (!ctx.hurried()) await ctx.pause(el.classList.contains("pl-line-input") ? 38 : 85);
      }
      el.value = text;
      size(el);
      el.classList.remove("typing");
    },
    setState(el, state) {
      el.classList.remove("done", "wrong");
      if (state) el.classList.add(state);
    },
    /** A slot that is right turns into an ordinary line of the program, coloured. */
    solidify(f) {
      if (f.kind !== "line" || !f.row.contains(f.el)) return;
      f.row.querySelector(".pl-src").replaceChildren(document.createTextNode(f.indent), ...colour(f.el.value.trim()));
      f.row.classList.remove("pl-slot");
      f.row.classList.add("pl-new");
    },
    /** Lets the box be typed in, or not. */
    enable(el, on) {
      el.readOnly = !on;
      el.tabIndex = on ? 0 : -1;
      el.classList.toggle("locked", !on);
    },
    renumber,
  };
  return view;
}
