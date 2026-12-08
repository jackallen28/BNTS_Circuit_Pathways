// Physical-mechanism simulation of the REAL sketch (whichever one -DSKETCH points at).
//
// What it models (all of it is an assumption, not a measurement of the user's bin):
//   * a positional servo whose shaft follows the PWM actually produced by ESP32Servo
//     (pulse clamped and quantised to 20 ms / 2^bits ticks), with first-order lag, a slew limit and a dead band
//   * a hard stop at F ("lid lying flat on the base"): the shaft cannot go below it
//   * a limit switch that is pressed when the shaft is within g degrees of the stop
//     and releases again h degrees higher (hysteresis)
//   * unpowered (detached) servo: the shaft stays where it is
//   * every sensor ping with no echo blocks the control task for 30 ms, like pulseIn(..., 30000)
// One process run = one power-on. NVS is carried between runs in a file, like real flash.
//
//   physical_sim NVS_IN NVS_OUT F g h SHAFT_START CYCLES [LABEL]
#include "Arduino.h"
#include SKETCH
#include <fstream>
#include <iostream>
#include <iomanip>
#include <sstream>
#include <cmath>
#include <cstdlib>

struct Mech {double F=12,g=4,h=1,tau=0.04,slew=400,dead=0.5,s=12;bool sw=false;} M;

static void loadNvs(const char *path){
 std::ifstream in(path);std::string key,hex;
 while(in>>key>>hex){std::vector<uint8_t> v;for(size_t i=0;i+1<hex.size();i+=2)v.push_back((uint8_t)std::stoi(hex.substr(i,2),nullptr,16));preferences.values[key]=v;}
}
static void saveNvs(const char *path){
 std::ofstream out(path);
 for(auto &kv:preferences.values){if(kv.second.empty())continue;out<<kv.first<<' ';for(uint8_t b:kv.second)out<<std::hex<<std::setw(2)<<std::setfill('0')<<(int)b;out<<'\n';}
}
static void physics(unsigned long from,unsigned long to){
 for(unsigned long t=from;t<to;t++){
  if(lidServo.attached()&&lidServo.pwmOk&&lidServo.ticks>0){
   const double cmd=lidServo.effectiveDegrees();
   const double target=std::max(M.F,cmd);
   const double err=target-M.s;
   // The dead band only applies in free space; a command at or below the stop drives the shaft all the way down to it.
   if(cmd<=M.F&&M.s-M.F<0.05)M.s=M.F; // pushing into the stop: it arrives, it does not creep asymptotically
   else if(std::fabs(err)>(cmd<=M.F?0.0:M.dead)){
    double ds=err*(1.0-std::exp(-0.001/M.tau));
    const double lim=M.slew*0.001;ds=std::max(-lim,std::min(lim,ds));M.s+=ds;
   }
  }
  if(M.s<=M.F+M.g+1e-9)M.sw=true;else if(M.s>=M.F+M.g+M.h)M.sw=false;
  pins[BUTTON_PIN]=M.sw?HIGH:LOW;
 }
}
static void trace();
static void iteration(){
 const unsigned long before=clockMs;
 applyLidCommand();readSensors();updateLid();updateStatusLed();publishStatus();
 clockMs+=1;physics(before,clockMs);trace();
}
static std::string join(const std::vector<std::string> &v){std::string r;for(size_t i=0;i<v.size();i++)r+=(i?",":"")+v[i];return r;}
static bool isOpening(){return state==State::OPENING||state==State::OPEN;}
static bool traceOn=false;
static void trace(){if(!traceOn)return;static unsigned long last=0;if(clockMs-last<20)return;last=clockMs;
 std::cerr<<std::setw(6)<<clockMs-10000<<" "<<std::setw(10)<<stateLabel()<<" cmd="<<std::setw(4)<<servoAngle<<" pwm="<<std::fixed<<std::setprecision(1)<<std::setw(5)<<lidServo.effectiveDegrees()
  <<" shaft="<<std::setw(5)<<M.s<<" sw="<<M.sw<<" home="<<homeServoAngle<<"\n";}

int main(int argc,char **argv){
 if(argc<8){std::cerr<<"usage\n";return 2;}
 loadNvs(argv[1]);
 M.F=atof(argv[3]);M.g=atof(argv[4]);M.h=atof(argv[5]);M.s=atof(argv[6]);const int cycles=atoi(argv[7]);
 const std::string label=argc>8?argv[8]:"";
 traceOn=getenv("TRACE")!=nullptr;
 if(getenv("TAU")){M.tau=atof(getenv("TAU"))/1000.0;}
 if(getenv("SLEW")){M.slew=atof(getenv("SLEW"));}
 if(getenv("DEAD")){M.dead=atof(getenv("DEAD"));}
 pulseBlockMs=30; // no ultrasonic sensors connected: every ping runs into its timeout
 clockMs=10000;
 M.sw=M.s<=M.F+M.g;pins[BUTTON_PIN]=M.sw?HIGH:LOW;
 setup();
 const unsigned long t0=clockMs;
 double maxLiftBeforeOpen=0,maxS=M.s,liftAtConfirm=-1;bool opened=false,faulted=false,openSent=false;unsigned long tOpen=0,tReady=0;
 // ---- startup: boot, home, open, wait, close, ready
 for(unsigned long guard=0;guard<40000&&!(opened&&state==State::READY);guard++){
  if(!openSent&&state==State::READY){LidCommand oc{};oc.action=LidAction::OPEN;xQueueOverwrite(lidCommandQueue,&oc);openSent=true;}   // somebody presses Open once it is shut
  iteration();
  if(!opened)maxLiftBeforeOpen=std::max(maxLiftBeforeOpen,M.s-M.F);
  if(homeConfirmed&&liftAtConfirm<0)liftAtConfirm=M.s-M.F;
  if(isOpening()&&!opened){opened=true;tOpen=clockMs-t0;}
  maxS=std::max(maxS,M.s);
  if(state==State::FAULT){faulted=true;break;}
 }
 tReady=clockMs-t0;
 double startupRest=-99,startupHold=-99;int startupHome=-1;
 if(state==State::READY){for(int i=0;i<600;i++)iteration();startupRest=M.s-M.F;startupHold=servoAngle;startupHome=homeServoAngle;}
 // ---- extra Open cycles
 std::vector<std::string> restV,holdV,homeV;double worstRest=-99,bestRest=99;int cyc=0;double peakOpen=0;
 for(;cyc<cycles&&!faulted;cyc++){
  LidCommand c{};c.action=LidAction::OPEN;xQueueOverwrite(lidCommandQueue,&c);
  bool sawOpen=false;
  for(unsigned long guard=0;guard<40000;guard++){
   iteration();maxS=std::max(maxS,M.s);peakOpen=std::max(peakOpen,M.s-M.F);
   if(state==State::OPEN)sawOpen=true;
   if(state==State::FAULT){faulted=true;break;}
   if(sawOpen&&state==State::READY)break;
  }
  if(faulted)break;
  for(int i=0;i<600;i++)iteration();
  const double rest=M.s-M.F;worstRest=std::max(worstRest,rest);bestRest=std::min(bestRest,rest);
  {std::ostringstream o;o<<std::fixed<<std::setprecision(1)<<rest;restV.push_back(o.str());}holdV.push_back(std::to_string(servoAngle));homeV.push_back(std::to_string(homeServoAngle));
 }
 saveNvs(argv[2]);
 std::cout<<"{\"label\":\""<<label<<"\",\"faulted\":"<<faulted<<",\"fault\":\""<<fault<<"\",\"liftBeforeOpen\":"<<std::fixed<<std::setprecision(1)<<maxLiftBeforeOpen
  <<",\"liftAtConfirm\":"<<liftAtConfirm<<",\"tOpenMs\":"<<tOpen<<",\"tReadyMs\":"<<tReady<<",\"startupRestAboveFlat\":"<<startupRest
  <<",\"startupHold\":"<<startupHold<<",\"startupHome\":"<<startupHome<<",\"restAboveFlat\":["<<join(restV)<<"],\"hold\":["<<join(holdV)
  <<"],\"home\":["<<join(homeV)<<"],\"peakOpenAboveFlat\":"<<peakOpen<<",\"finalState\":\""<<stateLabel()<<"\"}\n";
 return 0;
}
