#!/usr/bin/env node
// Is this Pi ready for students? Run it ON the Pi (or from another computer, if the Pi was started to listen on the network):
//
//   node tools/preflight.mjs http://localhost:8080
//
// It only needs Node 18 or newer (no packages). It checks the things that fail quietly on the day: whether the
// site is up, whether Python can run (the isolation headers), whether uploading to a board can work (USB
// permissions, a real compile), whether the courses that come with Circuit Pathways are there, and whether this
// Pi's Pi Link is connected (so Python programs run on the real pins). Each failure says what to do about it.
//
// Options:
//   --no-compile         skip the real compile (it can take half a minute the first time)
//
// Exit status: 0 if nothing blocks the day, 1 if something does.

const BLINK = "void setup() { pinMode(LED_BUILTIN, OUTPUT); }\nvoid loop() { digitalWrite(LED_BUILTIN, HIGH); delay(500); digitalWrite(LED_BUILTIN, LOW); delay(500); }\n";

/**
 * @param {{ url: string, compile?: boolean, fetch?: typeof fetch }} o
 * @returns {Promise<{ results: {state: "ok"|"fail"|"warn"|"info", title: string, detail?: string, fix?: string}[], ok: boolean, info: object|null }>}
 */
export async function runPreflight({ url, compile = true, fetch: f = fetch }) {
  const base = new URL(url).origin;
  const results = [];
  const add = (state, title, detail, fix) => results.push({ state, title, ...(detail ? { detail } : {}), ...(fix ? { fix } : {}) });
  const get = async (path, init) => {
    try { return await f(base + path, { redirect: "manual", ...init }); } catch (e) { return { status: 0, error: e, headers: new Headers() }; }
  };
  const post = (path, body, headers = {}) => get(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Circuit-Pathways": "1", ...headers }, body: JSON.stringify(body) });
  const json = async (res) => { try { return await res.json(); } catch { return null; } };

  // 1. the program
  const infoRes = await get("/api/info");
  const info = infoRes.status === 200 ? await json(infoRes) : null;
  if (!info || info.app !== "Circuit Pathways") {
    const why = infoRes.error ? String(infoRes.error.cause?.code ?? infoRes.error.message) : `/api/info gave ${infoRes.status}`;
    add("fail", `Circuit Pathways didn't answer at ${base}`, why, "On the Pi: `sudo systemctl status circuitpathways` and `journalctl -u circuitpathways -n 30`.");
    return { results, ok: false, info: null };
  }
  add("ok", `It's up${info.name ? ` on ${info.name}` : ""}${info.commit ? `, build ${info.commit}` : info.version ? `, version ${info.version}` : ""}`);

  // 2. the pages, and the headers each app needs
  const home = await get("/");
  home.status === 200 ? add("ok", "The start screen loads") : add("fail", `The start screen gave ${home.status}`);
  const pipath = await get("/pipath/");
  const coop = pipath.headers.get("cross-origin-opener-policy");
  const coep = pipath.headers.get("cross-origin-embedder-policy");
  if (pipath.status !== 200) add("fail", `PiPath gave ${pipath.status}`);
  else if (coop !== "same-origin" || coep !== "require-corp") {
    add("fail", "PiPath can't run Python: the isolation headers are missing", `COOP=${coop} COEP=${coep}`,
      "Python in the browser needs `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` on /pipath/. Is something in between (a proxy) removing them?");
  } else add("ok", "PiPath has the headers Python needs (cross-origin isolation)");
  const arduino = await get("/arduinopath/");
  const perms = arduino.headers.get("permissions-policy") ?? "";
  if (arduino.status !== 200) add("fail", `ArduinoPath gave ${arduino.status}`);
  else if (!/serial=\(self\)/.test(perms) || !/usb=\(self\)/.test(perms)) {
    add("fail", "ArduinoPath can't use USB: the Permissions-Policy blocks it", perms || "(no header)", "It must allow `serial=(self)` and `usb=(self)`, or Chromium won't offer the boards.");
  } else add("ok", "ArduinoPath is allowed to use USB serial (Web Serial and WebUSB)");

  // 3. the big files, and that they are cached
  const wasm = await get("/pipath/vendor/pyodide/pyodide.asm.wasm", { method: "HEAD" });
  if (wasm.status !== 200) add("fail", `Python's engine (pyodide) is missing: ${wasm.status}`);
  else {
    const type = wasm.headers.get("content-type") ?? "";
    const cache = wasm.headers.get("cache-control") ?? "";
    if (!/wasm/.test(type)) add("fail", "Python's engine is served as the wrong type", type, "It must be `application/wasm`.");
    else if (!/max-age=\d{5,}/.test(cache)) add("warn", "Python's engine isn't cached for long", cache || "(no Cache-Control)", "Python will be loaded again every time. Update Circuit Pathways.");
    else add("ok", "Python's engine is served right and cached for a week");
  }
  const esp = await get("/arduinopath/vendor/esptool-js/bundle.js", { method: "HEAD" });
  esp.status === 200 ? add("ok", "The ESP uploader (esptool-js) is there") : add("fail", `The ESP uploader is missing: ${esp.status}`);

  // 4. the courses
  const listRes = await get("/api/courses");
  const list = listRes.status === 200 ? ((await json(listRes))?.courses ?? []) : [];
  const builtIn = list.filter((c) => c.source === "built-in");
  if (builtIn.length >= 5) add("ok", `${builtIn.length} courses come with it (${[...new Set(builtIn.flatMap((c) => c.hardware))].join(", ")})`);
  else add("fail", `Only ${builtIn.length} built-in courses were found (there should be 5)`, undefined, "Update Circuit Pathways, and look at `journalctl -u circuitpathways -n 30` for a course that couldn't be read.");

  // 5. uploading to a real board needs the board tools on this Pi
  if (!info.compile) {
    add("warn", "Uploading to Arduino and ESP boards won't work: the board tools aren't installed", undefined,
      "Install them (needs the internet once): `sudo circuitpathways -setup -warm -tools /opt/circuitpathways`, then `sudo systemctl restart circuitpathways`. The simulator and PiPath work without them.");
  } else if (!compile) {
    add("info", "The board tools are there (not tried: --no-compile)");
  } else {
    const t0 = Date.now();
    const c = await post("/api/compile", { code: BLINK, board: "uno" });
    const body = await json(c);
    const secs = Math.round((Date.now() - t0) / 1000);
    if (c.status === 200 && body?.ok && body.artifacts?.length) add("ok", `A real compile worked (Blink for the Uno, ${secs} s)`);
    else add("fail", `The real compile failed (${c.status})`, body?.message || body?.output?.slice(0, 200), "Look at the log: `journalctl -u circuitpathways -n 50`. The first compile after a restart is slow.");
  }

  // 6. Pi Link: this Pi's own pins
  if (info.relay === "off") add("fail", "Pi Link is switched off", undefined, "Run the installer again.");
  else if (!info.pi_id) add("warn", "This isn't a Pi that was set up by the installer, so PiPath can't run programs on pins", undefined, "Run `sudo bash install.sh` on the Pi.");
  else {
    const p = await post("/api/pi/command", { code: info.pi_id, cmd: { op: "ping" } });
    if (p.status === 204 || p.status === 200) add("ok", `Pi Link is connected (${info.pi_id}): Python runs on this Pi's real pins`);
    else if (p.status === 404) add("fail", `Pi Link (${info.pi_id}) isn't connected`, undefined, "On the Pi: `pilink status` and `pilink log`.");
    else add("fail", `Checking Pi Link gave ${p.status}`, (await json(p))?.message);
  }

  return { results, ok: !results.some((r) => r.state === "fail"), info };
}

const ICON = { ok: "✓", fail: "✗", warn: "!", info: "·" };

function print({ results, ok }) {
  const colour = process.stdout.isTTY ? { ok: "\x1b[32m", fail: "\x1b[31m", warn: "\x1b[33m", info: "\x1b[2m", off: "\x1b[0m" } : { ok: "", fail: "", warn: "", info: "", off: "" };
  console.log("");
  for (const r of results) {
    console.log(`  ${colour[r.state]}${ICON[r.state]}${colour.off} ${r.title}`);
    if (r.detail) console.log(`      ${colour.info}${r.detail}${colour.off}`);
    if (r.fix && r.state !== "ok") console.log(`      → ${r.fix}`);
  }
  const fails = results.filter((r) => r.state === "fail").length;
  const warns = results.filter((r) => r.state === "warn").length;
  console.log("");
  console.log(ok ? `  ${colour.ok}Ready for students${colour.off}${warns ? ` (with ${warns} thing${warns > 1 ? "s" : ""} to look at)` : ""}.` : `  ${colour.fail}Not ready: ${fails} thing${fails > 1 ? "s" : ""} to fix first.${colour.off}`);
  console.log("");
}

function parse(argv) {
  const o = { compile: true };
  const rest = [];
  for (const a of argv) {
    if (a === "--no-compile") o.compile = false;
    else if (a === "--help" || a === "-h") o.help = true;
    else rest.push(a);
  }
  o.url = rest[0];
  return o;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const o = parse(process.argv.slice(2));
  if (o.help || !o.url) {
    console.log("Usage: node tools/preflight.mjs <address, e.g. http://localhost:8080> [--no-compile]");
    process.exit(o.help ? 0 : 2);
  }
  try {
    const r = await runPreflight(o);
    print(r);
    process.exit(r.ok ? 0 : 1);
  } catch (e) {
    console.error(`Sorry: ${e.message}`);
    process.exit(2);
  }
}
