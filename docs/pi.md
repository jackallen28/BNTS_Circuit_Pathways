# Circuit Pathways on a Raspberry Pi 5

Circuit Pathways runs **on the student's own Raspberry Pi**. There is no school server, no class codes and no teacher
portal. The Pi is the student's computer: they type their name and class once, pick their microcontroller, and choose
**Free play**, **Getting started projects** or **Add course**. Everything they do is saved on that Pi.

```
        a student's Raspberry Pi 5  (the same program on every Pi, nothing shared)
  ┌─────────────────────────────────────────────────────────────────────────────────────────┐
  │  Chromium  ──http://localhost:8080──▶  Circuit Pathways (a Go program, runs at boot)      │
  │  the start screen, PiPath, ArduinoPath   serves the site, keeps added course files,       │
  │                                          compiles Arduino/ESP code (arduino-cli),         │
  │                                          relays the pins to PiPath                         │
  │  Pi Link (Python, as a service) ◀──────▶ runs the student's Python on this Pi's GPIO pins │
  │  USB: Arduino, ESP and micro:bit boards (Web Serial)      CSI/USB: camera                 │
  └─────────────────────────────────────────────────────────────────────────────────────────┘
        nothing here goes to the internet (apart from MakeCode, which the micro:bit course uses)
```

## What you need

- A **Raspberry Pi 5** (a 4 or a 400 also works; 4 GB or more is comfortable), a good microSD card or SSD, the official
  power supply, a screen, a keyboard and a mouse.
- **64-bit Raspberry Pi OS with the desktop** (Bookworm or newer), set up, with a user and a network connection.
- **The internet while you install**, once: Python's GPIO libraries and the board tools for uploading to Arduino and ESP
  boards (about 1.5 GB). After that, everything works with no network.
- The download: `circuitpathways-pi-VERSION.tar.gz` (from the repository's **Releases**, or `bash tools/build-pi.sh`
  on any computer with Go 1.24; it lands in `dist/`).

## Install (about 30 minutes, mostly downloading)

Copy the download to the Pi (a USB stick is fine). In a Terminal on the Pi:

```bash
tar xzf circuitpathways-pi-*.tar.gz
```

```bash
cd circuitpathways-pi && sudo bash install.sh
```

It installs the program as a service that starts at boot (it listens on this Pi only: `127.0.0.1:8080`), makes this
Pi's own Pi Link key, installs the **board tools**, installs **Pi Link** (so PiPath runs students' Python on the pins:
`gpiozero` with `lgpio`, which a Pi 5 needs), adds a **Circuit Pathways** icon to the desktop and the Pi menu, makes it
open when a student logs in, and lets the Pi's user talk to USB boards (the `dialout` group).

**Log out and in again once** (or restart) so the USB permission applies. Then Circuit Pathways opens by itself. If a Pi
isn't on the internet, add `CP_TOOLS=no`: `sudo CP_TOOLS=no bash install.sh`. PiPath and the simulators work; only
"Upload to my board" in ArduinoPath needs the tools, which you can add later:

```bash
sudo /usr/local/lib/circuitpathways/circuitpathways -setup -warm -tools /opt/circuitpathways
```

then `sudo systemctl restart circuitpathways`.

Options (after `sudo`): `CP_TOOLS=no`, `CP_AUTOSTART=no` (don't open at login), `CP_RUN=no` (PiPath can switch pins, but can't
run students' Python), `CP_NAME="Pi 7"`. To remove it all: `sudo bash install.sh uninstall`.

## What a student sees

1. **Welcome**: first name (up to four if they share a Pi) and class, e.g. `9B`. Nothing else is ever asked.
2. **Which microcontroller?** Raspberry Pi 5, Arduino Uno / Nano / Mega, ESP32, ESP32-C3, NodeMCU, Wemos D1 mini or
   micro:bit. (They can change it later from **Menu**.)
3. **Home**: **Free play**, **Getting started projects** (the starter programs that used to be the project list),
   **Add course**, and **My courses**.
   - Raspberry Pi → PiPath (Python). Arduino and ESP boards → ArduinoPath (blocks or C++, the Wiring Wizard and
     simulator, and Upload). micro:bit → a course guide, with MakeCode for the code (needs the internet).
4. **Add course** shows only the courses for the microcontroller they picked. They add **one**, and it appears under
   *My courses*. Courses are **plug-ins**: a single `.json` file. A teacher gives one to students on a USB stick
   ("Add a course file..."): see [courses.md](courses.md).
5. **Menu > Reset** (or the start screen): *Save my work to a file* (a zip they can keep on a USB stick), *Start my
   work again* (keeps who they are), *Remove my courses*, and *Next student* (wipes the name, class, microcontroller,
   work and added courses). Each needs a typed word, so nothing is lost by accident.

The five courses that come with it are the BNTS Smart Bin days: **micro:bit** (beginner), **Arduino Workshop**
(moderate), **ESP WiFi scaffolded** (moderate), **ESP WiFi student inquiry** (advanced) and **Raspberry Pi and machine
learning** (advanced).

## Where things are kept (and what a reset deletes)

| What | Where | Reset |
|---|---|---|
| Name, class, microcontroller, the list of courses | Chromium's storage on this Pi (`localStorage`) | *Next student* |
| Code, progress and settings (ArduinoPath and PiPath) | Chromium's storage on this Pi (IndexedDB) | *Start my work again*, *Next student* |
| Course files students added | `/var/lib/circuitpathways/courses/` | *Remove my courses*, *Next student* |
| Pi Link's key and this Pi's ID | `/var/lib/circuitpathways/` (private) | never (it is the Pi's identity) |

The program keeps **no** student name, class or work: it never sees them. Nothing is sent anywhere; there are no
accounts, cookies, analytics or AI. A student's work is only as safe as the Pi's SD card, so students can **save their
work to a file** from *Menu* before a Pi is re-imaged.

## Looking after a Pi

```bash
sudo systemctl status circuitpathways          # is it running?
journalctl -u circuitpathways -n 40            # its log (no names, no code: method, path, status, time)
pilink status                                  # Pi Link: is the app that drives the pins running?
pilink run off                                 # stop this Pi running students' Python (pins can still be switched)
node tools/preflight.mjs http://localhost:8080 # is it ready? (needs Node 18+: sudo apt install nodejs)
```

**Updating:** unpack the new download and run `sudo bash install.sh` again. Students' work and courses are kept.

**Troubleshooting**
- *Chromium shows an error page right after boot:* the service takes a few seconds; the desktop icon waits for it. Press reload.
- *"Upload to my board" can't see a board:* use a USB cable that carries data (some only charge), and make sure you logged out and in
  after installing. The Pi user must be in the `dialout` group: `groups`.
- *PiPath says it isn't linked to the Pi:* `pilink status` and `pilink log`. On a Pi 5 PiPath needs `python3-lgpio`; the installer adds it.
- *Python's input() doesn't work / "isolation" error:* PiPath needs the page cross-origin isolated, which the program sets. Check
  `node tools/preflight.mjs`; something between Chromium and the program (a proxy) may be removing the headers.
- *micro:bit course:* MakeCode (makecode.microbit.org) needs the internet. Nothing else does.

## Not yet tried on real hardware

Be honest with yourself on test day (see [test-day.md](test-day.md)): the automated tests use pretend boards and a pretend
Pi. These have **not** been run on a real Raspberry Pi 5: the installer under systemd, the board tools (arm64) install and a
real compile, Chromium's app window on Pi OS (Wayland), uploads over USB, the servo and camera lessons on real pins and a
real Pi camera, and the MakeCode download to a micro:bit.
