// The welcome screen's picture: a smart bin whose lid lifts for a hand, with a blinking light and a sensor that
// pings. Drawn here as SVG (no inline styles: the movement is in smartbin.css, by class name).

const NS = "http://www.w3.org/2000/svg";

function el(tag, attrs = {}, ...kids) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
}

export function binArt() {
  const svg = el("svg", { viewBox: "0 0 360 360", class: "bin-art", role: "img", "aria-label": "A smart bin with its lid opening for a hand" });
  // the ground shadow
  svg.append(el("ellipse", { cx: 180, cy: 330, rx: 120, ry: 14, class: "bin-shadow" }));
  // the sensor's rings, pinging outwards
  const rings = el("g", { class: "bin-rings" });
  for (let i = 0; i < 3; i++) rings.append(el("circle", { cx: 262, cy: 188, r: 14, class: `bin-ring bin-ring-${i}` }));
  svg.append(rings);
  // the body
  svg.append(el("path", { d: "M92 150 L268 150 L252 322 Q251 330 242 330 L118 330 Q109 330 108 322 Z", class: "bin-body" }));
  svg.append(el("path", { d: "M92 150 L268 150 L266 168 L94 168 Z", class: "bin-band" }));
  svg.append(el("rect", { x: 158, y: 214, width: 44, height: 70, rx: 8, class: "bin-badge" }));
  svg.append(el("path", { d: "M170 262 l10 -26 l10 26 M172 256 h16", class: "bin-badge-mark" }));
  // the sensor and the light
  svg.append(el("rect", { x: 250, y: 176, width: 24, height: 24, rx: 5, class: "bin-sensor" }));
  svg.append(el("circle", { cx: 262, cy: 188, r: 5, class: "bin-sensor-eye" }));
  svg.append(el("circle", { cx: 112, cy: 160, r: 6, class: "bin-led" }));
  // the lid, which lifts from its back edge
  svg.append(el("g", { class: "bin-lid" },
    el("path", { d: "M84 150 Q180 128 276 150 L276 140 Q180 116 84 140 Z", class: "bin-lid-top" }),
    el("rect", { x: 160, y: 118, width: 40, height: 9, rx: 4.5, class: "bin-handle" })));
  // the hand that comes and goes
  svg.append(el("g", { class: "bin-hand" },
    el("rect", { x: 292, y: 150, width: 46, height: 60, rx: 14, class: "bin-hand-palm" }),
    el("rect", { x: 296, y: 128, width: 8, height: 30, rx: 4, class: "bin-hand-finger" }),
    el("rect", { x: 308, y: 122, width: 8, height: 34, rx: 4, class: "bin-hand-finger" }),
    el("rect", { x: 320, y: 126, width: 8, height: 32, rx: 4, class: "bin-hand-finger" }),
    el("rect", { x: 332, y: 134, width: 8, height: 26, rx: 4, class: "bin-hand-finger" })));
  return svg;
}

/** Little glowing squares that float up the background, like the pixels in the BNTS logo. */
export function sparks(n = 18) {
  const wrap = document.createElement("div");
  wrap.className = "sparks";
  wrap.setAttribute("aria-hidden", "true");
  for (let i = 0; i < n; i++) {
    const s = document.createElement("span");
    s.className = `spark spark-${i % 4}`;
    s.style.left = `${(i * 37 + 11) % 100}%`;
    s.style.animationDelay = `${-((i * 1.7) % 14)}s`;
    s.style.animationDuration = `${11 + (i % 5) * 2.5}s`;
    s.style.setProperty("--size", `${8 + (i % 4) * 5}px`);
    wrap.append(s);
  }
  return wrap;
}
