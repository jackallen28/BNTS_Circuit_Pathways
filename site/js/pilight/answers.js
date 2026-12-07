// Checking what a visitor types. Nothing they type is ever run: it is only compared with the answer the step expects
// (kindly: extra spaces, a ' for a ", and so on are fine), and then the Pi runs its own, built-in program.
//
// A wrong try gets a clue, not a failure. Most clues are PiPath's own words (content/pipath/errors.toml: a test keeps
// the copy the same); a few are the showcase's own (an empty box, a number out of range) and say so in copy.json.
//
// Every check returns { ok: true, value } or { ok: false, clue: { id, vars, nudge?, own? } }:
//   id     which clue: "quote", "attr", "name" and "colon" are PiPath's (copy ids clue.<id>.title / .text / .hint),
//          the rest are the showcase's own (own.<id>.title / .text)
//   vars   what fills the {line}, {name}, {attr} and {t} in the words
//   nudge  the copy id of one more sentence that says what to do here

const KEYWORDS = new Set(["False", "None", "True", "and", "as", "assert", "break", "class", "continue", "def", "del", "elif", "else", "except", "finally", "for", "from", "global", "if", "import", "in", "is", "lambda", "nonlocal", "not", "or", "pass", "raise", "return", "try", "while", "with", "yield"]);

const tidy = (raw) => String(raw ?? "").trim().replace(/\s+/g, " ");
const fail = (id, vars = {}, nudge = null, own = false) => ({ ok: false, clue: { id, vars, nudge, own } });
const good = (value) => ({ ok: true, value });
const isName = (s) => /^[A-Za-z_]\w*$/.test(s) && !KEYWORDS.has(s);

/** Fills {line}, {name} and the rest into a clue's words. */
export const fillIn = (text, vars = {}) => text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));

// ------------------------------------------------------------------ Hello world

/** `draw.___`: the word that writes on the screen. */
export function checkMethod(raw, { line = 1 } = {}) {
  const t = tidy(raw).replace(/\(.*$/, "");
  if (!t) return fail("empty", {}, "nudge.method", true);
  if (t === "text") return good("text");
  if (!/^\w+$/.test(t)) return fail("empty", {}, "nudge.method", true);
  return fail("attr", { t: "ImageDraw", attr: t, line }, "nudge.method");
}

/** The message, as Python text: in quotes (" or '), shown on the screen without them. */
export function checkMessage(raw, { line = 1 } = {}) {
  const t = tidy(raw);
  if (!t) return fail("empty", {}, "nudge.message", true);
  const q = t[0];
  if (q !== '"' && q !== "'") {
    const word = (t.match(/^[A-Za-z_]\w*/) ?? [t.split(" ")[0]])[0];
    return fail("name", { name: word, line }, "nudge.message");
  }
  if (t.length < 2 || t[t.length - 1] !== q || t.slice(1, -1).includes(q)) return fail("quote", { line }, "nudge.quote");
  const inner = t.slice(1, -1).trim();
  if (!inner) return fail("empty", {}, "nudge.message", true);
  if (inner.length > 24) return fail("long", {}, "nudge.long", true);
  return good(inner);
}

// ------------------------------------------------------------------ the light monitor

/** `sensor = GroveLightSensor(0)`: the light sensor, in port A0 (channel 0). */
export function checkSensorLine(raw, { line = 1 } = {}) {
  const t = tidy(raw);
  if (!t) return fail("empty", {}, "nudge.sensor", true);
  const m = t.match(/^([A-Za-z_]\w*) ?= ?GroveLightSensor ?\( ?([^()]*?) ?\)$/);
  if (!m) return fail("shape", {}, "nudge.sensor", true);
  const [, name, arg] = m;
  if (!isName(name)) return fail("shape", {}, "nudge.sensor", true);
  if (arg === "") return fail("noport", {}, "nudge.port", true);
  if (/^\d+$/.test(arg)) return Number(arg) === 0 ? good({ name, port: 0 }) : fail("port", {}, "nudge.portNumber", true);
  if (isName(arg) || /^["']/.test(arg)) return fail("name", { name: arg.replace(/^["']|["']$/g, ""), line }, "nudge.port");
  return fail("shape", {}, "nudge.sensor", true);
}

/** `level = sensor.light`: the reading, 0 (dark) to 999 (bright). `sensor` is what the first line called the sensor. */
export function checkReadLine(raw, { line = 1, sensor = "sensor", useLine = 1 } = {}) {
  const t = tidy(raw);
  if (!t) return fail("empty", {}, "nudge.read", true);
  const m = t.match(/^([A-Za-z_]\w*) ?= ?([A-Za-z_]\w*) ?\. ?([A-Za-z_]\w*) ?(\( ?\))?$/);
  if (!m) return fail("shape", {}, "nudge.read", true);
  const [, into, from, attr, brackets] = m;
  if (into !== "level") return fail("name", { name: "level", line: useLine }, "nudge.level");
  if (from !== sensor) return fail("name", { name: from, line }, "nudge.sensorName");
  if (attr !== "light") return fail("attr", { t: "GroveLightSensor", attr, line }, "nudge.attr");
  if (brackets) return fail("brackets", {}, "nudge.read", true);
  return good("light");
}

/** `if level > 500:`: ON above the number. 1 to 998 (the sensor reads 0 to 999). */
export function checkIfLine(raw, { line = 1 } = {}) {
  const t = tidy(raw);
  if (!t) return fail("empty", {}, "nudge.if", true);
  const m = t.match(/^if ([A-Za-z_]\w*) ?(>=|>|<=|<|==|=) ?(\S+?) ?(:)?$/);
  if (!m) return fail("shape", {}, "nudge.if", true);
  const [, who, op, num, colon] = m;
  if (who !== "level") return fail("name", { name: who, line }, "nudge.level");
  if (!/^\d+$/.test(num)) return fail("name", { name: num.replace(/:$/, ""), line }, "nudge.number");
  if (!colon) return fail("colon", { line }, "nudge.colon");
  if (op !== ">" && op !== ">=") return fail("compare", {}, "nudge.compare", true);
  const n = Number(num);
  if (n < 1 || n > 998) return fail("range", {}, "nudge.range", true);
  return good(n);
}
