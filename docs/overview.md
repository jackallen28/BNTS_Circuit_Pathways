# Circuit Pathways: project overview (for anyone, human or AI, joining the work)

Read this first, then `AGENTS.md` (the rules) and `docs/pi.md` (putting it on a Pi).

## 1. What this is

**Circuit Pathways** is a free, no-AI coding tutor for secondary students (Years 7-10, some VCE), made by the **Banyule
Nillumbik Tech School (BNTS)** and reviewed by teachers. Version 3 runs **on each student's own Raspberry Pi** (a Pi 5 is the
target) and is the student's computer for the day. There is no school server, no class codes and no teacher app.

| Part | What it is |
|---|---|
| **The start screen** (`site/`, `site/js/shell/`) | Welcome (first name and class), pick the microcontroller, then **Free play**, **Getting started projects** or **Add course**; **My courses**; **Menu** (change microcontroller, save my work, **Reset**, About). |
| **PiPath** (`site/pipath/`) | Python for the Raspberry Pi. Runs in the browser (Pyodide) with an on-screen Pi, and, on a Pi, on its real pins (Pi Link). |
| **ArduinoPath** (`site/arduinopath/`) | Arduino and ESP boards in blocks or C++: a Wiring Wizard, a simulator, a Coach, and **Upload** to a real board over USB (compiled on the Pi). |
| **Courses** (`content/courses*/`, `internal/courses/`) | Plug-in files a teacher makes (`docs/courses.md`). Five come with it: the BNTS Smart Bin days. |
| **The Go program** (`cmd/`, `internal/`) | Serves the site, keeps the courses students add, compiles Arduino code, relays Pi Link. It keeps **no student data**. |

All three screens share one **Windows Vista (Aero)** look in the BNTS colours (`site/shared/vista.css`).

```
student's Raspberry Pi 5:  Chromium ──http://localhost:8080──▶ circuitpathways (Go, a service at boot)
                                                                 ├ the site, and the courses (built in + added files)
                                                                 ├ /api/compile  → arduino-cli (board tools in /opt/circuitpathways)
                                                                 └ Pi Link relay ◀─▶ circuitpathways_pi.py (Python, a service) ─▶ GPIO
```

The priorities everything must respect:

1. **Keep student data to the minimum.** A first name (up to four, for a shared Pi) and a class label such as `9B`. They stay
   in the Pi's browser storage and in save files the student makes. The Go program never sees them. The Reset menu deletes them.
2. **No AI** anywhere. All help is a hand-written database of errors, hints and tiered explanations.
3. **No accounts, cookies, analytics, CDN scripts or fonts, and nothing on the internet.** Third-party code is vendored with its licence.
4. **Students run their own learning.** Every project is open from day one; the student picks their help level.
5. **Student-facing text:** plain English, short sentences, about a Year 7 reading level, **Australian spelling**, encouraging.
6. **Safety text** on every wiring screen (unplug before changing wires, never 5V on an ESP/Pi pin, resistor with LEDs).
7. FidgetCAD is **out of scope**.

## 2. Repository layout

```
site/                   everything the browser loads (plain HTML, CSS and ES modules, no build step)
  index.html, css/shell.css, js/shell/   the start screen (/)
  shared/                                vista.css (the theme), device.js (the student on this Pi), local/ (the browser-local
                                         save system both apps use), thispi.js, edition.js, http.js, grove/
  pipath/                                PiPath (/pipath/), with Pi Link's page and app in pipath/remote/
  arduinopath/                           ArduinoPath (/arduinopath/)
content/
  arduinopath/          boards, parts, projects, errors, kit, curriculum (JSON) and their schemas
  pipath/               lessons, catalogue, errors, free play (TOML)
  courses-src/          the Smart Bin courses in TOML, plus _library.toml and _esp_sketches.toml (shared pieces)
  courses/              built from courses-src by tools/build_courses.py: the plug-in format (JSON), embedded in the program
cmd/circuitpathways/    the program and its commands (course check, pi-key, pi-installer, -setup)
internal/               server (routes, CSP, compile, courses API, reset), courses (validate/keep course files), content
                        (ArduinoPath data loader and schema checks), arduino (arduino-cli), pirelay, pilink (Pi keys and installer)
tools/                  install.sh + build-pi.sh (the download), build_courses.py, build_pipath_data.py, preflight.mjs
tests/                  js/ (Node), e2e/ (Playwright), pi-server/smoke.sh
raspberry-pi/           tests and README for Pi Link
```

## 3. How a student's session works

- `shared/device.js` keeps **the student on this Pi** (`localStorage` key `circuitpathways.device`): names, class, board, the
  courses added, and guide-step ticks. The start screen makes it; PiPath and ArduinoPath read it and **sign in by
  themselves** (`signInDevice`): they make or find the student's profile in their own IndexedDB, set the board (ArduinoPath)
  and the help level a course asked for. If there is no student, or the board belongs to the other app, they send the
  student to `/`.
- **Boards → apps:** `pi` → PiPath. `uno, nano, mega, esp32, esp32-c3, nodemcu, d1-mini` → ArduinoPath. `microbit` → no app: a
  course guide, and a link to MakeCode (the one thing that needs the internet).
- **Courses:** `GET /api/courses` lists them (built in, then added). The start screen shows only those whose `hardware`
  includes the board's family. A student adds one (it is saved in the device record); tasks open as: a **guide** in the start screen's
  player, a **project** in ArduinoPath (`#/project/<course>-<task>`) and a **lesson** in PiPath (`#/activity/<course_>_<task>`).
  The server serves a course's projects and lessons from the course file as if they were the apps' own. The apps' **Back**
  button returns to where the student came from (`circuitpathways.return`).
- **Progress** is read back from the apps' own stores (`js/shell/progress.js`) so the course page can show what is done.
- **Reset** (`js/shell/reset.js`): *Start my work again* wipes both apps' stores and the course ticks; *Remove my courses* calls
  `POST /api/reset {added_courses: true}` (deletes course files in the Pi's data folder); *Next student* does both and forgets the
  student.

## 4. The program (`internal/server`)

| Route | Purpose |
|---|---|
| `GET /api/info` | version, `compile` (board tools installed), `relay`, this Pi's Pi Link ID (`pi_id`) |
| `GET /api/courses`, `GET /api/courses/<id>` | the course list, and one course whole |
| `POST /api/courses` | add a course file (validated; 4 MB; ArduinoPath projects are checked against the project schema) |
| `DELETE /api/courses/<id>` | remove an added course (the built-in ones refuse) |
| `POST /api/reset` | `{ "added_courses": true }`: remove every added course |
| `GET /arduinopath/data/catalogue.json`, `/projects/<id>` | ArduinoPath's catalogue and projects (a course's projects too) |
| `GET /pipath/data/lessons/<id>` | a course's lessons first, else PiPath's own (static) |
| `POST /api/compile` | compiles for a board with arduino-cli (this Pi only) |
| `/api/pi/...` | Pi Link: the browser side (SSE stream, command) and the Pi app side (needs the Pi's key) |
| `GET /healthz` | health |

Security: strict CSP everywhere (`style-src 'self'`, no inline script or style), `Cross-Origin-Embedder-Policy` on `/pipath/`
(Python's shared memory), the Permissions-Policy that allows Web Serial and WebUSB, every write needs `X-Circuit-Pathways: 1` and
JSON, body limits, per-address rate limits, and logs that hold method, path, status and time only. The program listens on
`127.0.0.1` unless told otherwise (`-addr`).

**Data** (`/var/lib/circuitpathways`): `courses/` (added course files), `pi-key-secret` and `this-pi-id` (Pi Link's identity).
Nothing about a student.

## 5. Raspberry Pi: Pi Link and "Run on my Raspberry Pi"

Unchanged from version 2: `site/pipath/remote/circuitpathways_pi.py` (stdlib + gpiozero; `--mock` for pretend pins) runs students'
Python as the unprivileged user `cprun` with limits, behind the relay whitelist in `internal/pirelay/command.go`. The installer
(`tools/install.sh`, then `internal/pilink/install.sh.tmpl`) installs both services, `cprun`, the `pilink` helper, a desktop shortcut
and the start-at-login entry. The page learns this Pi's ID from `/api/info`, so there is no ID to type. See `raspberry-pi/README.md`.

## 6. Testing (keep all of it green)

```
gofmt -l . ; go vet ./... ; go test -race ./...   # server, courses API, course validation, circuits of every course project, relay, pilink
python3 tools/build_courses.py --check             # content/courses is built from content/courses-src
python3 tools/build_pipath_data.py --check
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover raspberry-pi
npm ci && npm test        # ~460 Node tests: the simulator, wizard, saves, flashing, every project and course step's demo, PiPath in real Pyodide
bash tests/pi-server/smoke.sh   # the installer into a folder, the program, a course file added and reset, Pi Link, the preflight
CHROMIUM_PATH=/opt/pw-browsers/chromium npx playwright test   # the start screen, both apps, Pi Link, in a real browser
```
CI (`.github/workflows/ci.yml`) runs all of that, plus `compile` (the real arduino-cli for every board) and `pi-bundle` (builds the
Raspberry Pi download and runs the smoke test with it). **Not verifiable here:** a real Pi 5 (the installer under systemd, the arm64
board tools, Chromium's app window on Pi OS, USB uploads, the servo and camera on real pins), and the MakeCode flow.

## 7. Where to start for common jobs

| Job | Look at |
|---|---|
| Add or edit a course | `content/courses-src/*.toml` → `python3 tools/build_courses.py` → `npm test` and `go test ./...` (`docs/courses.md`) |
| Add/edit a getting-started project or error hint | `content/arduinopath/projects/*.json`, `content/arduinopath/errors.json` |
| Add/edit a PiPath lesson | `content/pipath/lessons/*.toml` → `python3 tools/build_pipath_data.py` |
| Change the start screen | `site/index.html`, `site/css/shell.css`, `site/js/shell/` (and `tests/e2e/shell.spec.js`) |
| Change the look of everything | `site/shared/vista.css` (the tokens and shared pieces), then `site/css/shell.css`, `site/arduinopath/app.css`, `site/pipath/css/pipath.css` |
| Change who the student is, or how an app signs in | `site/shared/device.js`, `main.js` in each app |
| Change the courses API or Reset | `internal/server/courses.go`, `internal/courses/`, `site/js/shell/api.js`, `reset.js` |
| Change the installer | `tools/install.sh`, `internal/pilink/install.sh.tmpl`, then `bash tests/pi-server/smoke.sh` |
| Change how PiPath runs code | `site/pipath/js/runtime/`, `py/cpsim/` |
| Add a board or part | `content/arduinopath/boards/`, `content/arduinopath/parts/`, `site/arduinopath/parts/` |

## 8. Known limits and open ideas

- Not tried on real hardware: see section 6 and `docs/pi.md` ("Not yet tried on real hardware").
- The micro:bit has no simulator or in-app editor: its course is a guide that sends the student to MakeCode, which needs the internet.
  The pins that course assumes (servo P0, sensor P1/P2, button P8) are to be confirmed against the real bins.
- PiPath Turtle Art is not in the browser.
- A student's work lives in Chromium's storage on the Pi. If the SD card is re-imaged it is gone, so the Reset menu offers *Save my work*.
- Ideas: an SD-card image of a ready Pi; a "backup to USB" button that writes straight to a stick; hardware PWM for servos on a Pi 5.
