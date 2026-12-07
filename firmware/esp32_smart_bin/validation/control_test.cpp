// Actual sketch with simulated GPIO, PWM, time, NVS and HTTP.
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
 if(pushCommandQueue)delete pushCommandQueue;
 clockMs=10000;pins.fill(0);modes.fill(0);echoes.fill(0);touched.clear();Serial=SerialMock{};lidServo=Servo{};preferences=Preferences{};
 server.args.clear();server.headers.clear();server.body="";server.code=0;taskCore=99;
 state=State::BOOT;calibration={1,203,9};servoSettings={5,reversed?1U:0U};
 calibrationQueue=xQueueCreate(1,sizeof(Calibration));lidCommandQueue=xQueueCreate(1,sizeof(LidCommand));directionCommandQueue=xQueueCreate(1,sizeof(LidCommand));pushCommandQueue=xQueueCreate(1,sizeof(LidCommand));closePush=CLOSE_PUSH_DEFAULT;
 sharedStatus={};note="Starting";fault="";stateAt=clockMs;
 lastStepAt=lastPingAt=lastHandAt=lastFillAt=closedAt=lastLogAt=switchEdgeAt=handClearSince=closeEndAt=0;
 preferencesOk=controllerReady=true;switchKnown=lastSwitchHigh=handOk=fillOk=haveFill=holdFill=homeConfirmed=homed=false;
 initialFillPending=pingHandNext=openAfterHome=true;
 servoCommanded=positionKnown=holdingClosed=seekFromSaved=homingPositionSettling=handArmed=handClearTiming=closeEndWaiting=false;
 homeLearned=learned;handMm=fillMm=-1;fillPercent=sampleCount=0;servoAngle=homeServoAngle=90;targetOpen=180;
}
void tick(unsigned long ms){clockMs+=ms;updateLid();}
void hand(int mm){handMm=mm;handOk=mm>=2;lastHandAt=millis();}
void command(LidAction action,bool reversed=false){LidCommand c={action,reversed,0};xQueueOverwrite(action==LidAction::DIRECTION?directionCommandQueue:lidCommandQueue,&c);applyLidCommand();}
void closeToRaw(int raw){for(int i=0;i<200&&(state==State::CLOSING||state==State::HOMING)&&servoAngle!=raw;i++)tick(10);CHECK(servoAngle==raw&&(state==State::CLOSING||state==State::HOMING));}
void finishContact(){for(int i=0;i<100&&!homeConfirmed;i++)tick(10);CHECK(homeConfirmed&&state==State::COOLDOWN);}
void contact(){pins[BUTTON_PIN]=HIGH;updateLid();CHECK(!homeConfirmed&&lidServo.attached());finishContact();}
void finishOpening(){pins[BUTTON_PIN]=LOW;for(int i=0;i<200&&state==State::OPENING;i++)tick(8);CHECK(state==State::OPEN);}
void timeToClose(){tick(5000);CHECK(state==State::CLOSING);}
void bootHome(int closed=40){pins[BUTTON_PIN]=LOW;tick(1000);CHECK(state==State::HOMING&&servoAngle==90&&!homed);tick(600);closeToRaw(closed);contact();CHECK(homeServoAngle==closed&&homeLearned);}
void readyAtHome(int closed=40){bootHome(closed);tick(500);CHECK(state==State::OPENING);finishOpening();timeToClose();closeToRaw(closed);contact();tick(500);CHECK(state==State::READY);initialFillPending=false;}
void openCycle(){command(LidAction::OPEN);CHECK(state==State::OPENING);finishOpening();}
void api(const char *action){publishStatus();server.headers["X-Bin-Control"]="1";server.args={{"action",action}};sendLidCommand();}
void fill(int mm){echoes[FILL_PIN]=(mm*58UL+9)/10;readFill();}
void runToLimit(){for(int i=0;i<300&&(state==State::CLOSING||state==State::HOMING);i++)tick(10);CHECK(state==State::FAULT&&!homeConfirmed);}

void pins_usb_and_single_core(){setup();CHECK(SERVO_PIN==5&&BUTTON_PIN==0&&FILL_PIN==6&&HAND_PIN==7&&STATUS_LED_PIN==4);CHECK(taskCore==tskNO_AFFINITY&&Serial.txTimeoutMs==0&&controllerReady&&modes[BUTTON_PIN]==INPUT_PULLDOWN);}
void default_is_previous_reverse_direction(){CHECK(openingSign()==1&&closeLimit()==CMD_MIN);bootHome(25);tick(500);CHECK(state==State::OPENING&&targetOpen==115&&servoAngle==22);pins[BUTTON_PIN]=LOW;tick(8);CHECK(servoAngle==23);}
void startup_unpressed_closes_before_any_open(){tick(1000);CHECK(state==State::HOMING&&servoAngle==90);tick(600);closeToRaw(17);CHECK(!homed&&!homeConfirmed);for(int a:lidServo.writes)CHECK(a>=17&&a<=90);contact();tick(499);CHECK(state==State::COOLDOWN);tick(1);CHECK(state==State::OPENING&&targetOpen==107);}
void every_boot_verifies_home_even_with_saved_command(){homeLearned=true;homeServoAngle=60;tick(1000);CHECK(state==State::HOMING&&servoAngle==57&&!homeConfirmed);tick(600);closeToRaw(12);contact();CHECK(homeServoAngle==12);tick(500);CHECK(state==State::OPENING&&targetOpen==102);}
void pressed_startup_uses_cached_home_then_opens(){homeLearned=true;homeServoAngle=35;pins[BUTTON_PIN]=HIGH;tick(1000);CHECK(state==State::HOMING&&servoAngle==32&&!homed);tick(599);CHECK(state==State::HOMING&&!homeConfirmed);tick(1);CHECK(homeConfirmed&&state==State::COOLDOWN&&homeServoAngle==35&&servoAngle==32&&lidServo.writes.size()==1);tick(500);CHECK(state==State::OPENING&&targetOpen==125);}
void first_seed_is_never_assumed_closed(){tick(1000);CHECK(servoAngle==90&&!homeLearned&&!homeConfirmed);tick(600);closeToRaw(0);CHECK(state==State::HOMING&&!homeConfirmed);runToLimit();publishStatus();CHECK(!sharedStatus.closed&&sharedStatus.angle<0&&sharedStatus.lid<0);}
void pressed_switch_rechecked_after_initial_servo_movement(){pins[BUTTON_PIN]=HIGH;tick(1000);pins[BUTTON_PIN]=LOW;tick(600);CHECK(state==State::HOMING&&!homeConfirmed);closeToRaw(22);contact();CHECK(homeServoAngle==22);}
void open_request_cannot_bypass_startup_home(){command(LidAction::OPEN);CHECK(state==State::BOOT);tick(1000);command(LidAction::OPEN);CHECK(state==State::HOMING&&!homed);tick(600);closeToRaw(10);contact();tick(500);CHECK(state==State::OPENING&&targetOpen==100);}
void reverse_searches_upwards_and_opens_downwards(){reset(false,true);bootHome(145);tick(500);CHECK(state==State::OPENING&&targetOpen==55);pins[BUTTON_PIN]=LOW;tick(8);CHECK(servoAngle==147);}
void sensorless_five_second_timer_closes(){readyAtHome();openCycle();tick(4999);CHECK(state==State::OPEN);tick(1);CHECK(state==State::CLOSING);tick(10);CHECK(servoAngle==129);}
void closes_far_beyond_old_eight_degree_limit(){readyAtHome(60);openCycle();timeToClose();closeToRaw(5);CHECK(!homeConfirmed&&state==State::CLOSING);contact();CHECK(homeServoAngle==5&&servoAngle==2);}
void reverse_close_uses_all_remaining_travel(){reset(false,true);readyAtHome(120);openCycle();timeToClose();closeToRaw(175);contact();CHECK(homeServoAngle==175);}
void previous_home_without_button_is_not_closed(){readyAtHome();openCycle();timeToClose();closeToRaw(40);publishStatus();CHECK(!sharedStatus.closed&&sharedStatus.lid!=0&&sharedStatus.angle!=0);tick(10);CHECK(servoAngle==39&&state==State::CLOSING);}
void contact_adds_pressure_without_moving_zero(){readyAtHome();openCycle();timeToClose();closeToRaw(28);const size_t n=lidServo.writes.size();contact();CHECK(lidServo.attached()&&homeServoAngle==28&&servoAngle==25&&lidServo.writes.size()==n+1&&lidServo.writes.back()==25);}
void brief_bounce_never_reopens_or_detaches(){readyAtHome();openCycle();timeToClose();closeToRaw(30);pins[BUTTON_PIN]=HIGH;updateLid();tick(20);CHECK(!homeConfirmed&&servoAngle==30&&lidServo.attached());pins[BUTTON_PIN]=LOW;updateLid();tick(50);CHECK(state==State::CLOSING&&!homeConfirmed&&servoAngle==29&&lidServo.attached());pins[BUTTON_PIN]=HIGH;updateLid();finishContact();tick(500);CHECK(state==State::READY&&homeConfirmed&&homeServoAngle==29&&servoAngle==26);}
void sustained_release_resumes_closing_until_pressed(){readyAtHome();openCycle();timeToClose();closeToRaw(30);pins[BUTTON_PIN]=HIGH;updateLid();pins[BUTTON_PIN]=LOW;updateLid();tick(50);CHECK(state==State::CLOSING&&!homeConfirmed&&servoAngle==29);closeToRaw(15);contact();CHECK(homeServoAngle==15);}
void released_switch_never_displays_closed(){readyAtHome();pins[BUTTON_PIN]=LOW;updateLid();CHECK(state==State::HOMING);publishStatus();CHECK(!sharedStatus.closed&&sharedStatus.lid!=0&&sharedStatus.angle!=0);tick(50);CHECK(servoAngle==36);}
void cooldown_release_recloses_before_startup_open(){bootHome();pins[BUTTON_PIN]=LOW;tick(10);CHECK(state==State::HOMING&&!homeConfirmed);tick(50);CHECK(servoAngle==36);contact();tick(500);CHECK(state==State::OPENING);}
void learned_open_is_relative_without_endpoint_jump(){readyAtHome(23);const size_t n=lidServo.writes.size();command(LidAction::OPEN);CHECK(targetOpen==113&&servoAngle==20&&lidServo.writes.size()==n);pins[BUTTON_PIN]=LOW;tick(8);CHECK(servoAngle==21);finishOpening();CHECK(servoAngle==113);}
void opening_is_bounded_by_servo_range(){readyAtHome(90);CHECK(openCommand()==180);homeServoAngle=125;CHECK(openCommand()==CMD_MAX);servoSettings.reversed=1;homeServoAngle=40;CHECK(openCommand()==CMD_MIN);}
void no_open_travel_faults_instead_of_claiming_open(){readyAtHome();homeServoAngle=servoAngle=CMD_MAX;command(LidAction::OPEN);CHECK(state==State::FAULT);}
void actual_home_is_persisted(){bootHome(18);HomePosition h={};CHECK(preferences.getBytes("homePWM",&h,sizeof(h))==sizeof(h)&&h.version==2&&h.command==18);}
void old_revision_settings_are_ignored(){ServoSettings old={4,1};HomePosition h={1,110};preferences.putBytes("cycleDir",&old,sizeof(old));preferences.putBytes("homePWM",&h,sizeof(h));setup();CHECK(!homeLearned&&servoSettings.reversed==0&&openingSign()==1);}
void settings_restore_without_skipping_boot_homing(){ServoSettings d={5,1};HomePosition h={2,135};Calibration f={1,210,10};preferences.putBytes("homeDir",&d,sizeof(d));preferences.putBytes("homePWM",&h,sizeof(h));preferences.putBytes("cal",&f,sizeof(f));setup();CHECK(servoSettings.reversed==1&&homeLearned&&homeServoAngle==135&&calibration.emptyMm==210&&state==State::BOOT&&!homed);}
void failed_storage_does_not_block_homing(){preferences.writable=false;bootHome(15);CHECK(homeLearned&&homeConfirmed&&homeServoAngle==15);}
void missing_switch_uses_full_range_then_faults(){readyAtHome();openCycle();timeToClose();runToLimit();CHECK(servoAngle==CMD_MIN&&!lidServo.attached());publishStatus();CHECK(!sharedStatus.closed&&sharedStatus.canOpen);}
void reversed_missing_switch_uses_full_range(){reset(false,true);readyAtHome(140);openCycle();timeToClose();runToLimit();CHECK(servoAngle==CMD_MAX);}
void retry_homes_before_opening(){tick(1000);tick(600);runToLimit();command(LidAction::OPEN);CHECK(state==State::HOMING&&!homed&&servoAngle==90);tick(600);closeToRaw(12);contact();tick(500);CHECK(state==State::OPENING&&targetOpen==102);}
void wrong_direction_fault_is_not_cleared_by_stuck_button(){
 // A button that never releases is still a fault, but only after the generous release travel (HOME + 25) and 600 ms.
 readyAtHome();const size_t first=lidServo.writes.size();command(LidAction::OPEN);for(int i=0;i<60&&servoAngle<65;i++)tick(8);
 CHECK(servoAngle==65&&state==State::OPENING);tick(599);CHECK(state==State::OPENING);tick(2);CHECK(state==State::FAULT);tick(1000);CHECK(state==State::FAULT);
 for(size_t i=first;i<lidServo.writes.size();i++)CHECK(lidServo.writes[i]<=65);   // a stuck button never gets a push beyond HOME + 25
}
void direction_can_change_after_unhomed_fault(){tick(1000);tick(600);runToLimit();publishStatus();CHECK(sharedStatus.directionEditable);command(LidAction::DIRECTION,true);CHECK(state==State::HOMING&&openingSign()==-1);}
void hand_pauses_homing_without_opening(){tick(1000);tick(600);hand(100);tick(10);CHECK(state==State::HOMING&&servoAngle==90);handOk=false;tick(10);CHECK(servoAngle==89);}
void hand_trigger_uses_same_timed_cycle(){readyAtHome();hand(800);updateLid();for(int i=0;i<5;i++){clockMs+=100;hand(800);updateLid();}CHECK(handArmed);hand(100);updateLid();CHECK(state==State::OPENING);handOk=false;finishOpening();timeToClose();}
void closed_near_echo_cannot_reopen(){readyAtHome();for(int i=0;i<20;i++){clockMs+=100;hand(100);updateLid();}CHECK(state==State::READY&&homeConfirmed&&!handArmed);}
void valid_hand_holds_open_missing_echo_allows_close(){readyAtHome();openCycle();clockMs+=5000;hand(100);updateLid();CHECK(state==State::OPEN);handOk=false;updateLid();CHECK(state==State::CLOSING);}
void hand_does_not_reopen_while_closing(){readyAtHome();openCycle();timeToClose();closeToRaw(100);hand(100);updateLid();CHECK(state==State::CLOSING);tick(10);CHECK(servoAngle==99);}
void home_contact_has_priority_over_hand(){readyAtHome();openCycle();timeToClose();closeToRaw(30);hand(100);contact();CHECK(homeConfirmed&&servoAngle==27);}
void open_while_open_restarts_timer_without_motion(){readyAtHome();openCycle();tick(4000);const size_t n=lidServo.writes.size();command(LidAction::OPEN);tick(4999);CHECK(state==State::OPEN&&lidServo.writes.size()==n);tick(1);CHECK(state==State::CLOSING);}
void led_four_solid_open_and_off_at_home(){readyAtHome();updateStatusLed();CHECK(pins[4]==LOW);command(LidAction::OPEN);updateStatusLed();CHECK(pins[4]==LOW);pins[BUTTON_PIN]=LOW;updateStatusLed();CHECK(pins[4]==HIGH);finishOpening();updateStatusLed();CHECK(pins[4]==HIGH);timeToClose();closeToRaw(30);contact();updateStatusLed();CHECK(pins[4]==LOW);}
void absent_echo_is_unknown_and_pulled_down(){readHand();readFill();CHECK(modes[HAND_PIN]==INPUT_PULLDOWN&&modes[FILL_PIN]==INPUT_PULLDOWN&&!handOk&&!fillOk&&handMm==-1);}
void fill_filter_and_calibration_preserved(){fill(203);fill(203);fill(203);CHECK(fillPercent==0);fill(9);fill(9);fill(9);CHECK(fillPercent==100);fill(106);fill(106);fill(106);CHECK(fillPercent==50);echoes[FILL_PIN]=0;readFill();CHECK(!fillOk);}
void fill_save_requires_pressed_verified_home(){Calibration c={1,210,10};xQueueOverwrite(calibrationQueue,&c);applyCalibration();CHECK(calibration.emptyMm==203);readyAtHome();xQueueOverwrite(calibrationQueue,&c);applyCalibration();CHECK(calibration.emptyMm==210);}
void api_keeps_only_open_and_direction(){api("open");CHECK(server.code==202);for(const char *a:{"auto","close","stop","centre","saveHome","test"}){api(a);CHECK(server.code==400);}}
void api_is_guarded(){server.args={{"action","open"}};sendLidCommand();CHECK(server.code==403);server.headers["X-Bin-Control"]="1";controllerReady=false;sendLidCommand();CHECK(server.code==503);}
void direction_saves_and_is_locked_during_motion(){readyAtHome();command(LidAction::DIRECTION,true);CHECK(servoSettings.reversed==1);ServoSettings d={};CHECK(preferences.getBytes("homeDir",&d,sizeof(d))==sizeof(d)&&d.version==5&&d.reversed==1);openCycle();api("direction");CHECK(server.code==409);}
void failed_direction_write_preserves_value(){readyAtHome();preferences.writable=false;command(LidAction::DIRECTION,true);CHECK(servoSettings.reversed==0);}
void rapid_open_cannot_drop_direction(){readyAtHome();LidCommand d={LidAction::DIRECTION,true,0},o={LidAction::OPEN,false,0};xQueueOverwrite(directionCommandQueue,&d);xQueueOverwrite(lidCommandQueue,&o);applyLidCommand();CHECK(servoSettings.reversed==1&&state==State::OPENING&&targetOpen==CMD_MIN);}
void pwm_failure_never_becomes_fake_home(){lidServo.attachOk=false;tick(1000);CHECK(state==State::FAULT&&!homeConfirmed);pins[BUTTON_PIN]=HIGH;tick(1000);CHECK(state==State::FAULT&&!homeConfirmed);}
void status_has_timer_and_single_control(){readyAtHome();openCycle();publishStatus();sendStatus();CHECK(sharedStatus.closeSeconds==5&&sharedStatus.canOpen);CHECK(server.body.find("manual")==std::string::npos);std::cout<<"STATUS_JSON "<<server.body<<'\n';}
// Finite-speed shaft, mechanical closed stop and contact generated from position.
void physical_model_startup_and_return(){
 const double mechanicalHome=18;double shaft=125;bool sawVerified=false,sawOpen=false,returned=false;int maxOpeningCommand=-1;
 for(int t=0;t<16000;t+=2){
  if(lidServo.attached()){
   double wanted=std::max(mechanicalHome,double(lidServo.angle));
   double delta=wanted-shaft;shaft+=std::max(-1.2,std::min(1.2,delta));
  }
  pins[BUTTON_PIN]=shaft<=mechanicalHome+0.05?HIGH:LOW;
  tick(2);updateStatusLed();publishStatus();CHECK(!sharedStatus.closed||pins[BUTTON_PIN]==HIGH);
  if(homeConfirmed)sawVerified=true;
  if(state==State::OPENING){CHECK(sawVerified&&homed);maxOpeningCommand=std::max(maxOpeningCommand,lidServo.angle);}
  if(state==State::OPEN){sawOpen=true;CHECK(std::abs(shaft-108)<3);}
  if(sawOpen&&state==State::READY){returned=true;CHECK(pins[BUTTON_PIN]==HIGH&&homeConfirmed&&shaft<=18.05&&lidServo.attached()&&pins[4]==LOW);break;}
 }
 CHECK(sawVerified&&sawOpen&&returned&&maxOpeningCommand==108&&homeServoAngle==18&&servoAngle==15);
}

void extra_pressure_works_in_both_directions(){
 readyAtHome(40);CHECK(homeServoAngle==40&&servoAngle==37&&closedHoldCommand(40)==37);
 reset(false,true);readyAtHome(140);CHECK(homeServoAngle==140&&servoAngle==143&&closedHoldCommand(140)==143);
}
void repeated_closes_do_not_accumulate_offset(){
 readyAtHome(30);
 for(int n=0;n<4;n++){
  openCycle();CHECK(servoAngle==120);timeToClose();closeToRaw(30);contact();
  HomePosition h={};preferences.getBytes("homePWM",&h,sizeof(h));
  CHECK(homeServoAngle==30&&servoAngle==27&&h.command==30);
  tick(500);CHECK(state==State::READY);
 }
}
void saved_home_boot_holds_deeper_without_lifting_or_drift(){
 for(int n=0;n<4;n++){
  reset(true);homeServoAngle=40;pins[BUTTON_PIN]=HIGH;tick(1000);
  CHECK(servoAngle==37&&lidServo.writes.size()==1&&lidServo.writes[0]==37);
  tick(600);finishContact();
  HomePosition h={};preferences.getBytes("homePWM",&h,sizeof(h));
  CHECK(homeServoAngle==40&&servoAngle==37&&h.command==40&&lidServo.writes.size()==1);
 }
}
void pressure_is_clamped_at_both_servo_limits(){
 bootHome(1);CHECK(homeServoAngle==1&&servoAngle==-2);          // below 0 is allowed now, down to CMD_MIN
 reset(false,true);bootHome(179);CHECK(homeServoAngle==179&&servoAngle==182);
 reset();bootHome(-2);CHECK(homeServoAngle==-2&&servoAngle==CMD_MIN); // -2 - 3 would be -5: clamped, never beyond the pulse range
 reset(false,true);bootHome(187);CHECK(homeServoAngle==187&&servoAngle==CMD_MAX);
 for(int angle:lidServo.writes)CHECK(angle>=CMD_MIN&&angle<=CMD_MAX);
}
void released_button_during_seating_is_not_closed(){tick(1000);tick(600);closeToRaw(40);pins[BUTTON_PIN]=HIGH;updateLid();tick(20);CHECK(!homeConfirmed&&state==State::HOMING&&servoAngle==40);pins[BUTTON_PIN]=LOW;updateLid();tick(50);CHECK(servoAngle==39&&!homeConfirmed);publishStatus();CHECK(!sharedStatus.closed&&sharedStatus.lid!=0);contact();CHECK(homeServoAngle==39&&servoAngle==36);}
void open_request_during_closing_opens_from_the_reference(){readyAtHome();openCycle();timeToClose();closeToRaw(60);command(LidAction::OPEN);CHECK(state==State::OPENING&&targetOpen==130&&servoAngle==60);finishOpening();CHECK(servoAngle==130);}
void returning_switch_glitch_does_not_add_another_offset(){readyAtHome(40);const size_t n=lidServo.writes.size();pins[BUTTON_PIN]=LOW;updateLid();tick(20);pins[BUTTON_PIN]=HIGH;updateLid();finishContact();CHECK(homeServoAngle==40&&servoAngle==37&&lidServo.writes.size()==n);}

void switch_bounce_after_close_never_drifts_the_reference(){
 readyAtHome(40);
 for(int n=0;n<5;n++){pins[BUTTON_PIN]=LOW;updateLid();tick(120);CHECK(state==State::HOMING&&servoAngle<37);pins[BUTTON_PIN]=HIGH;updateLid();finishContact();CHECK(homeServoAngle==40);tick(500);}
 HomePosition h={};preferences.getBytes("homePWM",&h,sizeof(h));CHECK(h.command==40&&state==State::READY);
 // a genuinely long search from the held position (more than 15 degrees) does re-learn
 pins[BUTTON_PIN]=LOW;updateLid();for(int i=0;i<40&&servoAngle>12;i++)tick(60);pins[BUTTON_PIN]=HIGH;updateLid();finishContact();CHECK(homeServoAngle<=24);
}
void apiPush(const char *degrees){publishStatus();server.headers["X-Bin-Control"]="1";server.args={{"action","push"},{"degrees",degrees}};sendLidCommand();applyLidCommand();}

void servo_uses_fine_pwm_and_the_full_pulse_range(){
 bootHome(40);
 CHECK(lidServo.timerWidth==14&&lidServo.minUs==500&&lidServo.maxUs==2500);
 CHECK(commandToUs(0)==544&&commandToUs(180)==2400&&commandToUs(CMD_MIN)>=PWM_MIN_US&&commandToUs(CMD_MAX)<=PWM_MAX_US);
 // 10-bit PWM merged neighbouring degrees (32 distinct pulses in 60 degrees). 14-bit keeps every degree distinct.
 Servo probe;probe.setTimerWidth(14);probe.attach(SERVO_PIN,PWM_MIN_US,PWM_MAX_US);int last=-1,distinct=0;
 for(int a=0;a<60;a++){probe.writeMicroseconds(commandToUs(a));if(probe.ticks!=last)distinct++;last=probe.ticks;}
 CHECK(distinct==60);
 // 1-degree and 3-degree moves are the same size everywhere, so the closing push cannot vary from close to close.
 for(int a=3;a<180;a++){probe.writeMicroseconds(commandToUs(a));const int hi=probe.ticks;probe.writeMicroseconds(commandToUs(a-3));CHECK(hi-probe.ticks>=22&&hi-probe.ticks<=26);}
}
void pwm_falls_back_to_a_coarser_timer_only_if_needed(){
 reset();lidServo.maxWidth=12;tick(1000);CHECK(state==State::HOMING&&lidServo.attached()&&lidServo.timerWidth==12);
 reset();lidServo.maxWidth=10;tick(1000);CHECK(state==State::HOMING&&lidServo.attached()&&lidServo.timerWidth==10);
 reset();lidServo.maxWidth=9;tick(1000);CHECK(state==State::FAULT&&!lidServo.attached()&&!homeConfirmed&&std::string(fault)=="Servo PWM could not attach");   // nothing works: a fault, not a guess
}
void closing_goes_below_zero_before_giving_up(){
 // HOME sits at the very end of the servo's range: contact only at command -2. The old 0 limit faulted here.
 readyAtHome(30);openCycle();timeToClose();closeToRaw(-2);CHECK(!homeConfirmed&&state==State::CLOSING);contact();
 CHECK(homeServoAngle==-2&&servoAngle==CMD_MIN&&homeConfirmed);
 HomePosition h={};CHECK(preferences.getBytes("homePWM",&h,sizeof(h))==sizeof(h)&&h.version==2&&h.command==-2);
 // next power-up: the saved negative contact is accepted and the lid is held below it without lifting
 const std::vector<std::pair<std::string,std::vector<uint8_t>>> keep(preferences.values.begin(),preferences.values.end());
 reset(false);for(auto &kv:keep)preferences.values[kv.first]=kv.second;setup();
 CHECK(homeLearned&&homeServoAngle==-2);pins[BUTTON_PIN]=HIGH;tick(1000);CHECK(servoAngle==CMD_MIN&&lidServo.writes.size()==1);
}
void a_negative_sweep_still_ends_in_a_fault_not_a_guess(){
 readyAtHome(30);openCycle();timeToClose();runToLimit();CHECK(servoAngle==CMD_MIN&&!homeConfirmed&&!lidServo.attached());
 for(int a:lidServo.writes)CHECK(a>=CMD_MIN&&a<=CMD_MAX);
}
void opening_tolerates_a_switch_that_lets_go_late(){
 // Servo lag, hysteresis and dead band: the button may still be pressed 10+ degrees past the contact command.
 readyAtHome(40);command(LidAction::OPEN);CHECK(state==State::OPENING);
 for(int i=0;i<200&&servoAngle<52;i++)tick(8);
 CHECK(servoAngle==52&&state==State::OPENING&&pins[BUTTON_PIN]==HIGH);   // still pressed 12 degrees past contact
 pins[BUTTON_PIN]=LOW;finishOpening();CHECK(state==State::OPEN&&targetOpen==130&&servoAngle==130&&homeConfirmed==false);
}
void closing_push_defaults_saves_and_applies_on_the_next_close(){
 CHECK(closePush==3);readyAtHome(40);CHECK(servoAngle==37);
 apiPush("8");CHECK(server.code==202&&closePush==8);
 PushSetting saved={};CHECK(preferences.getBytes("closePush",&saved,sizeof(saved))==sizeof(saved)&&saved.version==1&&saved.degrees==8);
 CHECK(servoAngle==37&&homeServoAngle==40);                                 // nothing moves until the next close
 openCycle();timeToClose();closeToRaw(40);contact();
 CHECK(homeServoAngle==40&&servoAngle==32);                                 // contact reference 40, held 8 degrees below it
 HomePosition h={};preferences.getBytes("homePWM",&h,sizeof(h));CHECK(h.command==40);   // the push is never saved into HOME
 tick(500);openCycle();CHECK(targetOpen==130);                              // and the opening target is unchanged
 apiPush("0");timeToClose();closeToRaw(40);contact();CHECK(servoAngle==40);  // push 0: hold exactly at contact
}
void closing_push_survives_reboot_and_rejects_bad_values(){
 readyAtHome(40);apiPush("6");CHECK(closePush==6);
 for(const char *bad:{"-1","16","abc","","3.5","99999999999"}){apiPush(bad);CHECK(server.code==400&&closePush==6);}
 preferences.writable=false;apiPush("9");CHECK(closePush==6);preferences.writable=true;
 PushSetting corrupt={7,5};preferences.putBytes("closePush",&corrupt,sizeof(corrupt));closePush=3;setup();CHECK(closePush==3);   // wrong version ignored
 PushSetting ok={1,11};preferences.putBytes("closePush",&ok,sizeof(ok));setup();CHECK(closePush==11);
 PushSetting big={1,99};preferences.putBytes("closePush",&big,sizeof(big));closePush=3;setup();CHECK(closePush==3);
 homeLearned=true;homeServoAngle=40;CHECK(closedHoldCommand(40)==37);closePush=11;CHECK(closedHoldCommand(40)==29);servoSettings.reversed=1;CHECK(closedHoldCommand(140)==151);
}
void closing_push_is_a_normal_setting_not_a_mode(){
 readyAtHome(40);api("push");CHECK(server.code==400);   // no degrees given
 apiPush("5");openCycle();publishStatus();CHECK(sharedStatus.closePush==5&&state==State::OPEN);   // changeable during a cycle, only applies later
 apiPush("4");CHECK(closePush==4);
}
void status_reports_servo_command_contact_and_push(){
 tick(1000);publishStatus();sendStatus();CHECK(server.body.find("\"servoCmd\":90")!=std::string::npos&&server.body.find("\"homeCmd\":null")!=std::string::npos&&server.body.find("\"closePush\":3")!=std::string::npos);
 reset();readyAtHome(25);publishStatus();sendStatus();CHECK(server.body.find("\"servoCmd\":22")!=std::string::npos&&server.body.find("\"homeCmd\":25")!=std::string::npos);
 lidServo.detach();publishStatus();sendStatus();CHECK(server.body.find("\"servoCmd\":null")!=std::string::npos);
}

int main(){
 std::vector<std::pair<const char*,void(*)()>> tests={
 #define T(n) {#n,n}
 T(pins_usb_and_single_core),T(default_is_previous_reverse_direction),T(startup_unpressed_closes_before_any_open),T(every_boot_verifies_home_even_with_saved_command),T(pressed_startup_uses_cached_home_then_opens),T(first_seed_is_never_assumed_closed),T(pressed_switch_rechecked_after_initial_servo_movement),T(open_request_cannot_bypass_startup_home),T(reverse_searches_upwards_and_opens_downwards),T(sensorless_five_second_timer_closes),T(closes_far_beyond_old_eight_degree_limit),T(reverse_close_uses_all_remaining_travel),T(previous_home_without_button_is_not_closed),T(contact_adds_pressure_without_moving_zero),T(brief_bounce_never_reopens_or_detaches),T(sustained_release_resumes_closing_until_pressed),T(released_switch_never_displays_closed),T(cooldown_release_recloses_before_startup_open),T(learned_open_is_relative_without_endpoint_jump),T(opening_is_bounded_by_servo_range),T(no_open_travel_faults_instead_of_claiming_open),T(actual_home_is_persisted),T(old_revision_settings_are_ignored),T(settings_restore_without_skipping_boot_homing),T(failed_storage_does_not_block_homing),T(missing_switch_uses_full_range_then_faults),T(reversed_missing_switch_uses_full_range),T(retry_homes_before_opening),T(wrong_direction_fault_is_not_cleared_by_stuck_button),T(direction_can_change_after_unhomed_fault),T(hand_pauses_homing_without_opening),T(hand_trigger_uses_same_timed_cycle),T(closed_near_echo_cannot_reopen),T(valid_hand_holds_open_missing_echo_allows_close),T(hand_does_not_reopen_while_closing),T(home_contact_has_priority_over_hand),T(open_while_open_restarts_timer_without_motion),T(led_four_solid_open_and_off_at_home),T(absent_echo_is_unknown_and_pulled_down),T(fill_filter_and_calibration_preserved),T(fill_save_requires_pressed_verified_home),T(api_keeps_only_open_and_direction),T(api_is_guarded),T(direction_saves_and_is_locked_during_motion),T(failed_direction_write_preserves_value),T(rapid_open_cannot_drop_direction),T(pwm_failure_never_becomes_fake_home),T(status_has_timer_and_single_control),T(physical_model_startup_and_return),T(extra_pressure_works_in_both_directions),T(repeated_closes_do_not_accumulate_offset),T(saved_home_boot_holds_deeper_without_lifting_or_drift),T(pressure_is_clamped_at_both_servo_limits),T(released_button_during_seating_is_not_closed),T(open_request_during_closing_opens_from_the_reference),T(returning_switch_glitch_does_not_add_another_offset),T(servo_uses_fine_pwm_and_the_full_pulse_range),T(pwm_falls_back_to_a_coarser_timer_only_if_needed),T(closing_goes_below_zero_before_giving_up),T(a_negative_sweep_still_ends_in_a_fault_not_a_guess),T(opening_tolerates_a_switch_that_lets_go_late),T(closing_push_defaults_saves_and_applies_on_the_next_close),T(closing_push_survives_reboot_and_rejects_bad_values),T(closing_push_is_a_normal_setting_not_a_mode),T(status_reports_servo_command_contact_and_push),T(switch_bounce_after_close_never_drifts_the_reference)
 };
 int failed=0;for(auto &[name,test]:tests){try{reset();test();for(int p:touched)CHECK(p==0||p==4||p==5||p==6||p==7);std::cout<<"PASS "<<name<<'\n';}catch(const std::exception &e){failed++;std::cerr<<"FAIL "<<e.what()<<'\n';}}
 if(calibrationQueue)delete calibrationQueue;
 if(lidCommandQueue)delete lidCommandQueue;
 if(directionCommandQueue)delete directionCommandQueue;
 if(pushCommandQueue)delete pushCommandQueue;
 std::cout<<tests.size()-failed<<" passed, "<<failed<<" failed\n";return failed?1:0;
}
