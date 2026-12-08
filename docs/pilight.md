# The Light Monitor showcase

A Raspberry Pi with a **Grove light sensor** and a **Grove OLED screen** plugged into its Grove Base Hat, for showing **teachers** how Circuit
Pathways helps students learn **Python** with *scaffolds*. It is the same program as Circuit Pathways with `CP_EDITION=pilight`. It is
the Smart Bin showcase's sister (see [`smartbin.md`](smartbin.md)): the same look and the same ideas, but **the Pi itself is the device**.
There is no Arduino, no USB serial and no uploading. It keeps nothing about anyone: no names, no saves, no accounts, no internet.

It runs on the Pi's own screen (HDMI) with a **mouse**. Every step can be done two ways: press **Next** (the showcase types the answer
for the visitor), or **type the answer** in the code and get clues if it isn't right.

## What a visitor sees

1. **The start screen.** *Robotics and Automation: Smart Devices*, *Light Monitor Project*, and a picture of the **real OLED screen**,
   live (the page draws the same dots the Pi sends to the screen). While nobody is using it, the screen runs its demo: `LIGHT MONITOR`,
   the light level, a bar, and the word DARK, DIM or BRIGHT. A line says the level and what the screen says. **Begin** starts the tour.
2. **The kit.** A picture of the Pi, the Base Hat, the light sensor and the screen, with a flashing numbered marker on each, and a tick
   when the Pi can see it. Then the idea of **scaffolds**: the same program as a blank page (*advanced*), a plan in the comments
   (*moderate*) and a program with gaps (*beginner*). Then how to try it: Next or type.
3. **Hello world** on the OLED screen. The programming window, the three levels, then a beginner's scaffold with **two gaps**: the word
   that writes (`text`) and the message in quotes. *Type* each, press **Enter**, and a wrong try gives a **clue** (PiPath's own words
   for a missing quote, an unknown name and so on; after two tries a **Show me** button). *Next* types it for the visitor and, for the
   message, first shows what a clue looks like by "forgetting" the closing quote. The **simulator** writes the message, then **Run on the Pi**
   writes it on the real screen, one letter at a time, and an arrow says *Look at the screen!*
4. **The light monitor** at the moderate level: **three lines** to write (`sensor = GroveLightSensor(0)`, `level = sensor.light`,
   `if level > 500:`). The **simulator** has a slider for the light. **Run on the Pi** puts the real sensor on the real screen: ON or OFF,
   the level, and a bar. The visitor covers the sensor with a hand. A last slide shows three words (DARK, DIM, BRIGHT) with a function.
5. **What's next.** Four cards, and **Finish**.

**Esc** goes back to the start screen (the first Esc, if the visitor is typing in a box, only leaves the box). Esc on the start screen does
nothing. **Alt+F4** closes the kiosk. **After 30 seconds with nobody there** (no mouse move, click or key), a box asks *Are you still there?*
and counts down **5 seconds**; **Keep going** (or any move or key) stays, and otherwise it goes back to the start screen and puts the
screen back on its demo. The light sensor changing never counts as somebody being there, and the clock waits while something is
playing (code being typed for the visitor, the real screen writing its message). It is not running on the start screen.

Whatever the visitor types is **never run**. The page only compares it with the answer the step expects (kindly: extra spaces or a `'` for a
`"` are fine). The Pi then runs its **own built-in program** for that step. The Python on the slides is real (Seeed's `grove.py` and
`luma.oled`), and the tests run every finished program in PiPath's simulator, but the Pi's screen is drawn by this program, not by the
visitor's code.

## Putting it on a Pi

```bash
curl -fsSL https://raw.githubusercontent.com/jackallen28/BNTS_Circuit_Pathways/main/tools/update.sh | sudo CP_EDITION=pilight CP_TOOLS=no bash
```

(`CP_TOOLS=no` skips the Arduino and ESP tools, which this showcase doesn't use.) The installer also:

- switches on the Pi's **I2C bus** (`raspi-config nonint do_i2c 0`, and the `i2c-dev` module at every start), and lets the service use it
  through the `i2c` group (`SupplementaryGroups=i2c`; the program never runs as root). **Restart the Pi once** the first time.
- makes a **Light Monitor showcase** icon on the desktop and in the Pi menu. It **does not open by itself**. It opens **full screen**
  (Chromium `--kiosk`). Alt+F4 closes it. (`CP_AUTOSTART=yes` would open it at login.)

Settings go in `/etc/default/circuitpathways` (then `sudo systemctl restart circuitpathways`):

| Setting | Meaning |
|---|---|
| `CP_EDITION=pilight` | this showcase |
| `CP_OLED=sh1107` | the screen's chip: `sh1107` (the **1.12 inch, 128 x 128** Grove OLED; the default) or `ssd1306` (the 0.96 inch, 128 x 64 one) |
| `CP_LIGHT_PORT=A0` | the Base Hat port of the light sensor: A0, A2, A4 or A6 |
| `CP_LIGHT_DARK=250`, `CP_LIGHT_BRIGHT=650` | where DARK, DIM and BRIGHT change (0 to 999) |

Checking it: `circuitpathways pilight status` (exit 0 when the screen and the sensor answer) and `circuitpathways doctor` (which
also looks for `/dev/i2c-1`). To see what is on the bus: `sudo apt install i2c-tools; i2cdetect -y 1`. You should see **0x3C** (the screen)
and **0x04** (the Base Hat; some Hats use **0x08**).

To try it on any computer, with a pretend kit: `go run ./cmd/circuitpathways -dev -edition pilight`, then open `http://localhost:8080/pilight/`.
`POST /api/pilight/pretend` with `{"line":"LIGHT 900"}` (also `SENSOR OFF`, `SCREEN OFF`) stands in for a hand over the sensor.

## The wiring

| Part | Plug it into | Notes |
|---|---|---|
| Grove Base Hat | the Pi's 40-pin header | push it all the way down |
| Grove Light Sensor v1.2 | **A0** | analog; the Base Hat's own chip reads it, 0 (dark) to 999 (bright) |
| Grove OLED (SH1107, 1.12") | any **I2C** port | address 0x3C |

No other wiring. If the sensor is in a different analog port, set `CP_LIGHT_PORT`.

## How the Pi and the page talk

The program (Go) talks to the hardware itself over `/dev/i2c-1` (`internal/pilight`): it reads the Base Hat's analog chip (register
`0x10 + channel`, the same as `grove.py`) about 10 times a second, averages 5 readings, decides ON/OFF and DARK/DIM/BRIGHT with a
**gap of 30** (so it doesn't flicker), and sends **only the pages of the screen that changed**. The browser never touches the hardware.
The page listens on `GET /api/pilight/events` (server-sent events) and asks for a test with `POST /api/pilight/mode`.

- Every I2C call has a **500 ms limit**, so a loose cable can't freeze the program. After 3 failures in a row a part is "lost" and tried again
  every 3 seconds, and the page says which one (and what to check) in plain words.
- The screen plan (words, a bar) is drawn by **both** Go (`internal/pilight/screen.go`, `frame.go`) and the page (`site/js/pilight/oled.js`)
  with the same 5 x 7 letters. `tests/fixtures/pilight-cases.json` holds hashes of the dots for 15 screens, and both sides test against them.
  **Change one, change the other**, then `PILIGHT_WRITE_GOLDEN=1 go test ./internal/pilight/` and `node tools/make_oled_font.mjs`.
- After 10 minutes in a test, the screen goes back to its demo.

## Where things are

| | |
|---|---|
| `site/pilight/` | `index.html`, `pilight.css`, **`copy.json`** (every word; edit it and reload) |
| `site/js/pilight/` | `main.js` (routes, Esc, the idle clock), `screens.js`, `console.js` (the programming window and the two tours), `code.js` (the code with boxes to type in), `answers.js` (checking what is typed), `programs.js` (the Python), `oled.js`, `link.js`, `idle.js`, `ui.js` |
| `site/pipath/py/luma/` | a simulated `luma.oled` for PiPath (draws words into `cpsim.core.oled`) so the finished programs run in the tests |
| `internal/pilight/` | the hardware link, the screen, the fake kit for `-dev` |
| `tests/e2e/pilight.spec.js` | the tour both ways (Next only, and typing), Esc, the 30 second box and a 1280 x 720 check |

## Not tried

Be honest about what has **not** been tried on real hardware:

- **A real Base Hat's analog chip.** The address (0x04, then 0x08), register (`0x10 + channel`) and the 0 to 999 scale come from Seeed's
  `grove.py`; no real Base Hat was used.
- **The OLED chip.** The 1.12" Grove OLED is believed to be an **SH1107, 128 x 128**; the set-up commands are the ones the `luma.oled`
  library sends that chip. The page that would confirm it could not be read while this was written. If the screen stays blank or is
  shifted, try `CP_OLED=ssd1306`. A 1.12" screen with an **SSD1327** (grey levels) is **not** supported.
- **I2C under systemd** (the `i2c` group and `/dev/i2c-1` from a service that isn't root), and the installer's raspi-config step.
- **A real Pi 5 in a kiosk**, with a mouse, at 1280 x 720 and 1920 x 1080 (only checked in a desktop Chromium).
- **The look of the Python on the real screen.** On a real Pi, `luma.oled`'s `draw.text` uses its small default font; the showcase's own
  screen uses bigger letters for its message. The words are the same.
- Virtual machines are unreliable for I2C: test on a real Pi.

## Installing from the download (no internet-free option yet)

The Pi download (`circuitpathways-pi-VERSION.tar.gz`, from `bash tools/build-pi.sh`) holds a second installer for this
edition. Copy the file to the Pi's Downloads folder, then in a Terminal:

```
cd ~/Downloads && tar xzf circuitpathways-pi-*.tar.gz && cd circuitpathways-pi
sudo bash install-light-monitor.sh
```

It runs `install.sh` with `CP_EDITION=pilight` (and no tools, no autostart unless you set them). Restart the Pi once so
I2C switches on. It needs the internet once for Pi Link's Python libraries. Untested on a real Pi 5 with the real kit.

### One file (double-click)

`bash tools/build-light-monitor-app.sh` makes `dist/Install-Light-Monitor.sh`: the program and installer in a single file.
Copy it to the Pi, double-click it and choose "Execute in Terminal Emulator" (or `bash ~/Downloads/Install-Light-Monitor.sh`).
It asks for the Pi's password once, installs, and tells you to restart. Tested with a PC build in a folder, not on a real Pi.

### Over SSH, from GitHub (version 3.2.0 and later)

Once a release that includes the Light Monitor is published (bumping `VERSION` on `main` does it), a Pi installs it with one line:

```
ssh -t pi@raspberrypi.local "curl -fsSL https://raw.githubusercontent.com/jackallen28/BNTS_Circuit_Pathways/main/tools/update.sh | sudo CP_EDITION=pilight CP_TOOLS=no CP_AUTOSTART=no bash"
```

Restart the Pi once (I2C), then `sudo circuitpathways update` keeps it current. Untested on a real Pi.
