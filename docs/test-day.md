# Test day: one Raspberry Pi 5, end to end

This is the page to follow when you first put Circuit Pathways on a real Pi. It takes about an hour (most of it
downloading). Then work down the [hardware checklist](hardware-checklist.md).

## What you need

- A **Raspberry Pi 5** with 64-bit Raspberry Pi OS **with the desktop**, a screen, keyboard and mouse, and the internet for
  the install.
- **Boards:** a genuine Arduino Uno, a Nano clone, a NodeMCU, an ESP32, a micro:bit, and **USB cables that carry data**
  (some only charge: if no board ever appears, change the cable first).
- The **smart bin kit** (parts A to F), a servo, an HC-SR04 distance sensor, a push-button, an LED and resistors, jumper
  wires and a breadboard; the **Pi camera** for the Pi course.
- The download: `circuitpathways-pi-VERSION.tar.gz` (the repository's **Releases**, or `bash tools/build-pi.sh`).

## 1. Install (about 30 minutes)

```bash
tar xzf circuitpathways-pi-*.tar.gz
```

```bash
cd circuitpathways-pi && sudo bash install.sh
```

Log out and in again. **Circuit Pathways** opens by itself. If not, open it from the desktop.

## 2. The preflight

```bash
sudo apt install -y nodejs   # once
```

```bash
node tools/preflight.mjs http://localhost:8080
```

It checks the program is up, PiPath has the headers Python needs, ArduinoPath may use USB, the five courses are there, a real
compile works, and Pi Link is connected to the real pins. Each failure says what to do. Fix them before going on.

## 3. Walk through it as a student

1. Welcome: type a name and class, pick **Arduino Uno**. The home screen has **Free play**, **Getting started projects**
   and **Add course**.
2. **Add course** shows **one** course (Arduino Workshop). Add it. Open *Read a push-button*, wire the real button, **Upload**.
3. **Menu > Change my microcontroller** to **ESP32**: three courses. To **micro:bit**: one. To **Raspberry Pi 5**: one.
4. On the Pi: **Getting started projects** (PiPath), run *Hello, Pi!*, then the Pi course's **a) Python control** with the
   servo on GPIO 12 and **Run on: My Raspberry Pi**.
5. **Menu > Reset**: *Save my work to a file*, then the others.

Then the [hardware checklist](hardware-checklist.md).
