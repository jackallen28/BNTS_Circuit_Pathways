// The Smart Bin showcase as the Windows app runs it (`circuitpathways desktop`), on a touch screen: one tap anywhere
// moves on, and Close takes two taps. The app here has a pretend bin: putting the program on it only pretends.
import { test, expect } from "@playwright/test";

const BASE = `http://127.0.0.1:${(Number(process.env.E2E_PORT) || 8543) + 2}`;
test.use({ baseURL: BASE, viewport: { width: 1280, height: 720 }, hasTouch: true });

function watch(page) {
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) problems.push(m.text()); });
  return problems;
}

test("the laptop app: Close takes two taps, and the pretend bin needs no setting up", async ({ page, request }) => {
  const problems = watch(page);
  const info = await (await request.get("/api/info")).json();
  expect(info).toMatchObject({ smartbin: true, desktop: true, can_flash: true });
  await page.goto("/");
  await expect(page).toHaveURL(/\/smartbin\/$/);
  await expect(page.locator("#begin")).toBeVisible();
  await expect(page.locator(".sb-setup-note")).toHaveCount(0); // the pretend bin is ready
  const close = page.locator("#close-app");
  await expect(close).toHaveText("Close the showcase");
  await close.tap();
  await expect(close).toHaveText("Tap again to close");
  await expect(close).toHaveText("Close the showcase", { timeout: 6_000 }); // it un-arms by itself
  // a long press opens no menu
  const menu = await page.evaluate(() => {
    const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    return document.querySelector(".sb-title").dispatchEvent(e); // false: prevented
  });
  expect(menu).toBe(false);
  expect(problems).toEqual([]);
});

test("the laptop app: Connect the Arduino lists the Arduinos and puts the program on", async ({ page }) => {
  const problems = watch(page);
  await page.goto("/smartbin/");
  await page.locator("#connect-bin").tap();
  const dlg = page.locator(".sb-connect-dialog");
  await expect(dlg).toBeVisible();
  await expect(dlg.locator(".title")).toHaveText("Connect the Arduino");
  await expect(page.locator("#connect-state")).toHaveText("Connected on fake, with the showcase program. You're all set!");
  await expect(dlg.locator(".sb-connect-port")).toHaveText([/^COM3.*Arduino Uno$/]); // the port, and what Windows calls the board
  // a board Windows has no driver for: it has no port, so it says what to install
  await expect(dlg.locator(".sb-connect-driver")).toHaveText(/USB2\.0-Serial is plugged in, but Windows doesn't have its driver yet.*the CH340 driver/);
  await expect(dlg.locator('input[value="COM3"]')).toBeChecked();
  await page.locator("#connect-flash").tap();
  await expect(page.locator("#connect-state")).toContainText("Putting the program on the Arduino (COM3)");
  await expect(page.locator("#connect-flash")).toBeDisabled();
  await expect(page.locator("#connect-state")).toHaveClass(/good/, { timeout: 8_000 });
  await expect(page.locator("#connect-flash")).toBeEnabled();
  await page.screenshot({ path: "test-results/connect-arduino.png" });
  await dlg.getByRole("button", { name: "Done" }).tap();
  await expect(dlg).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("the laptop app on a touch screen: one tap anywhere moves on, and a tap while code types finishes it", async ({ page }) => {
  test.setTimeout(90_000);
  const problems = watch(page);
  await page.goto("/smartbin/");
  // a touch anywhere begins (not just Begin), and the screen says so
  await expect(page.locator("#touch-begin")).toHaveText("Touch anywhere to begin");
  await page.touchscreen.tap(900, 600);
  const title = page.locator("#guide-title");
  await expect(page.locator(".sb-guide-tap")).toHaveText("or tap anywhere");
  // the words to read have moved (from the screensaver to the box at the bottom): they bounce to catch the eye
  await expect(page.locator(".sb-guide-words")).toHaveClass(/sb-bounce/);
  await expect(page.locator(".sb-step.now")).toHaveText("1. Build");
  const tapThrough = async (from) => {
    await expect(title).toHaveText(from);
    await page.waitForTimeout(400);
    await page.touchscreen.tap(640, 380);
  };
  for (const t of ["It all starts with building", "Thinking like an engineer", "Closing the loop"]) await tapThrough(t);
  await expect(page).toHaveURL(/#\/hello$/);
  await tapThrough("Meet Circuit Pathways");
  await expect(page.locator('.sb-level[aria-pressed="true"]')).toHaveText("Beginner", { timeout: 5_000 }); // the levels go by themselves
  for (const t of ["Just the right amount of help", "Hello world: every coder's first program", "A hint, right when it's needed"]) await tapThrough(t);
  // the gaps are typing themselves: a tap finishes them at once, and stays on this slide
  await expect(title).toHaveText("Filling in the gaps");
  await page.touchscreen.tap(640, 380);
  await expect(page.locator(".sb-code .sb-gap").nth(1)).toHaveText("println", { timeout: 300 }); // (typing takes longer)
  await expect(title).toHaveText("Filling in the gaps");
  // the text box's own button works too
  await page.waitForTimeout(400);
  await page.locator("#guide-next").tap();
  await expect(title).toHaveText("Oops, a tiny slip");
  await page.screenshot({ path: "test-results/screenshots/showcase-touch-720.png" });
  // the screen fits: no scrolling needed
  const fits = await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1);
  expect(fits).toBe(true);
  expect(problems).toEqual([]);
});
