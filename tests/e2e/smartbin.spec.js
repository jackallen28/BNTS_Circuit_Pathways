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
const note = (page) => page.locator(".sb-note");
const noteTitle = (page) => page.locator(".sb-note .sb-note-title");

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

test("building the bin, then what Circuit Pathways is", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/smartbin/");
  await page.click("#begin");
  await expect(page.getByRole("heading", { name: "Students build the bin" })).toBeVisible();
  await expect(page.locator(".sb-step.now")).toHaveText("1. Build");
  await expect(page.locator(".loop-row legend")).toHaveText(["Open loop", "Closed loop"]);
  await expect(page.locator(".loop-row.closed .loop-back")).toHaveText("Feedback: the sensor measures again"); // a cycle, not a line
  await expect(page.locator(".loop-row.closed .loop-box.add")).toContainText("Second sensor (add-on)"); // the add-on, on the chart
  await expect(page.locator(".build-steps li")).toHaveCount(7);
  await expect(page.locator(".build-steps li.seen")).toHaveCount(7, { timeout: 12_000 });
  await expect(page.locator(".build-steps li.on")).toHaveText("Lid, flap and servo");
  await page.screenshot({ path: "test-results/screenshots/showcase-build.png" });
  await page.click("#next");
  await expect(page.getByRole("heading", { name: "Students program the bin in Circuit Pathways" })).toBeVisible();
  await expect(page.locator(".sb-boards li")).toHaveText(["Arduino", "micro:bit", "Raspberry Pi", "ESP32"]);
  await page.click("#next");
  await expect(page).toHaveURL(/#\/led$/);
  expect(problems).toEqual([]);
});

test("the button and LED: a tour, three levels, the gaps one at a time, check, simulate, upload and test", async ({ page, request }) => {
  test.setTimeout(90_000);
  const problems = watch(page);
  await page.goto("/smartbin/#/led");
  // a look around the window
  for (const title of ["The programming window", "Instructions", "Hints", "Code", "Simulator", "Three levels of support"]) {
    await expect(noteTitle(page)).toHaveText(title);
    await page.click("#note-next");
  }
  // the levels go by themselves: advanced, moderate, then beginner
  await expect(noteTitle(page)).toHaveText("Advanced");
  await expect(page.locator('.sb-level[aria-pressed="true"]')).toHaveText("Advanced");
  await expect(page.locator(".sb-code")).toContainText("Goal: the LED is on while the button is held down.");
  await expect(noteTitle(page)).toHaveText("Moderate", { timeout: 5_000 });
  await expect(page.locator(".sb-code")).toContainText("// if the button reads HIGH, turn the LED on");
  await expect(noteTitle(page)).toHaveText("Beginner", { timeout: 5_000 });
  // landing on beginner: two colour-coded gaps, filled one at a time
  await expect(noteTitle(page)).toHaveText("Fill the gaps: 1/2", { timeout: 5_000 });
  const gaps = page.locator(".sb-gap-input");
  await expect(gaps).toHaveCount(2);
  await expect(gaps.nth(0)).toHaveClass(/gap-c0/);
  await expect(gaps.nth(1)).toHaveClass(/gap-c1/);
  await expect(gaps.nth(1)).toBeDisabled();
  await expect(page.locator(".sb-answer")).toHaveText(["2", "4"]);
  await expect(page.locator(".sb-answers li.now")).toContainText("Button pin");
  await expect(page.locator("#check")).toBeDisabled();
  await gaps.nth(0).fill("2");
  await expect(noteTitle(page)).toHaveText("Fill the gaps: 2/2");
  await expect(page.locator(".sb-answers li.now")).toContainText("LED pin");
  await gaps.nth(1).fill("5");
  await expect(gaps.nth(1)).toHaveClass(/wrong/);
  await expect(page.locator("#console-status")).toHaveText("Not quite. Check the port name in the side panel.");
  await page.screenshot({ path: "test-results/screenshots/showcase-led-gaps.png" });
  await gaps.nth(1).fill("4");
  await expect(gaps.nth(1)).toHaveClass(/right/);
  // check it
  await expect(noteTitle(page)).toHaveText("Check my code");
  await page.click("#check");
  await expect(page.locator(".sb-checklist li.ok")).toHaveCount(3);
  // the simulator shows it: hold Press button, the LED lights
  await expect(noteTitle(page)).toHaveText("Try it in the simulator");
  await page.locator("#sim-press").hover();
  await page.mouse.down();
  await expect(page.locator("#sim-led")).toHaveClass(/on/);
  await page.mouse.up();
  await expect(page.locator("#sim-led")).not.toHaveClass(/on/);
  // upload (the bin switches to the button-and-LED test), then the real button
  await expect(noteTitle(page)).toHaveText("Upload to the bin");
  await page.click("#upload");
  await expect(page.locator(".sb-test-prompt")).toContainText("Press the button on the bin");
  await expect.poll(() => binMode(request)).toBe("led");
  await pretend(request, "BUTTON DOWN");
  await expect(page.locator(".sb-test-result")).toHaveText(/It works/);
  await expect(page.locator("#live-led")).toHaveText("on");
  await pretend(request, "BUTTON UP");
  await page.screenshot({ path: "test-results/screenshots/showcase-led-worked.png" });
  await page.click("#carry-on");
  await expect(page).toHaveURL(/#\/bin$/);
  expect(problems).toEqual([]);
});

test("the smart bin program: levels, each gap in turn, Sense hand, upload, a hand, then next steps and Finish", async ({ page, request }) => {
  test.setTimeout(90_000);
  const problems = watch(page);
  await page.goto("/smartbin/#/bin");
  await expect(noteTitle(page)).toHaveText("The smart bin program");
  await page.click("#note-next");
  await page.click("#note-next"); // three levels of support: show me
  await expect(noteTitle(page)).toHaveText("Beginner", { timeout: 8_000 });
  await expect(page.locator(".sb-code .sb-gap")).toHaveCount(3);
  for (const [i, answer] of ["7", "5", "15"].entries()) {
    await expect(noteTitle(page)).toHaveText(`The gaps: ${i + 1}/3`, { timeout: 5_000 });
    await expect(page.locator(`.sb-code .sb-gap[data-gap="${i}"]`)).toHaveClass(/now/);
    await page.click("#note-next");
    await expect(page.locator(`.sb-code .sb-gap[data-gap="${i}"]`)).toHaveText(answer);
  }
  await expect(page.locator(".sb-checklist li.ok")).toHaveCount(3);
  // the simulator: Sense hand lights the sensor and opens the lid
  await expect(noteTitle(page)).toHaveText("The simulator");
  await page.click("#sim-sense");
  await expect(page.locator("#sim-ranger")).toHaveClass(/on/);
  await expect(page.locator("#sim-lid")).toHaveText("open (0°)");
  await expect(noteTitle(page)).toHaveText("Upload to the bin", { timeout: 5_000 });
  await page.click("#upload");
  await expect.poll(() => binMode(request)).toBe("bin");
  await expect(page.locator(".sb-test-prompt")).toContainText("Hold your hand about 10 cm above the sensor");
  await pretend(request, "DIST 9"); // a hand: the pretend bin opens its lid
  await expect(page.locator(".sb-test-result")).toHaveText(/It works/);
  await expect(page.locator("#live-lid")).toHaveText("open");
  await expect(page.locator("#live-dist")).toHaveText("9 cm");
  await page.click("#carry-on");
  await expect(page.getByRole("heading", { name: "Where students can take the smart bin next" })).toBeVisible();
  await expect(page.locator(".sb-more h3")).toHaveCount(4);
  await page.screenshot({ path: "test-results/screenshots/showcase-more.png" });
  await page.click("#finish");
  await expect(page.locator("#begin")).toBeVisible();
  await expect.poll(() => binMode(request)).toBe("demo");
  expect(problems).toEqual([]);
});

test("Finish, from the middle of a tour, goes back to the screensaver and the bin's demo", async ({ page, request }) => {
  await page.goto("/smartbin/#/led");
  await expect(note(page)).toBeVisible();
  await page.click("#sb-exit");
  await expect(page.locator("#begin")).toBeVisible();
  await expect(note(page)).toHaveCount(0);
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
