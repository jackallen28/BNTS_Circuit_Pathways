# Smart Bin (ESP32-C3) — homing fix

ESP32-C3 Mini / Waveshare ESP32-C3-Zero, SG90 positional servo, HOME limit switch.
The bin runs on its own: on **every power-up** it closes until the HOME button is
pressed, confirms it, opens about 90° from there, waits five seconds, then closes
back **until the button is pressed again — however far that is, even below the
original HOME**. Then it holds the lid down. Open from the website at any time.

> **Hardware status: not yet tested on a real bin.** Everything below was checked
> in software (controller tests, browser tests, a physical-mechanism simulation,
> an ESP32-C3 build and image verification). See `VALIDATION.md` for what that does
> and does not prove.

## What was wrong, and what this revision changes

Found by reading the previous firm-close firmware and running it through a
simulation of a servo + limit switch (`validation/physical_sim.cpp`):

1. **A false "HOME did not release" fault when the lid starts to open.** Opening
   allowed only 5° of travel past the button, then waited 400 ms and gave up.
   Servo lag, switch hysteresis and the servo's dead band routinely add up to
   more than that, so a healthy lid was reported as a wrong-direction fault. A
   fault **detaches the servo** (the lid goes limp) and the next Open repeats the
   same thing. In the simulation 86% of random mechanisms hit it. Now the button
   gets **25°** and 600 ms to let go. A button that never releases is still a fault,
   and the servo is never driven further than HOME + 25°.
2. **The servo was running at about 1.9° per step.** ESP32Servo's default 10-bit
   PWM on the C3 has 19.5 µs steps, so neighbouring degrees collapsed into one
   pulse (32 distinct pulses in 60°) and the "3° push" was really 1.9° one close
   and 3.8° the next. PWM is now 14-bit (1.2 µs, 0.12°). The firmware confirms a
   real 50 Hz output after attaching and falls back to 12 then 10 bits if the chip
   refuses 14, so this cannot leave the servo silent.
3. **Closing could not go "negative".** Commands were clamped to 0–180°. If the
   button only closes at the very end of the servo's travel there was no room to
   go past it (or to push below it), so it faulted or stopped just above the
   button. Commands now run **−4° to 189°** (500–2500 µs, the full pulse range).
4. **The closing push was a fixed guess.** The firm-close revision pushed a fixed 3°
   below the contact point. How far the lid must go below the point where the
   button first closes depends on your switch and lid, so it is now one number on
   the page, **Extra closing push (degrees)**, saved on the board (0–15, factory 3).
5. **Nothing on the page said what the servo was doing.** The page and USB serial
   now show the servo command, the learned HOME contact command and the PWM
   resolution, so a photo of the page is enough to diagnose a problem.

Kept as they were: wiring, polarity, the single Open button, Reverse checkbox,
no manual/Resume modes, sensors optional, five-second timer, saved HOME is a
contact reference only (the push is never added to it, so nothing drifts),
fill calibration 203/9 mm, red/black model, Wi-Fi name and password.

## Flash it (Mac, no Arduino IDE)

Use Chrome or Edge and a USB **data** cable. Open https://espressif.github.io/esptool-js/
and connect to the ESP32-C3's USB port (hold BOOT while plugging in if it will not
connect, then release).

**One file only: `smart-bin-esp32c3-simple-homing-FLASH-AT-0x0.bin`, flash address `0x0`.**
It is the complete image (bootloader, partition table, boot selector and app). Tick *Erase all flash*
first, so no old saved settings from earlier firmware can interfere.

Reset or replug afterwards, join **Bin-Monitor** (password **BinMonitor123**), and
open **http://192.168.4.1/**. Reload the page after updating.

## Setting the closing push (the "really closed" amount)

After a close, look at the lid:

* Sitting a little **above** the base, or lifting a few degrees when you power on →
  raise **Extra closing push** by 1–2 on the page and press **Open lid**. The new
  value is used the next time the lid closes (five seconds later).
* Flat, with the button pressed → leave it.
* Buzzing, warm servo, or the lid flexing → lower it. Use the smallest value that
  closes flat; a servo pushing hard on a stop draws a lot of current.

The page's **Servo command** and **HOME contact at** rows show the numbers. If the
servo command sits at **−4** when closed, the lid needs more travel than the servo
has: move the horn one spline toward the open side and re-check.

## HOME and movement

- Closed means the GPIO0 button is HIGH/pressed. A stored angle alone never marks
  the lid closed.
- Every boot verifies the button. If it is released the lid closes until it
  presses, using the whole servo range down to −4° (or up to 189° when Reverse is
  ticked). If the button is never reached the controller reports a fault; it never
  guesses closed.
- On contact the reference is captured, the lid is pushed the closing push further,
  and the button must stay pressed for 300 ms. Only the contact reference is saved.
- Opening goes 90° from the contact reference (limited to the servo range). The
  button must release within 25° of travel.
- After five seconds open it closes at nominal 1° per 10 ms until the button
  presses. A brief bounce holds the command; a release lasting 50 ms resumes closing.
- PWM stays attached while closed so the lid is held down.
- Reverse changes the direction and is editable when closed or after a stopped-motor fault.

### How the lid works (the whole sequence)

1. **Power-up.** The servo is told its last known closed angle (90° on a new board). It waits 0.6 s to get there.
2. **Find closed.** If the HOME button is pressed it stands still. If not, it creeps toward closed one degree
   every 10 ms until the button is pressed, and stops the moment it is. The angle at that press is the
   **reference (zero)**. It is allowed to go below 0° (or above 180° with Reverse) if the button needs it.
3. **Open** = reference + 90° away from closed. **Wait 5 s. Close** = creep back until the button is pressed again;
   the reference is re-learned from that press. A hand/Open request can restart the 5 s timer.
4. Pins are unchanged: servo GPIO5, HOME button GPIO0 (HIGH = pressed), LED GPIO4, ultrasonics GPIO6/GPIO7 (optional).
5. The only controls are **Open** and **Reverse** (plus the small closing-push number, factory 3°, 0 to disable).
   If the lid moves the wrong way, tick/untick Reverse once; there is no other calibration.

A three-wire SG90 cannot report its shaft angle, so the first power-up after a full flash commands 90° before searching,
which can move an already-closed lid once. Later boots reuse the saved reference and do not lift. Displayed angles are
commanded travel, not measured lid angle.

## Sensors, LED and website

No sensor echoes means unknown readings; missing sensors do not block the timer or
closing. A fresh valid hand within 300 mm pauses startup homing, holds the lid open,
or reopens during an ordinary timed close, and rearms only after a clear reading above
350 mm for 500 ms. The green LED on **GPIO4** is off when HOME is pressed, solid while
opening/open, flashing while homing/closing or closing is due. Fill calibration is
**203 mm empty / 9 mm full**.

`POST /api/lid` (header `X-Bin-Control: 1`): `action=open`, `action=direction&reverse=0|1`,
`action=push&degrees=0..15`. `GET /api/status` adds `servoCmd`, `homeCmd`, `closePush`.
Saved settings live in NVS namespace `bnts-bin`: `cal`, `homeDir`, `homePWM` (contact
reference), and the new `closePush`.

## Wiring

| Connection | GPIO |
| --- | --- |
| Green status LED through resistor | 4 |
| HOME button, HIGH when pressed | 0 |
| SG90 signal | 5 |
| Inside Grove ultrasonic SIG (optional) | 6 |
| Hand Grove ultrasonic SIG (optional) | 7 |

Button COM→3V3, NO→GPIO0; leave NC unused (INPUT_PULLDOWN is enabled, no external
resistor). LED anode→resistor→GPIO4, cathode→GND. Servo supply and ESP32 must share
ground; use a suitable servo supply. GPIO signals must be 3.3 V compatible. GPIO8/9 are
unused by the application; native USB stays on GPIO18/19.

## Build without the Arduino IDE

Pinned: Arduino CLI 1.5.1, Espressif Arduino core 3.3.12, ESP32Servo 3.2.1.

```sh
arduino-cli core update-index --additional-urls https://espressif.github.io/arduino-esp32/package_esp32_index.json
arduino-cli core install esp32:esp32@3.3.12 --additional-urls https://espressif.github.io/arduino-esp32/package_esp32_index.json
arduino-cli lib install ESP32Servo@3.2.1
bash build.sh
```

Output: `build/esp32_smart_bin.ino.merged.bin` (flash at 0x0) and
`build/esp32_smart_bin.ino.bin` (app only, flash at 0x10000). Generated web assets are
included; no Node is needed to compile. Rebuilt hashes can differ from `release/` because
of build paths and timestamps.

```sh
g++ -std=c++17 -Wall -Wextra -Werror -I validation/mocks validation/control_test.cpp -o /tmp/bin-home-test
/tmp/bin-home-test
python3 validation/run_sim.py esp32_smart_bin/esp32_smart_bin.ino --gaps 0,3,9
python3 validation/run_sim.py esp32_smart_bin/esp32_smart_bin.ino --monte 300
python3 validation/verify_model.py
cd validation && npm ci && CHROMIUM_PATH=/path/to/chrome npm test
```

`docs/` holds the previous session's hand-off and the Uno homing note it referenced
(historical: different pins and polarity; not instructions for this board).
