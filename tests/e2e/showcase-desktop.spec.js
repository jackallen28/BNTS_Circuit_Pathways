// The Smart Bin showcase as the Windows app runs it (`circuitpathways desktop`), on a touch screen: tapping through,
// the gaps with the on-screen number keypad's input, holding the simulator's button, and Close (two taps). The app
// here has a pretend bin, so it has nothing to put a program on.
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
  expect(info).toMatchObject({ smartbin: true, desktop: true, can_flash: false });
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

test("the laptop app on a touch screen: tap through to the gaps, type them, hold the simulator's button", async ({ page }) => {
  test.setTimeout(90_000);
  const problems = watch(page);
  await page.goto("/smartbin/");
  await page.locator("#begin").tap();
  await expect(page.locator(".sb-step.now")).toHaveText("1. Build");
  await page.locator("#next").tap();
  await page.locator("#next").tap();
  await expect(page).toHaveURL(/#\/led$/);
  for (let i = 0; i < 6; i++) await page.locator("#note-next").tap();
  await expect(page.locator(".sb-note .sb-note-title")).toHaveText("Fill the gaps: 1/2", { timeout: 12_000 });
  const gaps = page.locator(".sb-gap-input");
  await expect(gaps.nth(0)).toHaveAttribute("inputmode", "numeric"); // the touch keyboard shows numbers
  await gaps.nth(0).tap();
  await page.keyboard.type("2");
  await gaps.nth(1).tap();
  await page.keyboard.type("4");
  await expect(gaps.nth(1)).toHaveClass(/right/);
  await page.locator("#check").tap();
  await expect(page.locator(".sb-checklist li.ok")).toHaveCount(3);
  // hold the simulator's button with a finger: the LED is on while it's held
  const box = await page.locator("#sim-press").boundingBox();
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  await expect(page.locator("#sim-led")).toHaveClass(/on/);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(page.locator("#sim-led")).not.toHaveClass(/on/);
  expect(problems).toEqual([]);
});
