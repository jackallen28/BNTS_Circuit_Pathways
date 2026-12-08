# The Smart Bin showcase on a Windows laptop

The Smart Bin showcase (`docs/smartbin.md`) also runs as a single **EXE** on a Windows 10 or 11 laptop, touch screen or not, with
the real bin plugged in by USB. Nothing is installed and nothing needs admin. It keeps nothing about anyone.

## For the teacher

1. Get `SmartBinShowcase-VERSION-windows-x64.zip` (most laptops) or `...-windows-arm64.zip` (Arm laptops, such as Snapdragon), from the
   GitHub release or the **windows** CI job's artefact. Unzip it.
2. Double-click **Smart Bin Showcase.exe**. It opens full screen in Microsoft Edge (Chrome if there's no Edge). The first time, Windows may
   say *Windows protected your PC* (the EXE isn't signed): **More info**, then **Run anyway**.
3. Plug in the bin. The showcase finds the Arduino by itself.
4. If the Arduino doesn't have the showcase program yet, the first screen says so. **Connect the Arduino** (top right) shows what the
   showcase can see, lists the Arduinos plugged in, and **Put the program on** uploads the showcase program to the one chosen (about 15
   seconds; no Arduino IDE, no internet: the program is built into the EXE).
   Each port shows what Windows calls the board (*COM5 · USB-SERIAL CH340*). **If the Arduino isn't in the list:**
   - try another USB cable: some only charge, and carry no data;
   - close the Arduino IDE (only one program can use the port);
   - if Windows can see the board but has no driver for it (a clone with a CH340 chip, often, on a new laptop), the list says so and
     names the driver to install (CH340 from WCH, FTDI, CP210x, or the Arduino IDE for a real Arduino). That needs the internet once.
     A genuine Uno needs no driver on Windows 10 or 11.
5. To close it: **Close the showcase** (top right of the first screen), then tap it again. Or Alt+F4. Closing it puts the bin back on its demo.

`Read me.txt` in the zip says all this in more detail, with what to do if something goes wrong.

**The backup way:** the zip's `smartbin_showcase` folder (also on its own as `SmartBinShowcase-VERSION-arduino-program.zip`) has the
sketch, the ready-made `smartbin_showcase.hex` and `Upload it yourself.txt`: how to put it on from any other computer, with the Arduino IDE
or with avrdude (Mac and Windows commands). It is the same program, so the showcase connects to the bin afterwards.

## How it works

- The EXE is the same Go program (`cmd/circuitpathways`) built for Windows with `-H windowsgui` (no console window). Double-clicked, or run
  with only flags, it runs `circuitpathways desktop` (`cmd/circuitpathways/desktop.go`).
- It listens on `127.0.0.1:47823` (this computer only) with `CP_EDITION=smartbin`. A second copy finds the first through `/api/info` and
  just opens a window onto it.
- It opens Edge with `--kiosk` (Chrome too) and a browser profile of its own (in its data folder), so it gets its own window even when Edge
  is already open, with pinch-zoom and swipe-back turned off for touch screens. When that window closes, the program stops. `-windowed`
  opens an app window instead.
- Its folder is `%LOCALAPPDATA%\Circuit Pathways\Smart Bin showcase`: the Arduino tools (`tools\`), the browser profile and
  `showcase.log`.
- **The bin:** `internal/showcase/serial_windows.go` opens the COM port at 115200 baud, 8N1, DTR on (so opening it restarts the Uno, as on
  a Pi), and lists ports from `HKLM\HARDWARE\DEVICEMAP\SERIALCOMM` (USB Arduinos first, Bluetooth ports left out), plus the USB
  devices SetupAPI says are plugged in with an Arduino, CH340, FTDI, CP210x or Seeed vendor ID: their ports go first, with their names, and
  one with a driver problem (no COM port) is reported as `no_driver` in `GET /api/showcase/ports` (`devices`). If one port doesn't
  answer with the showcase program, it tries the next. `-bin COM5` picks one.
- **Putting the program on:** *Connect the Arduino* lists `GET /api/showcase/ports` and posts `/api/showcase/flash` (`{"port":"COM5"}`, a
  port from that list). The program lets go of the port and puts the ready-built `firmware/smartbin_showcase/smartbin_showcase.hex` (built
  into the EXE) on the Uno itself: `internal/showcase/upload.go` speaks the Uno bootloader's STK500 v1 (as avrdude's `arduino` programmer:
  DTR off and on to restart it, 115200 baud, then 57600 for an older bootloader), checks the chip is an ATmega328P, writes every page,
  reads it all back to check, then reconnects. If an answer goes missing or comes late (this happened over a virtual machine's USB), it gets back
  in step with the bootloader within its 1-second limit and does that page again; if the bootloader has given up, it restarts the board
  and starts again, up to 3 times. The screen shows how far it has got. If `smartbin_showcase.ino` beside the EXE has been
  changed, that one is compiled and uploaded with arduino-cli instead (downloaded the first time, with the AVR core and libraries).
- The Close button posts `/api/showcase/quit`. Both only exist in the desktop app (`server.Desktop`), not on a Pi.

## Building it

```
bash tools/build-windows.sh       # dist/windows/: the two zips, the EXEs on their own and SHA256SUMS
```

It cross-compiles from Linux (no cgo). With `llvm-rc` and `llvm-cvtres` (`apt-get install llvm`) the EXE gets the BNTS icon, its version
and a manifest (Windows 10/11, no admin, sharp on high-DPI screens), from `assets-src/windows/`. The CI job `windows` runs the Go tests on
a real Windows runner, then starts the EXE, checks it answers, opens Edge and closes when asked; `pi-bundle` builds the zips. A release
(a `VERSION` bump) attaches them.

`circuitpathways desktop -dev` (on Linux too) tries it with a pretend bin and no Arduino; `-no-browser` leaves the browser to you.

## What is tested, and what isn't

Tested: the Go code for Windows compiles for x64 and Arm; the port ranking, trying the next port, letting go of the port for an upload,
the single copy and Close (Go tests, on Linux and in CI on Windows); the screens' touch handling and the two-tap Close (Playwright, with
touch); the EXE starting, opening Edge and closing on a Windows runner (CI).

**Not yet tried:** the SetupAPI device list (it compiles for Windows, and its parsing is tested on Linux), the COM-port code with a real Arduino on a real Windows laptop (genuine Uno and a CH340 clone), putting the program on a
bin from the EXE (the built-in uploader is tested only against a pretend bootloader, in Go tests), Edge's kiosk on a real touch laptop, and the Arm build on an Arm laptop. Try these before a showcase day.
