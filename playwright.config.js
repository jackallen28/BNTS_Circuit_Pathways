// Playwright drives the real site in Chromium, against the real Go program in dev mode (the same program a Pi runs).
// Run: npm run e2e
import { defineConfig } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT) || 8543;

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  globalSetup: "./tests/e2e/global-setup.js",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  webServer: [
    {
      command: `go run ./cmd/circuitpathways -dev -addr :${PORT}`,
      url: `http://localhost:${PORT}/healthz`,
      reuseExistingServer: false,
      timeout: 180_000,
    },
    {
      // the Smart Bin beta: the same program in its locked-down edition (tests/e2e/smartbin.spec.js)
      command: `go run ./cmd/circuitpathways -dev -edition smartbin -addr :${PORT + 1}`,
      url: `http://localhost:${PORT + 1}/healthz`,
      reuseExistingServer: false,
      timeout: 180_000,
    },
    {
      // the Smart Bin showcase as the Windows app runs it (desktop mode, here with a pretend bin and no browser of
      // its own): tests/e2e/showcase-desktop.spec.js
      command: `go run ./cmd/circuitpathways desktop -dev -no-browser -addr 127.0.0.1:${PORT + 2}`,
      url: `http://127.0.0.1:${PORT + 2}/healthz`,
      reuseExistingServer: false,
      timeout: 180_000,
    },
    {
      // the Light Monitor showcase (a Pi with a Grove light sensor and OLED screen), with pretend hardware:
      // tests/e2e/pilight.spec.js
      command: `go run ./cmd/circuitpathways -dev -edition pilight -addr 127.0.0.1:${PORT + 3}`,
      url: `http://127.0.0.1:${PORT + 3}/healthz`,
      reuseExistingServer: false,
      timeout: 180_000,
    },
    {
      // Circuit Pathways for Arduino only, as `circuitpathways arduino-app` runs it (no browser of its own here):
      // tests/e2e/arduino-app.spec.js
      command: `go run ./cmd/circuitpathways arduino-app -dev -no-browser -addr 127.0.0.1:${PORT + 4}`,
      url: `http://127.0.0.1:${PORT + 4}/healthz`,
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
