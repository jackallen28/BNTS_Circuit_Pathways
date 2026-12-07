Smart Bin showcase @VERSION@ for Windows 10 and 11
Circuit Pathways, Banyule Nillumbik Tech School
==================================================

A guided tour for teachers: how students build the smart bin, then program it in
Circuit Pathways. It runs on this laptop with the real bin plugged in by USB.
It needs no internet, no account and no install. It keeps nothing about anyone.


1. Open it
----------
Double-click "Smart Bin Showcase.exe". It opens full screen in Microsoft Edge.

The first time, Windows may say "Windows protected your PC" (the program isn't
signed). Click "More info", then "Run anyway". Windows only asks once.

You can keep the EXE anywhere: the Desktop, a USB stick or a folder. To pin it,
right-click it and choose "Pin to Start" or "Show more options > Pin to taskbar".


2. Plug in the bin
------------------
Plug the bin's USB cable into the laptop. The showcase finds it by itself
(a few seconds). If the screen says "The bin isn't connected", check the cable.

A clone Arduino (one with a CH340 chip) may need its driver: Windows Update
usually installs it the first time it is plugged in.


3. The first time with a bin: put the showcase program on it
------------------------------------------------------------
Press "Connect the Arduino" (top right of the first screen). It shows what the
showcase can see and lists the Arduinos plugged in. Choose the bin's (usually
there's only one) and press "Put the program on". It takes about 15 seconds.
Don't unplug the bin while it does this. You don't need the Arduino IDE or the
internet: the program is built into the app. Close the Arduino IDE first (only
one program can use the Arduino at a time).

If it doesn't go on from this laptop, put it on from any other computer: the
smartbin_showcase folder has the program and "Upload it yourself.txt" says how
(the Arduino IDE, or the ready-made .hex). The showcase connects to it the same.

To change the program (the lid's angles, say): edit smartbin_showcase.ino in
the smartbin_showcase folder, then press "Put the program on" again. A changed program is
compiled first, so the first time that needs the internet (it downloads the
Arduino tools, a few minutes).


4. Using it
-----------
The bin runs its demo while the showcase waits: a hand over the sensor opens
the lid. Press Begin for the tour. After that, one tap or click anywhere moves
on: nobody types anything. Finish (top right) goes back to the start, and so do
3 minutes with nobody touching it.

It works with touch, a mouse or a keyboard (Space or Enter moves on).


5. Closing it
-------------
On the first screen, press "Close the showcase" (top right), then tap it again.
With a keyboard: Alt+F4.

Closing it puts the bin back on its demo.


If something goes wrong
-----------------------
- The showcase keeps its things (the Arduino tools, its browser settings and a
  log, showcase.log) in:  %LOCALAPPDATA%\Circuit Pathways\Smart Bin showcase
  Deleting that folder starts it afresh (it downloads the Arduino tools again).
- If the bin isn't found: close the Arduino IDE (only one program can use the
  bin's port at a time), unplug the bin and plug it back in. "Connect the
  Arduino" says what is wrong, and lists the ports it can see.
- To try it in a window instead of full screen, make a shortcut to the EXE and
  add  -windowed  after its name (Properties > Target).
- To use a particular port:  "Smart Bin Showcase.exe" -bin COM5
- With no bin at all (to look at the screens):  "Smart Bin Showcase.exe" -dev
- It needs Microsoft Edge (every Windows 10 and 11 laptop has it) or Google Chrome.
