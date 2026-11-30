// "My WiFi": each student's ESP board makes its own WiFi, with a name and password made for this student on this Pi,
// so two boards on one table never share a WiFi. The #define MY_WIFI_NAME / MY_WIFI_PASSWORD lines at the top of
// their code are filled in with them.

import { DEFAULT_WIFI } from "./sim/pins.js";

const LOCAL_KEY = "circuitpathways.mywifi";
const ALPHA = "abcdefghjkmnpqrstuvwxyz23456789";

const rand = (n, alpha = ALPHA) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => alpha[b % alpha.length]).join("");

function store() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

/** The WiFi this student's boards use: made once on this Pi, kept. */
export function localIdentity(ls = store()) {
  try {
    const saved = JSON.parse(ls?.getItem(LOCAL_KEY) || "null");
    if (saved && /^ArduinoPath-[a-z0-9]{4}$/.test(saved.ssid) && /^[a-z0-9]{10}$/.test(saved.password)) return { ...saved, source: "local" };
  } catch { /* made again below */ }
  const made = { ssid: `ArduinoPath-${rand(4)}`, password: rand(10) };
  try { ls?.setItem(LOCAL_KEY, JSON.stringify(made)); } catch { /* fine: a new one next time */ }
  return { ...made, source: "local" };
}

/** The WiFi for this student's ESP board (made once and kept in this browser). */
export async function myBoard() {
  return localIdentity();
}

const cstr = (s) => String(s).replace(/[\\"]/g, "");

/**
 * Puts this student's own WiFi into a sketch. Returns the sketch (the same text if nothing needed changing):
 * #define MY_WIFI_NAME / MY_WIFI_PASSWORD lines get the name and password (added at the top if the code uses them
 * without them).
 */
export function applyWifi(code, id) {
  if (!id || typeof code !== "string") return code;
  const name = cstr(id.ssid);
  const pass = cstr(id.password);
  let out = code;
  out = out.replace(/^(\s*#define\s+MY_WIFI_NAME\s+)"[^"\n]*"/m, `$1"${name}"`)
    .replace(/^(\s*#define\s+MY_WIFI_PASSWORD\s+)"[^"\n]*"/m, `$1"${pass}"`);
  const uses = /\bMY_WIFI_(NAME|PASSWORD)\b/.test(out.replace(/^\s*#define\s+MY_WIFI_\w+.*$/gm, ""));
  if (uses && !/^\s*#define\s+MY_WIFI_NAME\b/m.test(out)) {
    out = `#define MY_WIFI_NAME "${name}"  // your board's own WiFi\n#define MY_WIFI_PASSWORD "${pass}"\n${out}`;
  } else if (uses && !/^\s*#define\s+MY_WIFI_PASSWORD\b/m.test(out)) {
    out = out.replace(/^(\s*#define\s+MY_WIFI_NAME\b.*)$/m, `$1\n#define MY_WIFI_PASSWORD "${pass}"`);
  }
  return out;
}

/** Is this an ESP board (it has WiFi, and a MAC address the uploader can read)? */
export const isEspBoard = (board) => /^esp(8266|32):/.test(board?.fqbn ?? "");

export { DEFAULT_WIFI };
