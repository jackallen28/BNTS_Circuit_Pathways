# The Smart Bin showcase

A Raspberry Pi with a real smart bin plugged into it, for showing **teachers** what students do: they build the bin, then code it with
Circuit Pathways. It is the same program as Circuit Pathways with `CP_EDITION=smartbin`. It keeps nothing about anyone: there are
no names, no saves and no accounts. It also runs as an EXE on a Windows 10 or 11 laptop: see [`windows.md`](windows.md).

The bin is **Arduino only** for the showcase: an Arduino Uno with a Grove Base Shield, an **ultrasonic sensor** (it opens the lid for a
hand), a **push button**, an **LED** and the **lid servo**.

## What a visitor sees

1. **The screensaver.** *Robotics and Automation: Smart Devices*, *Ultrasonic Smart Bin Project*, and a line inviting the visitor to test the
   model bin or press **Begin**. The bin, drawn from its CAD model, builds itself every few seconds. The real bin runs its **demo**: a hand over
   the sensor opens the lid, which closes 3 seconds after the hand goes, and the button opens or closes it (the LED is on while the lid is
   open). The screen says *The lid is open.* when it is.
2. **Build.** The bin's parts fly together in the order students assemble them: the base (dark purple), the back, left, right and front
   frames (light blue), the cardboard panels in their openings (light purple), then the lid (dark purple), which comes pre-assembled with its
   flap (dark blue) and servo. Then the servo opens the flap and shuts it. The sensors and the sensor attachment aren't in this animation. Beside it, **systems thinking**: an *open loop* (button, Arduino, servo in a line; nothing checks the
   result) and a *closed loop*, drawn as a cycle (ultrasonic sensor, Arduino, servo, with the feedback arrow back to the sensor: it keeps
   measuring, so the program closes the lid when the hand moves away). On the closed loop, a dashed purple box shows an **add-on**: a second
   ultrasonic sensor under the lid, feeding the Arduino, that tells when the bin is full.
3. **Circuit Pathways.** Three levels of support, courses for your class, and the other boards the bin can use. **Explore Circuit Pathways**.
4. **Button and LED**, in a much simpler copy of the ArduinoPath window. A guide (Vista balloon tips) points at the instructions, the hints, the
   code and the simulator. Then the **same project at three levels**, by itself, about 2½ seconds each: **Advanced** (the goal and an empty
   program), **Moderate** (the plan as comments) and **Beginner** (the program written, with gaps). On Beginner the gaps are **colour-coded**
   (gap 1 blue, gap 2 purple) and filled **one at a time**: the side panel has a card in the same colour saying what goes in it (**2** for the
   button in D2, **4** for the LED in D4). Then **Check my code** ticks the checklist, the **simulator** shows the LED turn on while
   **Press button** is held, **Upload to the bin** sends it, and the visitor presses the **real button** to light the **real LED**.
5. **Smart bin program.** The same window with the bin's program. The visitor watches the three levels, then the three gaps one at a time
   (blue: the sensor's port, purple: the servo's port, orange: how close counts as a hand), each explained before its answer appears. In the
   simulator, **Sense hand** makes the sensor glow, the distance drop and the lid open, then close 3 seconds later. Then **Upload to the bin**,
   and a real hand opens the real lid; the screen shows the distance and the lid as the bin reports them.
6. **Next steps:** micro:bit (MakeCode blocks), Arduino (what they just saw), ESP32 (control from a phone) and Raspberry Pi (a bin with a
   camera). **Finish**.

The **simulator is only a view** of what the program will do: the Arduino Uno, the servo, the LED, the push button and the ultrasonic sensor are
the generic **Fritzing** parts ArduinoPath already uses (CC BY-SA 3.0, `content/arduinopath/parts/LICENSE-fritzing.md`), each sitting on a plain
Grove-blue board to stand for its Grove module. (Fritzing has no Grove LED, servo or ultrasonic ranger; swap in real Grove art if it turns up.)

**All the words are in `site/smartbin/copy.json`**, by screen, each with an id and where it shows. Edit the text there and reload; no code
changes. `tests/js/showcase-copy.test.js` checks every id the screens use is there. The comments inside the two example programs are part of the
programs, in `site/js/smartbin/console.js`.

**Finish** (it is also on the top bar of every screen) goes back to the screensaver and puts the bin back on its demo. So does
3 minutes with nobody touching the screen or the bin.

**"Upload" doesn't compile anything.** The showcase program is on the bin's Arduino all the time. *Upload to the bin* tells it, over the USB cable,
which test to run (the button and LED, or the bin), so there's no waiting. The Go program on the Pi keeps the Arduino's port open and passes
what the bin says to the page, so the browser never asks about serial ports.

## Putting it on a Pi

```bash
curl -fsSL https://raw.githubusercontent.com/jackallen28/BNTS_Circuit_Pathways/main/tools/update.sh | sudo CP_EDITION=smartbin CP_FAMILIES=avr bash
```

(`CP_FAMILIES=avr` installs only the Arduino tools.) If the bin's Arduino is **plugged in** when it installs, the installer puts the
showcase program on it. If not, plug it in and run:

```bash
sudo circuitpathways showcase flash
```

(`-port /dev/ttyACM0` if it finds the wrong port; `-board mega` for a Mega. It stops the showcase for the minute the upload takes.)
To update later: `sudo circuitpathways update`, and `sudo circuitpathways showcase flash` again if the release notes say the showcase
program changed. Also:

- `circuitpathways showcase status`: is the bin connected, and running the showcase program?
- `circuitpathways doctor`: checks the showcase too, including the bin.
- `circuitpathways showcase firmware`: prints the program, to open in the Arduino IDE instead.

The shortcut is called **Smart Bin showcase**. It is an **icon on the desktop** (and in the Pi menu), beside the Pi's other apps, and it
**does not open by itself** (`CP_AUTOSTART=yes` would open it at login). It opens **full screen** (Chromium `--kiosk`). To get out of full
screen on a keyboard: **Alt+F4**. The icon is put on the desktop of every account that exists when it is installed (and of accounts made later),
so install it after the Pi's user is set up. To go back to the ordinary Circuit Pathways, set `CP_EDITION=` (empty) in
`/etc/default/circuitpathways`, run the installer again and `sudo systemctl restart circuitpathways`.

With the package instead: write `CP_EDITION=smartbin` into `/etc/default/circuitpathways` first and install as usual (`docs/pi.md`).

## The bin's wiring

| Part | Port on the Grove Base Shield (Uno) |
|---|---|
| Grove Ultrasonic Ranger | D7 |
| Grove servo (the lid) | D5 |
| Grove button | D2 |
| Grove LED | D4 |

The lid is **open at 0°** and **closed at 90°**, and a hand is anything **closer than 15 cm**. Try these on the real bin: they are at the top
of `firmware/smartbin_showcase/smartbin_showcase.ino` (change them there, then `sudo circuitpathways showcase flash`). If you change a port,
change the numbers the screens show too (the programs in `site/js/smartbin/console.js`, the words in `site/smartbin/copy.json`).

## How the Pi and the bin talk

One line at a time over USB serial, at 115200 baud. The Pi sends `MODE DEMO`, `MODE LED`, `MODE BIN` or `PING`. The bin says
`READY SMARTBIN-SHOWCASE 1` when it starts, then `MODE ...`, `BUTTON DOWN|UP`, `LED ON|OFF`, `LID OPEN|CLOSED` and, in the bin test,
`DIST <cm>` twice a second. If the Pi says nothing for 10 minutes during a test, the bin goes back to its demo by itself.

The Go program finds the Arduino (`/dev/serial/by-id/*Arduino*`, then `/dev/ttyACM*`, `/dev/ttyUSB*`; or `-bin PORT` / `CP_BIN_PORT`), and
keeps trying if it is unplugged. If the board answers but isn't running the showcase program, the screen's chip says *Bin not connected*
and the problem says to run `showcase flash`. The tour still runs without the bin; the test step says the bin isn't connected and offers
**Carry on**.

The page's API (`internal/server/showcase.go`): `GET /api/showcase/status`, `POST /api/showcase/mode` (`{"mode":"led"}`), and
`GET /api/showcase/events` (server-sent events: every line the bin says, and the link's status).

## Where things are

- The screens: `site/smartbin/` and `site/js/smartbin/` (`main.js` routes, `screens.js` the story screens, `console.js` the two tours and
  the simulators, `ui.js` the frame, the guide and the code view, `link.js` the link to the bin, `copy.js` loads `copy.json`).
- The bin drawing: `site/smartbin/bin-parts.svg` and `bin-build.css` are **made** by `tools/step_to_svg.py` from
  `assets-src/Smart_Bin_v7_Assembly.step` (it needs `pip install cadquery-ocp`). Don't edit them by hand: change the script's colours, view or
  timing and run it again. The cardboard panels and the servo aren't in the CAD model: the script adds them (the panels sized to the walls'
  openings, the servo a 9 g micro servo in the lid's cradle with its shaft on the flap's hinge). The Build screen's list follows the drawing's
  timing (`data-arrive` on the SVG).
- The Arduino program: `firmware/smartbin_showcase/smartbin_showcase.ino` (built into the Go program; `showcase flash` compiles and uploads it).
- The link: `internal/showcase` (the serial port, the pretend bin) and `cmd/circuitpathways/showcase.go` (the commands).
- In `-dev` the showcase uses a **pretend bin** (`-bin fake`): a hand or a button press is `POST /api/showcase/pretend {"line": "DIST 8"}`.
- Tests: `tests/e2e/smartbin.spec.js` (the whole tour against the pretend bin), `tests/js/showcase-firmware.test.js` (the Arduino program in
  ArduinoPath's simulator), `internal/showcase` (the pretend bin, and a real serial link over a pseudo-terminal), `internal/server`
  (`TestShowcaseLink`), the compile job (`TestShowcaseFirmwareCompilesForReal`, the real compiler) and step 3c of `tests/pi-server/smoke.sh`
  (the installer and the shortcut).
- The three smart bin courses from the earlier beta (`content/courses-src/smartbin-{arduino,esp,pi}.toml`, `edition = "smartbin"`) are still
  built and still served in this edition, but the showcase doesn't link to them. Circuit Pathways doesn't list them.

## Not tried

Not tried with the **real bin**: the showcase program on a real Uno with the real sensor, servo, button and LED (it has run in the simulator,
compiles with the real compiler, and the serial link has been tested over a pseudo-terminal, not a USB cable); the servo's open and closed
angles; `showcase flash` on a real Pi; the Go program holding the port under systemd (the service gets the `dialout` group for it); and the
screens on a Pi 5's display (the build animation's smoothness, and a touch screen). Please run the whole tour on the real bin before a launch.
