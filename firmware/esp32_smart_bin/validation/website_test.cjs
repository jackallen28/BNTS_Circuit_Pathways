// Real page/offline assets, simulated device status and command API.
const {chromium}=require('@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../esp32_smart_bin/esp32_smart_bin.ino'),'utf8');
const html=source.match(/R"HTML\(([\s\S]*?)\)HTML"/)[1];
let status={state:'Finding closed HOME',note:'Closing until the HOME button is pressed',fault:'',lid:-1,lidAngle:null,handMm:null,fillMm:null,percent:null,pressed:false,held:false,emptyMm:203,fullMm:9,closedConfirmed:false,homed:false,reversed:false,directionEditable:false,canOpen:true,closeSeconds:0,servoCmd:90,homeCmd:null,closePush:3};
let disconnected=false,failDirection=false,saved=null;const requests=[];
const server=http.createServer((req,res)=>{
 if(req.url==='/bin-view.js'||req.url==='/smart-bin.glb'){
  const js=req.url==='/bin-view.js';res.writeHead(200,{'Content-Type':js?'application/javascript':'model/gltf-binary','Content-Encoding':'gzip','Cache-Control':'no-store'});
  return res.end(fs.readFileSync(path.join(__dirname,'../visualization/dist',js?'bin-view.js.gz':'smart-bin-red.glb.gz')));
 }
 if(req.url==='/api/status'){res.writeHead(disconnected?503:200,{'Content-Type':'application/json'});return res.end(JSON.stringify(status));}
 if(req.url==='/api/calibration'||req.url==='/api/lid'){
  let data='';req.on('data',d=>data+=d);req.on('end',()=>{
   const body=Object.fromEntries(new URLSearchParams(data));
   if(req.url==='/api/calibration'){saved=body;res.writeHead(202);return res.end('Calibration requested.');}
   requests.push({method:req.method,header:req.headers['x-bin-control'],...body});
   if(body.action==='push'){status.closePush=Number(body.degrees);res.writeHead(202);return res.end('Closing push requested; it applies the next time the lid closes.');}
   if(body.action==='direction'){
    if(failDirection){res.writeHead(409);return res.end('Close to HOME before changing direction.');}
    status.reversed=body.reverse==='1';res.writeHead(202);return res.end('Direction change requested.');
   }
   if(status.state!=='Finding closed HOME')status={...status,state:'Opening',note:'Opening',fault:'',lid:1,lidAngle:45,pressed:false,closedConfirmed:false,directionEditable:false,closeSeconds:0};
   res.writeHead(202);res.end('Cycle requested; HOME is checked before opening, then closing follows after five seconds.');
  });return;
 }
 res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});res.end(html);
});
let passed=0;function pass(name){passed++;console.log('PASS '+name);}
async function run(){
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${server.address().port}/`;
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:1000}}),errors=[],external=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(new URL(r.url()).hostname!=='127.0.0.1')external.push(r.url());});
  const open=()=>page.getByRole('button',{name:'Open lid',exact:true});
  const waitAngle=a=>page.waitForFunction(v=>lidAngle===v&&Number(document.getElementById('binScene').dataset.angle)===v,a);
  const shots=process.env.BIN_SCREENSHOTS;if(shots)fs.mkdirSync(shots,{recursive:true});
  await page.goto(url);await page.waitForFunction(()=>document.getElementById('binScene').dataset.modelReady==='true');
  await page.waitForFunction(()=>document.getElementById('state').textContent==='Finding closed HOME');
  assert.equal(await page.locator('#lidDegrees').textContent(),'—');assert.equal(await page.locator('#reverseDirection').isEnabled(),false);
  await page.waitForFunction(()=>document.getElementById('cycleTimer').textContent==='Closing to find HOME before opening');pass('startup displays HOME search without claiming closed');
  await open().click();await page.waitForFunction(()=>document.getElementById('lidResult').textContent.startsWith('Cycle requested;'));
  assert.equal(await page.locator('#state').textContent(),'Finding closed HOME');pass('Open request remains queued behind startup HOME');
  status={...status,state:'Closed at HOME',note:'Closed at HOME; servo holding closed',lid:0,lidAngle:0,pressed:true,closedConfirmed:true,homed:true,directionEditable:true,servoCmd:37,homeCmd:40};
  await page.waitForFunction(()=>document.getElementById('lidDegrees').textContent==='0°');
  assert.equal(await page.locator('#handMm').textContent(),'No valid echo');assert.equal(await page.locator('#percent').textContent(),'—');pass('offline model and unknown sensor values');
  const controls=page.locator('fieldset').filter({has:page.locator('legend',{hasText:'Lid control'})});
  assert.equal(await controls.locator('button').count(),1);assert.equal(await controls.locator('button').textContent(),'Open lid');
  assert.equal(await page.locator('#autoLid,#closeLid,#stopLid,#controlMode,#servoSetup').count(),0);pass('one Open button with no manual/automatic or calibration controls');
  await page.locator('#cutaway').uncheck();assert.equal(await page.locator('#binScene').getAttribute('data-cutaway'),'false');pass('solid red model and cutaway toggle');
  if(shots)await page.screenshot({path:path.join(shots,'cycle-controls.png'),fullPage:true});
  await page.locator('#cutaway').check();const canvas=page.locator('#binScene canvas'),before=await canvas.screenshot(),box=await canvas.boundingBox();
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2+45,box.y+box.height/2,{steps:10});await page.mouse.up();await page.waitForTimeout(300);assert.notDeepEqual(await canvas.screenshot(),before);pass('drag to rotate');
  await page.reload();await page.waitForFunction(()=>document.getElementById('binScene').dataset.modelReady==='true');
  await page.locator('#reverseDirection').check();await page.waitForFunction(()=>document.getElementById('lidResult').textContent==='Direction change requested.');
  assert.deepEqual(requests.at(-1),{method:'POST',header:'1',action:'direction',reverse:'1'});pass('reverse setting uses guarded POST');
  await page.reload();await page.waitForFunction(()=>document.getElementById('reverseDirection').checked);pass('direction restored from device');
  assert.equal(await page.locator('#closePush').inputValue(),'3');assert.equal(await page.locator('#closePush').isEnabled(),true);
  assert.equal(await page.locator('#servoCmd').textContent(),'37°');assert.equal(await page.locator('#homeCmd').textContent(),'40°');pass('closing push, servo command and HOME contact are shown');
  await page.locator('#closePush').fill('7');await page.locator('#closePush').press('Tab');
  await page.waitForFunction(()=>document.getElementById('lidResult').textContent.startsWith('Closing push requested'));
  assert.deepEqual(requests.at(-1),{method:'POST',header:'1',action:'push',degrees:'7'});await page.reload();await page.waitForFunction(()=>document.getElementById('closePush').value==='7');pass('closing push uses a guarded POST and is restored from the device');
  const posts=requests.length;await page.locator('#closePush').fill('20');await page.locator('#closePush').press('Tab');
  await page.waitForFunction(()=>document.getElementById('lidResult').textContent.startsWith('Closing push must be'));
  assert.equal(requests.length,posts);await page.waitForFunction(()=>document.getElementById('closePush').value==='7');
  await page.locator('#closePush').fill('2.5');await page.locator('#closePush').press('Tab');await page.waitForFunction(()=>document.getElementById('closePush').value==='7');assert.equal(requests.length,posts);pass('out-of-range or fractional push is rejected in the page and reverted');
  status.closePush=3;await page.waitForFunction(()=>document.getElementById('closePush').value==='3');

  await open().click();await waitAngle(45);assert.deepEqual(requests.at(-1),{method:'POST',header:'1',action:'open'});
  assert.equal(await page.locator('#reverseDirection').isEnabled(),false);pass('Open works with no ultrasonic data and requires no homing action');
  status={...status,state:'Open',note:'Open; closes in five seconds',lidAngle:90,closeSeconds:5};await waitAngle(90);
  await page.waitForFunction(()=>document.getElementById('cycleTimer').textContent==='Closes in 5 s');pass('five-second close countdown and open animation');
  if(shots)await page.screenshot({path:path.join(shots,'cycle-open.png'),fullPage:true});
  status.closeSeconds=3;await page.waitForFunction(()=>document.getElementById('cycleTimer').textContent==='Closes in 3 s');pass('countdown follows controller time');
  status={...status,state:'Closing to HOME',note:'Closing to HOME',lidAngle:45,closeSeconds:0};await waitAngle(45);
  await page.waitForFunction(()=>document.getElementById('cycleTimer').textContent==='Closing until the HOME button is pressed');pass('automatic closing state without a Close button');
  status={...status,state:'Checking HOME button',note:'HOME contact: holding closed while the switch settles',lid:0,lidAngle:0,pressed:true};await waitAngle(0);
  status.pressed=false;status.lid=-1;status.lidAngle=null;status.closedConfirmed=false;await page.waitForFunction(()=>document.getElementById('switch').textContent==='Released');
  assert.equal(await page.locator('#lidDegrees').textContent(),'—');assert.equal(await page.locator('#state').textContent(),'Checking HOME button');
  assert.equal(await page.evaluate(()=>lidAngle),0);assert.equal(await open().isEnabled(),true);
  status={...status,state:'Seating lid closed',note:'Pressing the lid firmly onto the HOME button',pressed:true,lid:0,lidAngle:0,closedConfirmed:false,directionEditable:false};
  await page.waitForFunction(()=>document.getElementById('state').textContent==='Seating lid closed');
  await page.waitForFunction(()=>document.getElementById('cycleTimer').textContent==='Pressing the lid firmly onto the HOME button');
  assert.equal(await page.locator('#lidDegrees').textContent(),'0°');assert.equal(await page.locator('#reverseDirection').isEnabled(),false);pass('firm seating stays at logical zero and waits for confirmation');
  status.pressed=true;status.lid=0;status.lidAngle=0;status.closedConfirmed=true;status.homed=true;status.directionEditable=true;status.state='Closed at HOME';status.note='Closed at HOME; servo holding closed';
  await page.waitForFunction(()=>document.getElementById('state').textContent==='Closed at HOME');pass('switch bounce stays at zero and never disables Open');

  failDirection=true;await page.locator('#reverseDirection').click();await page.waitForFunction(()=>document.getElementById('lidResult').classList.contains('error'));assert.equal(await page.locator('#reverseDirection').isChecked(),true);failDirection=false;pass('rejected direction restores the actual setting');
  status={...status,state:'Motor stopped',note:'Motor stopped. The Open button can retry the cycle',fault:'HOME switch not reached; closing stopped',lid:-1,lidAngle:null,pressed:false,closedConfirmed:false,directionEditable:false};
  await page.waitForFunction(()=>document.getElementById('note').classList.contains('error'));assert.equal(await open().isEnabled(),true);
  await open().click();await page.waitForFunction(()=>document.getElementById('state').textContent==='Opening');pass('Open retries after a missing-HOME fault without Resume');
  status={...status,state:'Closed at HOME',note:'Closed at HOME',fault:'',lid:0,lidAngle:0,pressed:true,closedConfirmed:true,directionEditable:true};await waitAngle(0);
  await page.locator('#empty').fill('210');await page.locator('#full').fill('10');await page.getByRole('button',{name:'Save calibration',exact:true}).click();await page.waitForFunction(()=>document.getElementById('saveResult').textContent.includes('Calibration requested'));assert.deepEqual(saved,{empty:'210',full:'10'});pass('fill calibration preserved');
  disconnected=true;await page.waitForFunction(()=>document.getElementById('connection').textContent==='Disconnected');assert.equal(await page.locator('#binScene').getAttribute('data-fill'),'unknown');disconnected=false;await page.waitForFunction(()=>document.getElementById('connection').textContent==='Connected · live');pass('automatic reconnect');
  await page.emulateMedia({reducedMotion:'reduce'});status={...status,state:'Open',lidAngle:90,lid:1,pressed:false,closedConfirmed:false,directionEditable:false,closeSeconds:5};await waitAngle(90);pass('reduced motion');
  await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));if(shots)await page.screenshot({path:path.join(shots,'cycle-mobile.png'),fullPage:true});pass('mobile layout');
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);pass('no exceptions or external asset requests');
  const fallback=await browser.newPage();await fallback.addInitScript(()=>{const original=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(type,...args){return String(type).includes('webgl')?null:original.call(this,type,...args);};});
  await fallback.goto(url);await fallback.waitForFunction(()=>document.getElementById('binScene').dataset.modelReady==='false');await fallback.getByRole('button',{name:'Open lid',exact:true}).click();await fallback.waitForFunction(()=>document.getElementById('state').textContent==='Opening');await fallback.close();pass('Open still works without WebGL');
 }finally{await browser.close();server.close();}
 console.log(passed+' passed, 0 failed');
}
run().catch(e=>{console.error(e);server.close();process.exitCode=1;});
