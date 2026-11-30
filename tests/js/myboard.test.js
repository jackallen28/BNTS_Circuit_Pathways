// "My WiFi": each student's own WiFi goes into their code (no two boards share a WiFi).
import { test } from "node:test";
import assert from "node:assert/strict";

const mem = new Map();
const ls = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
globalThis.localStorage = ls;
const { applyWifi, localIdentity, myBoard, isEspBoard, DEFAULT_WIFI } = await import("../../site/arduinopath/js/myboard.js");
const { expandPins } = await import("../../site/arduinopath/js/sim/pins.js");

const mine = { source: "local", ssid: "ArduinoPath-k3qx", password: "abcdefgh23" };

test("a starter's #define lines get this student's WiFi name and password", () => {
  const project = { parts: [] };
  const board = { name: "NodeMCU", pins: [], fqbn: "esp8266:esp8266:nodemcuv2" };
  const starter = expandPins("{{pins}}\n#include <WiFi.h>\nvoid setup() { WiFi.softAP(MY_WIFI_NAME, MY_WIFI_PASSWORD); }\nvoid loop() {}\n", project, board);
  assert.match(starter, new RegExp(`#define MY_WIFI_NAME "${DEFAULT_WIFI.name}"`));
  const out = applyWifi(starter, mine);
  assert.match(out, /#define MY_WIFI_NAME "ArduinoPath-k3qx"/);
  assert.match(out, /#define MY_WIFI_PASSWORD "abcdefgh23"/);
  assert.equal(applyWifi(out, mine), out, "doing it again changes nothing");
});

test("code that doesn't use the WiFi names is left alone; a hotspot a student named themselves stays theirs", () => {
  const code = 'void setup() {\n  WiFi.softAP("Sams-Net", "password1");\n}\n';
  assert.equal(applyWifi(code, mine), code);
  assert.equal(applyWifi("void loop() {}", null), "void loop() {}");
});

test("the WiFi is made once and kept", async () => {
  mem.clear();
  const a = localIdentity(ls);
  assert.match(a.ssid, /^ArduinoPath-[a-z0-9]{4}$/);
  assert.match(a.password, /^[a-z0-9]{10}$/);
  assert.deepEqual(localIdentity(ls), a);
  assert.equal((await myBoard()).ssid, a.ssid);
});

test("ESP boards are the ones with WiFi to set up", () => {
  assert.equal(isEspBoard({ fqbn: "esp32:esp32:esp32" }), true);
  assert.equal(isEspBoard({ fqbn: "esp8266:esp8266:nodemcuv2" }), true);
  assert.equal(isEspBoard({ fqbn: "arduino:avr:uno" }), false);
});
