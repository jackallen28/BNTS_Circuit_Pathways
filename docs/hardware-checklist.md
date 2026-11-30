# Real hardware test day

Do this before using a new release with a class. Automated tests already check the simulator, every project's and
course task's model answer, every Wiring Wizard test program, the courses, and the Pi relay. They use **pretend** boards
and a **pretend** Pi. This list checks what only real hardware can: the installer on a real Pi 5, uploading over USB, the
Serial Monitor, the Wiring Wizard's Test, PiPath on a Pi's real pins, the camera, and working with no network.

Set things up first with [test-day.md](test-day.md), and run its preflight. Allow about two hours. Tick each box. If
something goes wrong, see **When something goes wrong** at the end.

## What you need

- A **Raspberry Pi 5** (64-bit Raspberry Pi OS with the desktop) with Circuit Pathways installed (`sudo bash install.sh`).
- Boards: a **genuine Arduino Uno**, a **Nano clone (CH340 chip)**, a **NodeMCU**, an **ESP32 DevKit** and a **micro:bit**,
  with **USB cables that carry data** (some only charge).
- The **smart bin kit** (parts A to F), a servo, an HC-SR04 distance sensor, a push-button, LEDs, 220Ω and 10kΩ resistors,
  a buzzer, jumper wires and a breadboard. For Grove: a Base Hat and the Grove modules. For the Pi course: the Pi camera.

## 1. Start (the Pi)

- [ ] After the installer and a log out and in, **Circuit Pathways** opens by itself (or from the desktop icon), full screen.
- [ ] The welcome asks for a **first name** and **class**, then the **microcontroller**. Nothing else is asked.
- [ ] The home screen has **Free play**, **Getting started projects** and **Add course**. Close the window and open it
      again: it goes straight to the home screen, as the same student.
- [ ] `node tools/preflight.mjs http://localhost:8080` shows no failures (and **Pi Link is connected**).

## 2. Genuine Uno: the main path

Plug in the Uno and wire three LEDs as the Wiring Wizard shows.

- [ ] On the home screen press **Getting started projects**, then open **Blink & Traffic Lights**. The **Wiring Wizard** opens: the parts, then each wiring step with the
      breadboard picture and the safety reminder.
- [ ] On **Test it**, choose **On my real board**, press **Choose my board** and pick the Uno in the browser's box.
- [ ] Press **Test**. Each LED lights in turn: tick **I saw it work** for each, then **Start programming**.
- [ ] Fill in the blank and press **Run**: the on-screen LED blinks and the checklist ticks.
- [ ] Press **Upload**: "Uploading..." with a percentage, then **Uploaded ✓**. The real LED blinks.
- [ ] Delete a `;` and press **Check my code**: the Coach explains "A missing semicolon".
- [ ] Close the window and open Circuit Pathways again: open **Getting started projects** and the project: it opens
      on the same step, with your code.

## 3. The Serial Monitor (Uno)

- [ ] **Serial Chatbot**: fill in step 1 and **Upload**. Your message appears in the **Serial Monitor**.
- [ ] Do step 3, **Upload**, type in the Serial Monitor's box and press **Enter**: the board answers "You said: ...".
- [ ] Change the speed list to another speed and back to 9600: it reconnects each time.
- [ ] Unplug the board while the Serial Monitor is open: it says the board was unplugged.

## 4. Nano clone (CH340)

- [ ] **Settings**: choose **Arduino Nano**. Upload Blink. If it says the board **isn't answering**, tick **Old bootloader
      (most Nano clones)** and upload again.
- [ ] The Wiring Wizard's **Test** works on the Nano too, with the same setting.
- [ ] Windows: if no board appears in the browser's box, press **Can't see your board?** and try **the USB way**. If it
      still isn't there, the laptop needs the **CH340 driver** (IT).

## 5. NodeMCU (ESP8266) and ESP32

- [ ] **Settings**: **NodeMCU**. Upload Blink. If it says **Failed to connect**, hold the **FLASH** button while the
      upload starts.
- [ ] Serial Chatbot step 1 on the NodeMCU: the message shows in the Serial Monitor.
- [ ] **Phone-controlled LED**: upload, join the board's WiFi on a phone, open the address the project shows, and the
      buttons turn the LED on and off.
- [ ] **ESP32 DevKit**: Upload Blink (hold **BOOT** if it says **Failed to connect**), then Serial Chatbot step 1.
- [ ] **Web page** button (ESP boards only): design a page, press **Put it in my code**, upload, and open it from a phone.

## 5b. Courses, on real hardware

- [ ] Pick **Arduino Uno**. **Add course** shows **one** course. Add it: it is under **My courses**.
- [ ] *Skill up*: **Read a push-button**, **Read the ultrasonic sensor**, **Move a servo**. Wire each as the Wiring Wizard
      says, **Upload**, and check the real part does what the checks say. The servo's real angles for the bin's lid are written down.
- [ ] Build the bin (parts A to F). Do **a)** (button opens the lid), **b)** (a hand opens it) and **c)** (fill level: the
      sensor faces into the bin; check the percentage against a ruler). **d)** counts openings and lights the LED / beeps.
- [ ] Change to **ESP32**: three courses. Do the **scaffolded** course's LEDs: the phone joins the board's WiFi (the name
      and password are in ArduinoPath's **Settings > My WiFi**) and the page switches the LEDs. Then the integration steps.
- [ ] The **inquiry** course: its steps give goals, not blanks, and the **test log** and **checkpoint** guides read well.
- [ ] Change to **micro:bit**: the course opens, **Open MakeCode** goes to makecode.microbit.org (needs the internet), a
      program downloads to the micro:bit, and the servo moves with the **pins the course says (P0)**. Write down the
      pins the real bins use, and fix `content/courses-src/smart-bin-microbit.toml`.
- [ ] Change to **Raspberry Pi 5**: the Pi course. **a) Python control**: wire the servo to GPIO 12 and run it on **My Raspberry
      Pi**. Note any jitter (a Pi 5 uses software PWM) and whether `lid.detach()` stops it. Then **b)** and **c)** with the camera
      (choose **Ribbon** on the camera panel): the picture grid changes when you put a box in front.
- [ ] **Add a course file**: put a course `.json` on a USB stick, add it from the file chooser, and follow it. A broken
      file says what is wrong.

## 6. Parts, with the Wiring Wizard's Test on a real board

- [ ] **Button Night Light**: pressing the real button ticks its row by itself.
- [ ] **Light Theremin** (LDR and buzzer): the LDR row shows a live bar that moves with the light; the buzzer beeps.
- [ ] **Servo Dial**: the servo sweeps; the pot's bar follows the knob.
- [ ] **Parking Sensor** on an ESP board: the wiring steps include the two 10kΩ resistors for the echo pin, and the
      distance reading changes with your hand.
- [ ] **Weather Station**: the OLED shows "Hello!" and the DHT row shows a temperature.
- [ ] A **Grove** project (for example **Grove: Light It Up**): the wizard shows which shield port each module goes in,
      and the module works on the real board.

## 7. Saving and Reset

- [ ] A student's work is still there after closing and reopening Chromium, and after restarting the Pi.
- [ ] **Menu > Reset > Save my work to a file** downloads a zip (a `.circuit` and a `.pipath` file inside). In ArduinoPath,
      **Settings > My work > Open my work** brings a `.circuit` file back.
- [ ] **Start my work again** deletes the projects and progress but keeps the name, class and courses.
- [ ] **Remove my courses** clears the list and deletes added course files (`ls /var/lib/circuitpathways/courses`).
- [ ] **Next student** returns to the welcome screen with nothing left over (name, class, board, courses, work).

## 8. The Pi as the student's computer

- [ ] **Circuit Pathways** is in the Pi menu (Education) and on the desktop; double-click: it opens with no "Execute?" question.
- [ ] Restart the Pi and double-click the icon straight away: it says it's starting, then opens.
- [ ] In PiPath, **Run on: My Raspberry Pi** is already chosen, with no ID to type. Wire an LED on GPIO 17 with a 330Ω
      resistor, run `from gpiozero import LED` / `LED(17).blink()`: the real LED blinks, and **Stop** turns it off.
- [ ] A program that prints shows its output in the Output box; typing an answer to `input()` works.
- [ ] PiPath opens noticeably faster the second time. Note how long the first open takes.
- [ ] ArduinoPath uploads to a board (compiled on this Pi). If it says it can't use the USB port: `groups` should list
      `dialout`; if not, `sudo usermod -aG dialout <username>`, then log out and in.
- [ ] Optional, a USB webcam: the camera activities (Photo Booth) work on **My Raspberry Pi**.

## 9. Offline

- [ ] Unplug the network cable (and turn WiFi off). Everything above still works, except the **micro:bit** course's MakeCode.

## When something goes wrong

Write down three things and keep them with a photo of the screen:

1. **What you clicked**, and on which computer and board (for example "Pi 5, Nano clone, Upload in Blink step 2").
2. **What it said**: the message, the Coach's clue, or the **Output** tab under the Serial Monitor (select all, copy).
3. **Which computer and browser**, and the build line from the About box (for example "Pi 5, Chromium 131, Raspberry Pi pi-07,
   build 5e86a54").

Quick fixes to try first:

| What happens | Try this |
|---|---|
| No board in the browser's box | Another USB cable (some only charge), another USB port. Press **Can't see your board?** for tips and **the USB way**. |
| "The board isn't answering" (Uno / Nano) | Check the board in Settings. Nano clones: tick **Old bootloader**. |
| "Failed to connect" (ESP boards) | Hold **BOOT** / **FLASH** while the upload starts. |
| "Another program is using your board" | Close the Arduino IDE or any other Serial Monitor tab. |
| The Serial Monitor shows nothing | Check the speed matches `Serial.begin(...)`, and press the board's reset button. |
| **Run on my Pi** says the Pi is offline | `pilink status` and `pilink log` on the Pi. `sudo systemctl restart circuitpathways circuitpathways-pi`. |
| Anything else | `systemctl status circuitpathways` and `journalctl -u circuitpathways -n 50`. |
