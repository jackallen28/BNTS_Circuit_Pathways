// What every browser test needs: a student who has started on this Pi (the start screen's name, class and
// microcontroller), so PiPath and ArduinoPath open straight to their work with no login.
export const DEVICE_KEY = "circuitpathways.device";

/**
 * Starts as a student on this Pi, before the page loads. board: "uno", "nano", "esp32", "nodemcu", "pi", "microbit"...
 * Call it before page.goto(). (Each test gets a fresh browser, so every test is a new Pi.)
 */
export async function startAs(page, name, { board = "uno", klass = "9B", courses = [] } = {}) {
  await page.addInitScript(([key, who, cls, b, list]) => {
    try {
      if (sessionStorage.getItem("e2e-started")) return; // only the first page load: reloads keep what the app changed
      sessionStorage.setItem("e2e-started", "1");
      localStorage.setItem(key, JSON.stringify({ v: 1, names: [who], klass: cls, board: b, courses: list, guide: {}, created: Date.now() }));
    } catch { /* about:blank */ }
  }, [DEVICE_KEY, name, klass, board, courses]);
}

/** ArduinoPath's Getting started list, as a student on that board. */
export async function openArduinoPath(page, name, opts = {}) {
  await startAs(page, name, opts);
  await page.goto("/arduinopath/");
  await page.locator(".project-card").first().waitFor({ timeout: 20_000 });
}

/** PiPath's Getting started list, as a student on a Raspberry Pi. */
export async function openPiPath(page, name, opts = {}) {
  await startAs(page, name, { ...opts, board: "pi" });
  await page.goto("/pipath/");
  await page.locator(".card[data-id]").first().waitFor({ timeout: 30_000 });
}
