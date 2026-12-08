#include <WiFi.h>
#include <WebServer.h>
#include <Preferences.h>
#include <ESP32Servo.h>
#include "bin_assets.h"
#include <stdlib.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <freertos/queue.h>
#if !defined(CONFIG_IDF_TARGET_ESP32C3)
#error "Build for ESP32-C3."
#endif
#if !ARDUINO_USB_CDC_ON_BOOT
#error "Enable USB CDC On Boot."
#endif

const int SERVO_PIN=5,BUTTON_PIN=0,FILL_PIN=6,HAND_PIN=7,STATUS_LED_PIN=4;
const int OPEN_ANGLE=70;   // the lid opens this far from where the switch was pressed (the working Uno sketch uses 70)
// Servo commands are degrees on ESP32Servo's usual 544..2400 us scale. The pulse range is 500..2500 us, so
// commands run a little BELOW 0 and ABOVE 180: if HOME sits at the end of the servo's travel the lid can still
// be pushed past the point where the button first closes (it is not clamped at 0).
const int CMD_MIN=-4,CMD_MAX=189,PWM_MIN_US=500,PWM_MAX_US=2500;
// Opening: the button must let go within this much travel past HOME. Servo lag, switch hysteresis and the servo
// dead band all delay the release, so this is generous; only a lid that never releases is a fault.
const int UNKNOWN_CMD=-1000,PWM_LATCH_MS=25,OPEN_STEP=3,CLOSE_STEP=3,NEAR_READINGS=2;
const unsigned long OPEN_TIME_MS=5000,STEP_MS=10,LET_GO_MS=300,HAND_HOLD_MS=150;
const unsigned long WARMUP_MS=1000,SWITCH_STABLE_MS=50;
const unsigned long SERVO_SETTLE_MS=600;
const unsigned long HAND_FRESH_MS=250,FILL_FRESH_MS=2500;
const int HAND_LIMIT_MM=150;   // closer than 15 cm is a hand (as on the Uno)
const char *AP_NAME="Bin-Monitor",*AP_PASSWORD="BinMonitor123";
enum class State {BOOT,HOMING,READY,OPENING,OPEN,CLOSING,COOLDOWN,FAULT};
enum class LidAction {OPEN,DIRECTION};
struct LidCommand {LidAction action;bool reversed;};
struct Calibration {uint32_t version;int32_t emptyMm;int32_t fullMm;};
struct ServoSettings {uint32_t version;uint32_t reversed;};
struct HomePosition {uint32_t version;int32_t command;};
struct Status {
 const char *label,*note,*fault;
 int lid,angle,handMm,fillMm,percent,emptyMm,fullMm,closeSeconds,servoCmd,homeCmd;
 bool pressed,held,closed,homed,reversed,directionEditable,canOpen;
};
Servo lidServo;
WebServer server(80);
Preferences preferences;
State state=State::BOOT;
Calibration calibration={1,203,9};
ServoSettings servoSettings={5,0}; // Installed mechanism: normal opens toward increasing commands.
QueueHandle_t calibrationQueue=nullptr,lidCommandQueue=nullptr,directionCommandQueue=nullptr;
portMUX_TYPE statusMux=portMUX_INITIALIZER_UNLOCKED;
Status sharedStatus={};
const char *note="Ready for an open / timed close cycle",*fault="";
unsigned long stateAt=0,lastStepAt=0,lastPingAt=0,lastHandAt=0,lastFillAt=0;
unsigned long closedAt=0,lastLogAt=0,switchEdgeAt=0;
bool preferencesOk=false,controllerReady=false,switchKnown=false,lastSwitchHigh=false;
bool handOk=false,fillOk=false,haveFill=false,holdFill=false,homeConfirmed=false,homed=false;
bool initialFillPending=true,pingHandNext=true,servoCommanded=false,positionKnown=false;
bool homeLearned=false,holdingClosed=false;
bool lidWanted=false,lidShut=false,releasedSinceOpen=true,openRequested=false,closeEndWaiting=false;
int pressCount=0,nearCount=0;
unsigned long handSeenAt=0,lastHandSample=0;
unsigned long closeEndAt=0;
int handMm=-1,fillMm=-1,fillPercent=0,servoAngle=90,homeServoAngle=90,targetOpen=180;
int servoPwmBits=0;
int samples[3]={},sampleCount=0;

bool rawClosed(){return digitalRead(BUTTON_PIN)==HIGH;}
bool stableClosed(){
 bool pressed=rawClosed();
 if(!switchKnown||pressed!=lastSwitchHigh){switchKnown=true;lastSwitchHigh=pressed;switchEdgeAt=millis();}
 return pressed&&millis()-switchEdgeAt>=SWITCH_STABLE_MS;
}
bool validCalibration(int e,int f){return e>=2&&e<=600&&f>=2&&f<=600&&e>=f+10;}
bool validServoSettings(const ServoSettings &s){return s.version==5&&s.reversed<=1;}
bool validHome(const HomePosition &h){return h.version==2&&h.command>=CMD_MIN&&h.command<=CMD_MAX;}
int openingSign(){return servoSettings.reversed?-1:1;}
int openCommand(){return constrain(homeServoAngle+openingSign()*OPEN_ANGLE,CMD_MIN,CMD_MAX);}
int shutGuess(){return servoSettings.reversed?180:0;}   // where the lid is shut until the switch has said (it learns the real angle)
int closeLimit(){return servoSettings.reversed?CMD_MAX:CMD_MIN;}
int commandToUs(int angle){return 544+(int)lround(angle*1856.0/180.0);}
bool handFresh(){return handOk&&millis()-lastHandAt<=HAND_FRESH_MS;}
bool handDetected(){return handFresh()&&handMm<=HAND_LIMIT_MM;}
void forgetFill(){fillOk=false;sampleCount=0;}
bool movingOrOpen(){return state==State::HOMING||state==State::OPENING||state==State::OPEN||state==State::CLOSING;}
bool displayFill(){return haveFill&&state!=State::FAULT&&(movingOrOpen()?holdFill:(homeConfirmed&&rawClosed()&&fillOk&&millis()-lastFillAt<=FILL_FRESH_MS));}
int relativeAngle(){return constrain(openingSign()*(servoAngle-homeServoAngle),0,OPEN_ANGLE);}
void fail(const char *reason){
 lidServo.detach();positionKnown=false;holdingClosed=false;state=State::FAULT;fault=reason;
 note="Not closed. Check the switch/travel; Open retries HOME before opening";
 homeConfirmed=false;homed=false;holdFill=false;forgetFill();lidShut=false;
 Serial.print("FAULT: ");Serial.println(reason);
}
// ledcReadFreq() reports 0 until the first duty value has been latched, which takes one 20 ms PWM period.
bool servoPwmRunning(){delay(PWM_LATCH_MS);const uint32_t hz=ledcReadFreq(SERVO_PIN);return lidServo.attached()&&hz>=40&&hz<=60;}
bool moveServoRaw(int angle){
 if(angle<CMD_MIN||angle>CMD_MAX){fail("Servo travel limit reached");return false;}
 // ESP32Servo ignores writes before attach; attach then write the target immediately.
 // ESP32Servo's default 10-bit PWM has 19.5 us steps (about 1.9 degrees), so neighbouring 1-degree commands
 // collapse into one pulse and a 3-degree push is sometimes 1.9 and sometimes 3.8 degrees. Use the C3's
 // finest timer (14-bit, 1.2 us) and fall back only if the PWM cannot be set up that way.
 if(lidServo.attached())lidServo.writeMicroseconds(commandToUs(angle));
 else{
  // ESP32Servo reports attached() even when the LEDC timer rejected the setup, so confirm real 50 Hz output.
  static const int widths[]={14,12,10};
  bool running=false;
  for(int bits:widths){
   lidServo.setTimerWidth(bits);lidServo.attach(SERVO_PIN,PWM_MIN_US,PWM_MAX_US);
   if(lidServo.attached()){lidServo.writeMicroseconds(commandToUs(angle));if(servoPwmRunning()){running=true;servoPwmBits=bits;break;}}
   lidServo.detach();
  }
  if(!running){fail("Servo PWM could not attach");return false;}
 }
 servoAngle=angle;servoCommanded=true;positionKnown=true;return true;
}
// ---- Lid logic: a port of the Smart Bin showcase sketch that already works on the real bin (Arduino Uno) ------------
//   * Power-up with the HOME switch pressed: the lid is already shut, so the servo is left alone (it is not even
//     switched on). Power-up with the switch not pressed: the lid is open, so it is closed until the switch is pressed.
//   * Opening: the servo turns OPEN_DEGREES away from the angle where the switch was last pressed, 3 degrees per 10 ms.
//   * A hand (or the Open button) opens it; it closes 5 seconds after the hand goes (and after it has finished opening).
//   * Closing: it turns back 3 degrees per 10 ms and keeps going, even below 0, until the switch is seen pressed twice in
//     a row. That angle is remembered as the new "shut" angle. A switch that was already pressed when the lid opened
//     must let go first, or a stuck switch would look like "shut".
//   * Once shut the servo holds for 300 ms, then lets go (no buzzing). A hand while it is closing opens it again.
//   * No press by the end of the travel: the motor stops (HOME fail); Open tries again.
void saveReference(){
 HomePosition saved={2,homeServoAngle};HomePosition previous={};
 const bool same=preferencesOk&&preferences.getBytes("homePWM",&previous,sizeof(previous))==sizeof(previous)&&validHome(previous)&&previous.command==saved.command;
 if(!same&&preferencesOk)preferences.putBytes("homePWM",&saved,sizeof(saved));
}
void setLidOpen(bool open){
 if(open==lidWanted)return;
 lidWanted=open;pressCount=0;closeEndWaiting=false;
 if(open){
  if(!movingOrOpen())holdFill=displayFill();
  lidShut=false;releasedSinceOpen=false;homeConfirmed=false;holdingClosed=false;fault="";forgetFill();
  note="Opening";
 }else{
  forgetFill();note="Closing until the HOME button is pressed";
 }
}
void startCycle(){openRequested=true;}   // the Open button counts as a hand
void executeLidCommand(const LidCommand &c){
 if(c.action==LidAction::OPEN){startCycle();return;}
 if(state!=State::FAULT&&state!=State::READY&&state!=State::COOLDOWN){note="Wait for HOME or a stopped motor before changing direction";return;}
 ServoSettings requested={5,c.reversed?1U:0U};
 if(!preferencesOk||preferences.putBytes("homeDir",&requested,sizeof(requested))!=sizeof(requested)){note="Direction could not be saved";return;}
 servoSettings=requested;
 // the angle that was learnt belongs to the old direction: forget it, the next close finds it again
 if(preferencesOk)preferences.remove("homePWM");
 homeLearned=false;homeServoAngle=shutGuess();positionKnown=false;   // like a fresh start: the next open goes straight to its angle
 note="Direction saved";
}
void applyLidCommand(){
 LidCommand c;
 if(directionCommandQueue&&xQueueReceive(directionCommandQueue,&c,0)==pdPASS)executeLidCommand(c);
 if(lidCommandQueue&&xQueueReceive(lidCommandQueue,&c,0)==pdPASS)executeLidCommand(c);
}
// Hands: two near readings in a row (a stray echo does not open it). Called whenever a new reading arrives.
void sampleHand(unsigned long now){
 if(lastHandAt==lastHandSample)return;
 lastHandSample=lastHandAt;
 if(handDetected())nearCount++;else nearCount=0;
 if(nearCount>=NEAR_READINGS)handSeenAt=now;
}
// One small step toward where the lid should be (every 10 ms).
void moveLid(unsigned long now,bool pressed){
 if(!pressed)releasedSinceOpen=true;
 if(lidWanted){
  const int target=openCommand();
  if(!positionKnown){if(!moveServoRaw(target))return;}              // shut at the start: up it goes
  else if(!lidServo.attached()){if(!moveServoRaw(servoAngle))return;} // it let go when it shut: take hold where it is
  if(servoAngle!=target){
   const int step=min(OPEN_STEP,abs(target-servoAngle));
   if(!moveServoRaw(servoAngle+(target>servoAngle?step:-step)))return;
  }
  if(servoAngle==target){if(state!=State::OPEN){state=State::OPEN;stateAt=now;note="Open; closes in five seconds";}}
  else if(state!=State::OPENING){state=State::OPENING;stateAt=now;}
  return;
 }
 if(lidShut){   // home: hold a moment, then let go
  if(state==State::COOLDOWN&&now-closedAt>=LET_GO_MS){
   lidServo.detach();holdingClosed=false;state=State::READY;stateAt=now;
   note="Closed at HOME";
  }
  return;
 }
 if(!positionKnown){
  if(pressed){   // shut already at the start: leave the servo alone
   lidShut=homed=homeConfirmed=true;closedAt=now;state=State::READY;stateAt=now;note="Closed at HOME";return;
  }
  state=State::HOMING;stateAt=now;note="Lid open at start: closing until the HOME button is pressed";
  releasedSinceOpen=false;       // a switch glitch must not pass for "shut": the lid has to be seen letting go first
  moveServoRaw(openCommand());   // open at the start: from open, close it until the switch is pressed
  return;
 }
 // closing: back one step at a time until the switch is pressed (twice in a row, so a bounce does not count)
 if(state!=State::CLOSING&&state!=State::HOMING){state=homed?State::CLOSING:State::HOMING;stateAt=now;}
 if(releasedSinceOpen&&pressed)pressCount++;else pressCount=0;
 const int end=closeLimit();
 if(pressCount>=2){
  homeServoAngle=servoAngle;homeLearned=true;saveReference();
  lidShut=homed=homeConfirmed=true;holdingClosed=lidServo.attached();closedAt=now;state=State::COOLDOWN;stateAt=now;
  note="Closed at HOME; servo holding for a moment";fault="";return;
 }
 if(servoAngle==end){   // all the way and no press: give the servo a moment to arrive, then stop
  if(!closeEndWaiting){closeEndWaiting=true;closeEndAt=now;}
  else if(now-closeEndAt>=SERVO_SETTLE_MS)fail("HOME button not pressed at the servo travel limit");
  return;
 }
 closeEndWaiting=false;
 if(!lidServo.attached()&&!moveServoRaw(servoAngle))return;
 const int step=min(CLOSE_STEP,abs(servoAngle-end));
 moveServoRaw(servoAngle-openingSign()*step);
}
void updateLid(){
 const bool steady=stableClosed();const unsigned long now=millis();const bool pressed=rawClosed();
 sampleHand(now);
 if(state==State::BOOT){if(now-stateAt>=WARMUP_MS){state=State::HOMING;stateAt=lastStepAt=now;}else return;}
 if(state==State::FAULT){
  if(!openRequested)return;
  // Open after a stopped-motor fault: start again from the beginning
  openRequested=false;fault="";lidWanted=false;lidShut=false;positionKnown=false;releasedSinceOpen=true;
  setLidOpen(true);
 }
 const bool hand=handSeenAt>0&&now-handSeenAt<HAND_HOLD_MS;
 if(hand||openRequested){
  openRequested=false;
  if(state==State::OPEN)stateAt=now;   // a hand keeps it open
  setLidOpen(true);
 }else if(lidWanted&&state==State::OPEN&&now-stateAt>=OPEN_TIME_MS)setLidOpen(false);   // 5 s after the hand goes
 if(now-lastStepAt<STEP_MS)return;
 lastStepAt=now;
 // at the very start a pressed switch must be steady before the lid is called shut
 moveLid(now,positionKnown||lidWanted?pressed:steady);
}

unsigned long pingGrove(int pin) {
  pinMode(pin, OUTPUT);

  digitalWrite(pin, LOW);
  delayMicroseconds(2);

  digitalWrite(pin, HIGH);
  delayMicroseconds(5);

  digitalWrite(pin, LOW);
  pinMode(pin, INPUT_PULLDOWN);

  return pulseIn(pin, HIGH, 30000UL);
}

void readHand() {
  const unsigned long duration = pingGrove(HAND_PIN);

  handMm = duration
               ? (int)(duration * 10UL / 58UL)
               : -1;

  handOk = duration != 0 &&
           handMm >= 2 &&
           handMm <= 5000;

  lastHandAt = millis();
}

void readFill() {
  const unsigned long duration = pingGrove(FILL_PIN);

  const int mm = duration
                     ? (int)(duration * 10UL / 58UL)
                     : -1;

  if (mm < 2 || mm > 600) {
    forgetFill();
    return;
  }

  samples[sampleCount % 3] = mm;

  if (++sampleCount < 3) return;
  if (sampleCount >= 6) sampleCount = 3;

  const int a = samples[0];
  const int b = samples[1];
  const int c = samples[2];

  fillMm = max(min(a, b), min(max(a, b), c));

  fillPercent = constrain(
      (calibration.emptyMm - fillMm) * 100 /
          (calibration.emptyMm - calibration.fullMm),
      0, 100);

  fillOk = haveFill = true;
  lastFillAt = millis();
}

void readSensors() {
  const unsigned long now = millis();

  if (state == State::COOLDOWN ||
      now - lastPingAt < 100) {
    return;
  }

  const bool canReadFill =
      state == State::READY &&
      homeConfirmed &&
      rawClosed() &&
      now - closedAt >= 750;

  lastPingAt = now;

  if (canReadFill &&
      (initialFillPending || !pingHandNext)) {
    readFill();
    pingHandNext = true;
  } else {
    readHand();
    pingHandNext = false;
  }

  if (!canReadFill) {
    forgetFill();
  }
}

void updateInitialFill() {
  if (!initialFillPending ||
      (state != State::READY &&
       state != State::COOLDOWN)) {
    return;
  }

  if (fillOk) {
    initialFillPending = false;
    note = "Ready";
  } else if (millis() - closedAt >= 3000) {
    initialFillPending = false;
    note = "Closed at HOME";
  }
}

void applyCalibration() {
  Calibration requested;

  if (xQueueReceive(calibrationQueue, &requested, 0) != pdPASS) {
    return;
  }

  if ((state != State::READY &&
       state != State::COOLDOWN) ||
      !homeConfirmed || !rawClosed()) {
    note = "Calibration not saved: close the lid and retry";
    return;
  }

  if (!preferencesOk ||
      preferences.putBytes(
          "cal", &requested, sizeof(requested)) != sizeof(requested)) {
    note = "Calibration could not be saved";
    return;
  }

  calibration = requested;

  haveFill = false;
  holdFill = false;
  forgetFill();

  initialFillPending = true;
  closedAt = millis();

  note = "Calibration saved; collecting fresh fill readings";
}

const char *stateLabel(){
 switch(state){
  case State::BOOT:return "Starting";
  case State::HOMING:return "Finding closed HOME";
  case State::READY:return homeConfirmed&&rawClosed()?"Closed at HOME":"Finding closed HOME";
  case State::OPENING:return "Opening";
  case State::OPEN:return "Open";
  case State::CLOSING:return "Closing to HOME";
  case State::COOLDOWN:return rawClosed()?"Closed at HOME":"Finding closed HOME";
  case State::FAULT:return "Motor stopped";
 }
 return "Ready";
}
void updateStatusLed(){
 const bool due=state==State::HOMING||state==State::CLOSING||(state==State::OPEN&&millis()-stateAt>=OPEN_TIME_MS);
 int value=LOW;
 if(rawClosed())value=LOW;
 else if(state==State::OPENING)value=HIGH;
 else if(due&&!rawClosed())value=(millis()/125UL)%2;
 else if(state==State::OPEN)value=HIGH;
 digitalWrite(STATUS_LED_PIN,value);
}
void publishStatus(){
 Status s={};const bool valid=displayFill();s.label=stateLabel();s.note=note;s.fault=fault;
 const bool atHome=rawClosed()&&state!=State::FAULT;
 s.angle=atHome?0:positionKnown&&homed&&state!=State::FAULT?relativeAngle():-1;
 if(!rawClosed()&&s.angle==0)s.angle=-1;
 s.lid=atHome?0:s.angle>0?1:-1;
 s.handMm=handFresh()?handMm:-1;s.fillMm=valid?fillMm:-1;s.percent=valid?fillPercent:-1;
 s.emptyMm=calibration.emptyMm;s.fullMm=calibration.fullMm;s.pressed=rawClosed();
 s.closed=homeConfirmed&&s.pressed&&(state==State::READY||state==State::COOLDOWN);
 s.held=valid&&movingOrOpen();s.homed=homed;s.reversed=servoSettings.reversed!=0;
 s.directionEditable=s.closed||state==State::FAULT;
 s.canOpen=controllerReady;
 s.servoCmd=positionKnown&&lidServo.attached()?servoAngle:UNKNOWN_CMD;s.homeCmd=homeLearned?homeServoAngle:UNKNOWN_CMD;
 if(state==State::OPEN&&millis()-stateAt<OPEN_TIME_MS)s.closeSeconds=(OPEN_TIME_MS-(millis()-stateAt)+999)/1000;
 portENTER_CRITICAL(&statusMux);sharedStatus=s;portEXIT_CRITICAL(&statusMux);
}
void logStatus(){
 if(millis()-lastLogAt<500)return;
 lastLogAt=millis();
 Serial.printf("Lid=%s | Servo=%d (%d us, %s %d-bit) | HomeContact=%d | Switch=%d | Hand=%d | Fault=%s\n",stateLabel(),servoAngle,commandToUs(servoAngle),lidServo.attached()?"PWM on":"PWM off",servoPwmBits,homeLearned?homeServoAngle:UNKNOWN_CMD,rawClosed(),handFresh()?handMm:-1,fault);
}
void controlTask(void *){
 for(;;){applyLidCommand();applyCalibration();readSensors();updateLid();updateInitialFill();updateStatusLed();publishStatus();logStatus();vTaskDelay(1);}
}

const char PAGE[] PROGMEM = R"HTML(
<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>BNTS Smart Bin</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;font:15px "Segoe UI",Tahoma,sans-serif;color:#183a50;background:radial-gradient(ellipse at 15% 15%,#8de5cf,transparent 55%),linear-gradient(135deg,#215d99,#549cc6 55%,#164865);padding:22px}
.window{max-width:1000px;margin:auto;padding:7px;border:1px solid #c5efff;border-radius:9px;background:#c6e8f58c;box-shadow:0 12px 45px #102e5d77}.bar{padding:5px 10px 11px;display:flex;justify-content:space-between;gap:12px;color:#103957}main{background:#f1f7fc;border:1px solid #6288a7;border-radius:4px;padding:24px}
header{display:flex;align-items:center;justify-content:space-between;gap:20px}h1{font-size:30px;font-weight:400;margin:0 0 6px}p{line-height:1.5}.school{background:white;padding:12px;border:1px solid #abc0cf;font-size:12px;letter-spacing:1px}.school b{display:block;font-size:22px;letter-spacing:2px}.tiles{color:#0dbcc3;letter-spacing:5px}
.grid{display:grid;grid-template-columns:1fr 1fr;margin-top:22px;border:1px solid #9eb8ce;border-radius:5px;background:white;overflow:hidden}.drawing{background:linear-gradient(#e6f6ff,#f9fcff);padding:12px;text-align:center}.bin-scene{height:380px;position:relative;touch-action:none}.bin-scene canvas{display:block;width:100%;height:100%}.model-state{position:absolute;inset:40% 10% auto;font-size:13px;color:#597182}.cutaway-toggle{display:flex;justify-content:center;align-items:center;gap:7px;font-size:12px;margin:12px 0 3px}.cutaway-toggle input{width:auto}.model-state[hidden]{display:none}.caption{font-size:12px;color:#597182}.data{padding:25px}.number{font-size:72px;color:#175c89;line-height:1.2}.badge{display:inline-block;padding:5px 12px;border:1px solid #94adc1;border-radius:15px;background:linear-gradient(white,#d9eafa)}dl{display:grid;grid-template-columns:1fr 1fr;gap:12px}dd{margin:0;text-align:right}dt{color:#607485}.notice{min-height:44px;padding:10px;background:#edf6fd;border:1px solid #c3d9ea;border-radius:3px}.error{color:#a12323}
fieldset{border:1px solid #a8bdcf;border-radius:4px;margin-top:20px;padding:16px}.settings{display:flex;gap:14px;align-items:end;flex-wrap:wrap}label{display:grid;gap:5px}input{width:135px;padding:7px;border:1px solid #8ba1b7;border-radius:2px;font:inherit}button{padding:8px 18px;font:inherit;color:#193e5a;border:1px solid #7899b4;border-radius:4px;background:linear-gradient(#fff,#d5e9f8);cursor:pointer}button:disabled{opacity:.6}.direction-toggle{display:flex;align-items:center;gap:8px}.direction-toggle input{width:auto}.push-setting{display:flex;align-items:center;gap:8px;margin-top:12px}.push-setting input{width:72px}.small{font-size:12px;color:#607485}.legend{font-size:13px;margin-top:14px}.g{color:#23884f}.y{color:#b47700}.r{color:#bd3434}footer{padding-top:16px;font-size:12px;color:#61788b}#level{transition:transform .65s,opacity .3s}
@media(max-width:650px){body{padding:8px}main{padding:16px}.grid{grid-template-columns:1fr}.bin-scene{height:290px}.data{padding:18px}.school{font-size:9px}.school b{font-size:15px}h1{font-size:25px}.number{font-size:60px}}
@media(prefers-reduced-motion:reduce){#level{transition:none}}
</style>
<div class="window"><div class="bar"><span>Arduino Path · Smart Bin</span><span id="connection">Connecting…</span></div>
<main><header><div><h1>Smart Bin Monitor</h1><div>Live lid status and estimated fill height</div></div>
<div class="school"><div class="tiles" aria-hidden="true">■ ■ <span style="color:#784a90">■</span> ■</div>BANYULE NILLUMBIK<b>TECH SCHOOL</b></div></header>
<div class="grid"><div class="drawing">
<div id="binScene" class="bin-scene" role="img" aria-label="New red smart bin with a black top and hinged flap"><span id="modelState" class="model-state">Loading bin model…</span></div><div class="caption">Your new bin design · drag to rotate</div><label class="cutaway-toggle"><input id="cutaway" type="checkbox" checked>Show fill cutaway</label></div>
<div class="data"><span class="badge" id="state">Starting</span><div class="number" id="percent">—</div>
<div id="reading">Waiting for a valid fill reading</div><div class="legend"><span class="g">● 0–49%</span>　<span class="y">● 50–79%</span>　<span class="r">● 80–100%</span></div>
<dl><dt>Inside distance</dt><dd id="fillMm">—</dd><dt>Hand distance</dt><dd id="handMm">—</dd><dt>Closed switch</dt><dd id="switch">—</dd><dt>Lid from HOME</dt><dd id="lidDegrees">—</dd><dt>Servo command</dt><dd id="servoCmd">—</dd><dt>HOME contact at</dt><dd id="homeCmd">—</dd></dl>
<div class="notice" id="note" role="status">Automatic startup in progress</div></div></div>
<fieldset><legend>Lid control</legend>
<button id="openLid" type="button">Open lid</button>
<p id="cycleTimer" role="status">Opens, waits five seconds, then closes to HOME.</p>
<label class="direction-toggle"><input id="reverseDirection" type="checkbox">Reverse opening direction</label>
<p class="small">A hand (or this button) opens the lid; it closes five seconds later and keeps turning until the HOME button is pressed. If it opens the wrong way, tick Reverse. Ultrasonic sensors are optional.</p>
<div id="lidResult" role="status"></div></fieldset>
<fieldset><legend>Fill calibration</legend><div class="settings"><label>Empty distance (mm)<input id="empty" type="number" min="12" max="600" value="203"></label>
<label>Full distance (mm)<input id="full" type="number" min="2" max="590" value="9"></label><button id="save">Save calibration</button></div>
<p class="small">Use measured distances with the lid closed. Startup preserves these values and does not treat the current contents as empty.</p><div id="saveResult" role="status"></div></fieldset>
<footer>Connect to Bin-Monitor · http://192.168.4.1 · No internet connection required</footer></main></div>
<script>
const el=id=>document.getElementById(id);
let fieldsLoaded=false,lidAngle=0,lidTarget=null,lidFrame=0,pendingRequests=0,lastStatus=null;

window.binViewState={angle:0,percent:null};

function paint(angle){
 lidAngle=angle;
 window.binViewState.angle=angle;
 window.dispatchEvent(new Event('bin-view-update'));
}

function freeze(){
 if(lidFrame)cancelAnimationFrame(lidFrame);
 lidFrame=0;
 lidTarget=null;
}

function animate(target){
 target=Math.max(0,Math.min(90,target));
 if(lidTarget===target)return;
 freeze();
 lidTarget=target;

 if(matchMedia('(prefers-reduced-motion: reduce)').matches){
   paint(target);
   return;
 }

 const from=lidAngle;
 const started=performance.now();

 function step(now){
   const t=Math.min(1,(now-started)/250);
   const smooth=t*t*(3-2*t);
   paint(from+(target-from)*smooth);
   lidFrame=t<1?requestAnimationFrame(step):0;
 }

 lidFrame=requestAnimationFrame(step);
}

function render(s){
 el('connection').textContent='Connected · live';
 el('state').textContent=s.state;
 lastStatus=s;
 if(pendingRequests===0)el('reverseDirection').checked=!!s.reversed;
 el('servoCmd').textContent=Number.isFinite(s.servoCmd)?s.servoCmd+'°':'—';
 el('homeCmd').textContent=Number.isFinite(s.homeCmd)?s.homeCmd+'°':'not learned yet';
 el('cycleTimer').textContent=s.state==='Open'?(s.closeSeconds>0?'Closes in '+s.closeSeconds+' s':'Waiting for the hand to move clear'):s.state==='Closing to HOME'?'Closing until the HOME button is pressed':s.state==='Finding closed HOME'?'Closing to find HOME before opening':s.state==='Seating lid closed'?'Pressing the lid firmly onto the HOME button':s.state==='Opening'?'Opening — then a five-second wait':'Opens, waits five seconds, then closes to HOME.';
 el('lidDegrees').textContent=Number.isFinite(s.lidAngle)?s.lidAngle+'°':'—';
 updateControlButtons();

 const valid=s.percent!==null;

 el('percent').textContent=valid?s.percent+'%':'—';
 el('reading').textContent=!valid
   ?'Waiting for a valid fill reading'
   :s.held
     ?'Last reading held while lid moves'
     :'Estimated fill height';

 el('fillMm').textContent=s.fillMm===null?'—':s.fillMm+' mm';
 el('handMm').textContent=s.handMm===null
   ?'No valid echo':s.handMm+' mm';
 el('switch').textContent=s.pressed?'Pressed':'Released';
 el('note').textContent=s.fault?s.fault+'. '+s.note:s.note;
 el('note').classList.toggle('error',!!s.fault);

 const p=valid?Math.max(0,Math.min(100,s.percent)):0;
 window.binViewState.percent=valid?p:null;
 window.dispatchEvent(new Event('bin-view-update'));

 if(!Number.isFinite(s.lidAngle))freeze();
 else animate(s.lidAngle);

 if(!fieldsLoaded){
   el('empty').value=s.emptyMm;
   el('full').value=s.fullMm;
   fieldsLoaded=true;
 }
}

async function poll(){
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),2500);

 try{
   const response=await fetch('/api/status',{
     cache:'no-store',
     signal:controller.signal
   });

   if(!response.ok)throw Error('Connection failed');
   render(await response.json());
 }catch(error){
   el('connection').textContent='Disconnected';
   el('reading').textContent=
     'Connection lost; waiting to reconnect';
   el('percent').textContent='—';
   window.binViewState.percent=null;
   window.dispatchEvent(new Event('bin-view-update'));
   freeze();
 }finally{
   clearTimeout(timer);
   setTimeout(poll,500);
 }
}

function updateControlButtons(){
 const busy=pendingRequests>0,s=lastStatus;
 el('openLid').disabled=busy||!s?.canOpen;
 el('reverseDirection').disabled=busy||!s?.directionEditable;
}
async function commandLid(action){
 const body=new URLSearchParams({action});
 if(action==='direction')body.set('reverse',el('reverseDirection').checked?'1':'0');
 pendingRequests++;updateControlButtons();
 el('lidResult').textContent='Sending request…';el('lidResult').classList.remove('error');
 const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),5000);
 try{
  const response=await fetch('/api/lid',{method:'POST',headers:{'X-Bin-Control':'1'},body,signal:controller.signal});
  const message=await response.text();if(!response.ok)throw Error(message);
  el('lidResult').textContent=message;
 }catch(error){
  el('lidResult').classList.add('error');
  el('lidResult').textContent=error.name==='AbortError'?'Request timed out. Check the live status before retrying.':error.message;
  if(action==='direction')el('reverseDirection').checked=!!lastStatus?.reversed;
 }finally{clearTimeout(timer);pendingRequests--;updateControlButtons();}
}
el('openLid').addEventListener('click',()=>commandLid('open'));
el('reverseDirection').addEventListener('change',()=>commandLid('direction'));
updateControlButtons();

el('save').addEventListener('click',async()=>{
 el('save').disabled=true;

 try{
   const body=new URLSearchParams({
     empty:el('empty').value,
     full:el('full').value
   });

   const response=await fetch('/api/calibration',{
     method:'POST',
     body
   });

   const message=await response.text();
   if(!response.ok)throw Error(message);
   el('saveResult').textContent=message;
 }catch(error){
   el('saveResult').textContent=error.message;
 }finally{
   el('save').disabled=false;
 }
});

paint(0);
poll();
</script><script src="/bin-view.js" defer></script></html>
)HTML";

void sendStatus(){
 Status s;portENTER_CRITICAL(&statusMux);s=sharedStatus;portEXIT_CRITICAL(&statusMux);
 String json;json.reserve(820);
 json="{\"state\":\"";json+=s.label;json+="\",\"note\":\"";json+=s.note;json+="\",\"fault\":\"";json+=s.fault;
 json+="\",\"lid\":";json+=s.lid;json+=",\"lidAngle\":";json+=s.angle<0?String("null"):String(s.angle);
 json+=",\"handMm\":";json+=s.handMm<0?String("null"):String(s.handMm);
 json+=",\"fillMm\":";json+=s.fillMm<0?String("null"):String(s.fillMm);
 json+=",\"percent\":";json+=s.percent<0?String("null"):String(s.percent);
 json+=",\"pressed\":";json+=s.pressed?"true":"false";json+=",\"held\":";json+=s.held?"true":"false";
 json+=",\"emptyMm\":";json+=s.emptyMm;json+=",\"fullMm\":";json+=s.fullMm;
 json+=",\"closedConfirmed\":";json+=s.closed?"true":"false";json+=",\"homed\":";json+=s.homed?"true":"false";
 json+=",\"reversed\":";json+=s.reversed?"true":"false";
 json+=",\"directionEditable\":";json+=s.directionEditable?"true":"false";
 json+=",\"canOpen\":";json+=s.canOpen?"true":"false";json+=",\"closeSeconds\":";json+=s.closeSeconds;
 json+=",\"servoCmd\":";json+=s.servoCmd==UNKNOWN_CMD?String("null"):String(s.servoCmd);
 json+=",\"homeCmd\":";json+=s.homeCmd==UNKNOWN_CMD?String("null"):String(s.homeCmd);
 json+="}";server.sendHeader("Cache-Control","no-store");server.send(200,"application/json",json);
}

bool parseDistance(const String &text, int &value) {
  char *end;
  const long number = strtol(text.c_str(), &end, 10);

  if (text.length() == 0 ||
      *end != '\0' ||
      number < 2 ||
      number > 600) {
    return false;
  }

  value = (int)number;
  return true;
}

void sendLidCommand(){
 if(server.header("X-Bin-Control")!="1"){server.send(403,"text/plain","Use this bin's website controls.");return;}
 if(!controllerReady||!lidCommandQueue||!directionCommandQueue){server.send(503,"text/plain","Controller is starting; retry shortly.");return;}
 if(!server.hasArg("action")){server.send(400,"text/plain","Choose open or direction.");return;}
 const String action=server.arg("action");LidCommand c={LidAction::OPEN,false};
 if(action=="direction"){
  Status s;portENTER_CRITICAL(&statusMux);s=sharedStatus;portEXIT_CRITICAL(&statusMux);
  if(!s.directionEditable){server.send(409,"text/plain","Close to HOME before changing direction.");return;}
  const String reverse=server.arg("reverse");
  if(reverse!="0"&&reverse!="1"){server.send(400,"text/plain","Invalid direction.");return;}
  c.action=LidAction::DIRECTION;c.reversed=reverse=="1";
 }else if(action!="open"){server.send(400,"text/plain","Unknown action.");return;}
 xQueueOverwrite(c.action==LidAction::DIRECTION?directionCommandQueue:lidCommandQueue,&c);
 server.send(202,"text/plain",c.action==LidAction::OPEN?"Open requested; the lid closes five seconds after it is open.":"Direction change requested.");
}

void saveCalibration() {
  int empty;
  int full;

  if (!server.hasArg("empty") ||
      !server.hasArg("full") ||
      !parseDistance(server.arg("empty"), empty) ||
      !parseDistance(server.arg("full"), full) ||
      !validCalibration(empty, full)) {
    server.send(
        400,
        "text/plain",
        "Use 2-600 mm; empty must exceed full by at least 10 mm.");
    return;
  }

  Status s;

  portENTER_CRITICAL(&statusMux);
  s = sharedStatus;
  portEXIT_CRITICAL(&statusMux);

  if (!s.closed) {
    server.send(
        409,
        "text/plain",
        "Close the lid before saving calibration.");
    return;
  }

  Calibration requested = {1, empty, full};
  xQueueOverwrite(calibrationQueue, &requested);

  server.send(
      202,
      "text/plain",
      "Calibration requested; the status panel will confirm.");
}

void setup() {
  controllerReady = false;
  Serial.begin(115200);
  // Diagnostic output must not wait for a USB host or delay the controller.
  Serial.setTxTimeoutMs(0);

  pinMode(BUTTON_PIN, INPUT_PULLDOWN);
  pinMode(STATUS_LED_PIN, OUTPUT);
  digitalWrite(STATUS_LED_PIN, LOW);

  lidServo.setPeriodHertz(50);

  preferencesOk = preferences.begin("bnts-bin", false);

  if (preferencesOk &&
      preferences.getBytesLength("cal") == sizeof(Calibration)) {
    Calibration saved;

    if (preferences.getBytes(
            "cal", &saved, sizeof(saved)) == sizeof(saved) &&
        saved.version == 1 &&
        validCalibration(saved.emptyMm, saved.fullMm)) {
      calibration = saved;
    }
  }

  if(preferencesOk&&preferences.getBytesLength("homeDir")==sizeof(ServoSettings)){
    ServoSettings saved;
    if(preferences.getBytes("homeDir",&saved,sizeof(saved))==sizeof(saved)&&validServoSettings(saved))servoSettings=saved;
  }
  if(preferencesOk&&preferences.getBytesLength("homePWM")==sizeof(HomePosition)){
    HomePosition saved;
    if(preferences.getBytes("homePWM",&saved,sizeof(saved))==sizeof(saved)&&validHome(saved)){
      homeServoAngle=saved.command;homeLearned=true;
    }
  }
  if(!homeLearned)homeServoAngle=shutGuess();
  lidServo.detach(); // The control task performs HOME verification on every boot.

  calibrationQueue = xQueueCreate(1, sizeof(Calibration));
  lidCommandQueue = xQueueCreate(1, sizeof(LidCommand));
  directionCommandQueue = xQueueCreate(1, sizeof(LidCommand));

  if (!calibrationQueue || !lidCommandQueue || !directionCommandQueue) {
    Serial.println("Cannot initialise controller; reset the board.");
    return;
  }

  WiFi.mode(WIFI_AP);

  WiFi.softAPConfig(
      IPAddress(192, 168, 4, 1),
      IPAddress(192, 168, 4, 1),
      IPAddress(255, 255, 255, 0));

  const bool apOk = WiFi.softAP(AP_NAME, AP_PASSWORD);

  server.on("/", HTTP_GET, []() {
    server.sendHeader("Cache-Control", "no-store");
    server.send_P(200, "text/html", PAGE);
  });

  server.on("/bin-view.js", HTTP_GET, []() {
    server.sendHeader("Content-Encoding", "gzip");
    server.sendHeader("Cache-Control", "no-store");
    server.send_P(200, "application/javascript", (const char *)BIN_VIEW_JS, sizeof(BIN_VIEW_JS));
  });

  server.on("/smart-bin.glb", HTTP_GET, []() {
    server.sendHeader("Content-Encoding", "gzip");
    server.sendHeader("Cache-Control", "no-store");
    server.send_P(200, "model/gltf-binary", (const char *)BIN_MODEL_GLB, sizeof(BIN_MODEL_GLB));
  });

  server.on("/api/status", HTTP_GET, sendStatus);
  const char *controlHeaders[] = {"X-Bin-Control"};
  server.collectHeaders(controlHeaders, 1);
  server.on("/api/lid", HTTP_POST, sendLidCommand);
  server.on("/api/calibration", HTTP_POST, saveCalibration);

  server.onNotFound([]() {
    server.send(
        404,
        "text/plain",
        "Open http://192.168.4.1/");
  });

  server.begin();

  stateAt = millis();
  updateStatusLed();
  publishStatus();

  if (xTaskCreatePinnedToCore(
          controlTask,
          "bin-control",
          6144,
          nullptr,
          2,
          nullptr,
          tskNO_AFFINITY) != pdPASS) {
    fail("Controller task could not start");
    updateStatusLed();
    publishStatus();
  } else {
    controllerReady = true;
  }

  Serial.println(
      apOk
          ? "WiFi: Bin-Monitor / BinMonitor123; open http://192.168.4.1"
          : "WiFi AP failed; local bin control remains enabled.");
}

void loop() {
  server.handleClient();
  delay(2);
}
