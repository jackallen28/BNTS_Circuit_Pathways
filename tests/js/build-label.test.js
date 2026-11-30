import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLabel } from "../../site/shared/edition.js";

test("the build line says which Pi a tester is on, and the build", () => {
  assert.equal(buildLabel({ edition: "pi", name: "pi-07", commit: "5e86a54" }), "Raspberry Pi pi-07, build 5e86a54");
  assert.equal(buildLabel({ edition: "pi", name: "", commit: "" }), "Raspberry Pi");
});

test("a server that doesn't say anything gives no line at all", () => {
  assert.equal(buildLabel({ edition: "", name: "", commit: "" }), "");
});
