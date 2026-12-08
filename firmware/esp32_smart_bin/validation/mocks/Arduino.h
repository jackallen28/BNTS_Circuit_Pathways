#pragma once
#include <algorithm>
#include <array>
#include <cstdint>
#include <cstring>
#include <functional>
#include <map>
#include <string>
#include <vector>
#include <cstdio>
#include <cmath>
#define PROGMEM
#define CONFIG_IDF_TARGET_ESP32C3 1
#define ARDUINO_USB_CDC_ON_BOOT 1
#define HIGH 1
#define LOW 0
#define INPUT 0
#define OUTPUT 1
#define INPUT_PULLDOWN 2
#define WIFI_AP 2
#define HTTP_GET 0
#define HTTP_POST 1
using std::min;
using std::max;
template<class T> T constrain(T x,T lo,T hi){return min(max(x,lo),hi);}
inline unsigned long clockMs=0;
inline std::array<int,40> pins{}, modes{};
inline std::array<unsigned long,40> echoes{};
inline std::vector<int> touched;
inline unsigned long millis(){return clockMs;}
inline void pinMode(int p,int m){modes.at(p)=m;touched.push_back(p);}
inline int digitalRead(int p){touched.push_back(p);return pins.at(p);}
inline void digitalWrite(int p,int v){pins.at(p)=v;touched.push_back(p);}
inline void delayMicroseconds(unsigned long){}
inline unsigned long delayedMs=0; // delay() is only used for the 25 ms PWM latch wait; keep simulated time exact
inline void delay(unsigned long v){delayedMs+=v;}
inline unsigned long pulseBlockMs=0; // simulated pulseIn() timeout when no echo comes back
inline unsigned long pulseIn(int p,int,unsigned long){touched.push_back(p);if(!echoes.at(p))clockMs+=pulseBlockMs;return echoes.at(p);}
struct String:std::string {
 using std::string::string;
 String(int v):std::string(std::to_string(v)){}
 String(const std::string &v):std::string(v){}
 String& operator+=(int v){append(std::to_string(v));return *this;}
 String& operator+=(const char *v){append(v);return *this;}
 String& operator+=(const String &v){append(v);return *this;}
};
struct SerialMock {
 int txTimeoutMs=100;
 void begin(int){}
 void setTxTimeoutMs(uint32_t timeout){txTimeoutMs=timeout;}
 template<class T> void print(T){}
 template<class T> void println(T){}
 template<class... T> void printf(const char*,T...){}
};
inline SerialMock Serial;
inline uint32_t ledcFreqMock=0;
inline uint32_t ledcReadFreq(int){return ledcFreqMock;}
struct Servo {
 // Mirrors ESP32Servo 3.2.1: pulses are clamped to the attached min/max (itself limited to
 // 500..2500 us), converted to PWM ticks of 20 ms / 2^timerWidth, and writes while detached are ignored.
 bool active=false, attachOk=true, pwmOk=false;
 int maxWidth=14; // finest PWM timer this simulated chip accepts (attach fails above it)
 int angle=-1, attachments=0, timerWidth=10, minUs=544, maxUs=2400, us=0, ticks=0;
 std::vector<int> writes;
 void setTimerWidth(int bits){timerWidth=std::max(10,std::min(14,bits));}
 int readTimerWidth(){return timerWidth;}
 void attach(int p,int mn,int mx){touched.push_back(p);if(mn<500)mn=500;if(mx>2500)mx=2500;minUs=mn;maxUs=mx;active=attachOk;pwmOk=attachOk&&timerWidth<=maxWidth;ledcFreqMock=pwmOk?50:0;++attachments;}
 bool attached(){return active;}
 void detach(){active=false;pwmOk=false;ledcFreqMock=0;}
 int usToTicks(int v){return (int)((double)v/(20000.0/(double)(1<<timerWidth)));}
 void writeMicroseconds(int v){
  if(!active)return;
  int t=usToTicks(v);t=std::max(usToTicks(minUs),std::min(usToTicks(maxUs),t));ticks=t;us=v;
  angle=(int)std::lround((double)(std::max(minUs,std::min(maxUs,v))-544)*180.0/1856.0);writes.push_back(angle);
 }
 void write(int v){
  if(v<500){v=std::max(0,std::min(180,v));v=(int)((long)(v)*(maxUs-minUs)/180+minUs);}
  writeMicroseconds(v);
 }
 // Where the PWM really sits, in degrees on the 544..2400 us scale, after tick quantisation.
 double effectiveDegrees()const{return ((double)ticks*20000.0/(double)(1<<timerWidth)-544.0)*180.0/1856.0;}
 void setPeriodHertz(int){}
};
struct IPAddress {IPAddress(int,int,int,int){}};
struct WiFiMock {
 void mode(int){}
 void softAPConfig(IPAddress,IPAddress,IPAddress){}
 bool softAP(const char*,const char*){return true;}
};
inline WiFiMock WiFi;
struct WebServer {
 int code=0;
 String body;
 std::map<std::string,String> args;
 std::map<std::string,String> headers;
 WebServer(int){}
 void sendHeader(const char*,const char*){}
 void send(int c,const char*,const String &b){code=c;body=b;}
 void send_P(int c,const char*,const char* b){code=c;body=b;}
 void send_P(int c,const char*,const char* b,size_t n){code=c;body=std::string(b,n);}
 bool hasArg(const char *k){return args.count(k);}
 String arg(const char *k){return args[k];}
 String header(const char *k){return headers[k];}
 void collectHeaders(const char**,size_t){}
 template<class F> void on(const char*,int,F){}
 template<class F> void onNotFound(F){}
 void begin(){}
 void handleClient(){}
};
struct Preferences {
 std::map<std::string,std::vector<uint8_t>> values;
 bool writable=true;
 bool begin(const char*,bool){return true;}
 size_t getBytesLength(const char *key){return values[key].size();}
 size_t getBytes(const char *key,void *out,size_t n){const auto &v=values[key];if(v.size()!=n)return 0;memcpy(out,v.data(),n);return n;}

 bool remove(const char *key){if(!writable)return false;return values.erase(key)>0;}
 size_t putBytes(const char *key,const void *in,size_t n){if(!writable)return 0;values[key].assign((const uint8_t*)in,(const uint8_t*)in+n);return n;}
};
struct QueueMock {std::vector<uint8_t> item;size_t size;};
using QueueHandle_t=QueueMock*;
using portMUX_TYPE=int;
#define portMUX_INITIALIZER_UNLOCKED 0
#define portENTER_CRITICAL(p) ((void)(p))
#define portEXIT_CRITICAL(p) ((void)(p))
#define pdPASS 1
inline QueueHandle_t xQueueCreate(int,size_t size){return new QueueMock{{},size};}
inline int xQueueReceive(QueueHandle_t q,void *out,int){if(q->item.empty())return 0;memcpy(out,q->item.data(),q->size);q->item.clear();return pdPASS;}
inline int xQueueOverwrite(QueueHandle_t q,const void *in){q->item.assign((const uint8_t*)in,(const uint8_t*)in+q->size);return pdPASS;}
inline constexpr int tskNO_AFFINITY=0x7fffffff;
inline int taskCore=99;
inline int xTaskCreatePinnedToCore(void(*)(void*),const char*,int,void*,int,void*,int core){taskCore=core;return core==0 || core==tskNO_AFFINITY ? pdPASS : 0;}
inline void vTaskDelay(int){}
