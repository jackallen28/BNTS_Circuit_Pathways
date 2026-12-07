// Going back to the start when nobody is there. After 30 seconds with nobody touching the mouse or keyboard, a box asks
// "Still there?" and counts down 5 seconds, then goes back to the start screen. Any click, key or mouse move keeps going.
//
// Things that do NOT count as somebody being there: the light sensor changing (it changes all the time), and the Pi's
// own messages. Things that wait for the clock: a slide that is still playing (code typing itself, the real screen writing
// its message): hold() stops the clock until it is released, then it starts again from 30.
//
// It uses setTimeout only, so a test can run it with Playwright's clock.

import { h } from "/arduinopath/js/dom.js";
import { t, tf } from "./copy.js";

export const IDLE_SECONDS = 30;
export const COUNTDOWN_SECONDS = 5;

/**
 * @param {{ onTimeout: () => void, enabled: () => boolean }} o
 *   enabled: whether the clock runs at all (it doesn't on the start screen).
 */
export function createIdle({ onTimeout, enabled, seconds = IDLE_SECONDS, countdown = COUNTDOWN_SECONDS }) {
  let timer = 0;
  let tick = 0;
  let holds = 0;
  let dialog = null;
  let left = 0;
  let lastMove = -1e9;

  function closeDialog() {
    clearTimeout(tick);
    dialog?.remove();
    dialog = null;
  }

  function schedule() {
    clearTimeout(timer);
    if (!enabled()) return;
    timer = setTimeout(ask, seconds * 1000);
  }

  /** Somebody is here: start the 30 seconds again. */
  function touch() {
    const wasAsking = !!dialog;
    closeDialog();
    schedule();
    return wasAsking;
  }

  function ask() {
    if (!enabled()) return;
    if (holds > 0) return schedule(); // something is still playing: wait for it
    left = countdown;
    const number = h("b", { class: "pl-idle-n", id: "idle-n", text: String(left) });
    const words = h("p", { class: "pl-idle-text", "aria-live": "assertive" }, `${t("idle.text")} `, number, ` ${t("idle.unit")}`);
    const keep = h("button", { class: "btn default pl-idle-keep", type: "button", id: "idle-keep", onclick: () => touch() }, t("idle.button"));
    dialog = h("div", { class: "pl-idle", id: "idle", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "idle-title" },
      h("div", { class: "window pl-idle-window" },
        h("div", { class: "titlebar" }, h("span", { class: "title", id: "idle-title", text: t("idle.title") })),
        h("div", { class: "window-body pl-idle-body" }, words, keep)));
    document.body.append(dialog);
    keep.focus();
    const down = () => {
      left -= 1;
      if (left <= 0) {
        closeDialog();
        onTimeout();
        schedule();
        return;
      }
      number.textContent = String(left);
      words.setAttribute("aria-label", tf("idle.sr", { n: left }));
      tick = setTimeout(down, 1000);
    };
    tick = setTimeout(down, 1000);
  }

  const onActivity = (e) => {
    if (e.type === "pointermove") { // a mouse sitting on a table that hums doesn't count: it has to really move
      const now = performance.now();
      if (now - lastMove < 250) return;
      lastMove = now;
    }
    touch();
  };
  for (const ev of ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "input"]) window.addEventListener(ev, onActivity, { passive: true, capture: true });

  return {
    /** Starts (or restarts) the 30 seconds. Call it when the screen changes. */
    touch,
    /** Stops the clock while something plays. Returns the function that lets it go again. */
    hold() {
      holds += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        holds -= 1;
        if (holds === 0) schedule();
      };
    },
    /** Is the box showing? */
    asking: () => !!dialog,
    /** Hides the box and stops the clock (going to the start screen). */
    stop() {
      clearTimeout(timer);
      closeDialog();
    },
  };
}
