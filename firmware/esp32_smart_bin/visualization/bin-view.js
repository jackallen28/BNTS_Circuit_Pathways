import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const host = document.getElementById('binScene');
const message = document.getElementById('modelState');
const cutaway = document.getElementById('cutaway');

async function start() {
  const renderer = new THREE.WebGLRenderer({alpha:true, antialias:true, powerPreference:'low-power'});
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.3;
  renderer.domElement.setAttribute('aria-hidden','true');
  host.append(renderer.domElement);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff,0x617080,2.2));
  const key = new THREE.DirectionalLight(0xffffff,3.2);
  key.position.set(.25,.5,.4);scene.add(key);
  const rim = new THREE.DirectionalLight(0xb7d4ff,1.3);
  rim.position.set(-.3,.2,-.2);scene.add(rim);
  const camera = new THREE.PerspectiveCamera(40,1,.01,3);
  camera.position.set(.32,.28,.43);
  const controls = new OrbitControls(camera,renderer.domElement);
  controls.target.set(0,.135,.005);
  controls.enablePan = false;
  controls.enableDamping = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  controls.minDistance = .3;controls.maxDistance = .8;
  controls.maxPolarAngle = Math.PI/2-.03;
  controls.update();

  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width=shadowCanvas.height=64;
  const ctx=shadowCanvas.getContext('2d');
  const gradient=ctx.createRadialGradient(32,32,2,32,32,32);
  gradient.addColorStop(0,'rgba(30,49,65,.25)');gradient.addColorStop(1,'rgba(30,49,65,0)');
  ctx.fillStyle=gradient;ctx.fillRect(0,0,64,64);
  const shadow=new THREE.Mesh(new THREE.PlaneGeometry(.29,.29),new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(shadowCanvas),transparent:true,depthWrite:false}));
  shadow.rotation.x=-Math.PI/2;shadow.position.y=-.002;scene.add(shadow);

  let pending=0;
  function schedule(){if(!pending)pending=requestAnimationFrame(draw);}
  function draw(){pending=0;const moving=controls.update();renderer.render(scene,camera);if(moving)schedule();}
  controls.addEventListener('change',schedule);
  const resize = new ResizeObserver(()=>{
    const width=host.clientWidth,height=host.clientHeight;
    if(!width||!height)return;
    renderer.setSize(width,height,false);camera.aspect=width/height;camera.updateProjectionMatrix();schedule();
  });
  resize.observe(host);

  const gltf=await new GLTFLoader().loadAsync('/smart-bin.glb');
  const flap=gltf.scene.getObjectByName('Flap');
  if(!flap||flap.children.length!==3)throw Error('The model hinge was not found');
  const panels=[];
  gltf.scene.traverse(object=>{
    if(object.isMesh&&object.userData.visualRole==='panel'){
      object.material=object.material.clone();panels.push(object);
    }
  });
  if(panels.length!==4)throw Error('The model panels were not found');
  scene.add(gltf.scene);

  const fill=new THREE.Mesh(new THREE.BoxGeometry(.126,1,.126),new THREE.MeshStandardMaterial({color:0x39b875,roughness:.65,transparent:true,opacity:.8}));
  const fillEdges=new THREE.LineSegments(new THREE.EdgesGeometry(fill.geometry),new THREE.LineBasicMaterial({color:0xd6ffeb,transparent:true,opacity:.9}));
  fill.add(fillEdges);scene.add(fill);
  function update(){
    const state=window.binViewState;
    flap.rotation.x=-state.angle*Math.PI/180;
    const valid=Number.isFinite(state.percent);
    const p=valid?Math.max(0,Math.min(100,state.percent)):0;
    const height=.18*p/100;
    fill.visible=cutaway.checked&&valid&&p>0;
    fill.scale.y=Math.max(height,.0001);fill.position.y=.006+height/2;
    fill.material.color.set(p>=80?0xdc4b40:p>=50?0xe6b13c:0x39b875);
    for(const panel of panels){
      panel.material.transparent=cutaway.checked;
      panel.material.opacity=cutaway.checked?.13:1;
      panel.material.depthWrite=!cutaway.checked;
    }
    host.dataset.angle=String(state.angle);
    host.dataset.fill=valid?String(p):'unknown';
    host.dataset.cutaway=String(cutaway.checked);
    schedule();
  }
  window.addEventListener('bin-view-update',update);
  cutaway.addEventListener('change',update);
  renderer.domElement.addEventListener('webglcontextlost',event=>{
    event.preventDefault();message.hidden=false;message.textContent='3D view interrupted. Reload this page to restore it.';
  });
  update();message.hidden=true;host.dataset.modelReady='true';
}

start().catch(error=>{
  host.dataset.modelReady='false';message.hidden=false;
  message.textContent='The 3D preview could not load. Live readings are still available.';
  console.warn('Bin preview:',error.message);
});
