# Smart bin: homing the lid with the switch

## Goal
When the Arduino starts, the lid finds its own "closed" position by using the push-button (micro limit) switch in the lid.
After that, `CLOSED_ANGLE` comes from the switch, not a guess, so the lid shuts fully without straining the servo.

## Hardware (as wired now)
| Part | Pin | Notes |
|---|---|---|
| Lid servo (Grove) | D5 | Hobby servo. It can't report its own position. |
| Lid switch, C leg | GND | Black wire of the D2 Grove port. |
| Lid switch, NO leg | D2 | Yellow wire of the D2 Grove port. `pinMode(2, INPUT_PULLUP)`: no resistor. |

- The switch reads **LOW when it is pressed**, which means the lid is fully closed. It reads HIGH when the lid is open.
- In the current program, **OPEN_ANGLE is 0 and CLOSED_ANGLE is 90**, so moving the lid towards closed means a bigger angle.

## Homing routine (in `setup()`, before `READY`)
1. **Start from a known, safe place.** A servo jumps to whatever angle it's given, and we don't know where the lid is, so open it first.
   Call `lid.write(OPEN_ANGLE)` *before* `lid.attach(SERVO_PIN)` (so it doesn't jump to 90° first), attach it, then wait about 600 ms.
2. **Creep towards closed.** Go from `OPEN_ANGLE` towards `HOME_LIMIT` (about 120°), 1° at a time, about 25 ms per step.
   After each step, check the switch.
3. **Debounce.** Count the switch as pressed only after 3 LOW readings in a row, about 5 ms apart.
4. **Found it.** When it's pressed:
   - set `closedAngle = angle + HOME_EXTRA`, where `HOME_EXTRA` is 0 to 2°. Try it on the real bin: just enough to hold the lid shut without the servo buzzing;
   - write `closedAngle`;
   - print `HOME OK <angle>` on serial.
5. **Not found.** If it reaches `HOME_LIMIT` with no press, the switch is unplugged or the lid is jammed:
   - use the old `CLOSED_ANGLE` (90);
   - print `HOME FAILED`;
   - carry on with the demo (never get stuck in `setup()`).
6. Then print `READY SMARTBIN-SHOWCASE <version>` as now.

If the switch is **already pressed at power-on**, step 1 opens the lid anyway, so the routine is the same every time.

## While it runs (optional, but useful)
- After the lid closes, if the switch isn't pressed within about 1 s, print `LID STUCK` (something is in the way).
- Keep sending `SWITCH PRESSED` / `SWITCH RELEASED` as now (`loop()` already debounces it for 30 ms).

## Where it goes in this repo
- `firmware/smartbin_showcase/smartbin_showcase.ino`:
  - turn `CLOSED_ANGLE` into a variable (`closedAngle`) set by homing;
  - `setLid(false)` writes `closedAngle`.
- Bump the version in **both** places, which must match:
  - `READY` / `PONG SMARTBIN-SHOWCASE 4` in the `.ino`;
  - `FirmwareVersion = "4"` in `internal/showcase/showcase.go`.
- Rebuild the ready-made program with `CIRCUITPATHWAYS_TOOLS=DIR bash tools/build_showcase_hex.sh`, and commit the `.hex` and `.hex.source`.
- Tests:
  - add a homing test to `tests/js/showcase-firmware.test.js`, using the simulator's `set: {digital: {2: 0}}` event to "press" the switch partway through the sweep;
  - check for `HOME OK`, and for `HOME FAILED` when it's never pressed.
- The Go link (`internal/showcase`) passes unknown lines through to the page, so `HOME ...` lines need no Go change.
  The screens can show them later if wanted.
- Update the wiring/protocol section of `docs/smartbin.md`.

## Not tested yet
None of this has run on the real bin. Try these on it:
- which way the servo turns;
- `HOME_EXTRA`;
- that the switch presses before the servo stalls.
