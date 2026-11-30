// This Pi's student: their first name(s), class, microcontroller and the courses they have added.
//
// It is kept in this browser (localStorage), on this Pi, and nowhere else: the Pi is the student's own computer.
// The start screen makes it; PiPath and ArduinoPath read it, so a student only ever types their name once.
// (The class is just a label such as "9B". PiPath and ArduinoPath keep it in the profile's "school" field, so
// save files from older versions still open.)

import { cleanNames, MAX_SCHOOL, ValidationError } from "./local/validate.js";

const KEY = "circuitpathways.device";
const WHO_KEY = "circuitpathways.who"; // who the Pi already knows (from the login), until they pick a microcontroller
const RETURN_KEY = "circuitpathways.return";
const VERSION = 1;

/** The microcontrollers a student can pick on the start screen. */
export const BOARDS = [
  { id: "pi", name: "Raspberry Pi 5", family: "pi", app: "pipath", chips: ["Python", "GPIO pins", "Camera"], text: "Write Python that runs on this Raspberry Pi." },
  { id: "uno", name: "Arduino Uno", family: "arduino", app: "arduinopath", chips: ["Blocks or C++", "5V"], text: "The classic Arduino. A great first board." },
  { id: "nano", name: "Arduino Nano", family: "arduino", app: "arduinopath", chips: ["Blocks or C++", "5V"], text: "A tiny Uno that plugs into a breadboard." },
  { id: "mega", name: "Arduino Mega", family: "arduino", app: "arduinopath", chips: ["Blocks or C++", "5V"], text: "An Arduino with lots of pins." },
  { id: "esp32", name: "ESP32", family: "esp", app: "arduinopath", chips: ["Blocks or C++", "WiFi", "3.3V"], text: "A fast board with WiFi, for phone-controlled projects." },
  { id: "esp32-c3", name: "ESP32-C3 SuperMini", family: "esp", app: "arduinopath", chips: ["Blocks or C++", "WiFi", "3.3V"], text: "A very small board with WiFi." },
  { id: "nodemcu", name: "NodeMCU (ESP8266)", family: "esp", app: "arduinopath", chips: ["Blocks or C++", "WiFi", "3.3V"], text: "A board with WiFi and one analog pin." },
  { id: "d1-mini", name: "Wemos D1 mini", family: "esp", app: "arduinopath", chips: ["Blocks or C++", "WiFi", "3.3V"], text: "A small ESP8266 board with WiFi." },
  { id: "microbit", name: "micro:bit", family: "microbit", app: null, chips: ["MakeCode blocks"], text: "Blocks in MakeCode. Follow a course for the steps." },
];

export const boardById = (id) => BOARDS.find((b) => b.id === id) ?? null;

/** What a course is for ("microbit", "arduino", "esp" or "pi"), given the board the student picked. */
export const familyOf = (boardId) => boardById(boardId)?.family ?? "";

/** Does a course (its `hardware` list) suit this board? */
export const courseSuits = (course, boardId) => (course.hardware ?? []).includes(familyOf(boardId));

export const HARDWARE_NAMES = { pi: "Raspberry Pi", arduino: "Arduino", esp: "ESP WiFi boards", microbit: "micro:bit" };

export class DeviceError extends Error {}

/** A class such as "9B" or "Year 8 Tech": up to 30 letters, numbers, spaces and simple punctuation. */
export function cleanClass(s) {
  s = String(s ?? "").trim().split(/\s+/).filter(Boolean).join(" ");
  const chars = [...s];
  if (chars.length === 0 || chars.length > 30) throw new DeviceError("Type your class, like 9B (up to 30 letters).");
  for (const ch of chars) {
    if (!(/\p{L}/u.test(ch) || /\p{Nd}/u.test(ch) || " -'’.,&()/".includes(ch))) {
      throw new DeviceError("A class can only have letters, numbers, spaces and simple punctuation.");
    }
  }
  return s;
}

function storage(ls) {
  if (ls) return ls;
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

/** The student on this Pi, or null before they have started. */
export function readDevice(ls) {
  try {
    const d = JSON.parse(storage(ls)?.getItem(KEY) || "null");
    if (d && d.v === VERSION && Array.isArray(d.names) && d.names.length && typeof d.klass === "string" && boardById(d.board)) {
      return { courses: [], guide: {}, ...d };
    }
  } catch { /* nobody yet */ }
  return null;
}

export function writeDevice(dev, ls) {
  try {
    storage(ls)?.setItem(KEY, JSON.stringify({ ...dev, v: VERSION }));
    return true;
  } catch {
    return false;
  }
}

/** Checks a name and class (nothing is saved). Throws a DeviceError with a message a student can read. */
export function validateWho({ names, klass }) {
  let clean;
  try {
    clean = cleanNames(names);
  } catch (e) {
    if (e instanceof ValidationError) throw new DeviceError(e.message);
    throw e;
  }
  return { names: clean, klass: cleanClass(klass) };
}

// ---- A student the Pi already knows (a classroom system made their login) --------------------------------------
//
// The Pi's launcher (`circuitpathways` in /usr/local/bin) reads ~/.config/circuitpathways/student.json, which is
// {"first": "Mia", "school": "Eltham High", "class": ""}, and opens the start screen as  /#who=<base64url JSON>.
// The text after the # is never sent to the program on the Pi: it stays in this browser, like the name the student
// would have typed. The start screen then skips "Who's using this Pi?" and asks only for the microcontroller.

const b64urlDecode = (s) => {
  const bin = atob(String(s).replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

/** What student.json says, as {names, klass}: the class if there is one, else the school as the label. null if unusable. */
export function whoFromFile(obj) {
  if (!obj || typeof obj !== "object") return null;
  const names = Array.isArray(obj.names) ? obj.names : [obj.first];
  const klass = String(obj.class ?? "").trim() || String(obj.school ?? "").trim();
  try {
    return validateWho({ names: names.map((n) => String(n ?? "")).filter((n) => n.trim()), klass });
  } catch {
    return null; // a bad file just means the student is asked, as usual
  }
}

/**
 * Takes #who=... out of the address (always), and if it is a student this browser doesn't know yet, remembers them:
 * the start screen then goes straight to "Which microcontroller?". The same student coming back keeps everything;
 * a different one starts clean (their own Linux login has its own browser, so this is only for a changed file).
 * Returns the student ({names, klass}) or null.
 */
export function takeWhoFromUrl(loc = globalThis.location, hist = globalThis.history, ls) {
  const m = /^#who=([A-Za-z0-9_-]+={0,2})$/.exec(loc?.hash ?? "");
  if (!m) return null;
  try { hist?.replaceState?.(hist.state, "", `${loc.pathname}${loc.search}#/`); } catch { /* fine */ }
  let who = null;
  try { who = whoFromFile(JSON.parse(b64urlDecode(m[1]))); } catch { /* not a hint */ }
  if (!who) return null;
  const store = storage(ls);
  const old = readDevice(ls);
  const same = old && old.names.map((n) => n.toLowerCase()).join(",") === who.names.map((n) => n.toLowerCase()).join(",");
  try {
    if (same) {
      if (old.klass !== who.klass) writeDevice({ ...old, klass: who.klass }, ls);
      store?.removeItem(WHO_KEY);
      return who;
    }
    store?.removeItem(KEY); // someone else: don't hand over the last student's courses
    store?.setItem(WHO_KEY, JSON.stringify({ names: who.names, class: who.klass }));
  } catch { /* a private window: they are asked as usual */ }
  return who;
}

/** The student the Pi already knows who hasn't picked a microcontroller yet, or null. */
export function readWho(ls) {
  try {
    const who = whoFromFile(JSON.parse(storage(ls)?.getItem(WHO_KEY) || "null"));
    return who && !readDevice(ls) ? who : null;
  } catch {
    return null;
  }
}

/** Forgets the remembered student (once they have started, or on a reset). */
export function clearWho(ls) {
  try { storage(ls)?.removeItem(WHO_KEY); } catch { /* fine */ }
}

/** Where the apps send a student who hasn't started: the start screen, keeping a #who= hint if there is one. */
export const startUrl = (loc = globalThis.location) => "/" + (/^#who=[A-Za-z0-9_=-]+$/.test(loc?.hash ?? "") ? loc.hash : "");

/** Makes (or changes) the student on this Pi. Throws a DeviceError with a message a student can read. */
export function startDevice({ names, klass, board }, ls) {
  const { names: clean, klass: cls } = validateWho({ names, klass });
  if (!boardById(board)) throw new DeviceError("Pick your microcontroller.");
  const old = readDevice(ls);
  const dev = { ...(old ?? { courses: [], guide: {} }), names: clean, klass: cls, board, created: old?.created ?? Date.now() };
  if (!writeDevice(dev, ls)) throw new DeviceError("This browser won't keep your name. Open Circuit Pathways in a normal window (not a private one).");
  clearWho(ls);
  return readDevice(ls);
}

/** Changes the microcontroller only. */
export function setBoard(board, ls) {
  const dev = readDevice(ls);
  if (!dev || !boardById(board)) return dev;
  dev.board = board;
  writeDevice(dev, ls);
  return dev;
}

export function addCourse(id, level, ls) {
  const dev = readDevice(ls);
  if (!dev) return null;
  if (!dev.courses.includes(id)) dev.courses.push(id);
  if (level) dev.pendingHelp = level; // PiPath and ArduinoPath start the course with this much help
  writeDevice(dev, ls);
  return dev;
}

export function removeCourse(id, ls) {
  const dev = readDevice(ls);
  if (!dev) return null;
  dev.courses = dev.courses.filter((c) => c !== id);
  delete dev.guide[id];
  writeDevice(dev, ls);
  return dev;
}

/** The steps of a guide task the student has ticked off. */
export const guideDone = (dev, course, task) => new Set(dev?.guide?.[course]?.[task] ?? []);

export function setGuideStep(course, task, step, done, ls) {
  const dev = readDevice(ls);
  if (!dev) return null;
  const set = guideDone(dev, course, task);
  done ? set.add(step) : set.delete(step);
  dev.guide[course] = { ...(dev.guide[course] ?? {}), [task]: [...set].sort((a, b) => a - b) };
  writeDevice(dev, ls);
  return dev;
}

/** The help level a course asked for, once (the apps use it and clear it). */
export function takePendingHelp(ls) {
  const dev = readDevice(ls);
  if (!dev?.pendingHelp) return "";
  const h = dev.pendingHelp;
  delete dev.pendingHelp;
  writeDevice(dev, ls);
  return h;
}

/** Where the apps' Back button goes when a student opened a task from a course (set by the start screen). */
export function setReturn(path, ls) {
  try { storage(ls)?.setItem(RETURN_KEY, path); } catch { /* fine */ }
}
export function getReturn(ls) {
  try {
    const r = storage(ls)?.getItem(RETURN_KEY) || "";
    return /^\/(#\/[a-z0-9/._-]*)?$/i.test(r) ? r : "/";
  } catch {
    return "/";
  }
}

/** The pretend profile name the apps keep: "Mia" or "Mia and Sam". */
export const displayName = (dev) => (dev.names.length <= 1 ? dev.names.join("") : `${dev.names.slice(0, -1).join(", ")} and ${dev.names[dev.names.length - 1]}`);

/**
 * Signs the student in to PiPath or ArduinoPath without asking anything: makes their profile there the first time.
 * `api` is the app's own api (students / createStudent / login / saveSettings). Returns { student, settings }.
 */
export async function signInDevice(api, dev, { applySettings = (s) => s } = {}) {
  const key = (names) => names.map((n) => n.toLowerCase()).sort().join("|");
  const students = await api.students();
  const mine = students.find((s) => key(s.names) === key(dev.names) && s.school.toLowerCase() === dev.klass.toLowerCase());
  const me = mine ? await api.login(mine.id) : await api.createStudent({ names: dev.names, school: dev.klass });
  const want = applySettings({ ...me.settings });
  if (JSON.stringify(want) !== JSON.stringify(me.settings)) me.settings = await api.saveSettings(want);
  return me;
}
