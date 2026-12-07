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
const int OPEN_ANGLE=90;
// Servo commands are degrees on ESP32Servo's usual 544..2400 us scale. The pulse range is 500..2500 us, so
// commands run a little BELOW 0 and ABOVE 180: if HOME sits at the end of the servo's travel the lid can still
// be pushed past the point where the button first closes (it is not clamped at 0).
const int CMD_MIN=-4,CMD_MAX=189,PWM_MIN_US=500,PWM_MAX_US=2500;
// Extra closing push below the switch-contact reference. Adjustable on the page (saved); 3 is the factory value.
const int CLOSE_PUSH_DEFAULT=3,CLOSE_PUSH_MAX=15;
// Opening: the button must let go within this much travel past HOME. Servo lag, switch hysteresis and the servo
// dead band all delay the release, so this is generous; only a lid that never releases is a fault.
const int OPEN_RELEASE_DEGREES=25,UNKNOWN_CMD=-1000,PWM_LATCH_MS=25;
const unsigned long OPEN_TIME_MS=5000,CLOSE_STEP_MS=10,OPEN_STEP_MS=8;
const unsigned long WARMUP_MS=1000,SWITCH_STABLE_MS=50,HOME_CONFIRM_MS=300,COOLDOWN_MS=500;
const unsigned long SERVO_SETTLE_MS=600,CONTACT_RELEASE_MS=50;
const unsigned long HAND_FRESH_MS=250,FILL_FRESH_MS=2500,HAND_REARM_MS=500;
const int HAND_LIMIT_MM=300,HAND_REARM_MM=350;
const char *AP_NAME="Bin-Monitor",*AP_PASSWORD="BinMonitor123";
enum class State {BOOT,HOMING,READY,OPENING,OPEN,CLOSING,SETTLING,SEATING,COOLDOWN,FAULT};
enum class LidAction {OPEN,DIRECTION,PUSH};
struct LidCommand {LidAction action;bool reversed;int push;};
struct Calibration {uint32_t version;int32_t emptyMm;int32_t fullMm;};
struct ServoSettings {uint32_t version;uint32_t reversed;};
struct HomePosition {uint32_t version;int32_t command;};
struct PushSetting {uint32_t version;int32_t degrees;};
struct Status {
 const char *label,*note,*fault;
 int lid,angle,handMm,fillMm,percent,emptyMm,fullMm,closeSeconds,servoCmd,homeCmd,closePush;
 bool pressed,held,closed,homed,reversed,directionEditable,canOpen;
};
Servo lidServo;
WebServer server(80);
Preferences preferences;
State state=State::BOOT;
Calibration calibration={1,203,9};
ServoSettings servoSettings={5,0}; // Installed mechanism: normal opens toward increasing commands.
QueueHandle_t calibrationQueue=nullptr,lidCommandQueue=nullptr,directionCommandQueue=nullptr,pushCommandQueue=nullptr;
portMUX_TYPE statusMux=portMUX_INITIALIZER_UNLOCKED;
Status sharedStatus={};
const char *note="Ready for an open / timed close cycle",*fault="";
unsigned long stateAt=0,lastStepAt=0,lastPingAt=0,lastHandAt=0,lastFillAt=0;
unsigned long closedAt=0,lastLogAt=0,switchEdgeAt=0,handClearSince=0;
bool preferencesOk=false,controllerReady=false,switchKnown=false,lastSwitchHigh=false;
bool handOk=false,fillOk=false,haveFill=false,holdFill=false,homeConfirmed=false,homed=false;
bool initialFillPending=true,pingHandNext=true,servoCommanded=false,positionKnown=false;
bool homeLearned=false,holdingClosed=false,contactFromClosing=false;
bool openAfterHome=true,homingPositionSettling=false,settlingFromHoming=false;
bool closeEndWaiting=false;
bool initialHomeCommand=false,seatingReached=false;
unsigned long closeEndAt=0,seatingAt=0;
bool handArmed=false,handClearTiming=false;
int handMm=-1,fillMm=-1,fillPercent=0,servoAngle=90,homeServoAngle=90,targetOpen=180;
int contactServoAngle=90,closedSeatTarget=90,closePush=CLOSE_PUSH_DEFAULT,servoPwmBits=0;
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
bool validPush(const PushSetting &p){return p.version==1&&p.degrees>=0&&p.degrees<=CLOSE_PUSH_MAX;}
int openingSign(){return servoSettings.reversed?-1:1;}
int openCommand(){return constrain(homeServoAngle+openingSign()*OPEN_ANGLE,CMD_MIN,CMD_MAX);}
int closedHoldCommand(int reference){return constrain(reference-openingSign()*closePush,CMD_MIN,CMD_MAX);}
int closeLimit(){return servoSettings.reversed?CMD_MAX:CMD_MIN;}
int commandToUs(int angle){return 544+(int)lround(angle*1856.0/180.0);}
bool handFresh(){return handOk&&millis()-lastHandAt<=HAND_FRESH_MS;}
bool handDetected(){return handFresh()&&handMm<=HAND_LIMIT_MM;}
void forgetFill(){fillOk=false;sampleCount=0;}
bool movingOrOpen(){return state==State::HOMING||state==State::OPENING||state==State::OPEN||state==State::CLOSING||state==State::SETTLING||state==State::SEATING;}
bool displayFill(){return haveFill&&state!=State::FAULT&&(movingOrOpen()?holdFill:(homeConfirmed&&rawClosed()&&fillOk&&millis()-lastFillAt<=FILL_FRESH_MS));}
void resetHandArm(){handArmed=false;handClearTiming=false;handClearSince=0;}
int relativeAngle(){return constrain(openingSign()*(servoAngle-homeServoAngle),0,OPEN_ANGLE);}
void fail(const char *reason){
 lidServo.detach();positionKnown=false;holdingClosed=false;state=State::FAULT;fault=reason;
 note="Not closed. Check the switch/travel; Open retries HOME before opening";
 homeConfirmed=false;homed=false;openAfterHome=false;holdFill=false;forgetFill();resetHandArm();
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
void acceptClosed(){
 // Save the switch-contact reference, not the extra closing pressure command.
 // Otherwise every boot/close would subtract another overtravel offset.
 if(contactFromClosing&&positionKnown){
  homeServoAngle=contactServoAngle;homeLearned=true;
  HomePosition saved={2,homeServoAngle};
  HomePosition previous={};
  const bool same=preferencesOk&&preferences.getBytes("homePWM",&previous,sizeof(previous))==sizeof(previous)&&validHome(previous)&&previous.command==saved.command;
  if(!same&&preferencesOk)preferences.putBytes("homePWM",&saved,sizeof(saved));
 }
 homed=homeConfirmed=true;contactFromClosing=false;holdingClosed=lidServo.attached();
 state=State::COOLDOWN;closedAt=stateAt=millis();resetHandArm();
 note=holdingClosed?"Closed at HOME; servo holding closed":"Closed at HOME";
 fault="";
}
void beginSettling(){
 settlingFromHoming=state==State::HOMING;
 contactFromClosing=(state==State::CLOSING||state==State::HOMING)&&positionKnown;
 contactServoAngle=settlingFromHoming&&initialHomeCommand?homeServoAngle:servoAngle;
 closedSeatTarget=closedHoldCommand(contactServoAngle);
 seatingReached=false;
 holdingClosed=lidServo.attached();homeConfirmed=false;
 state=State::SETTLING;stateAt=millis();resetHandArm();
 note="HOME contact: holding closed while the switch settles";
}
void beginHoming(){
 homeConfirmed=false;holdingClosed=false;fault="";resetHandArm();forgetFill();
 state=State::HOMING;stateAt=lastStepAt=millis();closeEndWaiting=false;
 note="Closing until the HOME button is pressed";
 homingPositionSettling=!positionKnown;
 initialHomeCommand=homingPositionSettling&&homeLearned;
 // A positional SG90 has no shaft feedback. Reuse its last verified HOME command;
 // after a full erase only, 90 is the initial search command, never assumed closed.
 // Reapply the seated command on later boots, avoiding a lift back to contact.
 if(homingPositionSettling)moveServoRaw(homeLearned?closedHoldCommand(homeServoAngle):90);
}
void beginOpening(){
 // Opening is always based on a switch-verified command, never an unhomed endpoint.
 if(!homed||!homeLearned||!positionKnown){openAfterHome=true;beginHoming();return;}
 if(!movingOrOpen())holdFill=displayFill();
 targetOpen=openCommand();
 if(targetOpen==homeServoAngle){fail("No opening travel remains; check direction or servo mounting");return;}
 homeConfirmed=false;holdingClosed=false;fault="";resetHandArm();forgetFill();
 state=State::OPENING;stateAt=lastStepAt=millis();note="Opening from verified HOME";
}
void startCycle(){
 if(state==State::OPEN){stateAt=millis();note="Open; five-second timer restarted";return;}
 if(state==State::OPENING)return;
 if(state==State::BOOT||state==State::HOMING||state==State::SETTLING||state==State::SEATING||state==State::COOLDOWN){openAfterHome=true;return;}
 if((state==State::READY&&homeConfirmed&&stableClosed())||(state==State::CLOSING&&homed)){beginOpening();return;}
 openAfterHome=true;beginHoming();
}
void startClosing(){
 state=State::CLOSING;stateAt=lastStepAt=millis();homeConfirmed=false;closeEndWaiting=false;
 note="Closing to HOME";forgetFill();
 if(rawClosed())beginSettling();
}
void executeLidCommand(const LidCommand &c){
 if(c.action==LidAction::OPEN){startCycle();return;}
 if(c.action==LidAction::PUSH){
  // Only changes how far past the button the NEXT close pushes; the saved contact reference is untouched.
  PushSetting requested={1,c.push};
  if(!validPush(requested)){note="Closing push must be 0 to 15 degrees";return;}
  if(!preferencesOk||preferences.putBytes("closePush",&requested,sizeof(requested))!=sizeof(requested)){note="Closing push could not be saved";return;}
  closePush=requested.degrees;note="Closing push saved; it applies the next time the lid closes";return;
 }
 if(state!=State::FAULT&&(!stableClosed()||(state!=State::READY&&state!=State::COOLDOWN))){note="Wait for HOME or a stopped motor before changing direction";return;}
 ServoSettings requested={5,c.reversed?1U:0U};
 if(!preferencesOk||preferences.putBytes("homeDir",&requested,sizeof(requested))!=sizeof(requested)){note="Direction could not be saved";return;}
 servoSettings=requested;fault="";resetHandArm();
 note="Direction saved";
 if(state==State::FAULT){openAfterHome=true;beginHoming();}
}
void applyLidCommand(){
 LidCommand c;
 if(directionCommandQueue&&xQueueReceive(directionCommandQueue,&c,0)==pdPASS)executeLidCommand(c);
 if(pushCommandQueue&&xQueueReceive(pushCommandQueue,&c,0)==pdPASS)executeLidCommand(c);
 if(lidCommandQueue&&xQueueReceive(lidCommandQueue,&c,0)==pdPASS)executeLidCommand(c);
}
void updateLid(){
 stableClosed();const unsigned long now=millis(),age=now-stateAt;const bool pressed=rawClosed();
 switch(state){
  case State::BOOT:
   if(age>=WARMUP_MS)beginHoming();
   break;
  case State::HOMING:
   if(homingPositionSettling){
    if(age<SERVO_SETTLE_MS)break;
    homingPositionSettling=false;lastStepAt=now;
   }
   if(pressed){beginSettling();break;}
   // Homing must finish before any opening. A valid hand pauses the search.
   if(handDetected()){note="Waiting for the hand to move clear before homing";break;}
   if(now-lastStepAt>=CLOSE_STEP_MS){
    lastStepAt=now;
    if(servoAngle==closeLimit()){
     if(!closeEndWaiting){closeEndWaiting=true;closeEndAt=now;}
     else if(now-closeEndAt>=SERVO_SETTLE_MS)fail("HOME button not pressed at the servo travel limit");
    }else{closeEndWaiting=false;initialHomeCommand=false;moveServoRaw(servoAngle-openingSign());}
   }
   break;
  case State::READY:
   if(homeConfirmed&&!pressed){
    homeConfirmed=false;state=State::SETTLING;stateAt=now;contactFromClosing=false;settlingFromHoming=true;resetHandArm();
    contactServoAngle=homeServoAngle;closedSeatTarget=closedHoldCommand(contactServoAngle);seatingReached=false;
    note="HOME released; checking before continuing to close";break;
   }
   if(!homeConfirmed){openAfterHome=false;beginHoming();break;}
   // An old hand/lid echo cannot immediately reopen a newly closed lid.
   if(handFresh()&&handMm>HAND_REARM_MM){
    if(!handClearTiming){handClearTiming=true;handClearSince=now;}
    if(now-handClearSince>=HAND_REARM_MS)handArmed=true;
   }else{
    handClearTiming=false;
    if(handArmed&&handDetected()&&!initialFillPending)startCycle();
   }
   break;
  case State::OPENING:
   if(pressed&&relativeAngle()>=OPEN_RELEASE_DEGREES){if(now-lastStepAt>=600)fail("HOME did not release: check Reverse opening direction");break;}
   if(servoAngle!=targetOpen){if(now-lastStepAt>=OPEN_STEP_MS){lastStepAt=now;moveServoRaw(servoAngle+(targetOpen>servoAngle?1:-1));}break;}
   state=State::OPEN;stateAt=now;note="Open; closes in five seconds";
   break;
  case State::OPEN:
   if(age>=OPEN_TIME_MS){
    if(handDetected())note="Waiting for the hand to move clear";
    else startClosing(); // Missing ultrasonic sensors do not block closure.
   }
   break;
  case State::CLOSING:
   if(pressed){beginSettling();break;}
   if(handDetected()){note="Hand detected: reopening";startCycle();break;}
   if(now-lastStepAt>=CLOSE_STEP_MS){
    lastStepAt=now;
    if(servoAngle==closeLimit()){
     if(!closeEndWaiting){closeEndWaiting=true;closeEndAt=now;}
     else if(now-closeEndAt>=SERVO_SETTLE_MS)fail("HOME button not pressed at the servo travel limit");
    }else{closeEndWaiting=false;moveServoRaw(servoAngle-openingSign());}
   }
   break;
  case State::SETTLING:
   // Debounce the first contact, then add a fixed small closing preload.
   if(pressed&&now-switchEdgeAt>=SWITCH_STABLE_MS){
    state=State::SEATING;stateAt=lastStepAt=now;seatingReached=false;
    note="Pressing the lid firmly onto the HOME button";
   }
   else if(!pressed&&now-switchEdgeAt>=CONTACT_RELEASE_MS){
    state=settlingFromHoming?State::HOMING:State::CLOSING;
    homingPositionSettling=initialHomeCommand=false;stateAt=lastStepAt=now;closeEndWaiting=false;
    note="HOME released; continuing to close until pressed";
   }
   break;
  case State::SEATING:
   // Move only toward closed, within 0..180, and do not shift calibrated zero.
   if(servoAngle!=closedSeatTarget){
    if(now-lastStepAt>=CLOSE_STEP_MS){
     lastStepAt=now;moveServoRaw(servoAngle+(closedSeatTarget>servoAngle?1:-1));
    }
    break;
   }
   if(!seatingReached){seatingReached=true;seatingAt=now;}
   if(pressed&&now-seatingAt>=HOME_CONFIRM_MS&&now-switchEdgeAt>=HOME_CONFIRM_MS)acceptClosed();
   else if(!pressed&&now-switchEdgeAt>=CONTACT_RELEASE_MS){
    state=settlingFromHoming?State::HOMING:State::CLOSING;
    homingPositionSettling=initialHomeCommand=false;stateAt=lastStepAt=now;closeEndWaiting=false;
    note="HOME released; continuing to close until pressed";
   }
   break;
  case State::COOLDOWN:
   if(!pressed){
    homeConfirmed=false;state=State::SETTLING;stateAt=now;contactFromClosing=false;settlingFromHoming=true;
    contactServoAngle=homeServoAngle;closedSeatTarget=closedHoldCommand(contactServoAngle);seatingReached=false;break;
   }
   if(age>=COOLDOWN_MS){
    if(openAfterHome){openAfterHome=false;beginOpening();}
    else{state=State::READY;stateAt=now;}
   }
   break;
  case State::FAULT:
   // Fault recovery goes through an active HOME verification, never a guess.
   break;
 }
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
  case State::SETTLING:return "Checking HOME button";
  case State::SEATING:return "Seating lid closed";
  case State::COOLDOWN:return rawClosed()?"Closed at HOME":"Finding closed HOME";
  case State::FAULT:return "Motor stopped";
 }
 return "Ready";
}
void updateStatusLed(){
 const bool due=state==State::HOMING||state==State::CLOSING||state==State::SETTLING||state==State::SEATING||(state==State::OPEN&&millis()-stateAt>=OPEN_TIME_MS);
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
 s.servoCmd=positionKnown&&lidServo.attached()?servoAngle:UNKNOWN_CMD;s.homeCmd=homeLearned?homeServoAngle:UNKNOWN_CMD;s.closePush=closePush;
 if(state==State::OPEN&&millis()-stateAt<OPEN_TIME_MS)s.closeSeconds=(OPEN_TIME_MS-(millis()-stateAt)+999)/1000;
 portENTER_CRITICAL(&statusMux);sharedStatus=s;portEXIT_CRITICAL(&statusMux);
}
void logStatus(){
 if(millis()-lastLogAt<500)return;
 lastLogAt=millis();
 Serial.printf("Lid=%s | Servo=%d (%d us, %s %d-bit) | HomeContact=%d | Push=%d | Switch=%d | Hand=%d | Fault=%s\n",stateLabel(),servoAngle,commandToUs(servoAngle),lidServo.attached()?"PWM on":"PWM off",servoPwmBits,homeLearned?homeServoAngle:UNKNOWN_CMD,closePush,rawClosed(),handFresh()?handMm:-1,fault);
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
<label class="push-setting">Extra closing push (degrees)<input id="closePush" type="number" min="0" max="15" step="1" value="3"></label>
<p class="small">If the closed lid sits a little above the base, raise the push by 1–2. It is used the next time the lid closes. Every startup closes to the HOME button, then opens. Ultrasonic sensors are optional.</p>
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
 if(pendingRequests===0&&document.activeElement!==el('closePush')&&Number.isFinite(s.closePush))el('closePush').value=s.closePush;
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
 el('closePush').disabled=busy||!s?.canOpen;
}
async function commandLid(action){
 const body=new URLSearchParams({action});
 if(action==='direction')body.set('reverse',el('reverseDirection').checked?'1':'0');
 if(action==='push')body.set('degrees',el('closePush').value);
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
  if(action==='push'&&Number.isFinite(lastStatus?.closePush))el('closePush').value=lastStatus.closePush;
 }finally{clearTimeout(timer);pendingRequests--;updateControlButtons();}
}
el('openLid').addEventListener('click',()=>commandLid('open'));
el('reverseDirection').addEventListener('change',()=>commandLid('direction'));
el('closePush').addEventListener('change',()=>{
 const v=Number(el('closePush').value);
 if(!Number.isInteger(v)||v<0||v>15){el('lidResult').classList.add('error');el('lidResult').textContent='Closing push must be a whole number from 0 to 15.';if(Number.isFinite(lastStatus?.closePush))el('closePush').value=lastStatus.closePush;return;}
 commandLid('push');
});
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
 json+=",\"closePush\":";json+=s.closePush;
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
 if(!controllerReady||!lidCommandQueue||!directionCommandQueue||!pushCommandQueue){server.send(503,"text/plain","Controller is starting; retry shortly.");return;}
 if(!server.hasArg("action")){server.send(400,"text/plain","Choose open, direction or push.");return;}
 const String action=server.arg("action");LidCommand c={LidAction::OPEN,false,0};
 if(action=="direction"){
  Status s;portENTER_CRITICAL(&statusMux);s=sharedStatus;portEXIT_CRITICAL(&statusMux);
  if(!s.directionEditable){server.send(409,"text/plain","Close to HOME before changing direction.");return;}
  const String reverse=server.arg("reverse");
  if(reverse!="0"&&reverse!="1"){server.send(400,"text/plain","Invalid direction.");return;}
  c.action=LidAction::DIRECTION;c.reversed=reverse=="1";
 }else if(action=="push"){
  char *end;const String degrees=server.arg("degrees");const long value=strtol(degrees.c_str(),&end,10);
  if(degrees.length()==0||*end!='\0'||value<0||value>CLOSE_PUSH_MAX){server.send(400,"text/plain","Closing push must be a whole number from 0 to 15.");return;}
  c.action=LidAction::PUSH;c.push=(int)value;
 }else if(action!="open"){server.send(400,"text/plain","Unknown action.");return;}
 xQueueOverwrite(c.action==LidAction::PUSH?pushCommandQueue:c.action==LidAction::DIRECTION?directionCommandQueue:lidCommandQueue,&c);
 server.send(202,"text/plain",c.action==LidAction::OPEN?"Cycle requested; HOME is checked before opening, then closing follows after five seconds.":c.action==LidAction::PUSH?"Closing push requested; it applies the next time the lid closes.":"Direction change requested.");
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
  if(preferencesOk&&preferences.getBytesLength("closePush")==sizeof(PushSetting)){
    PushSetting saved;
    if(preferences.getBytes("closePush",&saved,sizeof(saved))==sizeof(saved)&&validPush(saved))closePush=saved.degrees;
  }
  lidServo.detach(); // The control task performs HOME verification on every boot.

  calibrationQueue = xQueueCreate(1, sizeof(Calibration));
  lidCommandQueue = xQueueCreate(1, sizeof(LidCommand));
  directionCommandQueue = xQueueCreate(1, sizeof(LidCommand));
  pushCommandQueue = xQueueCreate(1, sizeof(LidCommand));

  if (!calibrationQueue || !lidCommandQueue || !directionCommandQueue || !pushCommandQueue) {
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
