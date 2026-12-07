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
// OLED MISSING (the screen didn't answer), SWITCH PRESSED|RELEASED and, in the bin test, DIST <cm> twice a second. If the Pi says nothing for
// 10 minutes during a test, it goes back to the demo.
//
// Wiring (Grove Base Shield on an Arduino Uno): Ultrasonic Ranger D7, lid servo D5, OLED screen (Grove OLED 0.96")
// in any I2C port, and a switch between D2 and GND (no resistor: the pin's own pull-up is used, so it reads LOW when
// pressed). The switch is only reported for now: it doesn't move anything. Change the numbers below if your bin is
// wired differently.
// It needs the Adafruit SSD1306 and Adafruit GFX libraries (Circuit Pathways' board tools install them).

#include <Servo.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

const int RANGER_PIN = 7;   // Grove Ultrasonic Ranger, port D7
const int SERVO_PIN = 5;    // Grove servo (the lid), port D5
const int SWITCH_PIN = 2;   // a switch to GND, port D2 (yellow wire to the switch, black to its other side)
const int OLED_ADDRESS = 0x3C;   // the Grove OLED's I2C address

const int OPEN_ANGLE = 0;          // the lid's angles: try them on your bin
const int CLOSED_ANGLE = 90;
const int HAND_CM = 15;            // closer than this is a hand
const unsigned long OPEN_MS = 5000;        // the lid closes this long after the hand goes
const int OPEN_STEP = 3;           // degrees per 10 ms: the lid opens briskly (about 0.3 s)...
const int CLOSE_STEP = 1;          // ...and closes gently (about 0.9 s)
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
int lidAngle = CLOSED_ANGLE;  // where the servo is now (it moves a little towards the target every 10 ms)
int lidTarget = CLOSED_ANGLE;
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
  oled.display();
  Serial.println(thanks ? F("OLED Thank you!") : F("OLED Smart bin"));
}

void blankScreen() {
  if (!oledFound) return;
  oled.clearDisplay();
  oled.display();
}

void setLid(bool open) {
  if (open == lidOpen) return;
  lidOpen = open;
  lidTarget = open ? OPEN_ANGLE : CLOSED_ANGLE;   // (moveLid gets it there smoothly)
  Serial.println(open ? F("LID OPEN") : F("LID CLOSED"));
  if (mode == MODE_DEMO) demoScreen(open);
}

// One small step towards where the lid should be: smooth, not a jump.
void moveLid() {
  if (lidAngle == lidTarget) return;
  int step = lidOpen ? OPEN_STEP : CLOSE_STEP;
  if (lidAngle < lidTarget) lidAngle = min(lidAngle + step, lidTarget);
  else lidAngle = max(lidAngle - step, lidTarget);
  lid.write(lidAngle);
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
    Serial.print(F("PONG SMARTBIN-SHOWCASE 3 "));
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
  oled.display();
  if (letters == (int)strlen(HELLO)) Serial.println(F("OLED Hello world!"));
}

void setup() {
  Serial.begin(115200);
  lid.write(CLOSED_ANGLE);   // (before attach: it starts closed, with no jump)
  lid.attach(SERVO_PIN);
  pinMode(SWITCH_PIN, INPUT_PULLUP);   // the pin's own pull-up: HIGH until the switch connects it to GND
  Serial.println(F("READY SMARTBIN-SHOWCASE 3"));   // first: the Pi hears it even if the screen is a problem
  // The screen. Without a time limit, a missing or badly plugged-in screen can leave the I2C wires stuck, and the
  // program would wait for it forever: so give up after 25 ms, and say so.
  Wire.begin();
  Wire.setWireTimeout(25000, true);
  if (oled.begin(SSD1306_SWITCHCAPVCC, OLED_ADDRESS, true, false)) {   // (false: Wire is started already)
    Wire.beginTransmission(OLED_ADDRESS);   // is a screen really there?
    oledFound = Wire.endTransmission() == 0;
  }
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

  moveLid();

  // a test with no word from the Pi for a long time: back to the demo
  if (mode != MODE_DEMO && now - lastWord > QUIET_MS) startMode(MODE_DEMO);
  delay(10);
}
