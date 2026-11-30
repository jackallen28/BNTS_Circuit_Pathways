import { test } from "node:test";
import assert from "node:assert/strict";
import { runPreflight } from "../../tools/preflight.mjs";

/** A pretend Pi: path → response. */
function site({ info, compile = "ok", pi = "online", wasmCache = "public, max-age=604800", headers = true, courses = 5 }) {
  const res = (status, body = "", h = {}) => ({
    status, headers: new Headers(h),
    json: async () => (typeof body === "string" ? JSON.parse(body || "null") : body),
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  });
  const isolation = headers ? { "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp" } : {};
  const usb = headers ? { "permissions-policy": "serial=(self), usb=(self), camera=()" } : {};
  return async (url) => {
    const path = new URL(url).pathname;
    if (path === "/api/info") return res(200, { app: "Circuit Pathways", ...info });
    if (path === "/") return res(200);
    if (path === "/pipath/") return res(200, "", isolation);
    if (path === "/arduinopath/") return res(200, "", usb);
    if (path === "/pipath/vendor/pyodide/pyodide.asm.wasm") return res(200, "", { "content-type": "application/wasm", "cache-control": wasmCache });
    if (path === "/arduinopath/vendor/esptool-js/bundle.js") return res(200);
    if (path === "/api/courses") return res(200, { courses: Array.from({ length: courses }, (_, i) => ({ id: `c${i}`, source: "built-in", hardware: ["pi"] })) });
    if (path === "/api/compile") return compile === "ok" ? res(200, { ok: true, artifacts: [{ name: "x.hex" }] }) : res(502, { message: "The compiler can't be reached" });
    if (path === "/api/pi/command") return pi === "online" ? res(204) : res(404, { error: "pi_not_found" });
    return res(404);
  };
}
const healthy = { edition: "pi", name: "pi-07", commit: "5e86a54", compile: true, relay: "sse", pi_id: "K7M2-QX9P" };
const states = (r) => r.results.map((x) => `${x.state}:${x.title}`);

test("a healthy Pi with the board tools and Pi Link is ready", async () => {
  const r = await runPreflight({ url: "http://localhost:8080", fetch: site({ info: healthy }) });
  assert.equal(r.ok, true, JSON.stringify(states(r)));
  assert.ok(r.results.some((x) => /real compile worked/.test(x.title)));
  assert.ok(r.results.some((x) => /Pi Link is connected/.test(x.title)));
  assert.ok(r.results.some((x) => /5 courses come with it/.test(x.title)));
});

test("a Pi that can't be reached says what to do", async () => {
  const r = await runPreflight({ url: "http://localhost:8080", fetch: async () => { throw new Error("connect ECONNREFUSED"); } });
  assert.equal(r.ok, false);
  assert.match(r.results[0].fix, /systemctl status circuitpathways/);
});

test("missing isolation headers stop Python, and a missing USB permission stops uploads", async () => {
  const r = await runPreflight({ url: "http://localhost:8080", fetch: site({ info: healthy, headers: false }) });
  assert.equal(r.ok, false);
  assert.ok(r.results.some((x) => x.state === "fail" && /isolation headers/.test(x.title)));
  assert.ok(r.results.some((x) => x.state === "fail" && /USB/.test(x.title)));
});

test("no board tools is a warning (the simulator still works), a broken compile is a failure", async () => {
  const none = await runPreflight({ url: "http://localhost:8080", fetch: site({ info: { ...healthy, compile: false } }) });
  assert.equal(none.ok, true);
  assert.ok(none.results.some((x) => x.state === "warn" && /board tools/.test(x.title)));
  const broken = await runPreflight({ url: "http://localhost:8080", fetch: site({ info: healthy, compile: "broken" }) });
  assert.equal(broken.ok, false);
  const skipped = await runPreflight({ url: "http://localhost:8080", compile: false, fetch: site({ info: healthy, compile: "broken" }) });
  assert.equal(skipped.ok, true);
});

test("fewer than the five built-in courses is a failure", async () => {
  const r = await runPreflight({ url: "http://localhost:8080", fetch: site({ info: healthy, courses: 2 }) });
  assert.equal(r.ok, false);
});

test("Pi Link: not connected fails; a Pi with no ID (not set up by the installer) only warns; off fails", async () => {
  assert.equal((await runPreflight({ url: "http://localhost:8080", fetch: site({ info: healthy, pi: "gone" }) })).ok, false);
  const noId = await runPreflight({ url: "http://localhost:8080", fetch: site({ info: { ...healthy, pi_id: undefined } }) });
  assert.equal(noId.ok, true);
  assert.ok(noId.results.some((x) => x.state === "warn" && /Pi Link|pins/.test(x.title)));
  assert.equal((await runPreflight({ url: "http://localhost:8080", fetch: site({ info: { ...healthy, relay: "off" } }) })).ok, false);
});
