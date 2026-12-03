// Smart Bin showcase program (Circuit Pathways). It lives on the showcase bin's Arduino Uno all the time.
//
// The showcase screens on the Raspberry Pi don't really upload code: they tell this program, over the USB cable,
// which test to run, so there's no waiting for a compile and an upload. It understands one line at a time
// (115200 baud):
//
//   MODE DEMO   the bin by itself: a hand opens the lid (it closes 3 seconds after the hand goes), and the button
//               opens or closes it. The LED is on while the lid is open. This is what it does when it starts.
//   MODE LED    the "push-button and LED" program: the LED is on while the button is held down
//   MODE BIN    the "ultrasonic bin" program: a hand opens the lid, and it closes 3 seconds later
//   PING        it answers with its name, version and mode
//
// It tells the Pi what happens: READY / PONG ..., MODE ..., BUTTON DOWN|UP, LED ON|OFF, LID OPEN|CLOSED and, in the
// bin test, DIST <cm> twice a second. If the Pi says nothing for 10 minutes during a test, it goes back to the demo.
//
// Wiring (Grove Base Shield on an Arduino Uno): Ultrasonic Ranger D7, lid servo D5, button D2, LED D4.
// Change the numbers below if your bin is wired differently.

#include <Servo.h>

const int RANGER_PIN = 7;   // Grove Ultrasonic Ranger, port D7
const int SERVO_PIN = 5;    // Grove servo (the lid), port D5
const int BUTTON_PIN = 2;   // Grove button, port D2
const int LED_PIN = 4;      // Grove LED, port D4

const int OPEN_ANGLE = 0;          // the lid's angles: try them on your bin
const int CLOSED_ANGLE = 90;
const int HAND_CM = 15;            // closer than this is a hand
const unsigned long OPEN_MS = 3000;        // the lid closes this long after the hand goes
const unsigned long QUIET_MS = 600000UL;   // 10 minutes with no word from the Pi during a test: back to the demo

const int MODE_DEMO = 0;
const int MODE_LED = 1;
const int MODE_BIN = 2;

Servo lid;
int mode = MODE_DEMO;
bool lidOpen = false;
bool heldOpen = false;        // the button opened it (it stays open until the button is pressed again)
bool ledOn = false;
bool buttonDown = false;
unsigned long handSeenAt = 0;
unsigned long lastMeasure = 0;
unsigned long lastDistReport = 0;
unsigned long lastWord = 0;
long lastCm = 0;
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

void setLed(bool on) {
  if (on == ledOn) return;
  ledOn = on;
  digitalWrite(LED_PIN, on ? HIGH : LOW);
  Serial.println(on ? "LED ON" : "LED OFF");
}

void setLid(bool open) {
  if (open == lidOpen) return;
  lidOpen = open;
  lid.write(open ? OPEN_ANGLE : CLOSED_ANGLE);
  Serial.println(open ? "LID OPEN" : "LID CLOSED");
}

void printMode() {
  if (mode == MODE_LED) Serial.println("MODE LED");
  else if (mode == MODE_BIN) Serial.println("MODE BIN");
  else Serial.println("MODE DEMO");
}

void startMode(int m) {
  mode = m;
  heldOpen = false;
  setLid(false);
  setLed(false);
  printMode();
}

void command() {
  line[lineLength] = 0;
  lastWord = millis();
  if (strcmp(line, "MODE DEMO") == 0) startMode(MODE_DEMO);
  else if (strcmp(line, "MODE LED") == 0) startMode(MODE_LED);
  else if (strcmp(line, "MODE BIN") == 0) startMode(MODE_BIN);
  else if (strcmp(line, "PING") == 0) {
    Serial.print("PONG SMARTBIN-SHOWCASE 1 ");
    printMode();
  } else if (lineLength > 0) {
    Serial.println("ERROR UNKNOWN");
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

void setup() {
  Serial.begin(115200);
  pinMode(BUTTON_PIN, INPUT);
  pinMode(LED_PIN, OUTPUT);
  lid.attach(SERVO_PIN);
  lid.write(CLOSED_ANGLE);
  digitalWrite(LED_PIN, LOW);
  Serial.println("READY SMARTBIN-SHOWCASE 1");
}

void loop() {
  readSerial();
  unsigned long now = millis();

  // the button: say when it goes down or up
  bool pressed = digitalRead(BUTTON_PIN) == HIGH;
  bool justPressed = pressed && !buttonDown;
  if (pressed != buttonDown) {
    buttonDown = pressed;
    Serial.println(pressed ? "BUTTON DOWN" : "BUTTON UP");
  }

  // the ranger: about ten times a second, in the demo and the bin test
  bool hand = false;
  if (mode != MODE_LED && now - lastMeasure >= 100) {
    lastMeasure = now;
    lastCm = readCm(RANGER_PIN);
    if (lastCm > 0 && lastCm < HAND_CM) handSeenAt = now;
  }
  if (handSeenAt > 0 && now - handSeenAt < 150) hand = true;

  if (mode == MODE_LED) {
    // the push-button and LED program
    setLed(pressed);
  } else if (mode == MODE_BIN) {
    // the ultrasonic bin program
    if (hand) setLid(true);
    else if (lidOpen && now - handSeenAt >= OPEN_MS) setLid(false);
    setLed(lidOpen);
    if (now - lastDistReport >= 500) {
      lastDistReport = now;
      Serial.print("DIST ");
      Serial.println(lastCm);
    }
  } else {
    // the demo: a hand opens it; the button opens or closes it
    if (justPressed) {
      if (lidOpen) {
        heldOpen = false;
        setLid(false);
      } else {
        heldOpen = true;
        setLid(true);
      }
    }
    if (hand) setLid(true);
    else if (lidOpen && !heldOpen && now - handSeenAt >= OPEN_MS) setLid(false);
    setLed(lidOpen);
  }

  // a test with no word from the Pi for a long time: back to the demo
  if (mode != MODE_DEMO && now - lastWord > QUIET_MS) startMode(MODE_DEMO);
  delay(10);
}
