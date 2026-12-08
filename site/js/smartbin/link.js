// The showcase's link to the bin, through the program on this computer (a Pi, or the Windows app): it keeps the
// Arduino's USB port open, so the browser never asks about serial ports. The page tells it which test to run, and hears every line the bin says.

const listeners = new Set();
let status = { connected: false, firmware: false, problem: "Connecting to the bin..." };
let source = null;

/** Starts listening (once). */
export function connect() {
  if (source || typeof EventSource === "undefined") return;
  source = new EventSource("/api/showcase/events");
  source.onmessage = (m) => {
    let e;
    try { e = JSON.parse(m.data); } catch { return; }
    if (e.status) status = e.status;
    for (const fn of listeners) fn(e, status);
  };
  source.onerror = () => {
    status = { ...status, connected: false, problem: "The showcase program on this computer isn't answering." };
    for (const fn of listeners) fn({ type: "status" }, status);
  };
}

/** fn(event, status) for every line the bin says and every change in the link. Returns a function that stops. */
export function onBin(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const binStatus = () => status;
export const binReady = () => status.connected && status.firmware;

/** Switches the bin to a test: "demo", "hello" or "bin". Resolves to { ok, message }. */
export async function setMode(mode) {
  try {
    const res = await fetch("/api/showcase/mode", {
      method: "POST", credentials: "omit",
      headers: { "Content-Type": "application/json", "X-Circuit-Pathways": "1" },
      body: JSON.stringify({ mode }),
    });
    const body = await res.json().catch(() => ({}));
    return res.ok ? { ok: true } : { ok: false, message: body.message || "The bin didn't answer." };
  } catch {
    return { ok: false, message: "The showcase program on this computer isn't answering." };
  }
}

/** Waits for a line from the bin that passes test(line). Resolves true, or false after ms. */
export function waitForLine(test, ms = 120_000) {
  return new Promise((resolve) => {
    let stop = null;
    const timer = setTimeout(() => { stop?.(); resolve(false); }, ms);
    stop = onBin((e) => {
      if (e.type === "line" && test(e.line)) {
        clearTimeout(timer);
        stop();
        resolve(true);
      }
    });
  });
}

let info = null;

/** What this copy of the showcase can do: { desktop, can_flash, ... } (desktop: the Windows app on a laptop). */
export async function appInfo() {
  if (!info) {
    try { info = await (await fetch("/api/info", { credentials: "omit" })).json(); } catch { info = {}; }
  }
  return info;
}

async function post(path, payload = {}) {
  try {
    const res = await fetch(path, {
      method: "POST", credentials: "omit",
      headers: { "Content-Type": "application/json", "X-Circuit-Pathways": "1" },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    return res.ok ? { ok: true } : { ok: false, message: body.message || "That didn't work." };
  } catch {
    return { ok: false, message: "The showcase program on this computer isn't answering." };
  }
}

/** The Windows app: puts the showcase program on the bin's Arduino (how it's going comes in the bin's status). */
export const flashBin = (port = "") => post("/api/showcase/flash", port ? { port } : {});

/** The Windows app: the ports an Arduino could be on, the likeliest first ([] if none, or it can't tell). */
/** The laptop app: the COM ports, and the USB boards Windows can see ({name, port, chip, no_driver}). */
export async function binPorts() {
  try {
    const res = await fetch("/api/showcase/ports", { credentials: "omit" });
    const j = res.ok ? await res.json() : {};
    return { ports: j.ports || [], devices: j.devices || [] };
  } catch {
    return { ports: [], devices: [] };
  }
}

/** The Windows app: closes the showcase (the window and the program). */
export const quitApp = () => post("/api/showcase/quit");
