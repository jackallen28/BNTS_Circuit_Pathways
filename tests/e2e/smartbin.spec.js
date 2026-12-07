// The Smart Bin showcase: a guided tour of Circuit Pathways for teachers, next to a real bin. In -dev it talks to
// the pretend bin, and POST /api/showcase/pretend stands in for a person at the bin (a hand, the button).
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
  await expect(page.locator(".sb-lead")).toContainText("Test the model bin");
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
  await expect(page.locator("#ss-live")).toHaveText("The lid is open.");
  await page.screenshot({ path: "test-results/screenshots/showcase-saver.png" });
  expect(problems).toEqual([]);
});

test("building the bin: it builds itself, then an open loop, then a closed loop with its add-on", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/smartbin/");
  await page.click("#begin");
  await expect(page.locator(".sb-step.now")).toHaveText("1. Build");
  await expect(page.locator(".sb-step")).toHaveText(["1. Build", "2. Circuit Pathways", "3. Smart bin program", "4. Next steps"]);
  await expect(title(page)).toHaveText("Students build the bin");
  await expect(page.locator("#guide .sb-guide-count")).toHaveText("1/3");
  await expect(page.locator(".build-steps li")).toHaveText(["Base", "The sides slide in", "Front and back panels drop in", "Lid, flap and servo on top"]);
  await expect(page.locator(".build-steps li.seen")).toHaveCount(4, { timeout: 8_000 });
  await expect(page.locator(".loop-row")).toHaveCount(2);
  await expect(page.locator(".loop-row:visible")).toHaveCount(0); // the loops come one click at a time
  await expect(page.locator(".sb-marker")).toHaveCount(1); // a flashing marker on the build steps
  // the sides slide across, the front and back drop down: their cardboard comes with them
  const anim = await page.evaluate(() => Object.fromEntries(["part-left", "card-left", "part-front", "card-front", "part-lid"].map((c) =>
    [c, getComputedStyle(document.querySelector(`.build-art svg .${c}`)).animationName])));
  expect(anim).toEqual({ "part-left": "build-left", "card-left": "build-card-left", "part-front": "build-front", "card-front": "build-card-front", "part-lid": "build-lid" });
  await page.screenshot({ path: "test-results/screenshots/showcase-build.png" });
  await onward(page, "Students build the bin");
  await expect(title(page)).toHaveText("Systems thinking: an open loop");
  await expect(page.locator(".loop-row.open")).toBeVisible();
  await expect(page.locator(".loop-row.closed")).toBeHidden();
  await onward(page, "Systems thinking: an open loop");
  await expect(title(page)).toHaveText("A closed loop, and an add-on");
  await expect(page.locator(".loop-row.closed .loop-back")).toHaveText("Feedback: the sensor measures again"); // a cycle, not a line
  await expect(page.locator(".loop-row.closed .loop-box.add")).toContainText("Second sensor (add-on)");
  await expect(page.locator(".sb-marker")).toHaveCount(2); // the feedback and the add-on
  await page.screenshot({ path: "test-results/screenshots/showcase-build-loops.png" });
  await onward(page, "A closed loop, and an add-on");
  await expect(page).toHaveURL(/#\/led$/);
  await expect(page.locator("input, textarea")).toHaveCount(0); // nobody types anything, anywhere
  expect(problems).toEqual([]);
});

test("Circuit Pathways: the three levels, a hint, the gaps typing themselves, a spelling clue, the fix, the simulator, then the real bin", async ({ page, request }) => {
  test.setTimeout(90_000);
  const problems = watch(page);
  await page.goto("/smartbin/#/led");
  await expect(title(page)).toHaveText("This is Circuit Pathways");
  await expect(page.locator(".sb-guide-items li")).toHaveCount(4);
  await expect(page.locator(".sb-marker.numbered:not(.still)")).toHaveText(["1", "2", "3", "4"]);
  await onward(page, "This is Circuit Pathways");
  // what students are given, at each level
  await expect(title(page)).toHaveText("Advanced: a blank canvas");
  await expect(page.locator('.sb-level[aria-pressed="true"]')).toHaveText("Advanced");
  await expect(page.locator(".sb-code")).toContainText("Goal: the LED is on while the button is held down.");
  await onward(page, "Advanced: a blank canvas");
  await expect(page.locator('.sb-level[aria-pressed="true"]')).toHaveText("Moderate");
  await expect(page.locator(".sb-code")).toContainText("// if the button reads HIGH, turn the LED on");
  await onward(page, "Moderate: the plan is given");
  await expect(title(page)).toHaveText("Beginner: a scaffold");
  const gaps = page.locator(".sb-code .sb-gap");
  await expect(gaps).toHaveCount(4);
  for (let i = 0; i < 4; i++) await expect(gaps.nth(i)).toHaveClass(new RegExp(`gap-c${i}`));
  // a hint, then the student's answers (typed for them)
  await onward(page, "Beginner: a scaffold");
  await expect(page.locator(".sb-hint-list li.new")).toContainText("The number in the name is the pin number");
  await onward(page, "A hint, when they need it");
  await expect(gaps.nth(1)).toHaveText("4");
  await expect(gaps.nth(0)).toHaveText("2");
  await onward(page, "The student fills the gaps");
  await expect(page.locator(".sb-hint-list li")).toHaveCount(2);
  await onward(page, "More than numbers: real code");
  // a mistake: digitalwrite, and Check my code's clue (ArduinoPath's own words)
  await expect(page.locator("#clue")).toContainText("A spelling clue: digitalwrite");
  await expect(gaps.nth(2)).toHaveText("OUTPUT");
  await expect(gaps.nth(3)).toHaveText("digitalwrite");
  await expect(gaps.nth(3)).toHaveClass(/wrong/);
  await expect(page.locator(".sb-line.sb-clue-line")).toContainText("(LED_PIN, HIGH)");
  await page.screenshot({ path: "test-results/screenshots/showcase-led-clue.png" });
  await onward(page, "A mistake, and a clue");
  await expect(gaps.nth(3)).toHaveText("digitalWrite");
  await expect(page.locator(".sb-checklist li.ok")).toHaveCount(3);
  await expect(page.locator(".sb-line.sb-clue-line")).toHaveCount(0);
  // the simulator shows it by itself
  await onward(page, "Fixed, and checked");
  await expect(title(page)).toHaveText("Try it in the simulator");
  await expect(page.locator("#sim-led")).toHaveClass(/on/);
  await expect(page.locator("#sim-led")).not.toHaveClass(/on/);
  // upload (the bin switches to the button-and-LED test), then the real button
  await onward(page, "Try it in the simulator");
  await expect(title(page)).toHaveText("Upload it to the bin");
  await expect(page.locator("#guide-next")).toContainText("Next: the smart bin program");
  await expect(page.locator(".sb-test-prompt")).toContainText("Press the button on the bin");
  await expect.poll(() => binMode(request)).toBe("led");
  await pretend(request, "BUTTON DOWN");
  await expect(page.locator(".sb-test-result")).toHaveText(/It works/);
  await expect(page.locator("#live-led")).toHaveText("on");
  await pretend(request, "BUTTON UP");
  await page.screenshot({ path: "test-results/screenshots/showcase-led-worked.png" });
  await onward(page, "Upload it to the bin");
  await expect(page).toHaveURL(/#\/bin$/);
  expect(problems).toEqual([]);
});

test("the smart bin program: a missing library and its clue, #include, the closed loop in code, then a hand, next steps and Finish", async ({ page, request }) => {
  test.setTimeout(90_000);
  const problems = watch(page);
  await page.goto("/smartbin/#/bin");
  await expect(title(page)).toHaveText("The smart bin program");
  await expect(page.locator('.sb-level[aria-pressed="true"]')).toHaveText("Moderate");
  await expect(page.locator(".sb-code")).not.toContainText("#include");
  await onward(page, "The smart bin program");
  await expect(page.locator(".sb-code")).toContainText("lid.write(90);");
  await onward(page, "The student writes setup()");
  await expect(page.locator("#clue")).toContainText("Arduino doesn't know the type Servo");
  await expect(page.locator(".sb-line.sb-clue-line")).toContainText("Servo lid;");
  await onward(page, "A clue: a missing library");
  await expect(title(page)).toHaveText("Adding a library");
  await expect(page.locator(".sb-code .sb-line").nth(1)).toContainText("#include <Servo.h>");
  await expect(page.locator(".sb-checklist li.ok")).toHaveCount(2);
  await onward(page, "Adding a library");
  await expect(page.locator(".sb-hint-list li")).toContainText("readCm(RANGER_PIN)");
  // a click while it's typing finishes the typing (it doesn't skip the slide)
  await onward(page, "The closed loop, in code");
  await page.waitForTimeout(500);
  await page.mouse.click(640, 400);
  await expect(page.locator(".sb-code")).toContainText("if (cm > 0 && cm < 15) {");
  await expect(title(page)).toHaveText("Sense, decide, act");
  await expect(page.locator(".sb-checklist li.ok")).toHaveCount(3);
  await onward(page, "Sense, decide, act");
  await expect(page.locator("#sim-ranger")).toHaveClass(/on/);
  await expect(page.locator("#sim-lid")).toHaveText("open (0°)");
  await onward(page, "Try it in the simulator");
  await expect.poll(() => binMode(request)).toBe("bin");
  await expect(page.locator(".sb-test-prompt")).toContainText("Hold your hand about 10 cm above the sensor");
  await pretend(request, "DIST 9"); // a hand: the pretend bin opens its lid
  await expect(page.locator(".sb-test-result")).toHaveText(/It works/);
  await expect(page.locator("#live-lid")).toHaveText("open");
  await expect(page.locator("#live-dist")).toHaveText("9 cm");
  await onward(page, "Upload it to the bin");
  await expect(title(page)).toHaveText("Where students take the bin next");
  await expect(page.locator(".sb-more h3")).toHaveCount(4);
  await page.screenshot({ path: "test-results/screenshots/showcase-more.png" });
  await expect(page.locator("#guide-next")).toContainText("Finish");
  await onward(page, "Where students take the bin next");
  await expect(page.locator("#begin")).toBeVisible();
  await expect.poll(() => binMode(request)).toBe("demo");
  expect(problems).toEqual([]);
});

test("Finish, from the middle of a tour, goes back to the screensaver and the bin's demo", async ({ page, request }) => {
  await page.goto("/smartbin/#/led");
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
  expect((await request.post("/api/showcase/mode", { data: { mode: "led" } })).status()).toBe(403);
});
