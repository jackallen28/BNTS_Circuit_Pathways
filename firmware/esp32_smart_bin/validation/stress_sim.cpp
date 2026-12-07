// Stress / soak simulation of the REAL sketch against a simulated servo + switch.
// One process run = one power-on that lasts RUN_MS of simulated time and is then "unplugged" (possibly mid-motion).
// stress.py chains many runs with NVS and shaft position carried over.
//
//   stress_sim NVS_IN NVS_OUT F g h SHAFT_START RUN_MS SEED
// env: TAU(ms) SLEW(deg/s) DEAD(deg)   mechanism
//      SENSORS=1  steady fill echo + random hand waves    NOISE=1 switch contact bounce/glitches
//
// Random while running: Open requests (including bursts), hand waves, switch glitches, closing-push changes,
// flash-write failures. Checked every millisecond:
//   V1 servo command / pulse inside the allowed range            V2 opening only after a verified HOME
//   V3 opening never commanded beyond HOME + 90                   V4 stuck switch never driven past HOME + 25
//   V5 never reports closed while the switch is really released   V6 no state stuck for more than 40 s
//   V7 saved HOME inside the servo range
#include "Arduino.h"
#include SKETCH
#include <fstream>
#include <iostream>
#include <iomanip>
#include <sstream>
#include <cmath>
#include <cstdlib>

struct Mech {double F=12,g=4,h=1,tau=0.04,slew=400,dead=0.5,s=12;bool sw=false;} M;
static uint64_t rngState=1;
static uint32_t rnd(){rngState^=rngState<<13;rngState^=rngState>>7;rngState^=rngState<<17;return (uint32_t)(rngState>>11);}
static bool chance(uint32_t oneIn){return rnd()%oneIn==0;}
static int between(int lo,int hi){return lo+(int)(rnd()%(uint32_t)(hi-lo+1));}

static void loadNvs(const char *path){
 std::ifstream in(path);std::string key,hex;
 while(in>>key>>hex){std::vector<uint8_t> v;for(size_t i=0;i+1<hex.size();i+=2)v.push_back((uint8_t)std::stoi(hex.substr(i,2),nullptr,16));preferences.values[key]=v;}
}
static void saveNvs(const char *path){
 std::ofstream out(path);
 for(auto &kv:preferences.values){if(kv.second.empty())continue;out<<kv.first<<' ';for(uint8_t b:kv.second)out<<std::hex<<std::setw(2)<<std::setfill('0')<<(int)b;out<<'\n';}
}
static int glitchLeft=0;static bool noiseOn=false;
static void physics(unsigned long from,unsigned long to){
 for(unsigned long t=from;t<to;t++){
  if(lidServo.attached()&&lidServo.pwmOk&&lidServo.ticks>0){
   const double cmd=lidServo.effectiveDegrees(),target=std::max(M.F,cmd),err=target-M.s;
   if(cmd<=M.F&&M.s-M.F<0.05)M.s=M.F;
   else if(std::fabs(err)>(cmd<=M.F?0.0:M.dead)){
    double ds=err*(1.0-std::exp(-0.001/M.tau));const double lim=M.slew*0.001;ds=std::max(-lim,std::min(lim,ds));M.s+=ds;
   }
  }
  if(M.s<=M.F+M.g+1e-9)M.sw=true;else if(M.s>=M.F+M.g+M.h)M.sw=false;
  bool level=M.sw;
  if(noiseOn){if(glitchLeft>0){glitchLeft--;level=!level;}else if(chance(1500))glitchLeft=between(1,6);}
  pins[BUTTON_PIN]=level?HIGH:LOW;
 }
}
static std::vector<std::string> violations;
static void violate(const std::string &s){if(violations.size()<8)violations.push_back(s+" @"+std::to_string(clockMs-10000)+"ms");}

int main(int argc,char **argv){
 if(argc<9)return 2;
 loadNvs(argv[1]);
 M.F=atof(argv[3]);M.g=atof(argv[4]);M.h=atof(argv[5]);M.s=atof(argv[6]);
 const unsigned long runMs=strtoul(argv[7],nullptr,10);rngState=strtoull(argv[8],nullptr,10)*2654435761ULL+88172645463325252ULL;
 if(getenv("TAU"))M.tau=atof(getenv("TAU"))/1000.0;
 if(getenv("SLEW"))M.slew=atof(getenv("SLEW"));
 if(getenv("DEAD"))M.dead=atof(getenv("DEAD"));
 const bool sensors=getenv("SENSORS")!=nullptr;noiseOn=getenv("NOISE")!=nullptr;
 pulseBlockMs=30;clockMs=10000;
 M.sw=M.s<=M.F+M.g;pins[BUTTON_PIN]=M.sw?HIGH:LOW;
 setup();
 const unsigned long t0=clockMs;
 State prev=state;unsigned long stateSince=clockMs,releasedSince=0,bootToFirstOpen=0,writeFailUntil=0,handUntil=0;
 int closesDone=0,opens=0,faults=0,pushChanges=0,burst=0,handWaves=0,cmdMin=1000,cmdMax=-1000,homeMin=1000,homeMax=-1000,wrote=0;
 bool seenOpening=false;double restMax=-99,restMin=99,peakOpen=0,maxPastHome=0;unsigned long readySince=0;
 if(sensors)echoes[FILL_PIN]=(150*58UL+9)/10;
 while(clockMs-t0<runMs){
  const unsigned long before=clockMs;
  // ---- random events
  if(chance(3500)||burst>0){LidCommand c{};c.action=LidAction::OPEN;xQueueOverwrite(lidCommandQueue,&c);opens++;if(burst>0)burst--;else if(chance(6))burst=between(5,25);}
  if(sensors&&clockMs>=handUntil){echoes[HAND_PIN]=0;if(chance(5000)){handUntil=clockMs+between(100,900);echoes[HAND_PIN]=(between(80,700)*58UL+9)/10;handWaves++;}}
  else if(sensors&&clockMs<handUntil&&!echoes[HAND_PIN])echoes[HAND_PIN]=(400*58UL+9)/10;
  if(chance(25000)){LidCommand c{};c.action=LidAction::PUSH;c.push=between(0,15);xQueueOverwrite(pushCommandQueue,&c);pushChanges++;}
  if(clockMs>=writeFailUntil){preferences.writable=true;if(chance(30000)){preferences.writable=false;writeFailUntil=clockMs+2000;}}
  applyLidCommand();readSensors();updateLid();updateStatusLed();publishStatus();
  clockMs+=1;physics(before,clockMs);
  // ---- invariants
  if(servoAngle<CMD_MIN||servoAngle>CMD_MAX)violate("V1 servoAngle out of range "+std::to_string(servoAngle));
  if(lidServo.attached()&&lidServo.us&&(lidServo.us<PWM_MIN_US||lidServo.us>PWM_MAX_US))violate("V1 pulse "+std::to_string(lidServo.us));
  if(positionKnown){cmdMin=std::min(cmdMin,servoAngle);cmdMax=std::max(cmdMax,servoAngle);}
  if(state!=prev){
   if(state==State::OPENING){if(!(homed&&homeLearned))violate("V2 opening without verified HOME");if(!seenOpening){seenOpening=true;bootToFirstOpen=clockMs-t0;}}
   if(state==State::FAULT){faults++;}
   if(prev==State::COOLDOWN&&state==State::READY)closesDone++;
   if(state==State::READY)readySince=clockMs;
   prev=state;stateSince=clockMs;
  }
  if((state==State::OPENING||state==State::OPEN)&&homeLearned){
   if(servoAngle>homeServoAngle+OPEN_ANGLE)violate("V3 opening beyond HOME+90 ("+std::to_string(servoAngle)+" vs "+std::to_string(homeServoAngle)+")");
   if(state==State::OPENING&&M.sw&&servoAngle>homeServoAngle+OPEN_RELEASE_DEGREES)violate("V4 stuck switch driven past HOME+25");
   peakOpen=std::max(peakOpen,M.s-M.F);maxPastHome=std::max(maxPastHome,(double)(servoAngle-homeServoAngle));
  }
  if(sharedStatus.closed&&!M.sw){if(!releasedSince)releasedSince=clockMs;if(clockMs-releasedSince>150)violate("V5 reported closed while switch released");}else releasedSince=0;
  if(state!=State::OPEN&&state!=State::READY&&state!=State::FAULT&&clockMs-stateSince>40000&&!(sensors&&clockMs<handUntil+1000))violate(std::string("V6 stuck in ")+stateLabel());
  if(homeLearned&&(homeServoAngle<CMD_MIN||homeServoAngle>CMD_MAX))violate("V7 home out of range");
  if(homeConfirmed&&state==State::READY){homeMin=std::min(homeMin,homeServoAngle);homeMax=std::max(homeMax,homeServoAngle);
   if(clockMs-readySince>700&&M.sw){const double rest=M.s-M.F;restMax=std::max(restMax,rest);restMin=std::min(restMin,rest);}}
  wrote++;
 }
 saveNvs(argv[2]);
 std::ostringstream v;for(size_t i=0;i<violations.size();i++)v<<(i?"|":"")<<violations[i];
 std::cout<<"{\"violations\":\""<<v.str()<<"\",\"nViolations\":"<<violations.size()<<",\"faults\":"<<faults<<",\"fault\":\""<<fault<<"\",\"closes\":"<<closesDone<<",\"opens\":"<<opens
  <<",\"handWaves\":"<<handWaves<<",\"pushChanges\":"<<pushChanges<<",\"bootToFirstOpenMs\":"<<(seenOpening?(long)bootToFirstOpen:-1)<<",\"cmdMin\":"<<cmdMin<<",\"cmdMax\":"<<cmdMax
  <<",\"homeMin\":"<<homeMin<<",\"homeMax\":"<<homeMax<<",\"restMax\":"<<std::fixed<<std::setprecision(1)<<restMax<<",\"restMin\":"<<restMin
  <<",\"peakOpen\":"<<peakOpen<<",\"finalShaft\":"<<M.s<<",\"finalState\":\""<<stateLabel()<<"\",\"powered\":"<<(lidServo.attached()?1:0)<<"}\n";
 return 0;
}
