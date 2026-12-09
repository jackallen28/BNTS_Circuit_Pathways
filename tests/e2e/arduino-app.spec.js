// Circuit Pathways for Arduino only (`circuitpathways arduino-app`, docs/arduino-app.md): the same start screen,
// with just the Arduino boards, and ArduinoPath with its simulator. No PiPath, no ESP-only projects.
import { test, expect } from "@playwright/test";

const PORT = (Number(process.env.E2E_PORT) || 8543) + 4;
test.use({ baseURL: `http://127.0.0.1:${PORT}` });

function watch(page) {
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) problems.push(m.text()); });
  return problems;
}

test("a student starts with an Arduino board, and only sees Arduino things", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/");
  await expect(page.locator("h2")).toHaveText("Welcome! Who's using this computer?");
  await page.locator("input.input").first().fill("Sam");
  await page.fill("#class-name", "8C");
  await page.getByRole("button", { name: /Next/ }).click();
  await expect(page.locator("[data-board]")).toHaveCount(3);
  expect(await page.locator("[data-board]").evaluateAll((els) => els.map((e) => e.value))).toEqual(["uno", "nano", "mega"]);
  await page.locator("label.board-card").first().click();
  await page.click("#board-go");
  await expect(page.locator(".statusbar")).toContainText("saved on this computer");

  // the menu only offers Arduino boards
  await page.click("#menu-btn");
  await expect(page.locator("#menu-board")).toContainText("Arduino Uno, Nano and Mega");
  await page.keyboard.press("Escape");

  // Getting started: no ESP-only projects
  await page.goto("/arduinopath/#/projects");
  await expect(page.locator("#projects")).toBeVisible();
  await expect(page.locator("#projects")).not.toContainText("Needs an ESP board");

  // Free play has the simulator
  await page.goto("/arduinopath/#/freeplay");
  await expect(page.getByRole("button", { name: "Run" }).first()).toBeVisible({ timeout: 20_000 });

  // PiPath isn't here
  await page.goto("/pipath/");
  await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/(#.*)?$/);
  expect(problems).toEqual([]);
});

test("a profile from another board is sent to pick an Arduino", async ({ page }) => {
  await page.goto("/");
  await page.locator("input.input").first().fill("Ali");
  await page.fill("#class-name", "8C");
  await page.getByRole("button", { name: /Next/ }).click();
  await page.locator("label.board-card").nth(1).click();
  await page.click("#board-go");
  await expect(page.locator(".statusbar")).toContainText("Arduino Nano");
  // pretend the profile came from the full Circuit Pathways, with a Raspberry Pi chosen
  const changed = await page.evaluate(() => {
    const v = localStorage.getItem("circuitpathways.device");
    localStorage.setItem("circuitpathways.device", v.replace(/"board":\s*"nano"/, '"board":"pi"'));
    return localStorage.getItem("circuitpathways.device");
  });
  expect(changed).toContain('"pi"');
  await page.reload();
  await expect(page).toHaveURL(/#\/board$/);
  await expect(page.locator("[data-board]")).toHaveCount(3);
});
