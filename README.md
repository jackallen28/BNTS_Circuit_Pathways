# Circuit Pathways

A free, no-AI coding tutor for secondary students, made by the **Banyule Nillumbik Tech School (BNTS)**. It runs **on the
student's own Raspberry Pi**: no school server, no class codes, no accounts, nothing on the internet.

A student types their **name and class**, picks their **microcontroller** (Raspberry Pi 5, Arduino Uno / Nano / Mega, ESP32,
NodeMCU, Wemos D1 mini, micro:bit), and chooses:

- **Free play**: build anything.
- **Getting started projects**: the starter circuits and programs, one step at a time.
- **Add course**: follow a course from their teacher, such as the **BNTS Smart Bin** (five courses come with it: micro:bit,
  Arduino, ESP WiFi scaffolded, ESP WiFi inquiry, and Raspberry Pi machine learning). Courses are **plug-in files** a
  teacher puts on a USB stick.

It has two learning apps in one Windows Vista (Aero) look: **PiPath** (Python on the Pi) and **ArduinoPath** (Arduino and ESP
boards in blocks or C++, with a Wiring Wizard, a simulator and Upload to a real board). Everything a student does is saved
on that Pi, and a **Reset** menu clears it.

**Put it on a Pi:** [`docs/pi.md`](docs/pi.md). **Make a course:** [`docs/courses.md`](docs/courses.md). **Just Arduino, as an app on a Pi or a Linux computer:** [`docs/arduino-app.md`](docs/arduino-app.md). **The Light Monitor showcase for teachers (a Pi, a Grove light sensor and an OLED screen):** [`docs/pilight.md`](docs/pilight.md). **The Smart Bin showcase for teachers:** [`docs/smartbin.md`](docs/smartbin.md) (on a Windows laptop: [`docs/windows.md`](docs/windows.md)). **About to test on
real hardware:** [`docs/test-day.md`](docs/test-day.md).

## Where things are

```
site/          What the browser loads. The folders match the web addresses: / (the start screen), pipath/, arduinopath/,
               shared/ (the Vista theme, the student on this Pi, the browser-local save system, Grove).
content/       What a teacher can edit, as data: arduinopath/ (boards, parts, projects, errors), pipath/ (lessons),
               courses-src/ (the five Smart Bin courses, in TOML) and courses/ (built from them: JSON, the plug-in format).
cmd/, internal/, embed.go   The Go program: serves the site, keeps added courses, compiles Arduino code, relays Pi Link.
raspberry-pi/  Tests and README for Pi Link, the app that drives the Pi's pins (site/pipath/remote/circuitpathways_pi.py).
tests/         js/ (Node tests), e2e/ (Playwright, in a real browser), pi-server/smoke.sh (the installer and program, for real).
tools/         install.sh and build-pi.sh (the Raspberry Pi download), build_courses.py, build_pipath_data.py, preflight.mjs.
docs/          The documentation: start at docs/README.md.
AGENTS.md      The rules for anyone (or any AI tool) changing the code. Read it first.
```

## The other repositories and branches

| Where | What it is |
|---|---|
| **BNTS_Circuit_Pathways**, branch **`main`** (this) | The product. Everything new goes here. |
| branch **`drafts`** | Older and experimental work in `draft/`. Not deployed, not tested. `draft/README.md` there explains each. |
| **BNTS_PIPath**, **BNTS_ArduinoPath** | The older stand-alone apps (copied into `drafts`). |

Version 2 had a school server (classes, set work, a teacher portal). Version 3 replaced it with one Pi per student; version 2
is in the git history.

## Try it on a computer

```bash
go run ./cmd/circuitpathways -dev        # the same program a Pi runs, at http://localhost:8080
npm ci && npm test                       # the JavaScript tests
go test ./...                            # the Go tests
python3 tools/build_courses.py --check   # the courses are built from content/courses-src
bash tests/pi-server/smoke.sh            # the installer and the program, for real, in a folder
CHROMIUM_PATH=/opt/pw-browsers/chromium npx playwright test   # the browser tests
bash tools/build-pi.sh                   # the Raspberry Pi download, in dist/
```

The full list of commands, and what must pass before a change is committed, is in [`AGENTS.md`](AGENTS.md).

## The rules that never change

No AI anywhere. No accounts, cookies, analytics or CDN files, and nothing on the internet. Only a first name (or names) and a
class are ever asked for, and they stay on that Pi until the student (or the next student's Reset) deletes them.
Student-facing text is plain English at about a Year 7 reading level, in Australian spelling. See
[`AGENTS.md`](AGENTS.md) for the full list.
