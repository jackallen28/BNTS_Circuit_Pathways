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
sudo circuitpathways tools install
```

(it restarts the service for you).

Options (after `sudo`, or one per line in `/etc/default/circuitpathways`): `CP_TOOLS=no`, `CP_FAMILIES=avr,esp32` (which boards' tools),
`CP_AUTOSTART=no` (don't open at login), `CP_RUN=no` (PiPath can switch pins, but can't run students' Python), `CP_NAME="Pi 7"`,
`CP_SHARED=yes` (many students share this Pi), `CP_DIALOUT=no`. To remove it all: `sudo bash install.sh uninstall`.

## Install with apt (a classroom of Pis)

Every release also has `circuitpathways_VERSION_arm64.deb` (and `_amd64.deb` for a PC). It does everything `install.sh` does,
with no questions:

```bash
sudo apt-get install -y ./circuitpathways_VERSION_arm64.deb
```

- **Settings** are read from `/etc/default/circuitpathways` (one `NAME=value` per line: `CP_TOOLS`, `CP_FAMILIES`, `CP_AUTOSTART`, `CP_RUN`,
  `CP_NAME`, `CP_SHARED`, `CP_DIALOUT`). Write it **before** installing and it is used; otherwise the package makes it with defaults
  (tools on, shared on, dialout off) and never overwrites it afterwards. An upgrade re-reads it.
- **It makes:** the `circuitpathways` system user and service, this Pi's key and ID, Pi Link (`pilink`, the `cprun` user, its
  service), the launcher `/usr/local/bin/circuitpathways`, the menu and desktop shortcut and icon, the start-up entry for **every**
  account (`/etc/xdg/autostart/circuitpathways.desktop`), and (with `CP_TOOLS=yes`) the board tools. **`Depends:`** `python3`,
  `python3-gpiozero`, `python3-lgpio`, `curl`, `bash`, `passwd`; **`Recommends:`** `chromium | chromium-browser`. It never runs `apt` or `pip`
  itself (apt is already running), so Grove's `grove.py` is not installed by the package.
- **An upgrade** keeps `/var/lib/circuitpathways` (this Pi's ID, system courses, added courses) and the settings. `apt remove` takes the
  program, service and Pi Link away and keeps the data and settings; `apt purge` deletes those too.
- **Where the files go:** the program is `/usr/lib/circuitpathways/circuitpathways`. The command `circuitpathways` is the launcher (it opens
  the app); any other word goes to the program, so `circuitpathways course check FILE`, `circuitpathways doctor`, `circuitpathways tools ...`
  and `circuitpathways version` work.
- **Many students on one Pi** (each with their own Linux login): the service is one system-wide service on `127.0.0.1:8080`; each login has its
  own Chromium, so their work is already apart. Start-up and the shortcut are for every account. The package does **not** add anyone to
  `dialout` (set `CP_DIALOUT=yes` to add the existing home-folder users, as `install.sh` does); a classroom system that makes each account adds
  that group itself.
- **A student the Pi already knows:** if `~/.config/circuitpathways/student.json` exists, the launcher passes it on and the start screen skips
  "Who's using this Pi?" and goes straight to **Which microcontroller?**:

  ```json
  {"first": "Mia", "school": "Eltham High", "class": ""}
  ```

  `first` is needed. The label shown is `class` if there is one, else `school` (so a school can stand in for a class). The launcher puts it in the
  address **after the `#`** (`/?pi=...#who=<base64url JSON>`), which a browser never sends, so the program on the Pi does not receive it; the
  page reads it, keeps it in that student's browser like a typed name, and takes it out of the address bar. A file that isn't valid is ignored
  (the student is asked as usual). The same student coming back keeps their courses; a different `first` starts clean.

### Board tools, by family

```bash
sudo circuitpathways tools install -families avr,esp8266     # adds to what is there (safe to run again); restarts the service
circuitpathways tools status -json                           # what is installed, and where (/opt/circuitpathways/installed.json)
```

Families: `avr` (Arduino Uno, Nano, Mega), `esp8266` (NodeMCU, Wemos D1 mini), `esp32` (ESP32, ESP32-C3; about 1 GB). Exit `0` on success, `1`
on failure (for example no internet). A board whose family isn't installed says so in ArduinoPath ("The tools for this kind of board aren't
installed on this Pi") and the simulator still works. `/api/info` lists `compile_families`.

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
circuitpathways version                        # which version is installed (also: dpkg-query -W -f='${Version}' circuitpathways)
circuitpathways doctor                         # one-command health check, no Node needed: exit 0 healthy, 1 something to look at (-json for scripts)
pilink status                                  # Pi Link: is the app that drives the pins running?
pilink run off                                 # stop this Pi running students' Python (pins can still be switched)
node tools/preflight.mjs http://localhost:8080 # is it ready? (needs Node 18+: sudo apt install nodejs)
```

**Updating, from GitHub, one command:**

```bash
sudo circuitpathways update            # install the newest release (--check only looks; add a version to pick one)
```

It downloads the newest release from GitHub (the `.deb` if the Pi was installed with apt, else the download bundle), checks its SHA-256 against the
release's `SHA256SUMS`, and runs the installer. Students' work, courses, the Pi's ID and `/etc/default/circuitpathways` are kept. A fresh Pi can install
the same way with no download first:

```bash
curl -fsSL https://raw.githubusercontent.com/jackallen28/BNTS_Circuit_Pathways/main/tools/update.sh | sudo bash
```

(Settings go before `bash`: `... | sudo CP_EDITION=smartbin CP_FAMILIES=avr,esp32 bash`.) The Pi must be on the internet while it updates. Or, as before: unpack a
download and run `sudo bash install.sh` again.

**Troubleshooting**
- *Chromium shows an error page right after boot:* the service takes a few seconds; the desktop icon waits for it. Press reload.
- *"Upload to my board" can't see a board:* use a USB cable that carries data (some only charge), and make sure you logged out and in
  after installing. The Pi user must be in the `dialout` group: `groups`.
- *PiPath says it isn't linked to the Pi:* `pilink status` and `pilink log`. On a Pi 5 PiPath needs `python3-lgpio`; the installer adds it.
- *Python's input() doesn't work / "isolation" error:* PiPath needs the page cross-origin isolated, which the program sets. Check
  `node tools/preflight.mjs`; something between Chromium and the program (a proxy) may be removing the headers.
- *micro:bit course:* MakeCode needs the internet. Nothing else does. Opening it loads `makecode.microbit.org` and `cdn.makecode.com`;
  it also calls out to `dc.services.visualstudio.com` (Microsoft's telemetry), `w.usabilla.com` (a feedback form) and `www.youtube.com`
  (video), which a school can leave blocked. Adding an extension (the course adds *sonar*) fetches it from GitHub, so a school that turns the internet
  off for students needs to allow `github.com` too; **that was not checked** (we only loaded MakeCode's first page). Circuit Pathways itself only
  listens on `127.0.0.1:8080`; Pi Link only *connects* to it (there is no other port).

## Not yet tried on real hardware

Be honest with yourself on test day (see [test-day.md](test-day.md)): the automated tests use pretend boards and a pretend
Pi. These have **not** been run on a real Raspberry Pi 5: the installer under systemd, the board tools (arm64) install and a
real compile, Chromium's app window on Pi OS (Wayland), uploads over USB, the servo and camera lessons on real pins and a
real Pi camera, and the MakeCode download to a micro:bit.
