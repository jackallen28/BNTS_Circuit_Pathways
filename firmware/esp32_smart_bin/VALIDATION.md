# Validation of the Uno-logic firmware

**Nothing here was run on a real bin.** No board, servo or switch was connected. The checks show the firmware does what
the code says, compiles for the ESP32-C3 and copes with a *modelled* mechanism. Whether it works on your bin is for your bin to say.

## Evidence in `validation/results/`

| File | What it is |
| --- | --- |
| `controller.txt` | 45 controller/API tests of the actual sketch with simulated GPIO, PWM, time, HTTP, RTOS and NVS, built with host `g++ -std=c++17 -Wall -Wextra -Werror` |
| `website.txt` | 23 Chromium/Playwright tests of the actual embedded page, with a mocked device API |
| `physical-simulation.txt` | simulated servo + switch: a table of mechanisms and 300 random mechanisms |
| `stress-simulation.txt` | soak: 40 random mechanisms x 30 power cuts (about 9.7 simulated hours) |
| `build.txt` | ESP32-C3 image check (bootloader 0x0, partitions 0x8000, boot selector 0xe000, app 0x10000, 4 MB, DIO, 40 MHz) |

ESP32-C3 build: 1,376,416-byte application (70% of the partition), 38,464 bytes static RAM, no warnings from the sketch.
The released file is the merged image: flash it at **0x0**.

## What the tests cover

Switch pressed at start leaves the servo alone (not attached, no writes); not pressed closes until pressed; saved shut angle
used; opening is 70° in 3° steps; closes 5 s after it is open; closing continues below 0°; Reverse mirrors all of it; no press
by the end of the travel stops the motor and Open retries; a stuck switch never counts as shut; a one-sample bounce does not
count; one stray echo does not open it; a hand while closing opens it; the servo lets go after 300 ms; direction change rules;
storage failures; 14-bit PWM with fallback; API guards; LED; status fields; a switch glitch at start-up cannot teach a wrong angle.

## Simulation results (parameters are **assumptions**)

* 300 random mechanisms (closed stop 2–60°, switch gap 0–12°, servo lag 20–90 ms): **295 ended with no fault**. All 5 faults were
  mechanisms whose closed position is above about 55° on a never-learned board: with the Uno's starting guess (0°) the first open
  (70°) barely frees the switch. The Uno sketch makes the same assumption.
* Soak: 0 safety violations; 0 faults on 2 of 3 seeds and 1 recoverable fault on a bin with a closed position of about 56° on its
  first power-up. The learned shut angle sits a few degrees "deep" on slow servos (the command runs ahead of the shaft at 300°/s), and
  varied widely in the model for slow servos; the Uno has the same property.

## Not verified — please be sceptical of these

* **Any real servo/switch behaviour.** The simulation's lag, dead band, hysteresis and gap are guesses.
* **Why the previous firmware opened while closing on the real bin.** It was not reproduced. The Uno sketch was then supplied and
  ported; the cause is not known and this port may or may not behave differently on your bin.
* **14-bit LEDC on a real ESP32-C3.** The code checks `ledcReadFreq()` after a 25 ms wait and falls back to 12 then 10 bits.
* **Detaching the servo on the ESP32-C3.** The Uno sketch does the same, but the C3's LEDC release/re-attach (used every close) has not run on hardware.
* **Servo power.** An SG90 on a USB-powered ESP32-C3 can brown out when it moves; if the Wi-Fi drops when the lid moves, power the servo separately.
* Wi-Fi/web performance on the board, the real ultrasonic sensors, the real LED, and USB-serial behaviour on a Mac.
