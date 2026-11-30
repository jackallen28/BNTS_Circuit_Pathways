// The start screen, the way a student meets it on a Pi: welcome (name and class), pick the microcontroller, then
// Free play, Getting started projects or a course. Courses are added (one at a time, for the chosen microcontroller),
// followed, and the Reset menu puts the Pi back the way it was found.
import { test, expect } from "@playwright/test";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function watch(page) {
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) problems.push(m.text()); });
  return problems;
}

async function welcome(page, { name = "Mia", klass = "9B", board = /Arduino Uno/ } = {}) {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Who's using this Pi/ })).toBeVisible();
  await page.getByLabel("First name", { exact: true }).fill(name);
  await page.getByLabel("Your class").fill(klass);
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("heading", { name: /Which microcontroller/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Let's go!" })).toBeDisabled();
  await page.locator(".board-card", { hasText: board }).click();
  await page.getByRole("button", { name: "Let's go!" }).click();
  await expect(page.getByRole("heading", { name: `Hi ${name}! What would you like to do?` })).toBeVisible();
}

test("a new student gives their name and class, picks a microcontroller, and sees Free play, Getting started projects and Add course", async ({ page }) => {
  const problems = watch(page);
  await welcome(page);
  await expect(page.locator("#tile-free")).toContainText("Free play");
  await expect(page.locator("#tile-started")).toContainText("Getting started projects");
  await expect(page.locator("#tile-add")).toContainText("Add course");
  await expect(page.locator("#who-name")).toHaveText("Mia · 9B");
  await expect(page.locator("#board-chip")).toContainText("Arduino Uno");
  await expect(page.locator("#no-courses")).toBeVisible();
  // it's remembered: a reload goes straight to the home screen
  await page.reload();
  await expect(page.getByRole("heading", { name: /Hi Mia!/ })).toBeVisible();
  await page.screenshot({ path: "test-results/screenshots/shell-home.png" });
  expect(problems).toEqual([]);
});

test("the welcome asks for a real name and class, and says what's wrong in plain words", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("alert")).toContainText("Type your first name");
  await page.getByLabel("First name", { exact: true }).fill("M1a!");
  await page.getByLabel("Your class").fill("9B");
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("alert")).toContainText("First names can only have letters");
  await page.getByLabel("First name", { exact: true }).fill("Mia");
  await page.getByLabel("Your class").fill("");
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("alert")).toContainText("Type your class");
});

test("Getting started projects and Free play open the right app for the microcontroller", async ({ page }) => {
  await welcome(page, { board: /Arduino Uno/ });
  await page.locator("#tile-started").click();
  await expect(page).toHaveURL(/\/arduinopath\/#\/projects/);
  await expect(page.getByRole("heading", { name: "Getting started projects" })).toBeVisible();
  await expect(page.locator(".project-card").first()).toBeVisible();
  await page.locator("#home-btn").click();
  await expect(page.getByRole("heading", { name: /Hi Mia!/ })).toBeVisible();
  await page.locator("#tile-free").click();
  await expect(page).toHaveURL(/\/arduinopath\/#\/freeplay/);
  await expect(page.locator(".editor-holder:not(.blocks-holder)")).toBeVisible({ timeout: 20_000 });
  await page.locator("#back-btn").click(); // Back goes home
  await expect(page.getByRole("heading", { name: /Hi Mia!/ })).toBeVisible();
});

test("a Raspberry Pi student gets PiPath, signed in, with no login", async ({ page }) => {
  await welcome(page, { name: "Sam", board: /Raspberry Pi 5/ });
  await page.locator("#tile-started").click();
  await expect(page).toHaveURL(/\/pipath\/#\/activities/);
  await expect(page.getByText("Getting started projects")).toBeVisible();
  await expect(page.locator(".card[data-id]").first()).toBeVisible({ timeout: 30_000 });
  await page.locator("#home-btn").click();
  await page.locator("#tile-free").click();
  await expect(page.locator("#code")).toBeVisible({ timeout: 30_000 });
});

test("Add course shows only the courses for the chosen microcontroller, and a student adds one", async ({ page }) => {
  const problems = watch(page);
  await welcome(page, { board: /Arduino Uno/ });
  await page.locator("#tile-add").click();
  await expect(page.getByRole("heading", { name: "Pick a course" })).toBeVisible();
  const cards = page.locator("#course-choices .course-card");
  await expect(cards).toHaveCount(1); // the Arduino workshop is the one course for a plain Arduino
  await expect(cards.first()).toContainText("Smart Bin: Arduino Workshop");
  await expect(cards.first()).toContainText("Moderate");
  await page.screenshot({ path: "test-results/screenshots/shell-add-course.png" });
  await cards.first().getByRole("button", { name: "Add this course" }).click();
  await expect(page.getByRole("heading", { name: "Smart Bin: Arduino Workshop" })).toBeVisible();
  // the course page: stages and tasks, none done
  await expect(page.locator(".stage")).toHaveCount(4);
  await expect(page.locator(".task")).toHaveCount(11);
  await expect(page.getByText("0 of 11 tasks done")).toBeVisible();
  await page.screenshot({ path: "test-results/screenshots/shell-course.png" });
  // it's on the home screen now
  await page.locator(".brand-link").click();
  await expect(page.locator("#my-courses .course-card")).toHaveCount(1);
  expect(problems).toEqual([]);
});

test("an ESP board sees the three WiFi-capable courses; a micro:bit sees the micro:bit course; a Pi sees the Pi course", async ({ page }) => {
  await welcome(page, { board: /phone-controlled/ });
  await page.locator("#tile-add").click();
  await expect(page.locator("#course-choices .course-card")).toHaveCount(3);
  await page.locator("#board-chip").click();
  await page.locator(".board-card", { hasText: "micro:bit" }).click();
  await page.locator("#board-save").click();
  await page.locator("#tile-add").click();
  await expect(page.locator("#course-choices .course-card")).toHaveCount(1);
  await expect(page.locator("#course-choices .course-card").first()).toContainText("micro:bit");
  await page.locator("#board-chip").click();
  await page.locator(".board-card", { hasText: "Raspberry Pi 5" }).click();
  await page.locator("#board-save").click();
  await page.locator("#tile-add").click();
  await expect(page.locator("#course-choices .course-card").first()).toContainText("machine learning");
});

test("a guide course (the micro:bit one) is followed step by step, and progress is kept", async ({ page }) => {
  const problems = watch(page);
  await welcome(page, { board: /micro:bit/ });
  await expect(page.locator("#tile-started")).toBeDisabled();
  await page.locator("#tile-add").click();
  await page.getByRole("button", { name: "Add this course" }).click();
  await expect(page.getByRole("heading", { name: "Smart Bin: micro:bit" })).toBeVisible();
  await page.locator('[data-task="microcontrollers"]').click();
  await expect(page.getByRole("heading", { name: "What is a microcontroller?" })).toBeVisible();
  await page.locator("#guide-next").click();
  await expect(page.getByRole("heading", { name: "The closed loop", exact: true })).toBeVisible();
  await expect(page.locator(".guide-step.ticked")).toHaveCount(1);
  await page.locator("#guide-finish").click();
  await expect(page.getByText("1 of ")).toBeVisible();
  await expect(page.locator(".task-done")).toHaveCount(1);
  // the MakeCode link opens in a new window and says where it goes
  await page.locator('[data-task="meet-microbit"]').click();
  const link = page.getByRole("link", { name: /Open MakeCode \(makecode\.microbit\.org\)/ });
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("href", "https://makecode.microbit.org/");
  expect(problems).toEqual([]);
});

test("a project from a course opens in ArduinoPath, and Back comes home to the course", async ({ page }) => {
  await welcome(page, { board: /Arduino Uno/ });
  await page.locator("#tile-add").click();
  await page.getByRole("button", { name: "Add this course" }).click();
  await page.locator('[data-task="try-servo"]').click();
  await expect(page).toHaveURL(/\/arduinopath\/#\/project\/smart-bin-arduino-try-servo/);
  const wizard = page.getByRole("dialog", { name: /Wiring Wizard/ });
  await expect(wizard).toBeVisible({ timeout: 20_000 });
  await wizard.getByRole("button", { name: "Close" }).click();
  await expect(page.locator(".side-panel.guide").getByRole("heading", { name: /Step 1 of 2/ })).toBeVisible();
  await page.locator("#back-btn").click();
  await expect(page).toHaveURL(/\/#\/course\/smart-bin-arduino$/);
  await expect(page.getByRole("heading", { name: "Smart Bin: Arduino Workshop" })).toBeVisible();
});

test("a Python lesson from the Pi course opens in PiPath", async ({ page }) => {
  await welcome(page, { board: /Raspberry Pi 5/ });
  await page.locator("#tile-add").click();
  await page.getByRole("button", { name: "Add this course" }).click();
  await page.locator('[data-task="basics"]').click();
  await expect(page).toHaveURL(/\/pipath\/#\/activity\/smart_bin_pi_ml_basics/);
  await expect(page.locator("#code, .btn", { hasText: /Start step 1|Python basics/ }).first()).toBeVisible({ timeout: 40_000 });
});

test("a teacher's course file is added from a file, kept on the Pi, and a broken one says what's wrong", async ({ page }) => {
  await welcome(page, { board: /Raspberry Pi 5/ });
  const dir = mkdtempSync(join(tmpdir(), "cp-course-"));
  const mine = JSON.parse(readFileSync("content/courses/smart-bin-pi-ml.json", "utf8"));
  mine.id = "my-class-course";
  mine.title = "My class course";
  for (const [k, it] of Object.entries(mine.items)) {
    if (it.lesson) it.lesson.id = `my_class_course_${k}`;
  }
  const good = join(dir, "my-class-course.json");
  writeFileSync(good, JSON.stringify(mine));
  const broken = join(dir, "broken.json");
  writeFileSync(broken, JSON.stringify({ format: "circuitpathways-course", version: 1, id: "oops" }));
  await page.locator("#tile-add").click();
  await page.locator("#course-file").setInputFiles(broken);
  await expect(page.getByRole("status")).toContainText("can't be added");
  await page.locator("#course-file").setInputFiles(good);
  await expect(page.getByRole("status")).toContainText('"My class course" was added');
  await expect(page.locator("#course-choices .course-card")).toHaveCount(2);
  await expect(page.locator("#course-choices .course-card", { hasText: "My class course" })).toContainText("From a course file");
  // kept on the Pi: a different browser (a different student) sees it too
  const list = await page.request.get("/api/courses");
  expect((await list.json()).courses.map((c) => c.id)).toContain("my-class-course");
});

test("Reset: save my work, start my work again, remove my courses, and wipe the Pi for the next student", async ({ page }) => {
  const problems = watch(page);
  await welcome(page, { board: /Arduino Uno/ });
  // some work and a course
  await page.locator("#tile-add").click();
  await page.getByRole("button", { name: "Add this course" }).click();
  await page.locator('[data-task="try-servo"]').click();
  await expect(page.getByRole("dialog", { name: /Wiring Wizard/ })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("dialog", { name: /Wiring Wizard/ }).getByRole("button", { name: "Close" }).click();
  await page.locator("#back-btn").click();
  await page.locator(".brand-link").click();

  await page.locator("#menu-btn").click();
  await page.locator("#menu-reset").click();
  await expect(page.getByRole("heading", { name: "Reset" })).toBeVisible();
  await page.screenshot({ path: "test-results/screenshots/shell-reset.png" });

  // save my work: a zip of save files downloads
  const download = page.waitForEvent("download");
  await page.locator("#reset-save").click();
  expect((await download).suggestedFilename()).toMatch(/Mia_Circuit_Pathways_work_.*\.zip$/);

  // start my work again needs the word RESET
  await page.locator("#reset-work").click();
  await expect(page.locator("#confirm-go")).toBeDisabled();
  await page.locator("#confirm-word").fill("reset");
  await expect(page.locator("#confirm-go")).toBeDisabled();
  await page.locator("#confirm-word").fill("RESET");
  await page.locator("#confirm-go").click();
  await page.getByRole("button", { name: "OK" }).click();
  await expect(page.getByRole("heading", { name: /Hi Mia!/ })).toBeVisible(); // still Mia
  await expect(page.locator("#my-courses .course-card")).toHaveCount(1); // the course is still on her list

  // remove my courses
  await page.locator("#menu-btn").click();
  await page.locator("#menu-reset").click();
  await page.locator("#reset-courses").click();
  await page.locator("#confirm-word").fill("REMOVE");
  await page.locator("#confirm-go").click();
  await expect(page.locator("#no-courses")).toBeVisible();

  // the next student: everything goes, and the welcome screen is back
  await page.locator("#menu-btn").click();
  await page.locator("#menu-reset").click();
  await page.locator("#reset-all").click();
  await page.locator("#confirm-word").fill("WIPE");
  await page.locator("#confirm-go").click();
  await expect(page.getByRole("heading", { name: /Who's using this Pi/ })).toBeVisible({ timeout: 15_000 });
  const device = await page.evaluate(() => localStorage.getItem("circuitpathways.device"));
  expect(device).toBeNull();
  expect(problems).toEqual([]);
});

// A classroom system makes each student's login, and the Pi's launcher opens the start screen with who they are
// after the # (so the program on the Pi never receives it). They aren't asked for their name again.
const hint = (obj) => "#who=" + Buffer.from(JSON.stringify(obj)).toString("base64url");

test("a student the Pi already knows skips the name and class, and their name never goes to the program", async ({ page }) => {
  const problems = watch(page);
  const urls = [];
  page.on("request", (r) => urls.push(r.url()));
  await page.goto("/" + hint({ first: "Mia", school: "Eltham High", class: "" }));
  await expect(page.getByRole("heading", { name: /Which microcontroller/ })).toBeVisible();
  await expect(page.locator("#known-who")).toHaveText("Hello, Mia!");
  expect(page.url()).not.toContain("who=");
  await page.locator(".board-card", { hasText: /Arduino Uno/ }).click();
  await page.getByRole("button", { name: "Let's go!" }).click();
  await expect(page.getByRole("heading", { name: "Hi Mia! What would you like to do?" })).toBeVisible();
  await expect(page.locator("#who-name")).toHaveText("Mia · Eltham High");
  // the class is a label: the school stands in for it when the login has no class
  expect(urls.filter((u) => /who=|Mia|Eltham/i.test(u))).toEqual([]);
  // coming back (the launcher opens a new window at the next login) goes straight home
  await page.goto("about:blank");
  await page.goto("/" + hint({ first: "Mia", school: "Eltham High", class: "9B" }));
  await expect(page.getByRole("heading", { name: /Hi Mia!/ })).toBeVisible();
  await expect(page.locator("#who-name")).toHaveText("Mia · 9B");
  expect(problems).toEqual([]);
});

test("PiPath and ArduinoPath send a student they don't know back to the start screen, keeping who they are", async ({ page }) => {
  await page.goto("/pipath/" + hint({ first: "Sam", class: "9C" }));
  await expect(page.getByRole("heading", { name: /Which microcontroller/ })).toBeVisible();
  await expect(page.locator("#known-who")).toHaveText("Hello, Sam!");
});

test("a login with no usable name still gets the ordinary welcome", async ({ page }) => {
  await page.goto("/" + hint({ first: "", class: "9C" }));
  await expect(page.getByRole("heading", { name: /Who's using this Pi/ })).toBeVisible();
});
