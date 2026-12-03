# Smart Bin (beta): the locked-down Circuit Pathways

A Pi that runs this is for a **programs launch**: a visitor (or a teacher trying it out) sits down and sees what a student sees, with
nothing extra. It is the same program as Circuit Pathways with `CP_EDITION=smartbin`. It has **no name, class, courses or menus**.
It asks two things (the microcontroller, and how coding feels), then shows the LED project and the smart bin projects for that board.

## Putting it on a Pi

```bash
curl -fsSL https://raw.githubusercontent.com/jackallen28/BNTS_Circuit_Pathways/main/tools/update.sh | sudo CP_EDITION=smartbin CP_FAMILIES=avr,esp32 bash
```

(`CP_FAMILIES=avr,esp32` installs only the board tools the beta needs.) Later, to update from the command line: `sudo circuitpathways update`
(`--check` only looks). Or with a download unpacked on the Pi:

```bash
sudo CP_EDITION=smartbin bash install.sh
```

or, with the package, write the setting first and install as usual (`docs/pi.md`, "Install with apt"):

```bash
echo CP_EDITION=smartbin | sudo tee -a /etc/default/circuitpathways
sudo apt-get install -y ./circuitpathways_VERSION_arm64.deb
```

The shortcut is called **Smart Bin (beta)**. It is an **icon on the desktop** (and in the Pi menu), beside the Pi's other apps, and it **does not
open by itself**: the visitor double-clicks it (`CP_AUTOSTART=yes` would open it at login). It opens **full screen** (Chromium `--kiosk`: no address bar,
tabs or window buttons). To get out of full screen on a keyboard: **Alt+F4**. The icon is put on the desktop of every account that exists when it is
installed (and of accounts made later), so install it after the Pi's user is set up. To go back to the
ordinary Circuit Pathways, set `CP_EDITION=` (empty) in `/etc/default/circuitpathways`, run the installer again and
`sudo systemctl restart circuitpathways`. `circuitpathways doctor` checks the beta (three courses, not five).

## What a visitor sees

1. **An animated welcome** (a bin that opens for a hand, in the BNTS colours): *Try Circuit Pathways*. **Let's go**.
2. **Which microcontroller?** **Arduino** (an Uno with a Grove Base Shield), **ESP** (an ESP32 with a Grove adapter) or **Raspberry Pi** (this Pi,
   with the Grove Base Hat). micro:bit isn't offered.
3. **How does coding feel right now?** *I'm new to coding / I've tried a bit / I like to code.* This is the **only** thing a student sets about
   difficulty. It decides where the help starts (beginner, moderate or advanced); nothing else is asked and nothing is stored about the person.
4. **The projects.** *Free play*, then the projects in order, **all open** (nothing is locked), with the **LED first** under *Getting started*.
   **Reset** is always in the top right of the start screen, and a small **Smart Bin home / Reset** bar sits on every screen inside the apps.
   **Reset** asks first, then deletes everything the visitor made on this Pi (both apps' work and what they picked) and goes back to the welcome.

| Microcontroller | Projects |
|---|---|
| Arduino | Blink an LED, Button opens the lid, Sensor opens the lid, Sensor senses fill |
| ESP | the same four, then **Phone opens the lid** (the board makes its own WiFi) |
| Raspberry Pi | the same four in Python, then **Camera opens the lid** (the bin learns what a box looks like) |

## How the teaching is built

Each project goes through **four stages of help**, shown to the student as small labels: **Watch it work** (a finished program to run and read, with
the idea explained in plain words), **Fill the gaps** (the same program with blanks), **Build with hints** (a plan in comments; the student writes the
lines, and chooses the pins), **On your own** (a goal; the student writes it all). That is a gradual release of responsibility, inside every project,
and the projects themselves also get harder (button, then sensor, then fill level, then phone or camera). The wording stays short and in plain English;
the theory isn't named on screen.

**Nobody is asked about difficulty, and the program adapts quietly.** The Coach's usual pop-ups ("You're flying! Try a harder level?",
"Want a bit more help?") are replaced: a student who looks stuck has the hints opened for them, and a student who finds steps easy (or hard) has the
help level moved up (or down) for the next steps, with no question and no message. The help-level pickers and the Coach setting are removed from
PiPath and ArduinoPath's screens in this edition. (The rules for *when* are the ordinary Circuit Pathways Coach's, in `site/arduinopath/js/learning.js` and PiPath's `adapt_*`.)

**Choosing pins.** From the third stage the student picks the pin from the **port** the Grove part is in: the number in the port's name is the pin
(`D4` is pin 4; `G25` on the ESP adapter is pin 25; on the Pi's Base Hat `D5` is GPIO 5). Each project's hints give the answer for the kit's ports if they
get stuck, so a student can always finish.

## The ports the courses use

| Part | Arduino (Base Shield) | ESP32 (adapter) | Raspberry Pi (Base Hat) |
|---|---|---|---|
| Grove LED | D4 | G25 | D5 (GPIO 5) |
| Grove Button | D2 | G4 | D16 (GPIO 16) |
| Grove Servo (lid) | D5 | G13 | the PWM port (GPIO 12) |
| Grove Ultrasonic Ranger | D7 | G27 | D18 (GPIO 18) |
| Pi camera | | | attachment F |

**Check these against the real kits.** The Arduino and Pi ports come from the existing Grove projects in this repository. The ESP ones are new:
`esp32-grove` in `site/shared/grove/grove.json` is **an assumed adapter** (ports G4, G13, G14, G16, G25, G26, G27, G32, G34), and every ESP32 board and
adapter wires its ports differently. Change the port-to-pin numbers there and in
`content/courses-src/smartbin-esp.toml` (the starter code and the hints) to match what you have.

**ESP and the ranger (hardware safety):** the Grove Ultrasonic Ranger runs on 5V and its signal can be 5V, but an ESP32 pin is 3.3V and is damaged by
5V. The course only says to ask the facilitator for a 3.3V-safe port. **Confirm the adapter shifts the level (or add a level shifter) before students
plug the ranger into an ESP board.**

## Where things are

- The three courses are `content/courses-src/smartbin-{arduino,esp,pi}.toml`, built into `content/courses/` like the others
  (`python3 tools/build_courses.py`). They say `edition = "smartbin"`, so only the beta lists them and Circuit Pathways doesn't.
  The TOML was first written by a script (it is long and repetitive): edit the TOML by hand from here.
- The start screen is `site/smartbin/` and `site/js/smartbin/`. The Go program redirects `/` to `/smartbin/` when it runs with
  `-edition smartbin` (or `CP_EDITION=smartbin`); `/api/info` says `"smartbin": true`.
- Tests: `tests/e2e/smartbin.spec.js` (the screens, the ladder, Reset), `tests/js/courses.test.js` and `tests/js/pipath/courses.test.js`
  (every step's model answer runs in the simulator and in real Pyodide), `internal/server` and `internal/courses` (the edition filter),
  and step 3c of `tests/pi-server/smoke.sh` (the installer, the kiosk launcher).

## Not tried

Not tried on a real Raspberry Pi 5: the full-screen launch under Raspberry Pi OS (Wayland), the animated welcome's smoothness on a Pi, the real Grove
Base Hat, a real ESP32 and adapter, the real servo, ranger and camera with these programs, or the quiet adapting over a whole session (the rules are
the ordinary Coach's; the Smart Bin beta only turns the questions into actions). The simulator has run every step's model answer, but a person hasn't
yet read every word as a student would: please do, with a visitor.
