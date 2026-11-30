// The student on this Pi: who they are, which microcontroller, which courses; and how PiPath and ArduinoPath sign
// them in without asking anything.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BOARDS, readDevice, startDevice, setBoard, addCourse, removeCourse, setGuideStep, guideDone, takePendingHelp,
  courseSuits, familyOf, cleanClass, validateWho, signInDevice, displayName, setReturn, getReturn, DeviceError,
  whoFromFile, takeWhoFromUrl, readWho, startUrl,
} from "../../site/shared/device.js";
import { createLocalApi } from "../../site/shared/local/localapi.js";
import { memoryStore } from "../../site/shared/local/store.js";

function memory() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

test("nobody is signed in until a student starts: a name, a class and a microcontroller", () => {
  const ls = memory();
  assert.equal(readDevice(ls), null);
  const dev = startDevice({ names: ["mia"], klass: "  9B ", board: "uno" }, ls);
  assert.deepEqual(dev.names, ["Mia"]);
  assert.equal(dev.klass, "9B");
  assert.equal(dev.board, "uno");
  assert.deepEqual(readDevice(ls).courses, []);
  assert.equal(displayName(startDevice({ names: ["Mia", "Sam", "Lee"], klass: "9B", board: "uno" }, ls)), "Mia, Sam and Lee");
});

test("a bad name, class or board says what's wrong in plain words", () => {
  const ls = memory();
  assert.throws(() => startDevice({ names: [], klass: "9B", board: "uno" }, ls), /1 to 4 first names/);
  assert.throws(() => startDevice({ names: ["M1a"], klass: "9B", board: "uno" }, ls), /letters/);
  assert.throws(() => startDevice({ names: ["Mia"], klass: "", board: "uno" }, ls), /Type your class/);
  assert.throws(() => startDevice({ names: ["Mia"], klass: "<script>", board: "uno" }, ls), DeviceError);
  assert.throws(() => startDevice({ names: ["Mia"], klass: "9B", board: "toaster" }, ls), /Pick your microcontroller/);
  assert.throws(() => validateWho({ names: ["Mia", "mia"], klass: "9B" }), /only needs to be typed once/);
  assert.equal(readDevice(ls), null, "nothing is kept when it's wrong");
  assert.equal(cleanClass("Year 8 Tech"), "Year 8 Tech");
  assert.throws(() => cleanClass("x".repeat(31)), /30 letters/);
});

test("every microcontroller belongs to a family, and a course is offered only for its family", () => {
  assert.deepEqual([...new Set(BOARDS.map((b) => b.family))].sort(), ["arduino", "esp", "microbit", "pi"]);
  assert.equal(familyOf("uno"), "arduino");
  assert.equal(familyOf("nodemcu"), "esp");
  assert.equal(familyOf("pi"), "pi");
  const workshop = { hardware: ["arduino", "esp"] };
  assert.equal(courseSuits(workshop, "uno"), true);
  assert.equal(courseSuits(workshop, "esp32"), true);
  assert.equal(courseSuits(workshop, "pi"), false);
  assert.equal(courseSuits(workshop, "microbit"), false);
  // the apps: the Pi is PiPath, micro:bit has none, everything else is ArduinoPath
  assert.equal(BOARDS.find((b) => b.id === "pi").app, "pipath");
  assert.equal(BOARDS.find((b) => b.id === "microbit").app, null);
  assert.equal(BOARDS.filter((b) => b.app === "arduinopath").length, 7);
});

test("changing the board keeps the student and their courses; courses are added and taken off", () => {
  const ls = memory();
  startDevice({ names: ["Mia"], klass: "9B", board: "uno" }, ls);
  addCourse("smart-bin-arduino", "moderate", ls);
  addCourse("smart-bin-arduino", "moderate", ls);
  assert.deepEqual(readDevice(ls).courses, ["smart-bin-arduino"]);
  setBoard("esp32", ls);
  const dev = readDevice(ls);
  assert.equal(dev.board, "esp32");
  assert.equal(dev.names[0], "Mia");
  assert.deepEqual(dev.courses, ["smart-bin-arduino"]);
  setBoard("not-a-board", ls);
  assert.equal(readDevice(ls).board, "esp32");
  removeCourse("smart-bin-arduino", ls);
  assert.deepEqual(readDevice(ls).courses, []);
});

test("a course's help level is handed to the apps once", () => {
  const ls = memory();
  startDevice({ names: ["Mia"], klass: "9B", board: "uno" }, ls);
  addCourse("c", "advanced", ls);
  assert.equal(takePendingHelp(ls), "advanced");
  assert.equal(takePendingHelp(ls), "");
});

test("guide steps are ticked and unticked, and kept per course and task", () => {
  const ls = memory();
  startDevice({ names: ["Mia"], klass: "9B", board: "microbit" }, ls);
  setGuideStep("c", "t", 2, true, ls);
  setGuideStep("c", "t", 0, true, ls);
  assert.deepEqual([...guideDone(readDevice(ls), "c", "t")], [0, 2]);
  setGuideStep("c", "t", 2, false, ls);
  assert.deepEqual([...guideDone(readDevice(ls), "c", "t")], [0]);
  assert.equal(guideDone(readDevice(ls), "other", "t").size, 0);
});

test("the Back button's way home is only ever a page on this Pi", () => {
  const ls = memory();
  assert.equal(getReturn(ls), "/");
  setReturn("/#/course/smart-bin-arduino", ls);
  assert.equal(getReturn(ls), "/#/course/smart-bin-arduino");
  setReturn("https://evil.example/", ls);
  assert.equal(getReturn(ls), "/");
  setReturn("javascript:alert(1)", ls);
  assert.equal(getReturn(ls), "/");
});

test("an app signs the student in by itself: it makes their profile once, and finds it again", async () => {
  const ls = memory();
  const dev = startDevice({ names: ["Mia"], klass: "9B", board: "uno" }, ls);
  const store = memoryStore();
  const catalogue = async () => ({ boards: [{ id: "uno", default: true }, { id: "esp32" }], tiers: [] });
  let id = null;
  const api = createLocalApi({ store, catalogue, session: { get: () => id, set: (v) => { id = v; } } });
  const wrapped = {
    students: () => api.students(),
    createStudent: async (p) => { const me = await api.createStudent(p); return me; },
    login: (i) => api.login(i),
    saveSettings: (s) => api.saveSettings(s),
  };
  const first = await signInDevice(wrapped, dev, { applySettings: (s) => ({ ...s, help_level: "beginner", board: "esp32" }) });
  assert.deepEqual(first.student.names, ["Mia"]);
  assert.equal(first.student.school, "9B", "the class is kept in the profile's school field, so save files stay the same");
  assert.equal(first.settings.help_level, "beginner");
  assert.equal(first.settings.board, "esp32");
  await api.saveSketch("blink", "void loop() {}");
  // the next time: the same profile, with its work
  const again = await signInDevice(wrapped, dev, { applySettings: (s) => s });
  assert.equal(again.student.id, first.student.id);
  assert.equal((await api.sketch("blink")).code, "void loop() {}");
  assert.equal((await api.students()).length, 1);
  // a different class is a different student
  const other = await signInDevice(wrapped, startDevice({ names: ["Mia"], klass: "9C", board: "uno" }, memory()), { applySettings: (s) => s });
  assert.notEqual(other.student.id, first.student.id);
});

// A classroom system makes each student's Linux login and writes ~/.config/circuitpathways/student.json; the Pi's
// launcher opens the start screen with that student in the address (after the #, so the program never sees it).
const hint = (obj) => "#who=" + Buffer.from(JSON.stringify(obj)).toString("base64url");
const at = (hash) => ({ hash, pathname: "/", search: "?x=1" });
const history = () => { const calls = []; return { calls, state: null, replaceState: (...a) => calls.push(a) }; };

test("student.json: the class if there is one, else the school; bad files are ignored", () => {
  assert.deepEqual(whoFromFile({ first: "mia", school: "Eltham High", class: "" }), { names: ["Mia"], klass: "Eltham High" });
  assert.deepEqual(whoFromFile({ first: "Mia", school: "Eltham High", class: "9B" }), { names: ["Mia"], klass: "9B" });
  assert.equal(whoFromFile({ first: "Mia" }), null, "no class or school to show: ask");
  assert.equal(whoFromFile({ first: "M1a", class: "9B" }), null);
  assert.equal(whoFromFile({ first: "Mia", class: "<script>" }), null);
  assert.equal(whoFromFile(null), null);
  assert.equal(whoFromFile("Mia"), null);
});

test("the hint is taken out of the address and remembered; the start screen can skip the welcome", () => {
  const ls = memory();
  const hist = history();
  const who = takeWhoFromUrl(at(hint({ first: "Mia", school: "Eltham High", class: "" })), hist, ls);
  assert.deepEqual(who, { names: ["Mia"], klass: "Eltham High" });
  assert.equal(hist.calls[0][2], "/?x=1#/", "the name is no longer in the address bar");
  assert.deepEqual(readWho(ls), who);
  assert.equal(readDevice(ls), null, "they still pick a microcontroller");
  startDevice({ names: who.names, klass: who.klass, board: "pi" }, ls);
  assert.equal(readWho(ls), null, "once they have started, the hint is spent");
});

test("a hint that isn't one is ignored, and still taken out of the address", () => {
  const ls = memory();
  const hist = history();
  assert.equal(takeWhoFromUrl(at("#/add"), hist, ls), null);
  assert.equal(hist.calls.length, 0, "ordinary routes are left alone");
  assert.equal(takeWhoFromUrl(at("#who=%%%"), hist, ls), null);
  assert.equal(takeWhoFromUrl(at(hint({ first: "<b>" , class: "9B" })), hist, ls), null);
  assert.equal(readWho(ls), null);
  assert.equal(takeWhoFromUrl(at("#who=" + Buffer.from("not json").toString("base64url")), hist, ls), null);
});

test("the same student coming back keeps their courses; a different one starts clean", () => {
  const ls = memory();
  startDevice({ names: ["Mia"], klass: "9B", board: "uno" }, ls);
  addCourse("smart-bin-arduino", "moderate", ls);
  takeWhoFromUrl(at(hint({ first: "mia", class: "9C" })), history(), ls);
  const back = readDevice(ls);
  assert.equal(back.klass, "9C", "the class on the login wins");
  assert.deepEqual(back.courses, ["smart-bin-arduino"]);
  assert.equal(back.board, "uno");
  assert.equal(readWho(ls), null);
  takeWhoFromUrl(at(hint({ first: "Sam", class: "9C" })), history(), ls);
  assert.equal(readDevice(ls), null, "Sam doesn't inherit Mia's courses");
  assert.deepEqual(readWho(ls), { names: ["Sam"], klass: "9C" });
});

test("the apps pass a #who= hint on to the start screen, and nothing else", () => {
  assert.equal(startUrl({ hash: hint({ first: "Mia", class: "9B" }) }), "/" + hint({ first: "Mia", class: "9B" }));
  assert.equal(startUrl({ hash: "#/projects/blink" }), "/");
  assert.equal(startUrl({ hash: "" }), "/");
});
