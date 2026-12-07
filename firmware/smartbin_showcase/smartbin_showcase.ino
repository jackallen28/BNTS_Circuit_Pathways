// Smart Bin showcase program (Circuit Pathways). It lives on the showcase bin's Arduino Uno all the time.
//
// The showcase screens on the Raspberry Pi (or the Windows laptop) don't really upload code: they tell this program,
// over the USB cable, which test to run, so there's no waiting for a compile and an upload. It understands one line
// at a time (115200 baud):
//
//   MODE DEMO   the bin by itself: a hand opens the lid, and it closes 5 seconds after the hand goes. The OLED
//               screen (beside the bin, on the shield) invites people to wave at the bin, and thanks them. This is what it does when it starts,
//               and all it needs: with no computer plugged in at all, the bin still works.
//   MODE HELLO  the "Hello world" program: the OLED screen writes Hello world! one letter at a time
//   MODE BIN    the "ultrasonic bin" program: a hand opens the lid, and it closes 5 seconds later
//   PING        it answers with its name, version and mode
//
// It tells the Pi what happens: READY / PONG ..., MODE ..., LID OPEN|CLOSED, OLED <the words on the screen>,
// OLED MISSING (the screen didn't answer), SWITCH PRESSED|RELEASED, HOME ... (below) and, in the bin test, DIST <cm>
// twice a second. If the Pi says nothing for 10 minutes during a test, it goes back to the demo.
//
// The lid and its switch. The switch in the lid is pressed when the lid is shut: that is "home".
//   - When it starts with the switch pressed, the lid is already shut: the servo is left alone (HOME CLOSED).
//   - When it starts with the switch not pressed, the lid is open: it closes it slowly until the switch is pressed.
//   - Opening: the servo turns UP (a bigger angle) 90 degrees from where the switch was pressed.
//   - Closing: it turns back down, 1 degree at a time, and keeps going until the switch is pressed (HOME <angle>).
//     Then the servo lets go (no buzzing, no straining), and the lid rests on the switch.
//   - If it gets all the way to the end with no press, it stops there and says HOME FAILED (check the switch).
//   - A hand while it is closing opens it again.
//
// Wiring (Grove Base Shield on an Arduino Uno): Ultrasonic Ranger D7, lid servo D5, OLED screen (Grove OLED 1.12"
// V2.0, or the 0.96": see SCREEN_112 below) in any I2C port, and the lid switch between D2 and GND (no resistor: the
// pin's own pull-up is used, so it reads LOW when pressed). Change the numbers below if your bin is wired differently.
// It needs the Adafruit SSD1306 and Adafruit GFX libraries (Circuit Pathways' board tools install them): they draw
// the picture, and this program sends it to the 1.12" screen itself.

#include <Servo.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

const int RANGER_PIN = 7;   // Grove Ultrasonic Ranger, port D7
const int SERVO_PIN = 5;    // Grove servo (the lid), port D5
const int SWITCH_PIN = 2;   // a switch to GND, port D2 (yellow wire to the switch, black to its other side)
const int OLED_ADDRESS = 0x3C;   // the Grove OLED's I2C address

// The screen. true: Grove OLED 1.12" V2.0 (SH1107 chip, 128 x 128 dots). false: Grove OLED 0.96" (SSD1306, 128 x 64).
// The wrong one shows fuzz (random dots). If the words come out back to front or upside down, make SCREEN_FLIP true.
const bool SCREEN_112 = true;
const bool SCREEN_FLIP = false;

const int OPEN_DEGREES = 90;       // the lid opens this far UP from where the switch is pressed
const int OPEN_DIRECTION = 1;      // 1: opening is a bigger angle. -1 if your servo is mounted the other way round
const int CLOSED_GUESS = 0;        // where the lid is shut, until the switch has told it (it learns the real angle)
const int HAND_CM = 15;            // closer than this is a hand
const unsigned long OPEN_MS = 5000;        // the lid closes this long after the hand goes
const int OPEN_STEP = 3;           // degrees per 10 ms: the lid opens briskly (about 0.3 s)...
const int CLOSE_STEP = 1;          // ...and closes gently, checking the switch at every step
const unsigned long LET_GO_MS = 300;       // once shut, the servo holds for this long, then lets go
const int NEAR_READINGS = 2;       // a hand must be seen twice in a row (0.2 s): one stray echo doesn't open it
const unsigned long LETTER_MS = 140;       // Hello world! is written one letter at a time, this far apart
const unsigned long QUIET_MS = 600000UL;   // 10 minutes with no word from the Pi during a test: back to the demo

const int MODE_DEMO = 0;
const int MODE_HELLO = 1;
const int MODE_BIN = 2;

const char HELLO[] = "Hello\nworld!";   // two lines: at size 2 a letter is 12 dots wide, and the screen is 128

Servo lid;
Adafruit_SSD1306 oled(128, 64);
bool oledFound = false;
int mode = MODE_DEMO;
bool lidOpen = false;
int closedAngle = CLOSED_GUESS;   // where the switch was last pressed (learnt each time the lid shuts)
int lidAngle = CLOSED_GUESS;      // where the servo is now (it moves a little at a time, every 10 ms)
bool angleKnown = false;          // false until the servo has been told an angle (at the start, nobody knows)
bool lidShut = false;             // the switch stopped the lid: it is home, and the servo lets go
bool releasedSinceOpen = true;    // the switch must let go after opening, or a stuck switch would look like "shut"
int pressCount = 0;               // the switch has to be seen pressed twice in a row while closing
unsigned long shutAt = 0;
int nearCount = 0;
int letters = -1;             // in the Hello test: how many letters are on the screen (-1: not started)
unsigned long letterAt = 0;
unsigned long handSeenAt = 0;
unsigned long lastMeasure = 0;
unsigned long lastDistReport = 0;
unsigned long lastWord = 0;
long lastCm = 0;
bool switchDown = false;
unsigned long switchChangedAt = 0;   // (a switch bounces for a few milliseconds: a change counts once it has settled)
char line[24];
int lineLength = 0;

// Grove Ultrasonic Ranger: one pin sends a click, then listens for its echo.
long readCm(int pin) {
  pinMode(pin, OUTPUT);
  digitalWrite(pin, LOW);
  delayMicroseconds(2);
  digitalWrite(pin, HIGH);
  delayMicroseconds(5);
  digitalWrite(pin, LOW);
  pinMode(pin, INPUT);
  long us = pulseIn(pin, HIGH, 30000UL);
  return us / 58;
}

// The Grove OLED 1.12" V2.0 (SH1107). The Adafruit library draws the picture (128 x 64) in its memory; these send it to
// the middle of this 128 x 128 screen. (The SSD1306 library can't: the chips take different commands.)
const uint8_t SH1107_START[] = {
  0xAE,         // off while it is set up
  0xDC, 0x00,   // start at line 0
  0x81, 0x4F,   // brightness
  0x20,         // page by page
  0xA0, 0xC0,   // left to right, top to bottom (SCREEN_FLIP: 0xA1, 0xC8)
  0xA8, 0x7F,   // 128 lines
  0xD3, 0x00,   // no offset
  0xD5, 0x51,   // clock
  0xD9, 0x22,   // pre-charge
  0xDB, 0x35,   // VCOM level
  0xAD, 0x8A,   // its own power supply on
  0xA4, 0xA6    // show the memory, white on black
};

void sh1107Commands(const uint8_t *c, int n) {
  Wire.beginTransmission(OLED_ADDRESS);
  Wire.write(0x00);   // commands follow
  for (int i = 0; i < n; i++) Wire.write(c[i]);
  Wire.endTransmission();
}

// One row of 8 dots (a "page"), 128 across: from data, or blank when data is NULL.
void sh1107Page(uint8_t page, const uint8_t *data) {
  uint8_t at[] = {(uint8_t)(0xB0 + page), 0x00, 0x10};   // this page, column 0
  sh1107Commands(at, 3);
  for (int i = 0; i < 128; i += 16) {   // (the Uno's Wire sends at most 32 bytes at a time)
    Wire.beginTransmission(OLED_ADDRESS);
    Wire.write(0x40);   // dots follow
    for (int j = 0; j < 16; j++) Wire.write(data ? data[i + j] : 0);
    Wire.endTransmission();
  }
}

void startScreen() {
  if (!SCREEN_112) return;
  sh1107Commands(SH1107_START, sizeof(SH1107_START));
  if (SCREEN_FLIP) {
    uint8_t flip[] = {0xA1, 0xC8};
    sh1107Commands(flip, 2);
  }
  for (uint8_t page = 0; page < 16; page++) sh1107Page(page, NULL);   // clear all of it: no fuzz
  uint8_t on[] = {0xAF};
  sh1107Commands(on, 1);
}

// Show the picture.
void show() {
  uint8_t *picture = oled.getBuffer();
  if (!SCREEN_112 || picture == NULL) {   // the 0.96" screen (or ArduinoPath's simulator, which keeps its own)
    oled.display();
    return;
  }
  for (uint8_t page = 0; page < 8; page++) sh1107Page(page + 4, picture + page * 128);   // the middle 64 lines
}

// The demo's screen: a big word and a small line under it.
void demoScreen(bool thanks) {
  if (!oledFound) return;
  oled.clearDisplay();
  oled.setTextColor(SSD1306_WHITE);
  oled.setTextSize(2);
  oled.setCursor(0, 8);
  if (thanks) {
    oled.println(F("Thank you!"));
    oled.setTextSize(1);
    oled.setCursor(0, 40);
    oled.println(F("Closing in 5 seconds"));
  } else {
    oled.println(F("Smart bin"));
    oled.setTextSize(1);
    oled.setCursor(0, 40);
    oled.println(F("Wave at the bin!"));
  }
  show();
  Serial.println(thanks ? F("OLED Thank you!") : F("OLED Smart bin"));
}

void blankScreen() {
  if (!oledFound) return;
  oled.clearDisplay();
  show();
}

bool switchPressed() {
  return digitalRead(SWITCH_PIN) == LOW;
}

void setLid(bool open) {
  if (open == lidOpen) return;
  lidOpen = open;
  if (open) {
    lidShut = false;
    releasedSinceOpen = false;
  }
  pressCount = 0;
  Serial.println(open ? F("LID OPEN") : F("LID CLOSED"));   // (moveLid gets it there smoothly)
  if (mode == MODE_DEMO) demoScreen(open);
}

int openAngle() {
  return constrain(closedAngle + OPEN_DIRECTION * OPEN_DEGREES, 0, 180);
}

// The servo goes to angle (and holds it). The first time, nobody knows where it is, so it goes straight there.
void servoTo(int angle) {
  lidAngle = angle;
  angleKnown = true;
  lid.write(angle);
  if (!lid.attached()) lid.attach(SERVO_PIN);   // (write first, then attach: no jump to 90 on the way)
}

// One small step towards where the lid should be: smooth, not a jump.
void moveLid(unsigned long now) {
  if (!switchPressed()) releasedSinceOpen = true;
  if (lidOpen) {
    int target = openAngle();
    if (!angleKnown) servoTo(target);   // shut at the start: up it goes
    else if (!lid.attached()) servoTo(lidAngle);   // it let go when it shut: take hold where it is
    if (lidAngle == target) return;
    if (lidAngle < target) servoTo(min(lidAngle + OPEN_STEP, target));
    else servoTo(max(lidAngle - OPEN_STEP, target));
    return;
  }
  if (lidShut) {   // home: hold a moment, then let go
    if (lid.attached() && now - shutAt >= LET_GO_MS) lid.detach();
    return;
  }
  if (!angleKnown) {
    if (switchPressed()) {   // shut already, at the start: leave the servo alone
      lidShut = true;
      Serial.println(F("HOME CLOSED"));
      return;
    }
    servoTo(openAngle());   // open at the start: from open, close it until the switch is pressed
    return;
  }
  // closing: down one step at a time until the switch is pressed (twice in a row, so a bounce doesn't count)
  if (releasedSinceOpen && switchPressed()) pressCount++;
  else pressCount = 0;
  int end = OPEN_DIRECTION > 0 ? 0 : 180;
  if (pressCount >= 2 || lidAngle == end) {
    if (pressCount >= 2) {
      closedAngle = lidAngle;
      Serial.print(F("HOME "));
      Serial.println(lidAngle);
    } else {
      Serial.println(F("HOME FAILED"));   // all the way down and no press: the switch, or something in the way
    }
    lidShut = true;
    shutAt = now;
    return;
  }
  if (!lid.attached()) servoTo(lidAngle);
  servoTo(OPEN_DIRECTION > 0 ? max(lidAngle - CLOSE_STEP, end) : min(lidAngle + CLOSE_STEP, end));
}

void printMode() {
  if (mode == MODE_HELLO) Serial.println(F("MODE HELLO"));
  else if (mode == MODE_BIN) Serial.println(F("MODE BIN"));
  else Serial.println(F("MODE DEMO"));
}

void startMode(int m) {
  mode = MODE_DEMO;   // (so closing the lid below doesn't draw the demo's thank-you)
  setLid(false);
  mode = m;
  letters = -1;
  printMode();
  if (m == MODE_DEMO) demoScreen(false);
  else blankScreen();   // the student's program starts with a clean screen
  if (m == MODE_HELLO) {
    if (oledFound) letterAt = millis() + 400;
    else Serial.println(F("OLED MISSING"));
  }
}

void command() {
  line[lineLength] = 0;
  lastWord = millis();
  if (strcmp(line, "MODE DEMO") == 0) startMode(MODE_DEMO);
  else if (strcmp(line, "MODE HELLO") == 0) startMode(MODE_HELLO);
  else if (strcmp(line, "MODE BIN") == 0) startMode(MODE_BIN);
  else if (strcmp(line, "PING") == 0) {
    Serial.print(F("PONG SMARTBIN-SHOWCASE 4 "));
    printMode();
  } else if (lineLength > 0) {
    Serial.println(F("ERROR UNKNOWN"));
  }
  lineLength = 0;
}

void readSerial() {
  while (Serial.available() > 0) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      command();
    } else if (lineLength < 23) {
      line[lineLength] = c;
      lineLength++;
    }
  }
}

// The Hello test: one more letter of Hello world! on the screen.
void nextLetter(unsigned long now) {
  if (letters >= (int)strlen(HELLO) || now < letterAt) return;
  letters++;
  letterAt = now + LETTER_MS;
  oled.clearDisplay();
  oled.setTextColor(SSD1306_WHITE);
  oled.setTextSize(2);
  oled.setCursor(0, 16);
  for (int i = 0; i < letters; i++) oled.print(HELLO[i]);
  show();
  if (letters == (int)strlen(HELLO)) Serial.println(F("OLED Hello world!"));
}

void setup() {
  Serial.begin(115200);
  // (the servo isn't attached yet: moveLid finds home, using the switch)
  pinMode(SWITCH_PIN, INPUT_PULLUP);   // the pin's own pull-up: HIGH until the switch connects it to GND
  Serial.println(F("READY SMARTBIN-SHOWCASE 4"));   // first: the Pi hears it even if the screen is a problem
  // The screen. Without a time limit, a missing or badly plugged-in screen can leave the I2C wires stuck, and the
  // program would wait for it forever: so give up after 25 ms, and say so.
  Wire.begin();
  Wire.setWireTimeout(25000, true);
  if (oled.begin(SSD1306_SWITCHCAPVCC, OLED_ADDRESS, true, false)) {   // (false: Wire is started already)
    Wire.beginTransmission(OLED_ADDRESS);   // is a screen really there?
    oledFound = Wire.endTransmission() == 0;
  }
  if (oledFound) startScreen();
  if (oledFound) {
    demoScreen(false);
  } else {
    Serial.println(F("OLED MISSING"));
  }
}

void loop() {
  readSerial();
  unsigned long now = millis();

  // the switch: say when it is pressed or let go (only once it has stopped bouncing)
  bool down = digitalRead(SWITCH_PIN) == LOW;
  if (down == switchDown) {
    switchChangedAt = now;
  } else if (now - switchChangedAt >= 30) {
    switchDown = down;
    Serial.println(down ? F("SWITCH PRESSED") : F("SWITCH RELEASED"));
  }

  // the ranger: about ten times a second, in the demo and the bin test
  bool hand = false;
  if (mode != MODE_HELLO && now - lastMeasure >= 100) {
    lastMeasure = now;
    lastCm = readCm(RANGER_PIN);
    if (lastCm > 0 && lastCm < HAND_CM) nearCount++;   // (0: no echo at all, not a hand)
    else nearCount = 0;
    if (nearCount >= NEAR_READINGS) handSeenAt = now;
  }
  if (handSeenAt > 0 && now - handSeenAt < 150) hand = true;

  if (mode == MODE_HELLO) {
    // the Hello world program: the lid stays shut
    if (oledFound) nextLetter(now);
  } else {
    // the demo and the ultrasonic bin program: a hand opens the lid; it closes 5 seconds after the hand goes
    if (hand) setLid(true);
    else if (lidOpen && now - handSeenAt >= OPEN_MS) setLid(false);
    if (mode == MODE_BIN && now - lastDistReport >= 500) {
      lastDistReport = now;
      Serial.print(F("DIST "));
      Serial.println(lastCm);
    }
  }

  moveLid(now);

  // a test with no word from the Pi for a long time: back to the demo
  if (mode != MODE_DEMO && now - lastWord > QUIET_MS) startMode(MODE_DEMO);
  delay(10);
}
