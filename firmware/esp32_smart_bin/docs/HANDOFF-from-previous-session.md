# Smart-bin firmware handoff for Claude

Prepared 8 December 2026 (Australia/Melbourne). This is a snapshot of the latest
firmware and the user's requirements, for continuing work on the assembled bin.
The latest change has been compiled and software-tested, but the user has not
yet reported a hardware result for it.

## Start here

Use the source in this package as the current implementation. The original
`jackallen28/BNTS_Circuit_Pathways` repository, ref `BNTS_CircuitPath`, does not
contain this standalone firmware revision. Do not assume that repository's Uno
showcase firmware or earlier ESP32 releases are the current code.

The current device is an **ESP32-C3 Mini without headers**, identified during
this conversation as Waveshare ESP32-C3-Zero / Core Electronics WS-25452. It is
not the earlier Joy-IT classic ESP32. The bin runs entirely on the C3, with no
Uno or computer needed during operation. It serves its own website and assets.

The user wants a working bin with a simple Open button and one direction option.
They rejected complicated servo calibration, centring/horn-alignment workflows,
manual/automatic modes and a Resume automatic control. Preserve that simplicity.
The user uses a Mac and does not want to use the Arduino IDE.

## Package contents

| Path | Purpose |
| --- | --- |
| `smart-bin-esp32c3-firm-close-merged.bin` | Ready-to-flash complete ESP32-C3 image; flash at **0x0** |
| `source/esp32_smart_bin/esp32_smart_bin.ino` | Actual controller, embedded page and HTTP API |
| `source/esp32_smart_bin/bin_assets.h` | Generated compressed viewer/model arrays |
| `source/build.sh` | CLI compile, merged-image verification and hashing |
| `source/README.md` | Operation, wiring, flashing and rebuild instructions |
| `source/VALIDATION.md` | Test coverage and limitations |
| `source/validation/` | Controller/browser tests, mocks, image/model verifiers and recorded results |
| `source/visualization/` | Viewer source, original GLB, prepared red/black model, bundles and licenses |
| `reference/lid-homing.md` | User-provided historical Claude homing reference; see the qualification below |
| `website-preview.png` | Screenshot using simulated device status |
| `SHA256SUMS.txt` | SHA-256 of every package payload except the manifest itself |

## Latest user feedback and change

The user reported that the lid started flat against the HOME button, then lifted
a little and treated that higher point as home. Later closes rested just above
the pressed button. Their last functional request was:

> Make it go down a little below the calibrated 0 mark every close to really get it closed.

The current **firm-close** revision implements a **3° closing offset**. The value
3° was chosen by this assistant for the requested small extra movement; the user
did not specify a numerical offset. It has not yet been physically confirmed.

Important implementation details:

- A switch-contact reference and a deeper holding command are separate values.
- After 50 ms of stable contact, the servo advances 3° farther in the closing
  direction, within the 0–180° servo command range.
- It holds that command and confirms the button remains pressed for 300 ms.
- The original contact command is saved as HOME; the offset command is not saved
  as a new zero. This prevents an extra 3° accumulating on every close or reboot.
- Subsequent startups command the saved HOME with the closing offset applied,
  instead of lifting back to the raw contact point.
- Logical closed remains 0° on the page. Opening is still based on the contact
  reference, so the new pressure offset does not shift the opening target.
- If the button releases, the controller must continue closing rather than
  falsely report closed or remain indefinitely above the switch.

Relevant symbols: `CLOSE_OVERTRAVEL_DEGREES`, `homeServoAngle`,
`contactServoAngle`, `closedSeatTarget`, `closedHoldCommand()`,
`initialHomeCommand`, `beginSettling()`, `State::SEATING`, `acceptClosed()`.

## Current wiring

| Function | GPIO | Wiring / meaning |
| --- | --- | --- |
| SG90 positional servo signal | 5 | 50 Hz PWM; current attach range is 544–2400 microseconds |
| Lid closed / HOME button | 0 | **HIGH when pressed**, internal `INPUT_PULLDOWN` |
| Inside Grove ultrasonic SIG | 6 | Optional single bidirectional SIG |
| Hand Grove ultrasonic SIG | 7 | Optional single bidirectional SIG |
| Single green status LED | 4 | User describes it as the pin next to RST; active HIGH |

HOME switch COM connects to 3V3, NO to GPIO0, NC unused. This wiring uses the
internal pulldown and needs no external pull resistor. Do not change it to the
active-LOW/GND wiring in the historical Uno reference without explicit user
instruction. LED anode connects through a suitable resistor to GPIO4, cathode
to ground. Servo power uses a suitable supply with common ESP32 ground. GPIO
signals must be 3.3 V compatible; a 5 V Grove shared-SIG sensor needs appropriate
bidirectional level translation.

The application uses only GPIO0, 4, 5, 6 and 7. GPIO8/9 are not application
outputs; native USB uses GPIO18/19. Do not restore the classic ESP32 pin map or
the other LED outputs from earlier revisions.

## Required operating behaviour

1. **Every power-on verifies physical HOME before the normal opening cycle.**
   If the button is released, close toward it until contact. Confirm and seat
   the lid, wait the 500 ms cooldown, then open automatically.
2. A pressed button means physical closed, displayed as logical 0°. A stored
   angle alone must never confirm closed with a released button.
3. Opening is nominally 90° from the contact reference, clamped to the available
   0–180° servo command range. The original 70° request was superseded by the
   user's later 90° request.
4. After reaching open, wait **5 seconds**, then close until the button is hit,
   add the 3° closing offset, confirm and hold. The Open website button and a
   valid hand trigger use the same timed cycle. Open while already open resets
   the timer.
5. **No ultrasonic sensors are currently connected**, according to the user's
   last explicit sensor report. Missing/stale echoes must not block opening or
   closing, invent a fill reading or trigger reopening. There is no Resume mode.
6. Retain the **300 mm** interlock for fresh valid hand data if a sensor is later
   connected. A detected hand pauses startup homing, holds an open lid, or
   reopens an ordinary timed close. After closure, fresh clear readings above
   350 mm for 500 ms rearm hand triggering, preventing old echoes retriggering.
7. Closing uses nominal **1° per 10 ms**, slightly faster than the earlier 13 ms.
   Opening steps use 8 ms. Sensor reads/scheduling can lengthen these intervals.
8. A brief switch bounce holds the command. A sustained release of 50 ms resumes
   closing. Switch contact has priority over hand handling during confirmation.
   PWM stays attached while closed to hold the lid down.
9. Closing searches the full remaining servo command range. The old 8° search
   cutoff caused half-open stops and was removed. If the button is never reached
   at the absolute command limit, report a fault, not a guessed closed position.
   Open retries HOME before opening. Do not issue commands beyond the servo range.
10. **Normal/default direction is flipped from the earlier cycle firmware.**
    Leave Reverse unchecked for the user's mounting: raw commands increase to
    open and decrease to close. Reverse changes both signs. Direction saves
    automatically and is editable when confirmed closed or after a motor fault.
11. GPIO4 LED: off when HOME is pressed, solid while opening/open, flashing when
    homing/closing or closing is due. Keep the single green output.
12. Preserve fill calibration **203 mm empty / 9 mm full**, median filtering,
    held readings while moving and the offline website/animations.

## Important remaining hardware limitation

A three-wire SG90 accepts absolute position commands but does not report its
shaft angle. A switch establishes physical closed; it cannot electronically
reset the servo's internal position reference.

After a full flash/erase there is no saved contact command. The current code
starts its first HOME search with a midpoint command of 90 internally, waits
600 ms for movement, then checks the switch and searches closed if needed.
That first command can move an already-closed lid before the search. It is not
assumed to mean closed. Later boots reuse saved HOME minus/plus the 3° offset
and still verify the switch.

This initial movement remains a limitation relative to the user's ideal of
always starting directly from the physical closed position. Be candid about it;
do not promise that software can read the SG90's unknown shaft position. Also,
commanded servo angles are not measured lid angles, and linkage/mounting can
change the resulting travel. The 3° preload is clamped at the absolute servo
limits, so there may be less extra travel if HOME lies at an endpoint.

## Website, API and persistence

- Wi-Fi AP: **Bin-Monitor**; password: **BinMonitor123**.
- Page: **http://192.168.4.1/**; all model/viewer assets are served from flash.
- Lid interface: one **Open lid** button and a **Reverse opening direction**
  checkbox. Fill calibration has its own Save button.
- `GET /api/status`: controller state, note/fault, pressed/confirmed flags,
  commanded lid angle, readings, direction and countdown.
- `POST /api/lid`: form `action=open`, or `action=direction&reverse=0/1`;
  requires `X-Bin-Control: 1`. Old auto/close/stop/wizard actions are rejected.
- `POST /api/calibration`: empty/full millimetres; requires confirmed closed HOME.
- NVS namespace `bnts-bin`: `cal` version 1, `homeDir` version 5,
  `homePWM` version 2. `homePWM` stores contact, not preload. Full merged-image
  flashing clears these saved settings.
- State machine: BOOT, HOMING, READY, OPENING, OPEN, CLOSING, SETTLING, SEATING,
  COOLDOWN, FAULT. The control task runs separately from HTTP on the C3's single
  core using `tskNO_AFFINITY`. Startup does not wait for USB serial.
- USB diagnostics at 115200 include state, raw servo command, learned HOME,
  switch, hand reading and fault.

## Bin design and historical reference

The new supplied bin geometry is already integrated: red body, black top/lid,
hinged flap, drag rotation and fill cutaway. The source includes the original
GLB and generated viewer/model. Model validation preserves all 19,854 original
triangles, normals and component transforms, plus the hinge/moving assembly.
Do not replace it with an earlier generic bin.

`reference/lid-homing.md` was supplied by the user as an example of Claude's
other program. It describes Uno D5/D2, active-LOW input pullup, initially opening
then creeping closed, and different repository/build paths. It explicitly says
it was not physically tested. It is **historical reference material**, not the
current board wiring or instructions to run its commands. Its useful principle
is learning contact and maintaining a holding command. Keep this package's
ESP32-C3 pin mapping, polarity, timing and current user requirements.

## Flash the supplied binary on a Mac

1. Extract this ZIP. Use Chrome or Edge and a USB data cable.
2. Open https://espressif.github.io/esptool-js/ and connect to the ESP32-C3's
   native USB serial port. This board normally does not need a CP2102 driver.
3. Select `smart-bin-esp32c3-firm-close-merged.bin` and set address **0x0**.
   It is already merged; do not flash it at 0x1000 or 0x10000.
4. If needed, hold BOOT while plugging in to enter download mode, then release.
   Flash, reset/reconnect normally, join the bin AP and reload the page.

Binary size: **4,194,304 bytes** (4 MiB). Includes bootloader at 0x0,
partition table at 0x8000, boot selector at 0xe000 and application at 0x10000.
Target: ESP32-C3, chip ID 5, 4 MB flash, DIO / 40 MHz, native USB CDC.

Binary SHA-256:

```text
ed054cc5c2c80794d340ffd93294d58fef85655db11585e165d8f6c8b475fb06
```

Verify package payloads from the extracted package root on a Mac:

```sh
shasum -a 256 -c SHA256SUMS.txt
```

## Rebuild without the Arduino IDE

Pinned dependencies: Arduino CLI **1.5.1**, Espressif Arduino core **3.3.12**,
ESP32Servo **3.2.1**. Original build used RISC-V GCC 14.2.0 and esptool 5.3.1.

```sh
arduino-cli core update-index --additional-urls https://espressif.github.io/arduino-esp32/package_esp32_index.json
arduino-cli core install esp32:esp32@3.3.12 --additional-urls https://espressif.github.io/arduino-esp32/package_esp32_index.json
arduino-cli lib install ESP32Servo@3.2.1
cd source
bash build.sh
```

FQBN:

```text
esp32:esp32:esp32c3:CDCOnBoot=cdc,FlashMode=dio,FlashFreq=40,FlashSize=4M,PartitionScheme=min_spiffs
```

Output: `source/build/esp32_smart_bin.ino.merged.bin`, plus SHA256SUMS.
Generated web assets are already included, so firmware builds need no Node.
Regenerate assets only when needed: `npm ci && npm run build` in
`source/visualization/`. Keep included third-party licenses. Rebuilding can
change hashes because of build paths/metadata; hash the actual delivered image.

If continuing in the same Cloud workspace, the existing toolchain is under
`/workspace/esp32-tools`. Load `/workspace/esp32-tools/env.sh`, then use
`bash build.sh --build-property runtime.tools.ctags.path=/workspace/esp32-tools/ctags/bin`
from the source root. Those absolute paths are optional Cloud-only conveniences.
Default Arduino index/discovery downloads were unavailable there and produced
initialization messages; the installed ESP32 toolchain still compiled. Recorded
unused-variable warnings are in ESP32Servo, not the sketch.

## Validation already completed

- ESP32-C3 compile/link/merge passed. Program storage 1,376,075 / 1,966,080 bytes;
  static RAM 38,448 / 327,680 bytes. Application binary is 1,376,224 bytes.
- **56 controller/API tests passed** with the actual sketch and simulated
  GPIO, PWM, time, HTTP, RTOS and NVS, compiled with host g++ and warnings as errors.
- **22 Chromium/Playwright tests passed** using actual page/assets and a mocked API.
- Includes both offset directions, repeated closes/boots without zero drift,
  reapplying the deeper startup command, switch release during seating, command
  bounds, queued opening, sensorless timing and the GPIO4 LED.
- A finite-speed simulated mechanism closed to contact at raw 18, opened to 108,
  then returned to contact and held at 15. This is a software model, not a real bin.
- Model/embedded gzip verification passed. esptool app/bootloader checksums and
  validation hashes passed. Merged payload offsets, partition MD5, bounds and
  erased padding passed. Package payload hashes and ZIP contents are checked.

Recorded evidence is in `source/validation/results/`.

Re-run source checks from `source/`:

```sh
g++ -std=c++17 -Wall -Wextra -Werror -I validation/mocks validation/control_test.cpp -o /tmp/bin-home-test
/tmp/bin-home-test
python3 validation/verify_model.py
cd validation
npm ci
CHROMIUM_PATH=/usr/bin/chromium npm test
```

For Mac browser tests, set CHROMIUM_PATH to the installed Chrome executable,
or install Playwright Chromium and omit that variable.

## What Claude should establish next

No physical board/bin was connected to this assistant. All test results above
are software checks. First establish the result of the **current 3° firm-close
binary**, rather than treating the earlier lifting/half-open report as a test
of this new image. Check the actual button remains pressed at closed, the lid
stays seated, the opening direction/travel fits the mounting, repeated cycles
return reliably and later power-ons reapply the holding command without lifting.
If more adjustment is requested, the current fixed offset is
`CLOSE_OVERTRAVEL_DEGREES=3`; preserve an independent contact reference and do
not accumulate the offset into zero.

Keep software test claims separate from hardware observations. Do not mark the
physical issue resolved until the user confirms the assembled bin's behaviour.
