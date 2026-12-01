// The Smart Bin beta: the same program in its locked-down edition. A welcome with no name or class, three
// microcontrollers, one question about how coding feels, then the LED and the smart bin projects, all open, with a
// Reset that works from every screen. The help adapts quietly: a student never picks a level.
import { test, expect } from "@playwright/test";

const BASE = `http://localhost:${(Number(process.env.E2E_PORT) || 8543) + 1}`;
test.use({ baseURL: BASE });

function watch(page) {
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) problems.push(m.text()); });
  return problems;
}

async function start(page, board, feel = "some") {
  await page.goto("/");
  await expect(page).toHaveURL(/\/smartbin\/$/);
  await page.click("#sb-start");
  await page.click(`#pick-${board}`);
  await page.click(`#feel-${feel}`);
  await expect(page.getByRole("heading", { name: "Your smart bin" })).toBeVisible();
}

test("the welcome asks for no name or class, then offers Arduino, ESP or Raspberry Pi", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Try Circuit Pathways" })).toBeVisible();
  await expect(page.locator("input")).toHaveCount(0);
  await page.screenshot({ path: "test-results/screenshots/smartbin-welcome.png" });
  await page.click("#sb-start");
  await expect(page.getByRole("heading", { name: /Which microcontroller/ })).toBeVisible();
  await expect(page.locator(".sb-choice")).toHaveText([/Arduino/, /ESP/, /Raspberry Pi/]);
  await expect(page.locator("input")).toHaveCount(0);
  await page.click("#pick-arduino");
  await expect(page.getByRole("heading", { name: /How does coding feel/ })).toBeVisible();
  await expect(page.locator(".sb-choice")).toHaveCount(3);
  expect(problems).toEqual([]);
});

test("each microcontroller shows every project, the LED first, nothing locked and no courses to add", async ({ page }) => {
  const problems = watch(page);
  await start(page, "arduino", "new");
  await expect(page.locator(".sb-project h3")).toHaveText(["Blink an LED", "Button opens the lid", "Sensor opens the lid", "Sensor senses fill"]);
  await expect(page.locator(".sb-section h2")).toHaveText(["Getting started", "The smart bin"]);
  await expect(page.locator("#start-led")).toBeEnabled();
  await expect(page.locator("#start-fill")).toBeEnabled();
  // the four stages of help every project goes through
  await expect(page.locator(".sb-project").first().locator(".sb-pip-name")).toHaveText(["Watch it work", "Fill the gaps", "Build with hints", "On your own"]);
  // none of Circuit Pathways' other doors are here
  for (const gone of ["Add course", "Getting started projects", "My courses", "Menu"]) await expect(page.getByText(gone, { exact: true })).toHaveCount(0);
  await expect(page.locator("#tile-free")).toContainText("Free play");
  await expect(page.locator("#reset-btn")).toBeVisible();
  await page.screenshot({ path: "test-results/screenshots/smartbin-home-arduino.png" });

  await page.click("#board-chip");
  await page.click("#pick-esp");
  await expect(page.locator(".sb-project h3")).toHaveText(["Blink an LED", "Button opens the lid", "Sensor opens the lid", "Sensor senses fill", "Phone opens the lid"]);
  await page.click("#board-chip");
  await page.click("#pick-pi");
  await expect(page.locator(".sb-project h3")).toHaveText(["Blink an LED", "Button opens the lid", "Sensor opens the lid", "Sensor senses fill", "Camera opens the lid"]);
  await page.screenshot({ path: "test-results/screenshots/smartbin-home-pi.png" });
  expect(problems).toEqual([]);
});

test("a project opens in the app with no help level to pick, and Home and Reset are there", async ({ page }) => {
  const problems = watch(page);
  await start(page, "arduino");
  await page.click("#start-led");
  await expect(page).toHaveURL(/arduinopath\/#\/project\/smartbin-arduino-led/);
  await expect(page.locator(".smartbin-bar a")).toHaveText(["Smart Bin home", "Reset"]);
  // (the Wiring Wizard opens by itself on a new project: Home and Reset still work over it)
  await page.getByRole("button", { name: "Skip the introductions" }).click();
  await page.keyboard.press("Escape");
  // the Coach's level offers and the settings' help level are gone: the program adapts by itself
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByText("How much help would you like?")).toHaveCount(0);
  await expect(page.getByText("Offer help when I seem stuck")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.locator("#sb-home").click();
  await expect(page.getByRole("heading", { name: "Your smart bin" })).toBeVisible();
  expect(problems).toEqual([]);
});

test("Pi projects open in PiPath without a Help picker", async ({ page }) => {
  await start(page, "pi", "confident");
  await page.click("#start-led");
  await expect(page).toHaveURL(/pipath\/#\/activity\/smartbin_pi_led/);
  await expect(page.getByLabel("Help level")).toHaveCount(0);
  await expect(page.locator(".smartbin-bar a")).toHaveText(["Smart Bin home", "Reset"]);
});

test("Reset asks first, then deletes everything and starts again", async ({ page }) => {
  const problems = watch(page);
  await start(page, "arduino");
  // from the home screen: not now keeps everything
  await page.click("#reset-btn");
  await page.click("#reset-cancel");
  await expect(page.getByRole("heading", { name: "Your smart bin" })).toBeVisible();
  // from inside an app
  await page.click("#start-led");
  await expect(page).toHaveURL(/arduinopath/);
  await page.locator("#sb-reset").click();
  await expect(page.locator(".instruction", { hasText: "Start again?" })).toBeVisible();
  await page.click("#reset-go");
  await expect(page.getByRole("heading", { name: "Try Circuit Pathways" })).toBeVisible();
  const kept = await page.evaluate(() => Object.keys(localStorage).filter((k) => /^(circuitpathways|pipath|arduinopath)\./.test(k)));
  expect(kept).toEqual([]);
  // and the next student starts fresh
  await page.click("#sb-start");
  await expect(page.getByRole("heading", { name: /Which microcontroller/ })).toBeVisible();
  expect(problems).toEqual([]);
});

test("the Smart Bin beta keeps the ordinary courses out and Circuit Pathways' own start screen away", async ({ request }) => {
  const list = (await (await request.get("/api/courses")).json()).courses;
  expect(list.map((c) => c.id).sort()).toEqual(["smartbin-arduino", "smartbin-esp", "smartbin-pi"]);
  const info = await (await request.get("/api/info")).json();
  expect(info.smartbin).toBe(true);
});
