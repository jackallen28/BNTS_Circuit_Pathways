# Smart Bin (ESP32-C3) — lid logic ported from the working Uno sketch

ESP32-C3 Mini / Waveshare ESP32-C3-Zero, SG90 positional servo, HOME limit switch.
The lid works exactly like `firmware/smartbin_showcase/smartbin_showcase.ino` (the Arduino Uno bin that is known to
work): a hand, or the **Open** button, opens it; it closes 5 seconds later and **keeps turning until the HOME switch
is pressed, however far that is (even below 0°)**; then the servo lets go.

> **Hardware status: not yet tested on a real bin.** Everything below was checked in software (controller tests,
> browser tests, a physical-mechanism simulation, an ESP32-C3 build and image verification). See `VALIDATION.md`.

## Pins (unchanged)

| Part | ESP32-C3 pin | Notes |
| --- | --- | --- |
| SG90 servo signal | GPIO5 | 50 Hz, 500–2500 µs |
| HOME limit switch | GPIO0 | HIGH when pressed (COM to 3V3, NO to GPIO0, internal pulldown) |
| Status LED | GPIO4 | active HIGH |
| Inside ultrasonic (fill level), optional | GPIO6 | single SIG line |
| Hand ultrasonic, optional | GPIO7 | single SIG line |

## What changed in this revision

The earlier ESP32 firmware had a long chain of steps (find HOME, settle, seat, confirm, push, cool down) and did not
match the Uno sketch that works. It was replaced by a port of the Uno logic. Differences from the Uno are only where the
ESP32 needs them:

* angles go a little below 0 and above 180 (−4° to 189°, 500–2500 µs) so a switch at the very end of the travel can be reached;
* the learned shut angle is saved in flash (the Uno forgets it at power-off), so the first open after a restart goes to
  the right place; on a new board it starts from 0 (or 180 with Reverse), as the Uno does;
* a switch glitch right at start-up cannot teach a wrong angle (the lid must be seen letting go first);
* at the end of the travel it waits 0.6 s for the servo to arrive before it gives up (HOME fault);
* the **closing push** setting and the old "seating" steps are gone (the Uno has none: the servo just lets go).

## Flash it (Mac, no Arduino IDE)

Use Chrome or Edge and a USB **data** cable. Open https://espressif.github.io/esptool-js/
and connect to the ESP32-C3's USB port (hold BOOT while plugging in if it will not
connect, then release).

**One file only: `smart-bin-esp32c3-simple-homing-FLASH-AT-0x0.bin`, flash address `0x0`.**
It is the complete image (bootloader, partition table, boot selector and app). Tick *Erase all flash*
first, so no old saved settings from earlier firmware can interfere.

Reset or replug afterwards, join **Bin-Monitor** (password **BinMonitor123**), and
open **http://192.168.4.1/**. Reload the page after updating.

## If it does not behave

The page's **Servo command** and **HOME contact at** rows show the numbers (servo command shows "—" while the servo has let go).

* Lid opens the wrong way, or "Motor stopped" the first time → tick (or untick) **Reverse** and press **Open**.
* Lid does not reach the switch, servo command sits at **−4** or **189** → the horn is too far round: move it one spline.
* Lid shuts at a high servo angle (above about 60°) and the very first Open faults → untick/tick Reverse is not the fix; move the horn so closed is a small angle, as on the Uno bin.

### How the lid works (the whole sequence)

1. **Power-up with the switch pressed:** the lid is already shut. The servo is left alone (not even switched on).
   **Power-up with the switch not pressed:** the lid is open. The servo goes to the saved shut angle + 70° and then closes it (step 4).
2. **Open** (a hand closer than 15 cm seen twice in a row, or the Open button): the servo turns **70° away from the
   shut angle**, 3° every 10 ms (the Uno sketch's `OPEN_DEGREES`; one number in the code).
3. It stays open while a hand is there, and **closes 5 seconds after it is open (or after the hand goes)**.
4. **Closing:** it turns back 3° every 10 ms and keeps going until the switch is seen **pressed twice in a row**.
   That angle is saved as the new shut angle. A switch that was already pressed when the lid opened must let go first.
   A hand while it is closing opens it again.
5. Once shut it holds for 0.3 s, then **lets go** (no buzzing).
6. If it reaches the end of the travel with no press, it stops (**Motor stopped**); **Open** tries again.

The only controls are **Open** and **Reverse** (tick it if the lid opens the wrong way; it is only changeable while shut or
after a stopped-motor fault, and it forgets the learned angle). There is no other calibration.

A three-wire SG90 cannot report its shaft angle, so the first open after a power-up commands the servo straight to its open
angle, as on the Uno. The design assumes the shut angle is below about 60° (the Uno's own assumption); a bin whose lid
shuts at a high servo angle may fault on its very first open.

## Sensors, LED and website

No sensor echoes means unknown readings; missing sensors do not block the timer or
closing. A hand closer than 150 mm (seen twice in a row) opens the lid, keeps it open, or reopens it while it is closing. The green LED on **GPIO4** is off when HOME is pressed, solid while
opening/open, flashing while closing or closing is due. Fill calibration is
**203 mm empty / 9 mm full**.

`POST /api/lid` (header `X-Bin-Control: 1`): `action=open`, `action=direction&reverse=0|1`.
`GET /api/status` includes `servoCmd` and `homeCmd`. Saved settings live in NVS namespace `bnts-bin`: `cal`, `homeDir`,
`homePWM` (the learned shut angle).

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
