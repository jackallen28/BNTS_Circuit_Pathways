# The Smart Bin showcase

A Raspberry Pi with a real smart bin plugged into it, for showing **teachers** what students do: they build the bin, then code it with
Circuit Pathways. It is the same program as Circuit Pathways with `CP_EDITION=smartbin`. It keeps nothing about anyone: there are
no names, no saves and no accounts. It also runs as an EXE on a Windows 10 or 11 laptop: see [`windows.md`](windows.md).

The bin is **Arduino only** for the showcase: an Arduino Uno with a Grove Base Shield, an **ultrasonic sensor** (it opens the lid for a
hand) and the **lid servo**, and a **Grove OLED screen** (0.96", I2C) on the shield, beside the bin, for the Hello world introduction.

## What a visitor sees

1. **The screensaver.** *Robotics and Automation: Smart Devices*, *Ultrasonic Smart Bin Project*, and a line inviting the visitor to test the
   model bin or press **Begin**. *Touch anywhere to begin* (*Click anywhere ...* with a mouse) bounces under Begin now and then, and a
   tap anywhere on the screen (except the laptop app's buttons) begins too. The bin, drawn from its CAD model, builds itself every few seconds. The real bin runs its **demo**: a hand over
   the sensor opens the lid, which closes 5 seconds after the hand goes (it moves smoothly: a brisk open, a gentle close). The bin does this
   on its own as soon as it has power, with no computer plugged in. The OLED screen says *Smart bin / Wave at the bin!*, and *Thank
   you!* while the lid is open. The page says so too while the lid is open.
After **Begin** it is **slides**: one click (or tap) anywhere moves on, and the visitor never types anything. One text box at the
bottom says what is happening, in a few plain sentences, and little flashing markers point at the parts it is about. Nothing moves on by
itself: the visitor reads at their own pace. When the words to read move somewhere new (from the screensaver to the text box, to a
panel on the right such as a clue or *Here's what happens*, or to the arrow to the OLED screen, then back to the text box), they bounce
three times to catch the eye (not with *reduce motion* turned on). On a touch screen the buttons are bigger, and the text box says *or
tap anywhere*. With no bin, *Here's what happens* plays on the simulator's drawing (the board, the OLED screen, the sensor and the servo)
as well as the values. A click while code is still typing itself finishes the typing (it doesn't skip the slide).

2. **Build** (3 slides). The bin builds itself, as students assemble it: the base (dark purple), then the two sides (light blue) slide
   in along their own faces, from in front of the bin back into place, then the front and back panels drop down, each with the cardboard in its openings (light purple), then the lid (dark purple)
   goes on top, ready-made with its flap (dark blue) and servo, and the servo opens the flap and shuts it. The sensors aren't in this
   animation. Then **systems thinking**, one click at a time: an *open loop* (button, Arduino, servo in a line; nothing checks the result),
   then a *closed loop*, drawn as a cycle (ultrasonic sensor, Arduino, servo, with the feedback arrow back to the sensor), with a dashed
   purple **add-on**: a second ultrasonic sensor under the lid, feeding the Arduino, that tells when the bin is full.
3. **Hello world** (10 slides), the common first skill, in a much simpler copy of the ArduinoPath window. First what Circuit Pathways is
   (numbered markers on the instructions, the code, the simulator and the help levels). Then **what students are given**: the help level
   steps by itself from **Advanced** (a blank canvas: the goal and an empty program) through **Moderate** (the plan as comments) to
   **Beginner**: a scaffold that writes on the OLED screen, with the library (`Adafruit_SSD1306`) and the set-up given and three
   colour-coded gaps. A **hint** opens; the text size (**2**) and **println** type themselves in; then the message, `"world!` with its closing
   quote forgotten. **Check my code** shows ArduinoPath's own clue (*Some text is missing its closing "*) with the line underlined; one `"`
   later the checklist ticks. The **simulator**'s screen writes *Hello / world!* a letter at a time (at size 2 a letter is 12 dots wide, so
   the message is on two lines of the 128-dot screen). Then the **Upload** button flashes; the next click sends it, and a little
   hand-drawn arrow in the text box points **down** under **Look at the screen!** while the real OLED writes Hello world! a letter
   at a time. (So the Arduino, with its OLED screen, should sit **just below** the display, with the bin next to it.)
4. **Smart bin** (8 slides): the authentic challenge, which the scaffolding grows into. The same window with the bin's program at the **moderate** level (the plan as numbered comments, and a
   function that measures distance). The student writes `Servo lid;` and `setup()` but skips comment 1; **Check my code** shows
   ArduinoPath's own clue (*Arduino doesn't know the type Servo*) and its hint points to the `#include` line; `#include <Servo.h>` types
   itself in. A hint about `readCm()` and `if`, then the **closed loop in code** (measure, decide, open, wait, close) and every check ticks.
   In the simulator a hand opens the lid; then **Upload**, and a real hand opens the real lid (the screen shows the distance and
   the lid as the bin reports them).
5. **Next steps:** micro:bit (MakeCode blocks), Arduino (what they just saw), ESP32 (control from a phone) and Raspberry Pi (a bin with a
   camera), and courses for a class. The last click finishes.

The clues are ArduinoPath's own words (`content/arduinopath/errors.json`; a test keeps them the same). The program that types itself is
written in `site/js/smartbin/console.js`.

The **simulator is only a view** of what the program will do: the Arduino Uno, the servo and the ultrasonic sensor are the generic
**Fritzing** parts ArduinoPath already uses (CC BY-SA 3.0, `content/arduinopath/parts/LICENSE-fritzing.md`), each sitting on a plain
Grove-blue board to stand for its Grove module; the OLED is a black screen with white words on one. (Fritzing has no Grove servo or
ultrasonic ranger; swap in real Grove art if it turns up.) The beginner's Hello world on the slides really works: a test runs it in
ArduinoPath's simulator, and checks the forgotten quote really gives that clue.

**All the words are in `site/smartbin/copy.json`**, by screen, each with an id and where it shows. Edit the text there and reload; no code
changes. `tests/js/showcase-copy.test.js` checks every id the screens use is there. The comments inside the two example programs are part of the
programs, in `site/js/smartbin/console.js`.

**Finish** (it is also on the top bar of every screen) goes back to the screensaver and puts the bin back on its demo. So does
3 minutes with nobody touching the screen or the bin.

**"Upload" doesn't compile anything.** The showcase program is on the bin's Arduino all the time. *Upload* tells it, over the USB cable,
which test to run (Hello world, or the bin), so there's no waiting. The Go program on the Pi keeps the Arduino's port open and passes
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
| Grove OLED screen 1.12" V2.0 (SH1107, 128×128, address 0x3C); or the 0.96" (SSD1306/SSD1315): set `SCREEN_112 = false` | any I2C port |
| The lid switch (a micro limit switch in the lid: its C and NO legs) | D2 to GND: the yellow and black wires of the D2 port. No resistor: the pin's own pull-up is on, so it reads LOW when pressed. Pressed means the lid is shut ("home"). |

**How the lid moves.** The switch in the lid is home. If the switch is pressed when the Arduino starts, the lid is shut and the servo is
left alone (`HOME CLOSED`); if not, the lid is closed slowly until it is. Opening turns the servo **up 90°** from where the switch was pressed.
Closing turns it back down 1° at a time and keeps going until the switch is pressed (`HOME <angle>`: it learns that angle for next time);
then the servo lets go after 0.3 s, so it doesn't buzz or strain. If it reaches 0° with no press, it stops and says `HOME FAILED`. A hand
while it is closing opens it again. If the servo is mounted the other way round, set `OPEN_DIRECTION = -1`. A hand is anything
**closer than 15 cm**. These are at the top
of `firmware/smartbin_showcase/smartbin_showcase.ino` (change them there, run `tools/build_showcase_hex.sh`, rebuild, then
`sudo circuitpathways showcase flash`; in the laptop app, edit the `.ino` beside the EXE and press *Put the program on*). The program needs the
Adafruit SSD1306 and GFX libraries (the board tools install them): they draw the picture, and for the 1.12" screen the program sends it to the SH1107 chip itself, in the middle 64 lines (the SSD1306 library's own commands show fuzz on it). If the words are back to front or upside down, set `SCREEN_FLIP = true`. It says `READY` before it starts the screen, and gives the screen's I2C wires a 25 ms time limit (`Wire.setWireTimeout`), so a
missing or loose screen can't stop it starting (it says `OLED MISSING` instead). On an Uno it uses 58% of the program memory and, with the screen's 1 KB
picture, about 1.7 KB of the 2 KB of RAM (it compiles with the real compiler; it hasn't run on a real Uno yet). If you change a port,
change the numbers the screens show too (the programs in `site/js/smartbin/console.js`, the words in `site/smartbin/copy.json`).

## How the Pi and the bin talk

One line at a time over USB serial, at 115200 baud. The Pi sends `MODE DEMO`, `MODE HELLO`, `MODE BIN` or `PING`. The bin says
`READY SMARTBIN-SHOWCASE 4` when it starts, then `MODE ...`, `LID OPEN|CLOSED`, `OLED <the words on its screen>` (`OLED Hello world!` when
the Hello test has finished writing), `OLED MISSING` if the screen doesn't answer, `SWITCH PRESSED|RELEASED`, `HOME CLOSED|<angle>|FAILED` and, in the bin test, `DIST <cm>` twice a second.
A bin with an older program (`SMARTBIN-SHOWCASE 1`: a button and an LED, no screen; `2`: no switch; `3`: no homing) is treated as needing the program: the laptop app
offers to put the new one on, and on a Pi the problem says to run `showcase flash`. If the Pi says nothing for 10 minutes during a test, the bin goes back to its demo by itself.

The Go program finds the Arduino (`/dev/serial/by-id/*Arduino*`, then `/dev/ttyACM*`, `/dev/ttyUSB*`; or `-bin PORT` / `CP_BIN_PORT`), and
keeps trying if it is unplugged. If the board answers but isn't running the showcase program, the screen's chip says *Bin not connected*
and the problem says to run `showcase flash`. The tour runs just the same without the bin: the top bar's chip says *Bin not connected*, Upload says *Uploaded! Here's what
it does.*, and the test panel plays what the real bin would do (the same steps and values). Nobody is asked to check the bin: the arrow
to the OLED screen, and the clue when the screen doesn't answer, only come with a real bin. The laptop app's first screen says nothing
about a missing bin either (*Connect the Arduino*, top right, is there for the teacher).

The page's API (`internal/server/showcase.go`): `GET /api/showcase/status`, `POST /api/showcase/mode` (`{"mode":"hello"}`), and
`GET /api/showcase/events` (server-sent events: every line the bin says, and the link's status).

## Where things are

- The screens: `site/smartbin/` and `site/js/smartbin/` (`main.js` routes, `screens.js` the story screens, `console.js` the two tours and
  the simulators, `ui.js` the frame, the guide and the code view, `link.js` the link to the bin, `copy.js` loads `copy.json`).
- The bin drawing: `site/smartbin/bin-parts.svg` and `bin-build.css` are **made** by `tools/step_to_svg.py` from
  `assets-src/Smart_Bin_v7_Assembly.step` (it needs `pip install cadquery-ocp`). Don't edit them by hand: change the script's colours, view or
  timing and run it again. The cardboard panels and the servo aren't in the CAD model: the script adds them (the panels sized to the walls'
  openings, the servo a 9 g micro servo in the lid's cradle with its shaft on the flap's hinge). The Build screen's list follows the drawing's
  timing (`data-arrive` on the SVG).
- A 3D model of the bin for other websites: `python3 tools/export_bin_model.py` writes `dist/smartbin-model/smart-bin.step` (mm) and
  `smart-bin.glb` (m), coloured like the showcase, every part named, with the flap in its own group on the hinge (`rotation.x = -angle`
  opens it). It uses the same CAD model and added parts as `step_to_svg.py`. Checked only in a Python render, not in a browser.
- The Arduino program: `firmware/smartbin_showcase/smartbin_showcase.ino`, and `smartbin_showcase.hex`, the same program built for the Uno
  (made by `CIRCUITPATHWAYS_TOOLS=DIR bash tools/build_showcase_hex.sh`; a Go test fails if the `.hex` is older than the `.ino`). Both are
  built into the Go program. `showcase flash` (and the laptop app's *Put the program on*) puts the `.hex` on an Uno itself, with no Arduino
  tools (`internal/showcase/upload.go`); a Mega's is compiled and uploaded with the board tools.
- The link: `internal/showcase` (the serial port, the pretend bin) and `cmd/circuitpathways/showcase.go` (the commands).
- In `-dev` the showcase uses a **pretend bin** (`-bin fake`): a hand is `POST /api/showcase/pretend {"line": "DIST 8"}`
  (its screen "writes" Hello world! about 2 seconds after `MODE HELLO`).
- Tests: `tests/e2e/smartbin.spec.js` (the whole tour against the pretend bin), `tests/js/showcase-firmware.test.js` (the Arduino program in
  ArduinoPath's simulator), `internal/showcase` (the pretend bin, and a real serial link over a pseudo-terminal), `internal/server`
  (`TestShowcaseLink`), the compile job (`TestShowcaseFirmwareCompilesForReal`, the real compiler) and step 3c of `tests/pi-server/smoke.sh`
  (the installer and the shortcut).
- The three smart bin courses from the earlier beta (`content/courses-src/smartbin-{arduino,esp,pi}.toml`, `edition = "smartbin"`) are still
  built and still served in this edition, but the showcase doesn't link to them. Circuit Pathways doesn't list them.

## Not tried

Not tried with the **real bin**: the showcase program on a real Uno with the real sensor, servo and OLED screen (it has run in the simulator,
compiles with the real compiler, and the serial link has been tested over a pseudo-terminal, not a USB cable); the servo's open and closed
angles; how the size 2 text looks on the real Grove OLED; `showcase flash` on a real Pi; the Go program holding the port under systemd (the service gets the `dialout` group for it); and the
screens on a Pi 5's display (the build animation's smoothness, and a touch screen). Please run the whole tour on the real bin before a launch.
