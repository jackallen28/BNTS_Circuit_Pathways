// The frame every screen after the welcome sits in: a glass window with the student, their microcontroller and a menu.

import { h, icon, clear } from "/arduinopath/js/dom.js";
import { openDialog } from "/arduinopath/js/widgets/window.js";
import { boardById, displayName, setReturn } from "/shared/device.js";
import { build, buildLabel, here, arduinoOnly } from "/shared/edition.js";

export function frame(root, dev, { title = "Circuit Pathways", crumbs = [], menu, body, status = "" }) {
  const board = boardById(dev.board);
  const bar = h("div", { class: "shell-bar" },
    h("a", { class: "brand-link", href: "#/", "aria-label": "Circuit Pathways home" }, h("img", { class: "brand-mark", src: "/img/bnts-mark.svg", alt: "" }), h("span", { class: "brand-name", text: "Circuit Pathways" })),
    h("nav", { class: "crumbs", "aria-label": "You are here" }, crumbs.flatMap((c, i) => [
      h("span", { class: "crumb-sep", "aria-hidden": "true", text: "›" }),
      c.href ? h("a", { href: c.href, text: c.label }) : h("span", { "aria-current": i === crumbs.length - 1 ? "page" : null, text: c.label }),
    ])),
    h("span", { class: "spacer" }),
    h("span", { class: "who-chip", title: `Who is using ${here}` }, icon("user"), h("span", { id: "who-name", text: `${displayName(dev)} · ${dev.klass}` })),
    h("a", { class: "board-chip", href: "#/board", title: "Change my microcontroller", id: "board-chip" }, icon("board"), ` ${board?.name ?? dev.board}`),
    h("button", { class: "btn menu-btn", type: "button", id: "menu-btn", onclick: menu }, icon("settings"), "Menu"));
  const win = h("div", { class: "window shell-window" },
    h("div", { class: "titlebar" }, icon("app", "app-icon"), h("span", { class: "title", text: title })),
    bar,
    h("main", { class: "window-body shell-body", id: "main" }, body),
    h("div", { class: "statusbar" },
      h("span", { class: "cell", text: board ? `${board.name}` : "" }),
      h("span", { class: "cell grow" }),
      h("span", { class: "cell", text: status || `Everything you do is saved on ${here}` })));
  clear(root).append(h("div", { class: "shell-desktop" }, win, h("img", { class: "bnts-pixels", src: "/arduinopath/img/bnts-pixels.svg", alt: "" })));
  document.title = `${title === "Circuit Pathways" ? title : `${title} · Circuit Pathways`}`;
  return win;
}

/** Opens an app page on this Pi, remembering where its Back button should come home to. */
export function openApp(path, back = "/") {
  setReturn(back);
  location.href = path;
}

/** About box. */
export function showAbout() {
  const d = openDialog({
    title: "About Circuit Pathways",
    buttons: [h("button", { class: "btn default", type: "button", onclick: () => d.close(true) }, "OK")],
    content: h("div", { class: "about" },
      h("div", { class: "instruction", text: "Circuit Pathways" }),
      h("p", { text: `Made by the Banyule Nillumbik Tech School and reviewed by teachers, to make ${arduinoOnly ? "Arduino" : "Arduino, ESP, micro:bit and Raspberry Pi"} projects easier to learn.` }),
      h("p", { text: `It runs on ${here}. Your name, class and work stay on ${here}: nothing goes to the internet, and there are no accounts. It has no AI: every hint was written by people.` }),
      buildLabel(build) ? h("p", { class: "muted small", text: buildLabel(build) }) : null),
  });
}
