// The Smart Bin showcase: a guided tour of Circuit Pathways for teachers, next to a real bin. In -dev it talks to
// the pretend bin, and POST /api/showcase/pretend stands in for a person at the bin (a hand over its sensor).
import { test, expect } from "@playwright/test";

const BASE = `http://localhost:${(Number(process.env.E2E_PORT) || 8543) + 1}`;
test.use({ baseURL: BASE, viewport: { width: 1366, height: 768 } });
test.describe.configure({ mode: "serial" }); // one bin, shared by every test

function watch(page) {
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) problems.push(m.text()); });
  return problems;
}

const HEADERS = { "Content-Type": "application/json", "X-Circuit-Pathways": "1" };
const pretend = (request, line) => request.post("/api/showcase/pretend", { headers: HEADERS, data: { line } });
const binMode = async (request) => (await (await request.get("/api/showcase/status")).json()).mode;
const title = (page) => page.locator("#guide-title");

/** Clicks somewhere on the screen (not a button: a click anywhere moves on), once the slide is showing. */
async function onward(page, from) {
  await expect(title(page)).toHaveText(from);
  await page.waitForTimeout(400); // (a double click is one click)
  await page.mouse.click(640, 400);
}

test("the screensaver: the titles, the bin's demo, and a Begin button", async ({ page, request }) => {
  const problems = watch(page);
  await page.goto("/");
  await expect(page).toHaveURL(/\/smartbin\/$/);
  await expect(page.getByRole("heading", { name: "Robotics and Automation: Smart Devices" })).toBeVisible();
  await expect(page.locator(".sb-subtitle")).toHaveText("Ultrasonic Smart Bin Project");
  await expect(page.locator(".sb-lead")).toContainText("Say hello to our smart bin!");
  await expect(page.locator("#begin")).toBeVisible();
  await expect(page.locator("input")).toHaveCount(0); // nobody types a name
  await expect(page.locator("#close-app, .sb-setup-note")).toHaveCount(0); // on a Pi: no Close, nothing to set up
  // the base, four frames, four cardboard panels, and the lid (with its flap, in four poses, and the servo)
  await expect(page.locator(".sb-bin-drawing svg .part")).toHaveCount(10);
  await expect(page.locator(".sb-bin-drawing svg .part-card")).toHaveCount(4);
  await expect(page.locator(".sb-bin-drawing svg .part-lid .flap-pose")).toHaveCount(8);
  await expect.poll(() => binMode(request)).toBe("demo");
  // a hand over the real bin: the page says so
  await pretend(request, "DIST 8");
  await expect(page.locator("#ss-live")).toContainText("There it goes!");
  await page.screenshot({ path: "test-results/screenshots/showcase-saver.png" });
  expect(problems).toEqual([]);
});

test("building the bin: it builds itself, then an open loop, then a closed loop with its add-on", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/smartbin/");
  await page.click("#begin");
  await expect(page.locator(".sb-step.now")).toHaveText("1. Build");
  await expect(page.locator(".sb-step")).toHaveText(["1. Build", "2. Hello world", "3. Smart bin", "4. What's next"]);
  await expect(title(page)).toHaveText("It all starts with building");
  await expect(page.locator("#guide .sb-guide-count")).toHaveText("1/3");
  await expect(page.locator(".build-steps li")).toHaveText(["The base goes down", "The sides slide in", "Front and back drop in", "The lid goes on top"]);
  await expect(page.locator(".build-steps li.seen")).toHaveCount(4, { timeout: 8_000 });
  await expect(page.locator(".loop-row")).toHaveCount(2);
  await expect(page.locator(".loop-row:visible")).toHaveCount(0); // the loops come one click at a time
  await expect(page.locator(".sb-marker")).toHaveCount(1); // a flashing marker on the build steps
  // the sides slide in along their faces, the front and back drop down: their cardboard comes with them
  const anim = await page.evaluate(() => Object.fromEntries(["part-left", "card-left", "part-front", "card-front", "part-lid"].map((c) =>
    [c, getComputedStyle(document.querySelector(`.build-art svg .${c}`)).animationName])));
  expect(anim).toEqual({ "part-left": "build-left", "card-left": "build-card-left", "part-front": "build-front", "card-front": "build-card-front", "part-lid": "build-lid" });
  await page.screenshot({ path: "test-results/screenshots/showcase-build.png" });
  await onward(page, "It all starts with building");
  await expect(title(page)).toHaveText("Thinking like an engineer");
  await expect(page.locator(".loop-row.open")).toBeVisible();
  await expect(page.locator(".loop-row.closed")).toBeHidden();
  await onward(page, "Thinking like an engineer");
  await expect(title(page)).toHaveText("Closing the loop");
  await expect(page.locator(".loop-row.closed .loop-back")).toHaveText("Feedback: the sensor checks again"); // a cycle, not a line
  await expect(page.locator(".loop-row.closed .loop-box.add")).toContainText("Second sensor (add-on)");
  await expect(page.locator(".sb-marker")).toHaveCount(2); // the feedback and the add-on
  await page.screenshot({ path: "test-results/screenshots/showcase-build-loops.png" });
  await onward(page, "Closing the loop");
  await expect(page).toHaveURL(/#\/hello$/);
  await expect(page.locator("input, textarea")).toHaveCount(0); // nobody types anything, anywhere
  expect(problems).toEqual([]);
});

test("Hello world: the three levels, a hint, the gaps typing themselves, a missing quote and its clue, the fix, the simulator, then Upload and the real OLED screen", async ({ page, request }) => {
  test.setTimeout(90_000);
  const problems = watch(page);
  await page.goto("/smartbin/#/hello");
  await expect(title(page)).toHaveText("Meet Circuit Pathways");
  await expect(page.locator(".sb-guide-items li")).toHaveCount(4);
  await expect(page.locator(".sb-marker.numbered:not(.still)")).toHaveText(["1", "2", "3", "4"]);
  await expect(page.locator(".sb-code")).toContainText("Goal: make the OLED screen say Hello world!");
  await onward(page, "Meet Circuit Pathways");
  // what students are given, at each level: the levels change by themselves, ending on the beginner's scaffold
  await expect(title(page)).toHaveText("Just the right amount of help");
  await expect(page.locator('.sb-level[aria-pressed="true"]')).toHaveText("Moderate");
  await expect(page.locator(".sb-code")).toContainText("// 3. write Hello on one line and world! on the next");
  await expect(page.locator('.sb-level[aria-pressed="true"]')).toHaveText("Beginner", { timeout: 5_000 });
  await onward(page, "Just the right amount of help");
  await expect(title(page)).toHaveText("Hello world: every coder's first program");
  const gaps = page.locator(".sb-code .sb-gap");
  await expect(gaps).toHaveCount(3);
  for (let i = 0; i < 3; i++) await expect(gaps.nth(i)).toHaveClass(new RegExp(`gap-c${i}`));
  await expect(page.locator(".sb-code")).toContainText("#include <Adafruit_SSD1306.h>"); // the library is given
  // a hint, then the student's answers (typed for them)
  await onward(page, "Hello world: every coder's first program");
  await expect(page.locator(".sb-hint-list li.new")).toContainText("use println");
  await onward(page, "A hint, right when it's needed");
  await expect(gaps.nth(1)).toHaveText("println");
  await expect(gaps.nth(0)).toHaveText("2");
  await onward(page, "Filling in the gaps");
  // a slip: the closing " forgotten, and Check my code's clue (ArduinoPath's own words)
  await expect(page.locator("#clue")).toContainText("Some text is missing its closing \"");
  await expect(gaps.nth(2)).toHaveText('"world!');
  await expect(gaps.nth(2)).toHaveClass(/wrong/);
  await expect(page.locator(".sb-line.sb-clue-line")).toContainText("// line 2");
  await page.screenshot({ path: "test-results/screenshots/showcase-hello-clue.png" });
  await onward(page, "Oops, a tiny slip");
  await expect(gaps.nth(2)).toHaveText('"world!"');
  await expect(page.locator(".sb-checklist li.ok")).toHaveCount(3);
  await expect(page.locator(".sb-line.sb-clue-line")).toHaveCount(0);
  // the simulator's screen writes it by itself
  await onward(page, "Fixed it!");
  await expect(title(page)).toHaveText("A sneak peek in the simulator");
  await expect(page.locator("#sim-oled")).toHaveText("Hello\nworld!", { timeout: 4_000 });
  // Upload flashes; the next click sends it, and an arrow points down at the real OLED screen
  await onward(page, "A sneak peek in the simulator");
  await expect(title(page)).toHaveText("Time for the real thing");
  await expect(page.locator("#upload")).toHaveClass(/sb-flash/);
  await expect(page.locator("#point-at-bin")).toHaveCount(0);
  await onward(page, "Time for the real thing");
  await expect(title(page)).toHaveText("Now look at the screen!");
  await expect(page.locator("#guide-next")).toContainText("Next: the smart bin challenge");
  await expect(page.locator("#point-at-bin")).toContainText("Look at the screen!");
  await expect.poll(() => binMode(request)).toBe("hello");
  await expect(page.locator(".sb-test-result")).toHaveText(/It worked!/, { timeout: 6_000 }); // the pretend screen writes it too
  await expect(page.locator("#live-screen")).toHaveText("Hello world!");
  await page.screenshot({ path: "test-results/screenshots/showcase-hello-worked.png" });
  await onward(page, "Now look at the screen!");
  await expect(page).toHaveURL(/#\/bin$/);
  await expect(page.locator("#point-at-bin")).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("the smart bin program: a missing library and its clue, #include, the closed loop in code, then a hand, next steps and Finish", async ({ page, request }) => {
  test.setTimeout(90_000);
  const problems = watch(page);
  await page.goto("/smartbin/#/bin");
  await expect(title(page)).toHaveText("Now for the real challenge");
  await expect(page.locator('.sb-level[aria-pressed="true"]')).toHaveText("Moderate");
  await expect(page.locator(".sb-code")).not.toContainText("#include");
  await onward(page, "Now for the real challenge");
  await expect(page.locator(".sb-code")).toContainText("lid.write(90);");
  await onward(page, "Setting up the servo");
  await expect(page.locator("#clue")).toContainText("Arduino doesn't know the type Servo");
  await expect(page.locator(".sb-line.sb-clue-line")).toContainText("Servo lid;");
  await onward(page, "A clue about a missing library");
  await expect(title(page)).toHaveText("One line fixes it");
  await expect(page.locator(".sb-code .sb-line").nth(1)).toContainText("#include <Servo.h>");
  await expect(page.locator(".sb-checklist li.ok")).toHaveCount(2);
  await onward(page, "One line fixes it");
  await expect(page.locator(".sb-hint-list li")).toContainText("readCm(RANGER_PIN)");
  // a click while it's typing finishes the typing (it doesn't skip the slide)
  await onward(page, "Sense, decide, act");
  await page.waitForTimeout(500);
  await page.mouse.click(640, 400);
  await expect(page.locator(".sb-code")).toContainText("if (cm > 0 && cm < 15) {");
  await expect(title(page)).toHaveText("The bin can think for itself");
  await expect(page.locator(".sb-checklist li.ok")).toHaveCount(3);
  await onward(page, "The bin can think for itself");
  await expect(page.locator("#sim-ranger")).toHaveClass(/on/);
  await expect(page.locator("#sim-lid")).toHaveText("open (0°)");
  await onward(page, "Try it in the simulator");
  await expect.poll(() => binMode(request)).toBe("bin");
  await expect(page.locator(".sb-test-prompt")).toContainText("Hold your hand about 10 cm above the sensor");
  await pretend(request, "DIST 9"); // a hand: the pretend bin opens its lid
  await expect(page.locator(".sb-test-result")).toHaveText(/It works/);
  await expect(page.locator("#live-lid")).toHaveText("open");
  await expect(page.locator("#live-dist")).toHaveText("9 cm");
  await onward(page, "Your turn: wave at the bin");
  await expect(title(page)).toHaveText("Where students can go from here");
  await expect(page.locator(".sb-more h3")).toHaveCount(4);
  await page.screenshot({ path: "test-results/screenshots/showcase-more.png" });
  await expect(page.locator("#guide-next")).toContainText("Finish");
  await onward(page, "Where students can go from here");
  await expect(page.locator("#begin")).toBeVisible();
  await expect.poll(() => binMode(request)).toBe("demo");
  expect(problems).toEqual([]);
});

test("with no bin at all, the tours carry on as normal: the same steps and values, a 'not connected' chip, and nobody asked to check anything", async ({ page }) => {
  test.setTimeout(120_000);
  const problems = watch(page);
  // the program on this computer can't see the bin: its link says so
  const off = { connected: false, firmware: false, problem: "The bin's Arduino isn't plugged in (no USB serial port found)." };
  await page.route("**/api/showcase/status", (r) => r.fulfill({ json: off }));
  await page.route("**/api/showcase/events", (r) => r.fulfill({
    status: 200, headers: { "Content-Type": "text/event-stream" }, body: `data: ${JSON.stringify({ type: "status", status: off })}\n\n`,
  }));
  const goTo = async (want) => {
    for (let i = 0; i < 20 && (await title(page).textContent()) !== want; i++) {
      await page.waitForTimeout(300);
      await page.locator("#guide-next").click();
    }
    await expect(title(page)).toHaveText(want);
  };
  await page.goto("/smartbin/#/hello");
  await expect(page.locator("#bin-chip")).toHaveText("Bin not connected");
  await goTo("Now look at the screen!");
  await expect(page.locator("#console-status")).toContainText("Uploaded! Here's what it does.");
  await expect(page.locator(".sb-test legend")).toHaveText("Here's what happens");
  await expect(page.locator("#live-screen")).toHaveText("Hello world!", { timeout: 6_000 });
  // the board and its screen are drawn too, and the screen in the drawing says it
  await expect(page.locator(".sb-test .sb-test-picture img.sim-uno")).toBeVisible();
  await expect(page.locator("#test-oled")).toHaveText("Hello\nworld!");
  await expect(page.locator(".sb-test")).toHaveClass(/sb-bounce/); // the words to read are over here now
  await page.screenshot({ path: "test-results/screenshots/showcase-nobin-hello.png" });
  await expect(page.locator(".sb-test-result")).toContainText("Hello world! on the screen");
  await expect(page.locator("#point-at-bin")).toHaveCount(0); // no real screen to look at
  await expect(page.locator(".sb-test .note.safety")).toHaveCount(0);
  await page.goto("/smartbin/#/bin");
  await goTo("Your turn: wave at the bin");
  await expect(page.locator("#live-dist")).toHaveText("8 cm", { timeout: 6_000 });
  await expect(page.locator("#live-lid")).toHaveText("open");
  await expect(page.locator(".sb-test .sim-servo-mod")).toHaveClass(/on/); // the drawing's servo lights up
  await page.screenshot({ path: "test-results/screenshots/showcase-nobin-bin.png" });
  await expect(page.locator("#live-lid")).toHaveText("closed", { timeout: 9_000 });
  await expect(page.locator(".sb-test-result")).toContainText("closes by itself");
  await expect(page.locator(".sb-test .note.safety")).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("Finish, from the middle of a tour, goes back to the screensaver and the bin's demo", async ({ page, request }) => {
  await page.goto("/smartbin/#/led"); // (an older link: it goes to Hello world)
  await expect(page).toHaveURL(/#\/hello$/);
  await expect(title(page)).toBeVisible();
  await page.click("#sb-exit");
  await expect(page.locator("#begin")).toBeVisible();
  await expect(page.locator(".sb-marker")).toHaveCount(0);
  await expect.poll(() => binMode(request)).toBe("demo");
});

test("the showcase keeps the ordinary courses out, and its link to the bin answers", async ({ request }) => {
  const list = (await (await request.get("/api/courses")).json()).courses;
  expect(list.map((c) => c.id).sort()).toEqual(["smartbin-arduino", "smartbin-esp", "smartbin-pi"]);
  const info = await (await request.get("/api/info")).json();
  expect(info.smartbin).toBe(true);
  const st = await (await request.get("/api/showcase/status")).json();
  expect(st).toMatchObject({ connected: true, firmware: true, fake: true });
  // a mode that isn't one is refused; and the page's own header is needed
  expect((await request.post("/api/showcase/mode", { headers: HEADERS, data: { mode: "dance" } })).status()).toBe(400);
  expect((await request.post("/api/showcase/mode", { data: { mode: "hello" } })).status()).toBe(403);
});
