# Stress test on the real bin (about 20 minutes)

Software soaking is in `validation/results/stress-simulation.txt`. This is the same idea on the real bin.
Watch the page (Servo command / HOME contact at rows) or USB serial at 115200. Stop and note the numbers if anything looks wrong.

1. **Power-cycle x 20.** Unplug at random moments, including mid-open and mid-close. Power-up with the lid shut must leave
   the servo alone (no movement). Power-up with the lid open must close it until the switch is pressed. Open, wait five seconds, close.
2. **Open spam.** Press Open lid 20 times quickly. It must restart the five-second timer, never fault.
3. **50 cycles.** Let it run. Each close: button pressed, lid flat. "HOME contact at" is the angle where the switch was pressed; note how much it moves from close to close.
4. **Hand test** (only if the hand sensor is connected): wave during open and during closing; it must reopen, then close.
5. **Wrong-direction safety.** Tick Reverse while closed, press Open. It may stop with a fault or the lid may
   not shut; it must not push hard for long. Untick Reverse and press Open: it recovers.
6. **Switch unplugged.** Disconnect the HOME switch, press Open. It must close to the end of travel, report a fault and go limp.
   Reconnect and press Open: it recovers.
7. **Servo supply.** Watch the Wi-Fi page during closes. If it drops, power the servo separately.
8. **Heat.** After 10 minutes closed, the servo should be only warm. The servo lets go when shut, so it should be cold; buzzing means it is not letting go.

Report: which step failed, the page's Servo command and HOME contact at values, and any serial lines starting with FAULT.
