// Actual sketch with simulated GPIO, PWM, time, NVS and HTTP. The lid follows the working Uno showcase sketch.
#include "Arduino.h"
#include "../esp32_smart_bin/esp32_smart_bin.ino"
#include <iostream>
#include <stdexcept>
#include <cmath>
#define CHECK(x) do{if(!(x))throw std::runtime_error(std::string(__func__)+":"+std::to_string(__LINE__)+": " #x);}while(0)
void reset(bool learned=false,bool reversed=false){
 if(calibrationQueue)delete calibrationQueue;
 if(lidCommandQueue)delete lidCommandQueue;
 if(directionCommandQueue)delete directionCommandQueue;
 clockMs=10000;pins.fill(0);modes.fill(0);echoes.fill(0);touched.clear();Serial=SerialMock{};lidServo=Servo{};preferences=Preferences{};
 server.args.clear();server.headers.clear();server.body="";server.code=0;taskCore=99;
 state=State::BOOT;calibration={1,203,9};servoSettings={5,reversed?1U:0U};
 calibrationQueue=xQueueCreate(1,sizeof(Calibration));lidCommandQueue=xQueueCreate(1,sizeof(LidCommand));directionCommandQueue=xQueueCreate(1,sizeof(LidCommand));
 sharedStatus={};note="Starting";fault="";stateAt=clockMs;
 lastStepAt=lastPingAt=lastHandAt=lastFillAt=closedAt=lastLogAt=switchEdgeAt=closeEndAt=handSeenAt=lastHandSample=0;
 preferencesOk=controllerReady=true;switchKnown=lastSwitchHigh=handOk=fillOk=haveFill=holdFill=homeConfirmed=homed=false;
 initialFillPending=pingHandNext=true;
 servoCommanded=positionKnown=holdingClosed=lidWanted=lidShut=openRequested=closeEndWaiting=false;releasedSinceOpen=true;pressCount=nearCount=0;
 homeLearned=learned;handMm=fillMm=-1;fillPercent=sampleCount=0;servoAngle=90;homeServoAngle=learned?90:shutGuess();targetOpen=180;
}
void tick(unsigned long ms){clockMs+=ms;updateLid();}
void hand(int mm){handMm=mm;handOk=mm>=2;lastHandAt=millis();}
void twoHandReadings(int mm=100){hand(mm);tick(10);hand(mm);tick(10);}
void command(LidAction action,bool reversed=false){LidCommand c={action,reversed};xQueueOverwrite(action==LidAction::DIRECTION?directionCommandQueue:lidCommandQueue,&c);applyLidCommand();}
void boot(bool pressed){pins[BUTTON_PIN]=pressed?HIGH:LOW;updateLid();tick(1000);}
// closing: step until the commanded angle is at (or just past) raw, in the closing direction
void closeTo(int raw){for(int i=0;i<400&&(state==State::CLOSING||state==State::HOMING)&&(openingSign()>0?servoAngle>raw:servoAngle<raw);i++)tick(10);CHECK(state==State::CLOSING||state==State::HOMING);}
void contact(){pins[BUTTON_PIN]=HIGH;tick(10);tick(10);CHECK(homeConfirmed&&state==State::COOLDOWN&&lidServo.attached());}
void letGo(){tick(280);CHECK(state==State::COOLDOWN&&lidServo.attached());tick(30);CHECK(state==State::READY&&!lidServo.attached());}
void finishOpening(){pins[BUTTON_PIN]=LOW;for(int i=0;i<200&&state==State::OPENING;i++)tick(10);CHECK(state==State::OPEN);}
void timeToClose(){tick(4990);CHECK(state==State::OPEN);tick(10);CHECK(state==State::CLOSING);}
// A lid that starts open: servo goes to the open angle, closes in 3 degree steps, switch pressed at pressAt.
void readyAtHome(int pressAt=40){boot(false);tick(10);CHECK(state==State::HOMING);closeTo(pressAt);contact();letGo();initialFillPending=false;}
void openCycle(){command(LidAction::OPEN);tick(10);CHECK(state==State::OPENING||state==State::OPEN);finishOpening();}
void api(const char *action){publishStatus();server.headers["X-Bin-Control"]="1";server.args={{"action",action}};sendLidCommand();}
void fill(int mm){echoes[FILL_PIN]=(mm*58UL+9)/10;readFill();}
void runToLimit(){for(int i=0;i<400&&(state==State::CLOSING||state==State::HOMING);i++)tick(10);for(int i=0;i<100&&state!=State::FAULT;i++)tick(10);CHECK(state==State::FAULT&&!homeConfirmed);}

void pins_usb_and_single_core(){setup();CHECK(SERVO_PIN==5&&BUTTON_PIN==0&&FILL_PIN==6&&HAND_PIN==7&&STATUS_LED_PIN==4);CHECK(taskCore==tskNO_AFFINITY&&Serial.txTimeoutMs==0&&controllerReady&&modes[BUTTON_PIN]==INPUT_PULLDOWN);}
void switch_pressed_at_start_leaves_the_servo_alone(){boot(true);tick(10);CHECK(state==State::READY&&homeConfirmed&&homed&&!lidServo.attached()&&lidServo.writes.empty());tick(20000);CHECK(state==State::READY&&lidServo.writes.empty());}
void open_from_a_shut_start_jumps_to_the_open_angle_then_closes_and_learns(){
 boot(true);tick(10);command(LidAction::OPEN);pins[BUTTON_PIN]=LOW;tick(10);
 CHECK(state==State::OPEN&&servoAngle==70&&lidServo.attached()&&lidServo.writes.size()==1&&lidServo.writes[0]==70);   // no saved angle: guess 0, so 0 + 70
 timeToClose();closeTo(31);CHECK(servoAngle==31&&!homeConfirmed);contact();CHECK(homeServoAngle==28&&homeLearned);
 HomePosition h={};CHECK(preferences.getBytes("homePWM",&h,sizeof(h))==sizeof(h)&&h.version==2&&h.command==28);
}
void switch_not_pressed_at_start_closes_until_pressed(){boot(false);tick(10);CHECK(state==State::HOMING&&servoAngle==70&&!homed&&lidServo.writes.size()==1);tick(10);CHECK(servoAngle==67);closeTo(40);for(int a:lidServo.writes)CHECK(a>=40&&a<=70);contact();CHECK(homeServoAngle==37);letGo();CHECK(homeConfirmed&&homed);}
void a_saved_angle_is_used_at_start(){reset(true);homeServoAngle=60;boot(false);tick(10);CHECK(servoAngle==130);reset(true);homeServoAngle=60;boot(true);tick(10);command(LidAction::OPEN);pins[BUTTON_PIN]=LOW;tick(10);CHECK(servoAngle==130&&state==State::OPEN);}
void opening_is_70_degrees_in_3_degree_steps_from_the_shut_angle(){
 readyAtHome(40);CHECK(homeServoAngle==37);command(LidAction::OPEN);pins[BUTTON_PIN]=LOW;tick(10);
 CHECK(state==State::OPENING&&lidServo.attached()&&lidServo.writes[lidServo.writes.size()-2]==37&&servoAngle==40);   // takes hold where it is (37), then steps
 for(int i=0;i<40&&state==State::OPENING;i++){const int before=servoAngle;tick(10);CHECK(servoAngle-before<=3);}
 CHECK(state==State::OPEN&&servoAngle==107);
}
void closes_five_seconds_after_it_is_open(){readyAtHome();openCycle();tick(4990);CHECK(state==State::OPEN);tick(10);CHECK(state==State::CLOSING&&servoAngle==104);}
void timer_counts_from_when_open_not_from_the_request(){readyAtHome();command(LidAction::OPEN);pins[BUTTON_PIN]=LOW;for(int i=0;i<40&&state!=State::OPEN;i++)tick(10);CHECK(state==State::OPEN);tick(4990);CHECK(state==State::OPEN);tick(10);CHECK(state==State::CLOSING);}
void closing_keeps_going_below_zero_until_pressed(){readyAtHome(40);openCycle();timeToClose();closeTo(-1);CHECK(servoAngle==-1&&!homeConfirmed&&state==State::CLOSING);contact();CHECK(homeServoAngle==-4);for(int a:lidServo.writes)CHECK(a>=CMD_MIN&&a<=CMD_MAX);}
void reverse_opens_down_and_closes_up(){reset(false,true);boot(false);tick(10);CHECK(servoAngle==110);closeTo(140);contact();CHECK(homeServoAngle==143);letGo();command(LidAction::OPEN);pins[BUTTON_PIN]=LOW;tick(10);for(int i=0;i<40&&state==State::OPENING;i++)tick(10);CHECK(state==State::OPEN&&servoAngle==73);timeToClose();CHECK(servoAngle==76);}
void reverse_uses_all_the_travel_before_stopping(){reset(false,true);readyAtHome(140);openCycle();timeToClose();runToLimit();CHECK(servoAngle==CMD_MAX&&!lidServo.attached());}
void no_press_by_the_end_stops_the_motor_and_open_tries_again(){
 readyAtHome();const int saved=homeServoAngle;openCycle();timeToClose();runToLimit();CHECK(servoAngle==CMD_MIN&&!lidServo.attached()&&homeServoAngle==saved);publishStatus();CHECK(!sharedStatus.closed&&sharedStatus.canOpen);
 command(LidAction::OPEN);pins[BUTTON_PIN]=LOW;tick(10);CHECK(state==State::OPEN&&servoAngle==saved+OPEN_ANGLE&&lidServo.attached());
}
void a_stuck_pressed_switch_never_counts_as_shut(){readyAtHome();const int saved=homeServoAngle;command(LidAction::OPEN);tick(10);for(int i=0;i<40&&state==State::OPENING;i++)tick(10);timeToClose();runToLimit();CHECK(homeServoAngle==saved&&std::string(fault)=="HOME button not pressed at the servo travel limit");}
void one_bounce_does_not_count_as_shut(){readyAtHome();openCycle();timeToClose();closeTo(70);pins[BUTTON_PIN]=HIGH;tick(10);CHECK(state==State::CLOSING&&!homeConfirmed);pins[BUTTON_PIN]=LOW;tick(10);CHECK(state==State::CLOSING&&!homeConfirmed);const int a=servoAngle;tick(10);CHECK(servoAngle<a);closeTo(31);contact();CHECK(homeServoAngle<=31);}
void a_press_is_the_reference_even_when_it_moves(){readyAtHome(40);CHECK(homeServoAngle==37);openCycle();timeToClose();closeTo(47);contact();CHECK(homeServoAngle==44);}
void servo_lets_go_when_shut_and_stays_quiet(){readyAtHome();const size_t n=lidServo.writes.size();tick(30000);CHECK(!lidServo.attached()&&lidServo.writes.size()==n&&state==State::READY);}
void hand_opens_the_lid_and_keeps_it_open_then_closes_five_seconds_after(){
 readyAtHome();twoHandReadings(100);pins[BUTTON_PIN]=LOW;tick(10);CHECK(state==State::OPENING||state==State::OPEN);for(int i=0;i<40&&state==State::OPENING;i++)tick(10);CHECK(state==State::OPEN);
 tick(3000);for(int i=0;i<10;i++){hand(100);tick(100);}    // hand still there
 tick(4800);CHECK(state==State::OPEN);tick(500);CHECK(state==State::CLOSING);
}
void one_stray_echo_does_not_open_it(){readyAtHome();hand(100);tick(300);CHECK(state==State::READY);handOk=false;tick(300);hand(100);tick(300);CHECK(state==State::READY&&!lidServo.attached());}
void a_hand_while_closing_opens_it_again(){readyAtHome();openCycle();timeToClose();closeTo(100);twoHandReadings(100);CHECK(state==State::OPENING||state==State::OPEN);const int a=servoAngle;tick(10);CHECK(servoAngle>=a);}
void far_hand_is_not_a_hand(){readyAtHome();for(int i=0;i<10;i++){hand(HAND_LIMIT_MM+50);tick(100);}CHECK(state==State::READY);}
void open_button_while_open_restarts_the_timer(){readyAtHome();openCycle();tick(4000);const size_t n=lidServo.writes.size();command(LidAction::OPEN);tick(10);tick(4980);CHECK(state==State::OPEN&&lidServo.writes.size()==n);tick(20);CHECK(state==State::CLOSING);}
void open_before_start_up_finishes_waits_for_the_start(){command(LidAction::OPEN);CHECK(state==State::BOOT&&lidServo.writes.empty());pins[BUTTON_PIN]=HIGH;updateLid();tick(1000);tick(10);CHECK(state==State::OPEN&&servoAngle==70);}
void opening_is_bounded_by_servo_range(){readyAtHome(40);homeServoAngle=125;CHECK(openCommand()==CMD_MAX);servoSettings.reversed=1;homeServoAngle=40;CHECK(openCommand()==CMD_MIN);}
void actual_angle_is_persisted_and_follows_each_close(){readyAtHome(40);HomePosition h={};CHECK(preferences.getBytes("homePWM",&h,sizeof(h))==sizeof(h)&&h.version==2&&h.command==37&&homeServoAngle==37);openCycle();timeToClose();closeTo(47);contact();preferences.getBytes("homePWM",&h,sizeof(h));CHECK(h.command==homeServoAngle&&homeServoAngle==44);}
void old_revision_settings_are_ignored(){ServoSettings old={4,1};HomePosition h={1,110};preferences.putBytes("cycleDir",&old,sizeof(old));preferences.putBytes("homePWM",&h,sizeof(h));setup();CHECK(!homeLearned&&servoSettings.reversed==0&&openingSign()==1&&homeServoAngle==0);}
void settings_restore_at_start_up(){ServoSettings d={5,1};HomePosition h={2,135};Calibration f={1,210,10};preferences.putBytes("homeDir",&d,sizeof(d));preferences.putBytes("homePWM",&h,sizeof(h));preferences.putBytes("cal",&f,sizeof(f));setup();CHECK(servoSettings.reversed==1&&homeLearned&&homeServoAngle==135&&calibration.emptyMm==210&&state==State::BOOT&&!homed);}
void failed_storage_does_not_block_closing(){preferences.writable=false;readyAtHome(40);CHECK(homeLearned&&homeConfirmed&&homeServoAngle==37);}
void direction_saves_forgets_the_old_angle_and_is_locked_while_moving(){
 readyAtHome();command(LidAction::DIRECTION,true);CHECK(servoSettings.reversed==1&&!homeLearned&&homeServoAngle==180);ServoSettings d={};CHECK(preferences.getBytes("homeDir",&d,sizeof(d))==sizeof(d)&&d.version==5&&d.reversed==1);
 HomePosition h={};CHECK(preferences.getBytes("homePWM",&h,sizeof(h))==0);
 openCycle();api("direction");CHECK(server.code==409);command(LidAction::DIRECTION,false);CHECK(servoSettings.reversed==1);
}
void direction_can_change_after_a_stopped_motor_fault(){readyAtHome();openCycle();timeToClose();runToLimit();publishStatus();CHECK(sharedStatus.directionEditable);command(LidAction::DIRECTION,true);CHECK(openingSign()==-1&&servoSettings.reversed==1);}
void failed_direction_write_preserves_value(){readyAtHome();preferences.writable=false;command(LidAction::DIRECTION,true);CHECK(servoSettings.reversed==0&&homeLearned);}
void rapid_open_cannot_drop_direction(){readyAtHome();LidCommand d={LidAction::DIRECTION,true},o={LidAction::OPEN,false};xQueueOverwrite(directionCommandQueue,&d);xQueueOverwrite(lidCommandQueue,&o);applyLidCommand();pins[BUTTON_PIN]=LOW;tick(10);CHECK(servoSettings.reversed==1&&state==State::OPEN&&servoAngle==110);}
void pwm_failure_never_becomes_fake_home(){lidServo.attachOk=false;boot(false);tick(10);CHECK(state==State::FAULT&&!homeConfirmed&&std::string(fault)=="Servo PWM could not attach");pins[BUTTON_PIN]=HIGH;tick(1000);CHECK(state==State::FAULT&&!homeConfirmed);}
void pwm_falls_back_to_a_coarser_timer_only_if_needed(){
 reset();lidServo.maxWidth=12;boot(false);tick(10);CHECK(state==State::HOMING&&lidServo.attached()&&lidServo.timerWidth==12);
 reset();lidServo.maxWidth=10;boot(false);tick(10);CHECK(state==State::HOMING&&lidServo.attached()&&lidServo.timerWidth==10);
 reset();lidServo.maxWidth=9;boot(false);tick(10);CHECK(state==State::FAULT&&!lidServo.attached()&&!homeConfirmed&&std::string(fault)=="Servo PWM could not attach");
}
void servo_uses_fine_pwm_and_the_full_pulse_range(){
 readyAtHome(40);
 CHECK(lidServo.timerWidth==14&&lidServo.minUs==500&&lidServo.maxUs==2500);
 CHECK(commandToUs(0)==544&&commandToUs(180)==2400&&commandToUs(CMD_MIN)>=PWM_MIN_US&&commandToUs(CMD_MAX)<=PWM_MAX_US);
 Servo probe;probe.setTimerWidth(14);probe.attach(SERVO_PIN,PWM_MIN_US,PWM_MAX_US);int last=-1,distinct=0;
 for(int a=0;a<60;a++){probe.writeMicroseconds(commandToUs(a));if(probe.ticks!=last)distinct++;last=probe.ticks;}
 CHECK(distinct==60);
}
void a_switch_glitch_at_start_cannot_teach_a_wrong_shut_angle(){
 // the lid IS shut, but the switch reads "not pressed" for a moment when start-up ends: the servo goes up, and the switch is still pressed
 homeLearned=true;homeServoAngle=41;pins[BUTTON_PIN]=HIGH;updateLid();tick(30);pins[BUTTON_PIN]=LOW;tick(1000-30);pins[BUTTON_PIN]=HIGH;tick(10);tick(10);tick(10);
 CHECK(state==State::HOMING&&!homeConfirmed&&homeServoAngle==41);   // pressed again, but it never let go: not accepted
 pins[BUTTON_PIN]=LOW;tick(10);closeTo(60);pins[BUTTON_PIN]=HIGH;tick(10);tick(10);CHECK(homeConfirmed&&homeServoAngle<=60&&homeServoAngle>=50);
}
void absent_echo_is_unknown_and_pulled_down(){readHand();readFill();CHECK(modes[HAND_PIN]==INPUT_PULLDOWN&&modes[FILL_PIN]==INPUT_PULLDOWN&&!handOk&&!fillOk&&handMm==-1);}
void fill_filter_and_calibration_preserved(){fill(203);fill(203);fill(203);CHECK(fillPercent==0);fill(9);fill(9);fill(9);CHECK(fillPercent==100);fill(106);fill(106);fill(106);CHECK(fillPercent==50);echoes[FILL_PIN]=0;readFill();CHECK(!fillOk);}
void fill_save_requires_pressed_verified_home(){Calibration c={1,210,10};xQueueOverwrite(calibrationQueue,&c);applyCalibration();CHECK(calibration.emptyMm==203);readyAtHome();xQueueOverwrite(calibrationQueue,&c);applyCalibration();CHECK(calibration.emptyMm==210);}
void api_keeps_only_open_and_direction(){api("open");CHECK(server.code==202);for(const char *a:{"auto","close","stop","centre","saveHome","test","push"}){api(a);CHECK(server.code==400);}}
void api_is_guarded(){server.args={{"action","open"}};sendLidCommand();CHECK(server.code==403);server.headers["X-Bin-Control"]="1";controllerReady=false;sendLidCommand();CHECK(server.code==503);}
void led_four_solid_open_and_off_when_shut(){readyAtHome();updateStatusLed();CHECK(pins[4]==LOW);command(LidAction::OPEN);pins[BUTTON_PIN]=LOW;tick(10);updateStatusLed();CHECK(pins[4]==HIGH);finishOpening();updateStatusLed();CHECK(pins[4]==HIGH);timeToClose();closeTo(31);contact();updateStatusLed();CHECK(pins[4]==LOW);}
void status_has_timer_and_single_control(){readyAtHome();openCycle();publishStatus();sendStatus();CHECK(sharedStatus.closeSeconds==5&&sharedStatus.canOpen);CHECK(server.body.find("manual")==std::string::npos&&server.body.find("closePush")==std::string::npos);std::cout<<"STATUS_JSON "<<server.body<<'\n';}
void status_reports_servo_command_and_shut_angle(){
 boot(false);tick(10);publishStatus();sendStatus();CHECK(server.body.find("\"servoCmd\":70")!=std::string::npos&&server.body.find("\"homeCmd\":null")!=std::string::npos);
 reset();readyAtHome(40);publishStatus();sendStatus();CHECK(server.body.find("\"servoCmd\":null")!=std::string::npos&&server.body.find("\"homeCmd\":37")!=std::string::npos&&sharedStatus.closed);
}
void closed_is_only_reported_while_the_switch_is_pressed(){readyAtHome();publishStatus();CHECK(sharedStatus.closed&&sharedStatus.lid==0);pins[BUTTON_PIN]=LOW;publishStatus();CHECK(!sharedStatus.closed&&sharedStatus.lid!=0);}
// Finite-speed shaft, mechanical closed stop and contact generated from position.
void physical_model_startup_and_return(){
 const double mechanicalHome=18;double shaft=125;bool opened=false,sawOpen=false,returned=false;
 for(int t=0;t<30000;t+=2){
  if(lidServo.attached()){double wanted=std::max(mechanicalHome,double(lidServo.angle));double delta=wanted-shaft;shaft+=std::max(-1.2,std::min(1.2,delta));}
  pins[BUTTON_PIN]=shaft<=mechanicalHome+0.05?HIGH:LOW;
  tick(2);updateStatusLed();publishStatus();CHECK(!sharedStatus.closed||pins[BUTTON_PIN]==HIGH);
  if(state==State::READY&&!opened){command(LidAction::OPEN);opened=true;}
  if(state==State::OPEN){sawOpen=true;CHECK(shaft>mechanicalHome+50);}
  if(sawOpen&&state==State::READY){returned=true;CHECK(pins[BUTTON_PIN]==HIGH&&homeConfirmed&&shaft<=18.05&&!lidServo.attached()&&pins[4]==LOW);break;}
 }
 CHECK(opened&&sawOpen&&returned&&homeServoAngle>=8&&homeServoAngle<=18);
}

int main(){
 std::vector<std::pair<const char*,void(*)()>> tests={
 #define T(n) {#n,n}
 T(pins_usb_and_single_core),T(switch_pressed_at_start_leaves_the_servo_alone),T(open_from_a_shut_start_jumps_to_the_open_angle_then_closes_and_learns),T(switch_not_pressed_at_start_closes_until_pressed),T(a_saved_angle_is_used_at_start),T(opening_is_70_degrees_in_3_degree_steps_from_the_shut_angle),T(closes_five_seconds_after_it_is_open),T(timer_counts_from_when_open_not_from_the_request),T(closing_keeps_going_below_zero_until_pressed),T(reverse_opens_down_and_closes_up),T(reverse_uses_all_the_travel_before_stopping),T(no_press_by_the_end_stops_the_motor_and_open_tries_again),T(a_stuck_pressed_switch_never_counts_as_shut),T(one_bounce_does_not_count_as_shut),T(a_press_is_the_reference_even_when_it_moves),T(servo_lets_go_when_shut_and_stays_quiet),T(hand_opens_the_lid_and_keeps_it_open_then_closes_five_seconds_after),T(one_stray_echo_does_not_open_it),T(a_hand_while_closing_opens_it_again),T(far_hand_is_not_a_hand),T(open_button_while_open_restarts_the_timer),T(open_before_start_up_finishes_waits_for_the_start),T(opening_is_bounded_by_servo_range),T(actual_angle_is_persisted_and_follows_each_close),T(old_revision_settings_are_ignored),T(settings_restore_at_start_up),T(failed_storage_does_not_block_closing),T(direction_saves_forgets_the_old_angle_and_is_locked_while_moving),T(direction_can_change_after_a_stopped_motor_fault),T(failed_direction_write_preserves_value),T(rapid_open_cannot_drop_direction),T(pwm_failure_never_becomes_fake_home),T(pwm_falls_back_to_a_coarser_timer_only_if_needed),T(servo_uses_fine_pwm_and_the_full_pulse_range),T(a_switch_glitch_at_start_cannot_teach_a_wrong_shut_angle),T(absent_echo_is_unknown_and_pulled_down),T(fill_filter_and_calibration_preserved),T(fill_save_requires_pressed_verified_home),T(api_keeps_only_open_and_direction),T(api_is_guarded),T(led_four_solid_open_and_off_when_shut),T(status_has_timer_and_single_control),T(status_reports_servo_command_and_shut_angle),T(closed_is_only_reported_while_the_switch_is_pressed),T(physical_model_startup_and_return)
 };
 int failed=0;for(auto &[name,test]:tests){try{reset();test();for(int p:touched)CHECK(p==0||p==4||p==5||p==6||p==7);std::cout<<"PASS "<<name<<'\n';}catch(const std::exception &e){failed++;std::cerr<<"FAIL "<<e.what()<<'\n';}}
 if(calibrationQueue)delete calibrationQueue;
 if(lidCommandQueue)delete lidCommandQueue;
 if(directionCommandQueue)delete directionCommandQueue;
 std::cout<<tests.size()-failed<<" passed, "<<failed<<" failed\n";return failed?1:0;
}
