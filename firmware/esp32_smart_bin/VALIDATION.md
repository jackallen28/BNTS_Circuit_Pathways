# Homing fix — validation

**Nothing here was run on a real bin.** No board, servo or switch was connected. The
checks below show the firmware does what the code says, compiles for the ESP32-C3 and
copes with a *modelled* mechanism. Whether it fixes your bin is for your bin to say.

## Evidence in `validation/results/`

| File | What it is |
| --- | --- |
| `controller.txt` | 66 controller/API tests of the actual sketch with simulated GPIO, PWM, time, HTTP, RTOS and NVS, built with host `g++ -std=c++17 -Wall -Wextra -Werror` |
| `website.txt` | 25 Chromium/Playwright tests of the actual embedded page and offline assets, with a mocked device API |
| `physical-simulation.txt` | previous firmware vs this revision on a simulated servo + switch (below) |
| `application-image.txt`, `bootloader-image.txt` | `esptool image-info`: checksums and validation hashes valid |
| `model.txt` | the bin model is unchanged (19,854 triangles etc.) |

ESP32-C3 build: 1,378,912-byte application (70% of 1,966,080), 38,472 bytes static RAM,
no warnings from the sketch. `build.sh` verified the merged image: bootloader at 0x0,
partition table at 0x8000, boot selector at 0xe000, app at 0x10000, 4 MB, DIO, 40 MHz,
partition MD5. The bootloader, partition table, empty NVS area and boot selector are
byte-identical to the previously supplied firm-close image, so an app-only flash at
0x10000 keeps the board's saved settings.

The previously supplied binary was also rebuilt from its supplied source: identical
size and string tables, differing only in build-path text and the compile timestamp.

## The physical simulation (`validation/physical_sim.cpp`, `run_sim.py`)

It runs the real sketch against: a servo that follows the PWM ESP32Servo would actually
produce (pulse clamp, 10- vs 14-bit tick quantisation) with first-order lag, a slew limit and
a dead band; a hard stop where the lid lies flat; a switch that presses a given number of
degrees above that stop and releases a little higher (hysteresis); an unpowered servo that
holds still; and every sensor ping with no echo blocking the control task for 30 ms. It
power-cycles with NVS carried between runs.

Results (parameters are **assumptions**, listed in the results file):

* Previous firmware: **257 of 300** random mechanisms ended in the
  "HOME did not release" fault during startup + 2 cycles. This revision: **0 of 300**.
  An ablation (previous firmware plus only the wider release tolerance) also gave 0 of 300;
  the finer PWM alone did not change the fault rate. So the release tolerance is what
  removes the fault. The finer PWM makes the hold position repeatable instead of
  alternating between neighbouring pulses.
* With a 9° gap between the flat stop and the switch trigger, push 3 leaves the lid
  about 3.4° above flat and lifting 2.5° at power-up; push 6 or more rests flat with no lift.
  The point: the right push depends on the mechanism, hence the setting.
* With the switch only closing at the flat stop, the lid is held at −2° / −3°, which the
  old 0° limit could not do.

## Soak test (`validation/stress.py`, `results/stress-simulation.txt`)

100 random mechanisms x 50 random power cuts, twice (factory push, and push tuned per mechanism): about 81 simulated hours, 10,000 boots,
about 215,000 Open requests, random hand waves, switch glitches, push changes and flash-write failures. **0 safety violations, 0 faults.**
Safety rules checked every millisecond are listed in `validation/stress_sim.cpp`. Same caveat: the mechanism is modelled. On slow servos close
to the stop the contact command is read a few degrees deep (saved HOME varies about +/-3 degrees); tuning the push absorbs the constant part.
The same test on the real bin: `docs/HARDWARE_STRESS_TEST.md`.

## Added test coverage (9 controller, 3 browser)

14-bit PWM and 500–2500 µs range; distinct pulse for every degree and a constant-size
push; PWM fallback to 12/10 bits and a fault if nothing works; closing below 0° and the
negative contact being saved and reapplied at boot; fault (not a guess) at the new limit;
opening that tolerates a late-releasing switch, and a stuck button never driven past
HOME + 25°; the push setting (default, API validation, persistence, bad stored values
ignored, failed write keeps the old value, never saved into HOME); status fields. Browser:
field present, guarded POST, restore after reload, out-of-range and fractional values
rejected.

## Not verified — please be sceptical of these

* **Any real servo/switch behaviour.** The simulation's lag, dead band, hysteresis and gap
  are guesses. A real bin may behave differently; the 86% figure above is not a prediction.
* **14-bit LEDC on a real ESP32-C3.** The library and core allow it, and the code checks
  `ledcReadFreq()` after a 25 ms latch wait and falls back to 12 then 10 bits. That check
  has never run on hardware; if it misfires the result is a coarser PWM (the old behaviour),
  not a dead servo. USB serial shows `PWM on 14-bit` (or 12/10).
* **Whether 3° is the right push for your lid.** It is only the factory value.
* **The first power-up after a full-image flash** still commands 90° before searching,
  because an SG90 cannot report where it is.
* **The lid logic was simplified after the first hardware report** ("lid tries to open when closing, in both Reverse
  settings"). The cause on the real bin was **not** reproduced: the user's reference sketch was never received, so the
  cause is unknown. Everything in this file is host simulation; the new image has not run on the bin.
* **Servo power.** A servo pushing on its stop at 5 V can brown out a USB-powered
  ESP32-C3; if the Wi-Fi drops when the lid closes, power the servo separately.
* Wi-Fi/web performance on the board, the real ultrasonic sensors, the real LED, and
  USB-serial behaviour on a Mac.
