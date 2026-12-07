// The showcase's link to the Pi's own light sensor and OLED screen, through the program on this Pi: it reads the sensor
// and draws on the screen itself (over I2C), so the browser never touches the hardware. The page tells it which test to
// run and hears what the sensor and the screen are doing.

const listeners = new Set();
let status = { screen: false, sensor: false, ready: false, light: -1, mode: "demo", chip: "sh1107", width: 128, height: 128, problem: "Connecting to the Pi..." };
let source = null;

/** Starts listening (once). */
export function connect() {
  if (source || typeof EventSource === "undefined") return;
  source = new EventSource("/api/pilight/events");
  source.onmessage = (m) => {
    let e;
    try { e = JSON.parse(m.data); } catch { return; }
    if (e.status) status = e.status;
    if (e.type === "screen" && e.screen) status = { ...status, shown: e.screen };
    if (e.type === "line" && e.line.startsWith("LIGHT ")) status = { ...status, light: Number(e.line.slice(6)) };
    for (const fn of listeners) fn(e, status);
  };
  source.onerror = () => {
    status = { ...status, ready: false, problem: "The showcase program on this Pi isn't answering." };
    for (const fn of listeners) fn({ type: "status" }, status);
  };
}

/** fn(event, status) for every line the Pi says, every change on the screen and every change in the kit. Returns a function that stops. */
export function onKit(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const kitStatus = () => status;
export const kitReady = () => status.ready;

/** The screen's chip and size (sh1107, 128 x 128 is the kit's). */
export const screenGeometry = () => ({ chip: status.chip, w: status.width, h: status.height });

/** Switches the Pi to a test: "demo", "hello" (with text), "light" (with threshold) or "levels". Resolves to { ok, message }. */
export async function setMode(mode, extra = {}) {
  try {
    const res = await fetch("/api/pilight/mode", {
      method: "POST", credentials: "omit",
      headers: { "Content-Type": "application/json", "X-Circuit-Pathways": "1" },
      body: JSON.stringify({ mode, ...extra }),
    });
    const body = await res.json().catch(() => ({}));
    return res.ok ? { ok: true } : { ok: false, message: body.message || "The Pi didn't answer." };
  } catch {
    return { ok: false, message: "The showcase program on this Pi isn't answering." };
  }
}

/** Waits for a line from the Pi that passes test(line). Resolves true, or false after ms. */
export function waitForLine(test, ms = 8000) {
  return new Promise((resolve) => {
    let stop = null;
    const timer = setTimeout(() => { stop?.(); resolve(false); }, ms);
    stop = onKit((e) => {
      if (e.type === "line" && test(e.line)) {
        clearTimeout(timer);
        stop();
        resolve(true);
      }
    });
  });
}
