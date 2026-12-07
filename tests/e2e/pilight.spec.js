// The Light Monitor showcase: a guided tour of Circuit Pathways on a Raspberry Pi with a Grove light sensor and a Grove
// OLED screen. In -dev it talks to pretend hardware, and POST /api/pilight/pretend stands in for a person (a hand
// over the light sensor). Every step is tried both ways: Next only, and typing the answers.
import { test, expect } from "@playwright/test";

const PORT = (Number(process.env.E2E_PORT) || 8543) + 3;
const BASE = `http://127.0.0.1:${PORT}`;
test.use({ baseURL: BASE, viewport: { width: 1920, height: 1080 } });
test.describe.configure({ mode: "serial" }); // one kit, shared by every test

function watch(page) {
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) problems.push(m.text()); });
  return problems;
}

const HEADERS = { "Content-Type": "application/json", "X-Circuit-Pathways": "1" };
const pretend = (request, line) => request.post("/api/pilight/pretend", { headers: HEADERS, data: { line } });
const status = async (request) => (await request.get("/api/pilight/status")).json();
const title = (page) => page.locator("#guide-title");

/** Waits for the slide, then presses Next (the showcase may type the answer first). */
async function onward(page, from, to) {
  await expect(title(page)).toHaveText(from, { timeout: 20_000 });
  await page.waitForTimeout(450); // (a double click is one click)
  // a click while a slide is still playing finishes it (so it can be quick); the next click moves on
  for (let tries = 0; tries < 4; tries++) {
    await page.click("#guide-next");
    if (!to) return;
    try {
      await expect(title(page)).toHaveText(to, { timeout: tries === 3 ? 25_000 : 3_000 });
      return;
    } catch (err) {
      if (tries === 3) throw err;
      await page.waitForTimeout(400);
    }
  }
}

const HELLO = ["Meet the programming window", "Three levels of help", "A scaffold with gaps", "Gap 1: the word that writes", "Gap 2: your message", "Check it, then try the simulator", "Now on the real Pi!"];
const LIGHT = ["A program with a plan", "Line 1: make the sensor", "Line 2: read the light", "Line 3: ON or OFF?", "Check it, then try the simulator", "Now the real sensor!", "Go further: three words"];
const KIT = ["Meet the kit", "Scaffolds: just the right help", "Two ways to try it"];

test("the start screen: the titles, the live screen and a Begin button", async ({ page, request }) => {
  const problems = watch(page);
  await page.goto("/");
  await expect(page).toHaveURL(/\/pilight\/$/);
  await expect(page.getByRole("heading", { name: "Robotics and Automation: Smart Devices" })).toBeVisible();
  await expect(page.locator(".pl-subtitle")).toHaveText("Light Monitor Project");
  await expect(page.locator("#begin")).toBeVisible();
  await expect(page.locator("input")).toHaveCount(0); // nobody types a name
  await expect(page.locator("#home-oled")).toBeVisible();
  await expect.poll(async () => (await status(request)).mode).toBe("demo");
  expect((await (await request.get("/api/info")).json()).pilight).toBe(true);
  // the real screen is mirrored: the demo's words are drawn on the canvas, so some dots are lit
  await expect.poll(() => page.evaluate(() => {
    const c = document.getElementById("home-oled");
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let lit = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 128) lit++;
    return lit;
  })).toBeGreaterThan(100);
  await page.mouse.move(300, 300);
  await page.keyboard.press("Escape"); // Esc on the start screen does nothing
  await expect(page.locator("#begin")).toBeVisible();
  await page.screenshot({ path: "test-results/screenshots/pilight-home.png" });
  expect(problems).toEqual([]);
});

test("Next only: every slide, from Begin to Finish, with nothing typed", async ({ page, request }) => {
  const problems = watch(page);
  await page.goto("/pilight/");
  await page.click("#begin");
  await expect(page.locator(".pl-step")).toHaveText(["1. The kit", "2. Hello world", "3. Light monitor", "4. What's next"]);
  for (let i = 0; i < KIT.length; i++) await onward(page, KIT[i], KIT[i + 1] ?? HELLO[0]);
  await expect(page.locator(".pl-step.now")).toHaveText("2. Hello world");
  for (let i = 0; i < HELLO.length; i++) {
    if (HELLO[i] === "Now on the real Pi!") {
      await expect.poll(async () => (await status(request)).mode).toBe("hello");
      await expect(page.locator("#point-at-kit")).toBeVisible();
      await expect(page.locator("#live-oled")).toBeVisible();
    }
    await onward(page, HELLO[i], HELLO[i + 1] ?? LIGHT[0]);
    if (HELLO[i] === "Gap 2: your message") {
      // Next typed the answer, and the message shows on the (pretend) real screen soon after
      await expect(page.locator("#checklist li.ok")).toHaveCount(3);
    }
  }
  await expect(page.locator(".pl-step.now")).toHaveText("3. Light monitor");
  for (let i = 0; i < LIGHT.length; i++) {
    if (LIGHT[i] === "Now the real sensor!") await expect.poll(async () => (await status(request)).mode).toBe("light");
    if (LIGHT[i] === "Go further: three words") await expect.poll(async () => (await status(request)).mode).toBe("levels");
    if (i === LIGHT.length - 1) break;
    await onward(page, LIGHT[i], LIGHT[i + 1]);
  }
  await expect(page.locator("#guide-next")).toContainText("What's next?");
  await page.waitForTimeout(450);
  await page.click("#guide-next");
  await expect(page.locator(".pl-step.now")).toHaveText("4. What's next");
  await expect(page.locator(".pl-more")).toHaveCount(4);
  await page.click("#finish");
  await expect(page.locator("#begin")).toBeVisible();
  await expect.poll(async () => (await status(request)).mode).toBe("demo");
  expect(problems).toEqual([]);
});

test("typing: a wrong try gets a clue, then the right answer ticks the checklist", async ({ page, request }) => {
  const problems = watch(page);
  await page.goto("/pilight/#/hello");
  await onward(page, HELLO[0], HELLO[1]);
  await onward(page, HELLO[1], HELLO[2]);
  await onward(page, HELLO[2], HELLO[3]);
  const gap0 = page.locator(".pl-gap[data-n='0']");
  await expect(gap0).toBeEditable();
  await expect(page.locator(".pl-gap[data-n='1']")).not.toBeEditable(); // only this slide's box
  await gap0.fill("write");
  await gap0.press("Enter");
  await expect(page.locator("#clue")).toContainText("A ImageDraw can't do .write");
  await expect(page.locator("#clue")).toContainText("On line 8");
  await expect(page.locator(".pl-clue-line")).toHaveCount(1);
  await expect(page.locator("#show-me")).toHaveCount(0); // after two tries
  await gap0.fill("writ");
  await gap0.press("Enter");
  await expect(page.locator("#show-me")).toBeVisible();
  await gap0.fill("text");
  await gap0.press("Enter");
  await expect(page.locator("#passed")).toBeVisible();
  await expect(page.locator("#checklist li.ok")).toHaveCount(2);
  await expect(page.locator(".pl-gap[data-n='0']")).toHaveClass(/done/);
  await onward(page, HELLO[3], HELLO[4]);
  const gap1 = page.locator(".pl-gap[data-n='1']");
  await gap1.fill("\"Hi Pi!");
  await gap1.press("Enter");
  await expect(page.locator("#clue")).toContainText("Missing quote mark");
  await gap1.fill("\"Hi Pi!\"");
  await gap1.press("Enter");
  await expect(page.locator("#checklist li.ok")).toHaveCount(3);
  await onward(page, HELLO[4], HELLO[5]);
  await onward(page, HELLO[5], HELLO[6]);
  await expect.poll(async () => (await status(request)).mode).toBe("hello");
  // the real (pretend) screen writes what was typed
  await expect.poll(async () => JSON.stringify((await status(request)).shown)).toContain("Hi Pi!");
  await page.screenshot({ path: "test-results/screenshots/pilight-hello.png" });
  expect(problems).toEqual([]);
});

test("typing the light monitor: three lines, then the real sensor follows the hand", async ({ page, request }) => {
  const problems = watch(page);
  await page.goto("/pilight/#/light");
  await onward(page, LIGHT[0], LIGHT[1]);
  const box = (n) => page.locator(`.pl-gap[data-n='${n}']`);
  await box(0).fill("sensor = GroveLightSensor(0)");
  await box(0).press("Enter");
  await expect(page.locator("#checklist li.ok")).toHaveCount(1);
  await onward(page, LIGHT[1], LIGHT[2]);
  await box(1).fill("level = sensor.light()");
  await box(1).press("Enter");
  await expect(page.locator("#clue")).toContainText("No brackets needed");
  await box(1).fill("level = sensor.light");
  await box(1).press("Enter");
  await onward(page, LIGHT[2], LIGHT[3]);
  await box(2).fill("if level > 600");
  await box(2).press("Enter");
  await expect(page.locator("#clue")).toContainText("Missing colon");
  await box(2).fill("if level > 600:");
  await box(2).press("Enter");
  await expect(page.locator("#checklist li.ok")).toHaveCount(3);
  await onward(page, LIGHT[3], LIGHT[4]);
  // the simulator: the slider is the light, and the screen follows the program
  await page.locator("#sim-light").fill("900");
  await expect(page.locator("#sim-word")).toHaveText("ON");
  await page.locator("#sim-light").fill("100");
  await expect(page.locator("#sim-word")).toHaveText("OFF");
  await page.screenshot({ path: "test-results/screenshots/pilight-light-sim.png" });
  await onward(page, LIGHT[4], LIGHT[5]);
  await expect.poll(async () => { const s = await status(request); return `${s.mode} ${s.threshold}`; }).toBe("light 600");
  // a hand over the real sensor
  await pretend(request, "LIGHT 40");
  await expect.poll(async () => (await status(request)).shown.lines.map((l) => l.text).join("|")).toContain("OFF");
  await expect(page.locator("#live-word")).toHaveText("OFF");
  await pretend(request, "LIGHT 900");
  await expect(page.locator("#live-word")).toHaveText("ON");
  await expect(page.locator("#test-worked")).toBeVisible();
  await page.screenshot({ path: "test-results/screenshots/pilight-light-real.png" });
  expect(problems).toEqual([]);
});

test("Esc: the first leaves a text box, the next goes to the start screen; Esc there does nothing", async ({ page, request }) => {
  await page.goto("/pilight/#/hello");
  await onward(page, HELLO[0], HELLO[1]);
  await onward(page, HELLO[1], HELLO[2]);
  await onward(page, HELLO[2], HELLO[3]);
  const gap0 = page.locator(".pl-gap[data-n='0']");
  await gap0.focus();
  await gap0.fill("te");
  await page.keyboard.press("Escape");
  await expect(gap0).not.toBeFocused();
  await expect(title(page)).toHaveText(HELLO[3]); // still here
  await expect(gap0).toHaveValue("te");
  await page.keyboard.press("Escape");
  await expect(page.locator("#begin")).toBeVisible();
  await expect.poll(async () => (await status(request)).mode).toBe("demo");
  await page.keyboard.press("Escape");
  await expect(page.locator("#begin")).toBeVisible();
  // what was typed went with it
  await page.click("#begin");
  await page.goto("/pilight/#/hello");
  await expect(page.locator(".pl-gap")).toHaveCount(0); // (the advanced level is a blank page)
});

test("30 seconds with nobody there: a box counts down 5 seconds, then it goes back to the start", async ({ page, request }) => {
  await page.clock.install();
  await page.goto("/pilight/#/kit");
  await expect(title(page)).toHaveText(KIT[0]);
  await page.clock.runFor(29_000);
  await expect(page.locator("#idle")).toHaveCount(0);
  await page.clock.runFor(1_100);
  await expect(page.locator("#idle")).toBeVisible();
  await expect(page.locator("#idle-n")).toHaveText("5");
  await page.screenshot({ path: "test-results/screenshots/pilight-idle.png" });
  await pretend(request, "LIGHT 10"); // the light changing is not somebody being there
  await page.clock.runFor(2_000);
  await expect(page.locator("#idle-n")).toHaveText("3");
  await page.mouse.move(500, 500); // somebody is there: any move of the mouse keeps going
  await expect(page.locator("#idle")).toHaveCount(0);
  await expect(title(page)).toHaveText(KIT[0]); // still here
  await page.clock.runFor(30_100);
  await expect(page.locator("#idle")).toBeVisible();
  await page.clock.runFor(1_000);
  await expect(page.locator("#idle-n")).toHaveText("4");
  await page.evaluate(() => document.getElementById("idle-keep").click()); // the button does the same
  await expect(page.locator("#idle")).toHaveCount(0);
  await page.clock.runFor(30_100);
  await expect(page.locator("#idle")).toBeVisible();
  await page.clock.runFor(5_200);
  await expect(page.locator("#begin")).toBeVisible();
  await expect.poll(async () => (await status(request)).mode).toBe("demo");
  // and the start screen has no countdown at all
  await page.clock.runFor(120_000);
  await expect(page.locator("#idle")).toHaveCount(0);
});

test("1280 x 720: nothing is cut off, and the guide's Next button is on the screen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/pilight/#/light");
  await onward(page, LIGHT[0], LIGHT[1]);
  await page.waitForTimeout(700); // (the words fade in)
  await page.screenshot({ path: "test-results/screenshots/pilight-720.png" });
  const box = await page.locator("#guide-next").boundingBox();
  expect(box.y + box.height).toBeLessThanOrEqual(720);
  const code = await page.locator(".pl-gap[data-n='0']").boundingBox();
  expect(code.y).toBeGreaterThan(0);
  expect(code.y + code.height).toBeLessThan(box.y);
});
