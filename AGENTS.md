# AGENTS.md: instructions for AI coding agents (Codex, Claude Code, etc.)

Project: **Circuit Pathways** (PiPath + ArduinoPath + a start screen with courses), a no-AI coding tutor for secondary
students that runs **on each student's own Raspberry Pi** (`docs/pi.md`). There is no school server, no class code and no
teacher app: a teacher's custom work is a **course**, a plug-in file a student adds (`docs/courses.md`).
**Read `docs/overview.md` first.** Work at the repository root. Older and experimental work (the cloud hosting, the first
laptop app, the offline apps, WastePath, the bin monitor) is on the `drafts` branch; the version 2 school server is in the git history.

## Non-negotiable rules
1. **Keep student data to the minimum.** Only first name(s) + class are ever asked. They, and the student's work, stay on
   that Pi (the browser's storage) and in the save files the student chooses to make. The Go program never sees or keeps
   them. Nothing else about students, ever, and nothing goes to the internet. The Reset menu must really delete it all.
2. **No AI** features, model calls, telemetry, analytics, cookies, accounts, CDN scripts/fonts. Vendor third-party code with its licence.
   (The micro:bit course links to MakeCode; that is a link a student opens, not something the program calls.)
3. **Strict CSP:** there are no inline styles (`style=""`) and no inline scripts anywhere. Use CSS files, and
   CSSOM (`el.style.x = ...`) for dynamic values. Plain ES modules, **no build step**.
4. **Secrets never go in git.** The Pi makes its own (in its data folder). `private/` and `dist/` are git-ignored.
5. Student-facing text: plain English, short sentences, ~Year 7 reading level, **Australian spelling**, encouraging ("clues", not "failures").
6. Content is data (JSON/TOML) editable without code. Every lesson step / project step / course task needs a `demo` that passes its own checks.
   The courses are written in TOML in `content/courses-src/` and built into `content/courses/` by `tools/build_courses.py`; don't hand-edit the JSON.
7. Never break the save-file formats (`.circuit`, `.pipath`) or the course-file format (`"format": "circuitpathways-course"`, `"version": 1`):
   version and migrate. A student's "class" is kept in the profile's `school` field so older save files still open.
8. Keep the look: **Windows Vista (Aero)** for the start screen, ArduinoPath and PiPath, from `site/shared/vista.css`
   (BNTS teal `#19C1CA`/`#04BBC1`, purple `#704988`, light purple `#CFC2E0`).
9. Pi app runs students' code: never as root, keep limits, keep the relay whitelist (`internal/pirelay/command.go`) and the Pi app's own checks in step.
10. FidgetCAD is out of scope.

## Commands (run at the repository root)
```
go run ./cmd/circuitpathways -dev                 # the program a Pi runs, on http://localhost:8080, no compilers
gofmt -l . ; go vet ./... ; go test -race ./...
python3 tools/build_courses.py --check              # run without --check to regenerate after editing content/courses-src/
python3 tools/build_pipath_data.py --check          # run without --check to regenerate after editing content/pipath/
node tools/make_compile_fixtures.mjs --check        # run without --check after changing site/arduinopath/js/webpage.js
node tools/make_oled_font.mjs --check               # run without --check after changing site/arduinopath/js/sim/libraries/font5x7.js
CIRCUITPATHWAYS_TOOLS=DIR bash tools/build_showcase_hex.sh   # after changing firmware/smartbin_showcase/*.ino (commit the .hex too)
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover raspberry-pi
npm ci && npm test
bash tests/pi-server/smoke.sh                       # the installer and the program, for real (in a folder)
bash tests/pi-server/deb.sh                         # the .deb: installs, upgrades, removes, purges THIS machine's copy (test machine or CI only)
bash tools/build-deb.sh                             # dist/circuitpathways_VERSION_arm64.deb (needs dpkg-deb)
bash tools/build-windows.sh                         # dist/windows/: the Smart Bin showcase EXE for Windows (docs/windows.md)
CHROMIUM_PATH=/opt/pw-browsers/chromium npx playwright test   # starts a dev program (8543)
node tools/preflight.mjs http://localhost:8080 --no-compile    # is a running Pi ready?
```
All must pass before you commit. CI is `.github/workflows/ci.yml`.

## Working agreements
- Branches: **`main`** is the current work (the top-level `README.md` maps the repositories and branches). Work on a branch
  off `main` (a session's `claude/...` branch is fine) and bring `main` up to date when the tests pass. Older work is on
  the `drafts` branch; don't add it back to `main`. Pull before you start; commit small, pushed often, so two agents
  don't collide. Say which files you are touching if you coordinate through the user.
- Don't force-push, rewrite history, or open a PR unless asked.
- Don't run `pkill -f` (it can kill your own shell); use `kill <pid>` or `fuser -k PORT/tcp`.
- Generated files: `site/pipath/data/*.json`, `site/pipath/py/manifest.json` (from `tools/build_pipath_data.py`) and
  `content/courses/*.json` (from `tools/build_courses.py`). Don't hand-edit.
- Settings for a Pi are in `/etc/default/circuitpathways` (read by `tools/install.sh`, which the `.deb` also runs with `CP_PACKAGED=yes`).
  A classroom system (BNTS Pi) relies on: that file, `/var/lib/circuitpathways/system-courses/` (root-owned, live reload),
  `~/.config/circuitpathways/student.json` (via the launcher, in the URL fragment: the Go program must never see it),
  `circuitpathways tools install|status`, `version` and `doctor`. Don't change their names or exit codes without saying so (`docs/bnts-pi.md`).
- The Smart Bin showcase (`CP_EDITION=smartbin`, `docs/smartbin.md`) is a guided tour for teachers with a real bin: `site/smartbin/`,
  `site/js/smartbin/`, the Arduino program in `firmware/smartbin_showcase/` (keep its serial lines and `internal/showcase` in step) and the Go link in
  `internal/showcase`. `site/smartbin/bin-parts.svg` and `bin-build.css` are generated by `tools/step_to_svg.py`: don't hand-edit. It keeps nothing about anyone.
  On Windows it is an EXE (`circuitpathways desktop`, `cmd/circuitpathways/desktop*.go`, `internal/showcase/serial_windows.go`, `docs/windows.md`).
- The Light Monitor showcase (`CP_EDITION=pilight`, `docs/pilight.md`) is the same idea with the Pi itself as the device (a Grove light sensor and OLED
  on its Base Hat; no Arduino): `site/pilight/` (its words are in `copy.json`), `site/js/pilight/`, `internal/pilight` (the I2C link and a pretend kit for
  `-dev`) and `site/pipath/py/luma/` (a simulated luma.oled). The screen is drawn by Go (`internal/pilight/screen.go`, `frame.go`) *and* by the page
  (`site/js/pilight/oled.js`): keep them in step (`tests/fixtures/pilight-cases.json`; `PILIGHT_WRITE_GOLDEN=1 go test ./internal/pilight/`).
  `internal/pilight/font5x7.go` is generated by `tools/make_oled_font.mjs`: don't hand-edit. Never run what a visitor types. It keeps nothing about anyone.
- Circuit Pathways for Arduino (`CP_EDITION=arduino`, `circuitpathways arduino-app`, `docs/arduino-app.md`) is the start screen with only
  the Arduino boards and ArduinoPath, as a no-sudo app for a Pi or any 64-bit Linux computer (`tools/build-arduino-app.sh` makes
  `dist/Install-Circuit-Pathways-Arduino.sh`). Its wording comes from `here`/`arduinoOnly` in `site/shared/edition.js` ("this computer").
- Releasing: bumping `VERSION` on `main` publishes a GitHub release (tarball, both `.deb`s). Don't bump it unless asked.
- A course's tasks are served to the apps as if they were their own: a project at `/arduinopath/data/projects/<course>-<task>.json`
  and a lesson at `/pipath/data/lessons/<course_with_underscores>_<task>.json`. They are not in the Getting started list.
- In shell commands, never nest a heredoc ending in `EOF` inside another `EOF` heredoc: write the file with a tool instead.
- `test-results/`, `node_modules/`, `__pycache__`, `dist/` are not committed.
- Be honest in docs: say what is untested (real boards, a real Pi 5, the installer under systemd, CI-only jobs).
