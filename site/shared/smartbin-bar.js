// The Smart Bin beta: a small Reset button that sits on every screen inside PiPath and ArduinoPath, so a student (or a
// teacher trying it out) can start again at any point. It goes to the Smart Bin start screen, which asks first.
// Nothing happens in ordinary Circuit Pathways.

import { smartbin } from "./edition.js";

if (smartbin && typeof document !== "undefined") {
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = "/shared/smartbin-bar.css";
  document.head.append(css);
  const bar = document.createElement("div");
  bar.className = "smartbin-bar";
  const home = document.createElement("a");
  home.href = "/smartbin/#/home";
  home.textContent = "Smart Bin home";
  home.id = "sb-home";
  const reset = document.createElement("a");
  reset.href = "/smartbin/#/reset";
  reset.textContent = "Reset";
  reset.id = "sb-reset";
  bar.append(home, reset);
  document.body.append(bar);
}
