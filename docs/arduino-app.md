# Circuit Pathways for Arduino (the Arduino-only app)

Just the Arduino part of Circuit Pathways, as an app of its own:
- the start screen, with only the Arduino boards (Uno, Nano and Mega);
- ArduinoPath, with the simulator, the Wiring Wizard and the Getting started projects (minus the ESP-only ones);
- the Arduino courses, and uploading to a real board.

There is no PiPath, no Pi Link and no showcase. It runs on:
- a Raspberry Pi 4 or 5 with **64-bit** Raspberry Pi OS;
- a 64-bit Linux computer or virtual machine, Intel/AMD or Arm (Ubuntu, Debian, Mint...).

It's the same program as the rest of Circuit Pathways (`circuitpathways arduino-app`, with the edition `arduino`).

## Install

1. Build the installer: `bash tools/build-arduino-app.sh`. It makes one file,
   `dist/Install-Circuit-Pathways-Arduino.sh`, holding the programs for arm64 and amd64.
2. Copy that file to the Pi or the VM.
3. Run it either way:
   - double-click it and choose **Execute in Terminal**;
   - or open a terminal and run:
     ```bash
     bash ~/Downloads/Install-Circuit-Pathways-Arduino.sh
     ```
   Run it as yourself, not with `sudo`.

It installs into your own home folder:
- the program, in `~/.local/lib/circuitpathways-arduino`;
- a **Circuit Pathways for Arduino** shortcut on the desktop and in the menu (Education / Programming);
- the Arduino tools (arduino-cli, the AVR core and the libraries), in `~/.local/share/circuitpathways-arduino/tools`.
  These need the internet once and take a few minutes.

It asks for your password only to do one of these, and it asks you first:
- add you to the `dialout` group, so the browser can talk to a USB board. Log out and in again afterwards.
- install Chromium, if there's no Chromium or Chrome.
- on Ubuntu, where Chromium is a snap, run `sudo snap connect chromium:raw-usb` so it can use USB boards.

Run the file again to update. To remove it:
```bash
bash Install-Circuit-Pathways-Arduino.sh uninstall
```
Uninstalling asks whether to keep the Arduino tools and the students' work.

Settings for testing:
- `CP_TOOLS=no`: no Arduino tools;
- `CP_START=no`: don't open it at the end;
- `CP_ASK=no`: answer no to every question.

## Using it

The shortcut opens Circuit Pathways in a window of its own (Chromium or Chrome, in a browser profile of the app's
own). Closing the window stops it. Opening the shortcut again while it's open just brings up another window.

Where things are kept:
- A student's name, class and work stay in that window's browser storage, on this computer, as they do on a Pi.
  The app always uses the same address (`127.0.0.1:47824`), so the work is still there next time.
- **Menu > Save my work to a file** makes a copy.
- The program keeps only its log, in `~/.local/share/circuitpathways-arduino/arduino-app.log`.

Uploading needs Chromium or Chrome, because Firefox can't talk to USB boards. On a VM, pass the board's USB device
through to the VM first (in VirtualBox: Devices > USB; in UTM or Parallels, the USB menu).

## What has been tested, and what hasn't

Tested here, in a Linux container (amd64):
- the installer, run as an ordinary user;
- the Arduino tools download;
- compiling for the Uno;
- the window opening, and closing it to stop the app;
- a second launch;
- uninstalling;
- the screens, in Chromium (`tests/e2e/arduino-app.spec.js`).

Not tested yet:
- a real Raspberry Pi;
- a real VM desktop (VirtualBox, UTM);
- snap Chromium on Ubuntu;
- uploading to a real board from this app (uploading uses the same code as the Pi's Circuit Pathways).
