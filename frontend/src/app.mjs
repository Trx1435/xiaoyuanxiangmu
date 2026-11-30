import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { createCampus } from './campus.mjs';
import { aerialMapLink, campusBoundary, categories, dormPairs, geographicLabel, places } from './places.mjs';
import { setupCampusAssistant } from './campus-assistant.mjs';
import { setupCampusChat } from './agent-view.mjs';
import { byLocation, canonicalLocationId, locationResults, normalize } from './campus-services.mjs';
import { accessPoints, campusApproaches } from './campus-roads.mjs';
import { positionAlong, routeDirection } from './campus-routing.mjs';
import { setupNavigation } from './navigation-view.mjs';
import { setupSchedule } from './schedule.mjs';
import { togglePlanningExample } from './planning-example.mjs';
import { setupStudyTools } from './study-view.mjs';
import { setupRouteReference } from './route-reference.mjs';
import { setupLostTracker } from './lost-tracker-view.mjs';
import { setupCampusAccount } from './campus-account-view.mjs';
import { setupPickupPoints } from './pickup-view.mjs';
import { setMapMaximized, setupShell, showPanel } from './shell.mjs';
import { campusGridCell, campusGridSegments, estimateCoordinates, gridLabel, gridSize, inCampus, mapPosition } from './gps.mjs';

const $ = (id) => document.getElementById(id);
const categoryById = new Map(categories.map(category => [category.id,category]));
const { root, landmarks } = createCampus();
const resultButtons = new Map();
const markerButtons = new Map();
const groupMarkers=new Map();
const filterButtons = new Map();
let current = null;
let filter = 'all';
let matched = places;
let labelsEnabled = true;
let view = '3d';
let routeView = '3d';
let renderer, controls, camera, highlight, frame, motion;
let dirty = true;
let autoFit = true;
let mapWidth = 1, mapHeight = 1;
let changedMaterials = [];
let editor=null, editCandidate=null;
const stage = $('stage');
const markerEdit=$('editable-pin');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const svgCrosshair = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="5.8"/><path d="M10 2v4m0 8v4M2 10h4m8 0h4"/></svg>';
const svgClose = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';
setupShell();

for (const category of [{id:'all',name:'全部'},...categories]) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = category.name;
  button.setAttribute('aria-pressed',String(category.id==='all'));
  button.addEventListener('click',()=> {
    filter = category.id;
    for (const [id,node] of filterButtons) node.setAttribute('aria-pressed',String(id===filter));
    applyFilters();
  });
  filterButtons.set(category.id,button);
  $('filters').append(button);
}

for (const place of places) {
  const category = categoryById.get(place.category);
  const li = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'place-open';
  button.style.setProperty('--pin-color',category.color);
  button.innerHTML = '<span class="dot" aria-hidden="true"></span><strong></strong><span class="type"></span>'+svgCrosshair;
  button.querySelector('strong').textContent = place.name;
  button.querySelector('.type').textContent = category.name;
  button.addEventListener('click',()=>activatePlace(place,true));
  li.append(button);
  $('places').append(li);
  resultButtons.set(place.id,button);

  const marker = document.createElement('button');
  marker.type = 'button';
  marker.className = 'pin';
  marker.hidden = true;
  marker.style.setProperty('--pin-color',category.color);
  marker.innerHTML = '<span class="dot" aria-hidden="true"></span><span></span>';
  marker.lastChild.textContent = place.name;
  marker.addEventListener('click',()=>activatePlace(place,true));
  $('map-labels').append(marker);
  markerButtons.set(place.id,marker);
}

for (const {x,z,letter} of dormPairs) {
  const marker=document.createElement('button');
  marker.type='button';marker.className='pin dorm-group';marker.textContent=letter+' 组团';marker.hidden=true;
  marker.style.setProperty('--pin-color','#695833');
  marker.addEventListener('click',()=>{
    if ($('map').hasAttribute('data-navigating')) return;
    showPanel('index');
    $('search').value=letter+'组团';
    applyFilters();
  });
  groupMarkers.set(marker,[x,z]);
  $('map-labels').append(marker);
}

function applyFilters() {
  const query = $('search').value.trim().replaceAll(/\s+/g,'').toLowerCase();
  const eligible = places.filter(place => filter==='all'||filter===place.category);
  matched = eligible.filter(place => place.name.toLowerCase().includes(query)
    || byLocation.get(place.id).aliases.some(alias=>alias.toLowerCase().includes(query)));
  if (!matched.length && query) matched = eligible.filter(place => place.description.toLowerCase().includes(query));
  const ids = new Set(matched.map(place=>place.id));
  for (const [id,button] of resultButtons) button.parentElement.hidden = !ids.has(id);
  $('place-count').textContent = matched.length+' 处';
  $('empty').hidden = matched.length>0;
  if (current && !ids.has(current.id)) selectPlace(null);
  invalidate();
}

$('search').addEventListener('input',applyFilters);
$('search').addEventListener('keydown',event=>{
  if (event.key==='Enter' && matched.length) {
    const query=normalize($('search').value);
    const exact=matched.find(place=>[place.name,...byLocation.get(place.id).aliases]
      .some(name=>normalize(name)===query));
    activatePlace(exact ?? matched[0],true);
  }
});
applyFilters();

function updateHighlight() {
  restoreRouteOcclusion();
  for (const { mesh, material } of changedMaterials) {
    mesh.material.dispose();
    mesh.material = material;
  }
  changedMaterials = [];
  if (!current) return;
  const accent = new THREE.Color(categoryById.get(current.category).color);
  for (const mesh of landmarks.get(current.id).children) {
    const original = mesh.material;
    mesh.material = original.clone();
    mesh.material.emissive.copy(accent);
    mesh.material.emissiveIntensity = .24;
    changedMaterials.push({mesh,material:original});
  }
}

function selectPlace(place, focus = false) {
  current = place;
  const details = $('details');
  details.hidden = !place;
  for (const [id,elem] of resultButtons) elem.setAttribute('aria-current',String(place?.id===id));
  for (const [id,elem] of markerButtons) elem.classList.toggle('is-current',place?.id===id);
  if (place) {
    details.style.setProperty('--pin-color',categoryById.get(place.category).color);
    details.innerHTML = '<h3></h3><p></p><button class="detail-close" type="button" aria-label="关闭地点详情">'+svgClose+'</button>';
    details.querySelector('h3').textContent = place.name;
    details.querySelector('p').textContent = place.description;
    details.querySelector('button').addEventListener('click',()=>{
      selectPlace(null);
      resultButtons.get(place.id).focus({preventScroll:true});
    });
    const actions = document.createElement('div');
    actions.className='service-result-buttons';
    if (place.geo) {
      const coordinates=document.createElement('p');
      coordinates.className='place-coordinates';
      coordinates.textContent=geographicLabel(place.geo);
      details.append(coordinates);
      const mapLink=document.createElement('a');
      mapLink.className='service-button';
      mapLink.href=aerialMapLink(place.geo,place.name);
      mapLink.target='_blank';
      mapLink.rel='noopener noreferrer';
      mapLink.textContent='在卫星图查看';
      actions.append(mapLink);
    }
    for (const [kind,label] of [['lost','登记失物'],['repair','登记报修']]) {
      const action = document.createElement('button');
      action.type='button';
      action.className='service-button';
      action.textContent=label;
      action.addEventListener('click',()=>campusAssistant.showReport(kind,place.id));
      actions.append(action);
    }
    const useButton = document.createElement('button');
    useButton.type='button';
    useButton.className='service-button';
    useButton.textContent='在对话中使用';
    useButton.addEventListener('click',()=>campusChat.usePlace(place.id));
    actions.append(useButton);
    if (accessPoints.has(place.id)) {
      const routeButton=document.createElement('button');
      routeButton.type='button';
      routeButton.className='service-button';
      routeButton.textContent='导航到这里';
      routeButton.addEventListener('click',()=>navigation.open({to:place.id}));
      actions.append(routeButton);
    }
    details.append(actions);
  }
  updateHighlight();
  if (renderer && place && focus) {
    autoFit = false;
    const target = new THREE.Vector3(place.x,place.height*.27,place.z);
    const offset = camera.position.clone().sub(controls.target).normalize().multiplyScalar(1050);
    moveTo(target.clone().add(offset),target,Math.max(camera.zoom,2.1));
  }
  invalidate();
}

function activatePlace(place,focus=false) {
  if (editor && place) {choosePinPlace(place.id);return;}
  showPanel('index');
  selectPlace(place,focus);
}

const cornerPoints = campusBoundary.flatMap(([x,z])=>[-15,38].map(y=>new THREE.Vector3(x,y,z)));

function fit(viewName) {
  const aspect = mapWidth/mapHeight;
  const isMobile = mapWidth<560;
  const position = viewName==='top' ? new THREE.Vector3(0,1060,.52) :
    isMobile ? new THREE.Vector3(58,832,720) : new THREE.Vector3(125,671,870);
  const target = new THREE.Vector3(0,0,0);
  const matrix = new THREE.Matrix4().lookAt(position,target,camera.up);
  const right = new THREE.Vector3().setFromMatrixColumn(matrix,0);
  const up = new THREE.Vector3().setFromMatrixColumn(matrix,1);
  const xs = cornerPoints.map(point=>point.dot(right)), ys = cornerPoints.map(point=>point.dot(up));
  const xMin = Math.min(...xs), xMax = Math.max(...xs), yMin = Math.min(...ys), yMax = Math.max(...ys);
  const span = Math.max((xMax-xMin)/(aspect*(isMobile ? .94 : .95)),(yMax-yMin)/(isMobile ? .88 : .92));
  const cushion=isMobile ? (aspect<.66 ? -.025 : .015) : .024;
  target.addScaledVector(right,(xMax+xMin)/2).addScaledVector(up,(yMax+yMin)/2+span*cushion);
  return { position:position.add(target),target,zoom:800/span };
}

function updateViewButtons() {
  $('view-3d').setAttribute('aria-pressed',String(view==='3d'));
  $('view-top').setAttribute('aria-pressed',String(view==='top'));
}

function resetView(nextView, animated = true) {
  if (!renderer) return;
  controls.enableDamping=false;
  controls.update();
  controls.enableDamping=true;
  view = nextView;
  autoFit = true;
  updateViewButtons();
  const next = fit(view);
  moveTo(next.position,next.target,next.zoom,animated);
}

function moveTo(position,target,zoom,animated = true) {
  // Spherical interpolation keeps the camera above the campus when switching angles.
  const origin = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
  const goal = new THREE.Spherical().setFromVector3(position.clone().sub(target));
  const delta = goal.theta-origin.theta;
  goal.theta = origin.theta + Math.atan2(Math.sin(delta),Math.cos(delta));
  if (animated && !reduceMotion.matches) {
    motion = { start:performance.now(),origin,goal,originTarget:controls.target.clone(),target,zoom,targetZoom:camera.zoom };
  } else {
    motion = null;
    camera.position.copy(position);
    controls.target.copy(target);
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
    controls.update();
  }
  invalidate();
}

function zoomBy(multiplier) {
  if (!renderer) return;
  navigation.inspectMap();
  autoFit = false;
  moveTo(camera.position.clone(),controls.target.clone(),THREE.MathUtils.clamp(camera.zoom*multiplier,controls.minZoom,controls.maxZoom));
}

function resize() {
  if (!renderer) return;
  mapWidth = Math.max(1,stage.clientWidth);
  mapHeight = Math.max(1,stage.clientHeight);
  const aspect = mapWidth/mapHeight;
  camera.left = -400*aspect;
  camera.right = 400*aspect;
  camera.top = 400;
  camera.bottom = -400;
  camera.updateProjectionMatrix();
  renderer.setSize(mapWidth,mapHeight,false);
  if (autoFit) resetView(view,false);
  invalidate();
}

const point = new THREE.Vector3();
const needlePoint = new THREE.Vector3();

function updateLabels() {
  const matching = new Set(matched.map(p=>p.id));
  const isMobile = mapWidth<550;
  const fitZoom=fit(view).zoom;
  const near = camera.zoom>fitZoom*1.37 || filter!=='all' || $('search').value.trim();
  const closeEnough=camera.zoom>fitZoom*1.62;
  const importantOnMobile = new Set(['gate','mingzhi','fenghua','field','xingchui']);
  const drawn = [];
  const navigating=$('map').hasAttribute('data-navigating');
  const destination=navigating?$('nav-destination').value:null;
  const priority=place=>place.id===destination?-1:
    Math.hypot(place.x-controls.target.x,place.z-controls.target.z);
  const ordered=navigating?[...places].sort((a,b)=>priority(a)-priority(b))
    :current?[current,...places.filter(p=>p!==current)]:places;
  const mapRect=navigating?$('map').getBoundingClientRect():null;
  const navRect=navigating?$('nav-card').getBoundingClientRect():null;
  for (const place of ordered) {
    const marker = markerButtons.get(place.id);
    const dormAllowed=!place.court||Boolean($('search').value.trim())||place===current;
    const show=navigating?place.id===destination||place.height>0&&camera.zoom>fitZoom*1.27
      :dormAllowed&&matching.has(place.id)&&(place===current||near||(place.primary&&(!isMobile||importantOnMobile.has(place.id))));
    const allowed=labelsEnabled&&!activeLostPins.size&&!trackerPins.size&&show;
    marker.toggleAttribute('data-route-destination',place.id===destination);
    if (!allowed) {
      marker.hidden = true;
      continue;
    }
    point.set(place.x,place.height+1.3,place.z).project(camera);
    const x = (point.x+1)/2*mapWidth;
    const y = (1-point.y)/2*mapHeight - 8;
    const half = place.name.length*(isMobile ? 6 : 6.5)+15;
    const rect = { l:x-half, r:x+half, t:y-25, b:y+2 };
    const over = drawn.some(hit=>rect.l<hit.r+5&&rect.r+5>hit.l&&rect.t<hit.b+5&&rect.b+5>hit.t);
    const cardOverlap=navRect&&rect.r>navRect.left-mapRect.left-7&&rect.l<navRect.right-mapRect.left+7
      &&rect.b>navRect.top-mapRect.top-7&&rect.t<navRect.bottom-mapRect.top+7;
    const hud = cardOverlap||(rect.t<69&&(rect.l<(isMobile?148:211)||rect.r>mapWidth-173)) ||
      (rect.r>mapWidth-66&&rect.b>mapHeight-221);
    if (x<half+4||x>mapWidth-half-4||y<34||y>mapHeight-27||point.z>1||over||hud) {
      marker.hidden = true;
      continue;
    }
    drawn.push(rect);
    marker.hidden = false;
    marker.style.transform = 'translate('+x+'px,'+y+'px) translate(-50%, -100%)';
  }
  point.copy(controls.target).project(camera);
  needlePoint.copy(controls.target).add(new THREE.Vector3(0,0,-200)).project(camera);
  const angle = Math.atan2((needlePoint.x-point.x)*mapWidth,(needlePoint.y-point.y)*mapHeight)*180/Math.PI;
  $('compass-needle').setAttribute('transform','rotate('+angle+' 18 18)');
  for (const [marker,[x,z]] of groupMarkers) {
    point.set(x,25,z).project(camera);
    const px=(point.x+1)*mapWidth/2,py=(1-point.y)*mapHeight/2;
    marker.hidden=navigating||!labelsEnabled||activeLostPins.size>0||trackerPins.size>0||Boolean($('search').value.trim())||point.z>1||
      px<30||px>mapWidth-30||py<50||py>mapHeight-32;
    marker.style.transform=`translate(${Math.round(px)}px,${Math.round(py)}px) translate(-50%, -100%)`;
  }
  if (editCandidate) {
    point.set(editCandidate.x,.5,editCandidate.z).project(camera);
    markerEdit.style.transform=`translate(${(point.x+1)*mapWidth/2}px,${(1-point.y)*mapHeight/2}px) translate(-50%, -96%)`;
  }
  if (chatPin) {
    point.set(chatPin.x,3,chatPin.z).project(camera);
    const x=(point.x+1)*mapWidth/2,y=(1-point.y)*mapHeight/2;
    const marker=$('chat-map-pin');
    marker.hidden=point.z>1||x<40||x>mapWidth-40||y<46||y>mapHeight-16;
    marker.style.transform=`translate(${Math.round(x)}px,${Math.round(y)}px) translate(-50%, -100%)`;
  }
  const itemBoxes=[];
  for (const [place,marker] of trackerPins) {
    point.set(place.x,place.height+3,place.z).project(camera);
    const x=(point.x+1)*mapWidth/2,y=(1-point.y)*mapHeight/2;
    marker.hidden=x<37||x>mapWidth-37||y<40||y>mapHeight-24||point.z>1;
    marker.style.transform=`translate(${Math.round(x)}px,${Math.round(y)}px) translate(-50%, -100%)`;
  }
  for (const pin of activeLostPins.values()) {
    const {x:anchorX,z:anchorZ,y:anchorY}=pin.anchor;
    point.set(anchorX,anchorY,anchorZ).project(camera);
    const x=(point.x+1)*mapWidth/2,y=(1-point.y)*mapHeight/2;
    const invisible=pin.classList.contains('lost-cluster') ? closeEnough||pin.expanded :
      pin.groupCount>1&&!closeEnough&&!pin.expanded;
    pin.hidden=invisible||x<16||x>mapWidth-16||y<62||y>mapHeight-22||point.z>1;
    if (!pin.hidden&&pin.classList.contains('lost-item')) {
      const half=Math.max(18,pin.textContent.length*7+10);
      let rise=0;
      let box={left:x-half,right:x+half,top:y-37,bottom:y-9};
      while (box.top>25&&itemBoxes.some(other=>box.left<other.right+4&&box.right>other.left-4&&
          box.top<other.bottom+3&&box.bottom>other.top-3)) {
        rise+=32;
        box={...box,top:box.top-32,bottom:box.bottom-32};
      }
      pin.hidden=box.top<=25;
      if (!pin.hidden) itemBoxes.push(box);
      pin.style.setProperty('--label-rise',rise+'px');
    }
    pin.style.transform=`translate(${x}px,${y}px) translate(-50%, -50%)`;
  }
}

function invalidate() {
  dirty = true;
  if (renderer && !frame) frame = requestAnimationFrame(draw);
}

function draw(time) {
  frame = null;
  if (motion) {
    const t = Math.min(1,(time-motion.start)/460);
    const eased = 1-(1-t)**3;
    const lerp = THREE.MathUtils.lerp;
    const sphere = new THREE.Spherical(lerp(motion.origin.radius,motion.goal.radius,eased),
      lerp(motion.origin.phi,motion.goal.phi,eased),lerp(motion.origin.theta,motion.goal.theta,eased));
    controls.target.lerpVectors(motion.originTarget,motion.target,eased);
    camera.position.setFromSpherical(sphere).add(controls.target);
    camera.zoom = lerp(motion.targetZoom,motion.zoom,eased);
    camera.updateProjectionMatrix();
    if (t >= 1) motion = null;
    dirty = true;
  }
  const moved = controls.update();
  if (dirty||moved) {
    updateGrid();
    renderer.render(scene,camera);
    updateLabels();
    dirty = false;
  }
  if ((motion||moved) && !frame) frame = requestAnimationFrame(draw);
}

const scene = new THREE.Scene();
const activeLostPins=new Map();
const trackerPins=new Map();
let chatPin=null;
const routeLayer=new THREE.Group();
scene.add(routeLayer);
const aroundRoute=new Map(places.filter(place=>place.height>=9)
  .map(place=>[landmarks.get(place.id),new THREE.Box3().setFromObject(landmarks.get(place.id))]));
const fadedRouteBuildings=new Map();
const routeCameraRay=new THREE.Raycaster(new THREE.Vector3(),new THREE.Vector3(),0,139.6);
const routeBlue=new THREE.MeshBasicMaterial({color:'#1568d8',toneMapped:false});
const routeEdge=new THREE.MeshBasicMaterial({color:'#f8fbff',toneMapped:false});
const arrowShape=new THREE.Shape();
arrowShape.moveTo(0,5.8);
arrowShape.lineTo(-4.4,-4.4);
arrowShape.lineTo(0,-2.3);
arrowShape.lineTo(4.4,-4.4);
arrowShape.closePath();
const arrowGeometry=new THREE.ShapeGeometry(arrowShape).rotateX(-Math.PI/2);
const cursor=new THREE.Group();
const cursorBlue=new THREE.Mesh(arrowGeometry,new THREE.MeshBasicMaterial({
  color:'#1266e7',depthTest:false,depthWrite:false,toneMapped:false,
}));
const cursorOutline=cursorBlue.clone();
cursorOutline.material=new THREE.MeshBasicMaterial({color:'#fff',depthTest:false,depthWrite:false,toneMapped:false});
cursorOutline.scale.setScalar(1.32);
cursorOutline.renderOrder=19;
cursorBlue.renderOrder=20;
cursor.add(cursorOutline,cursorBlue);
cursor.visible=false;
scene.add(cursor);

function routeStrip(points,width,raise,material) {
  const vertices=[];
  for (let i=1;i<points.length;i++) {
    const [ax,az,ay=0]=points[i-1], [bx,bz,by=0]=points[i];
    const dx=bx-ax,dz=bz-az, length=Math.hypot(dx,dz);
    if (length<.04) continue;
    const sx=dz*width/(2*length),sz=-dx*width/(2*length);
    const left=[ax+sx,ay+raise,az+sz],right=[ax-sx,ay+raise,az-sz];
    const endLeft=[bx+sx,by+raise,bz+sz],endRight=[bx-sx,by+raise,bz-sz];
    vertices.push(...left,...right,...endLeft,...right,...endRight,...endLeft);
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  const ribbon=new THREE.Mesh(geometry,material);
  // The pavement arrows and route remain readable on either side of a tilted camera.
  material.side=THREE.DoubleSide;
  return ribbon;
}

function drawRoute(route) {
  restoreRouteOcclusion();
  for (const item of [...routeLayer.children]) {
    routeLayer.remove(item);
    if (item.geometry!==arrowGeometry) item.geometry.dispose();
  }
  cursor.visible=false;
  if (route?.length>0) {
    routeLayer.add(routeStrip(route.points,7.5,.38,routeEdge),routeStrip(route.points,5.5,.49,routeBlue));
    for (const [x,z,y=0] of route.points.slice(1,-1)) {
      const join=new THREE.Mesh(new THREE.CircleGeometry(2.75,10).rotateX(-Math.PI/2),routeBlue);
      join.position.set(x,y+.50,z);
      routeLayer.add(join);
    }
    for (let at=35;at<route.length-12;at+=39) {
      const [x,z,y=0]=positionAlong(route,at);
      const [dx,dz]=routeDirection(route,at);
      const arrow=new THREE.Mesh(arrowGeometry,routeEdge);
      arrow.position.set(x,y+.57,z);
      arrow.scale.setScalar(.41);
      arrow.rotation.y=Math.atan2(-dx,-dz);
      routeLayer.add(arrow);
    }
    const [x,z,y=0]=route.points.at(-1);
    const finish=new THREE.Mesh(new THREE.SphereGeometry(3.5,14,8),routeBlue);
    finish.position.set(x,y+4,z);
    routeLayer.add(finish);
  }
  invalidate();
}

function restoreRouteOcclusion(buildings=new Set()) {
  for (const [group,meshes] of fadedRouteBuildings) {
    if (buildings.has(group)) continue;
    for (const [mesh,original] of meshes) {
      mesh.material.dispose();
      mesh.material=original;
    }
    fadedRouteBuildings.delete(group);
  }
}

function softenObstructions(anchor,direction,towardCamera) {
  const blockers=new Set();
  for (const lead of [0,9,19]) {
    const over=anchor.clone().addScaledVector(direction,lead);
    routeCameraRay.ray.origin.copy(over).addScaledVector(towardCamera,140);
    routeCameraRay.ray.direction.copy(towardCamera).negate();
    for (const [group,bounds] of aroundRoute) {
      if (routeCameraRay.ray.intersectsBox(bounds)&&routeCameraRay.intersectObject(group,true).length) blockers.add(group);
    }
  }
  restoreRouteOcclusion(blockers);
  for (const group of blockers) {
    if (fadedRouteBuildings.has(group)) continue;
    const meshes=[];
    for (const mesh of group.children) {
      const original=mesh.material;
      mesh.material=original.clone();
      mesh.material.transparent=true;
      mesh.material.depthWrite=false;
      mesh.material.opacity=.19;
      meshes.push([mesh,original]);
    }
    fadedRouteBuildings.set(group,meshes);
  }
}

function markRoutePosition([x,z,y=0],[dx,dz]) {
  cursor.visible=true;
  cursor.position.set(x,y+1.5,z);
  cursor.rotation.y=Math.atan2(-dx,-dz);
  invalidate();
}

function followRoute([x,z,y=0],[dx,dz]) {
  if (!renderer) return;
  const direction=new THREE.Vector3(dx,0,dz);
  if (direction.lengthSq()<.001) return;
  direction.normalize();
  autoFit=false;
  markRoutePosition([x,z,y],[dx,dz]);
  if (view!==routeView) {
    view=routeView;
    updateViewButtons();
  }
  if (routeView==='top') {
    const target=new THREE.Vector3(x,y,z).addScaledVector(direction,15);
    restoreRouteOcclusion();
    moveTo(target.clone().add(new THREE.Vector3(0,120,.08)),target,mapWidth<570?3.6:3.9,false);
    return;
  }
  const position=new THREE.Vector3(x,y+64,z).addScaledVector(direction,-39);
  const target=new THREE.Vector3(x,y+.8,z).addScaledVector(direction,16);
  softenObstructions(cursor.position,direction,position.clone().sub(target).normalize());
  moveTo(position,target,mapWidth<570?5.75:5.5,false);
}

function showRouteOverview(route) {
  if (!renderer||!route?.points.length) return;
  const bounds=new THREE.Box3().setFromPoints(route.points.map(([x,z,y=0])=>new THREE.Vector3(x,y,z)));
  const target=bounds.getCenter(new THREE.Vector3());
  const size=bounds.getSize(new THREE.Vector3());
  const visibleSpan=Math.max(size.x/(mapWidth/mapHeight),size.z,95)*1.3+60;
  autoFit=false;
  view='top';
  updateViewButtons();
  moveTo(target.clone().add(new THREE.Vector3(0,1000,.5)),target,THREE.MathUtils.clamp(800/visibleSpan,.29,4));
}

function setup() {
  renderer = new THREE.WebGLRenderer({ alpha:true, antialias:true, powerPreference:'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.7));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.17;
  renderer.domElement.setAttribute('aria-label','可交互的校园三维模型');
  stage.append(renderer.domElement);

  camera = new THREE.OrthographicCamera(-400,400,400,-400,.5,3000);
  camera.position.set(125,671,870);
  controls = new MapControls(camera,renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = .15;
  controls.minPolarAngle = .0003;
  controls.maxPolarAngle = 1.54;
  controls.minZoom = .24;
  controls.maxZoom = 24;
  controls.zoomSpeed = .78;
  controls.rotateSpeed = .66;
  controls.zoomToCursor = true;
  controls.addEventListener('change',invalidate);
  controls.addEventListener('start',()=>{
    autoFit = false;
    motion = null;
  });

  scene.add(new THREE.HemisphereLight('#fff5dc','#b9c7b7',2.42));
  const sun = new THREE.DirectionalLight('#fff2d8',2.4);
  sun.position.set(-435,730,-290);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera,{left:-547,right:547,top:547,bottom:-547,near:20,far:1750});
  sun.shadow.mapSize.set(2048,2048);
  sun.shadow.bias = -.00016;
  sun.shadow.normalBias = .72;
  scene.add(sun,root);
  const backing = new THREE.Mesh(new THREE.PlaneGeometry(1600,1600),new THREE.ShadowMaterial({opacity:.19}));
  backing.rotation.x = -Math.PI/2;
  backing.position.y = -15.0;
  backing.receiveShadow = true;
  scene.add(backing);

  const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2();
  const canvas = renderer.domElement;
  const rayFrom = (event) => {
    const area = canvas.getBoundingClientRect();
    pointer.set((event.clientX-area.left)/area.width*2-1,1-(event.clientY-area.top)/area.height*2);
    raycaster.setFromCamera(pointer,camera);
  };
  const hitTest = (event) => {
    rayFrom(event);
    const candidates = matched.map(place=>landmarks.get(place.id));
    return raycaster.intersectObjects(candidates,true)[0]?.object.parent.userData.placeId;
  };
  const editPlane=new THREE.Plane(new THREE.Vector3(0,1,0),-.3);
  function movePin(event) {
    rayFrom(event);
    const hit=raycaster.ray.intersectPlane(editPlane,new THREE.Vector3());
    if (!hit||!inCampus(hit.x,hit.z)) return;
    const id=hitTest(event);
    setPinCandidate({x:hit.x,z:hit.z,accuracy:null,id});
  }
  markerEdit.addEventListener('pointerdown',event=>markerEdit.setPointerCapture(event.pointerId));
  markerEdit.addEventListener('pointermove',event=>{
    if (editor&&markerEdit.hasPointerCapture(event.pointerId)) movePin(event);
  });
  let down, multi = false, lastHover = 0;
  const activePointers = new Set();
  canvas.addEventListener('pointerdown',event=>{
    activePointers.add(event.pointerId);
    if (activePointers.size>1) multi = true;
    if (event.isPrimary) down = [event.clientX,event.clientY,event.button];
  });
  canvas.addEventListener('pointerup',event=>{
    activePointers.delete(event.pointerId);
    if (!multi && down?.[2]===0 && event.isPrimary && Math.hypot(event.clientX-down[0],event.clientY-down[1])<5) {
      if (editor) movePin(event);
      else if (!$('map').hasAttribute('data-navigating')) {
        const id = hitTest(event);
        if (id) activatePlace(places.find(p=>p.id===id));
      }
    }
    if (!activePointers.size) { down=null; multi=false; }
  });
  canvas.addEventListener('pointercancel',event=>{
    activePointers.delete(event.pointerId);
    down=null;
    if (!activePointers.size) multi=false;
  });
  canvas.addEventListener('pointermove',event=>{
    if (multi||down&&Math.hypot(event.clientX-down[0],event.clientY-down[1])>7) navigation.inspectMap();
    if (event.buttons || event.pointerType!=='mouse' || performance.now()-lastHover<75) return;
    lastHover=performance.now();
    canvas.classList.toggle('picking',Boolean(hitTest(event)));
  });
  canvas.addEventListener('wheel',()=>navigation.inspectMap(),{passive:true});
  new ResizeObserver(resize).observe(stage);
  resize();
  $('map-status').hidden = true;
  if (matchMedia('(pointer: coarse)').matches) $('map-help').textContent = '单指平移 · 双指旋转和缩放';
}

function panMap(direction) {
  if (!renderer) return;
  navigation.inspectMap();
  const forward=controls.target.clone().sub(camera.position);
  forward.y=0;
  forward.normalize();
  const right=forward.clone().cross(camera.up).normalize();
  const axis={forward,back:forward.clone().negate(),left:right.clone().negate(),right}[direction];
  if (!axis) return;
  const delta=axis.multiplyScalar(54/camera.zoom);
  autoFit=false;
  moveTo(camera.position.clone().add(delta),controls.target.clone().add(delta),camera.zoom);
}
for (const button of $('map-pan-pad').querySelectorAll('[data-pan]')) {
  button.addEventListener('click',()=>panMap(button.dataset.pan));
}

function changeMapView(next) {
  if (!$('map').hasAttribute('data-navigating')) {resetView(next);return;}
  routeView=next;
  if (!renderer||navigation.refreshFollow()) return;
  view=next;
  updateViewButtons();
  autoFit=false;
  const distance=camera.position.distanceTo(controls.target);
  const offset=(next==='top'?new THREE.Vector3(0,1,.001):new THREE.Vector3(.15,.72,.72))
    .normalize().multiplyScalar(distance);
  moveTo(controls.target.clone().add(offset),controls.target.clone(),camera.zoom);
}
$('view-3d').addEventListener('click',()=>changeMapView('3d'));
$('view-top').addEventListener('click',()=>changeMapView('top'));
$('compass').addEventListener('click',()=>resetView('top'));
$('reset').addEventListener('click',()=>{selectPlace(null); resetView('3d');});
$('zoom-in').addEventListener('click',()=>zoomBy(1.25));
$('zoom-out').addEventListener('click',()=>zoomBy(.8));
$('toggle-labels').addEventListener('click',event=>{
  labelsEnabled=!labelsEnabled;
  event.currentTarget.setAttribute('aria-pressed',String(labelsEnabled));
  invalidate();
});

// The hosted page links to a prebuilt GLB. A standalone copy can export directly.
if (location.protocol==='file:') $('download').addEventListener('click',async event=>{
  event.preventDefault();
  const button = $('download');
  if (button.getAttribute('aria-busy')==='true') return;
  button.setAttribute('aria-busy','true');
  button.querySelector('span').textContent='正在导出…';
  try {
    const copy = root.clone();
    for (const [original,meshes] of fadedRouteBuildings) {
      const group=copy.getObjectByName(original.name);
      for (const [mesh,material] of meshes) group.children[original.children.indexOf(mesh)].material=material;
    }
    for (const { mesh, material } of changedMaterials) {
      const group = copy.getObjectByName(mesh.parent.name);
      group.children[mesh.parent.children.indexOf(mesh)].material = material;
    }
    const buffer = await new GLTFExporter().parseAsync(copy,{binary:true});
    const url = URL.createObjectURL(new Blob([buffer],{type:'model/gltf-binary'}));
    const a = Object.assign(document.createElement('a'),{href:url,download:'kewen-campus.glb'});
    a.click();
    setTimeout(()=>URL.revokeObjectURL(url),40000);
    button.querySelector('span').innerHTML='下载模型 <small>GLB</small>';
  } catch (error) {
    console.error(error);
    button.querySelector('span').textContent='导出失败，点击重试';
  } finally {
    button.removeAttribute('aria-busy');
  }
});

try {
  setup();
} catch (error) {
  console.error(error);
  $('map-status').hidden = false;
  $('map-status').textContent = '此浏览器未能启动 WebGL。可继续查看地点索引或下载 GLB 模型。';
}

function showLocation(id) {
  id=canonicalLocationId(id);
  const entry = byLocation.get(id);
  if (!entry) return;
  $('search').value='';
  filterButtons.get('all').click();
  if (!labelsEnabled) $('toggle-labels').click();
  selectPlace(places.find(place=>place.id===id),true);
}

function hideChatPlace() {
  chatPin=null;
  $('chat-map-pin').hidden=true;
  $('map-result').hidden=true;
  invalidate();
}

function showChatPlace(id,{label,pin,demo}={}) {
  setMapMaximized(true);
  showLocation(id);
  hideChatPlace();
  const place=byLocation.get(id);
  const fix=pin&&mapPosition({...pin,accuracy:pin.accuracy??0});
  if (!place&&!fix?.inside) return;
  $('map-result-text').textContent=[demo?'示例':'',label,place?.name||'拾获标点'].filter(Boolean).join(' · ');
  $('map-result').hidden=false;
  if (fix?.inside&&renderer) {
    chatPin=fix;
    $('chat-map-pin').textContent='拾获点';
    autoFit=false;
    const target=new THREE.Vector3(fix.x,0,fix.z);
    const offset=camera.position.clone().sub(controls.target).normalize().multiplyScalar(1050);
    moveTo(target.clone().add(offset),target,Math.max(camera.zoom,2.1));
  }
}

function showTrackerPoints(entries) {
  const layer=$('tracker-map-labels');
  const merged=new Map();
  for (const {id,role} of entries) {
    const place=places.find(item=>item.id===id);
    if (!place) continue;
    const roles=merged.get(place)??[];
    if (!roles.includes(role)) roles.push(role);
    merged.set(place,roles);
  }
  const signature=JSON.stringify([...merged].map(([place,roles])=>[place.id,roles]));
  if (layer.dataset.signature===signature) return;
  layer.dataset.signature=signature;
  layer.replaceChildren();
  trackerPins.clear();
  for (const [place,roles] of merged) {
    const marker=document.createElement('button');
    marker.type='button';
    marker.className='pin tracker-map-pin';
    marker.dataset.role=roles.includes('保管点')?'custody':roles.includes('发现点')?'found':'remembered';
    marker.textContent=roles.join(' / ')+' · '+place.name;
    marker.addEventListener('click',()=>showLocation(place.id));
    trackerPins.set(place,marker);
    layer.append(marker);
  }
  if (renderer&&merged.size) {
    const bounds=new THREE.Box3().setFromPoints([...merged.keys()].map(place=>new THREE.Vector3(place.x,0,place.z)));
    const length=bounds.getSize(new THREE.Vector3()), center=bounds.getCenter(new THREE.Vector3());
    const zoom=800/Math.max(310,(length.x+108)*mapHeight/mapWidth,length.z+115);
    autoFit=false;
    view='top';
    updateViewButtons();
    moveTo(center.clone().add(new THREE.Vector3(0,1050,.6)),center,zoom);
  }
  invalidate();
}

function updateLostPins(groups,onSelect) {
  activeLostPins.clear();
  const layer=$('lost-pins');
  layer.replaceChildren();
  const peak=Math.max(0,...groups.map(group=>group.count));
  function make(key,kind,anchor,label,selected,strength,toggle,groupCount,expanded) {
    const pin=document.createElement('button');
    pin.className='lost-pin '+kind;
    pin.type='button';
    pin.textContent=label;
    pin.ariaLabel=toggle.label;
    pin.title=pin.ariaLabel;
    pin.setAttribute('aria-pressed',String(selected));
    pin.style.setProperty('--pin-strength',String(strength));
    pin.style.zIndex=String(selected?100:groupCount);
    pin.anchor=anchor;
    pin.groupCount=groupCount;
    pin.expanded=expanded;
    pin.addEventListener('click',toggle.action);
    activeLostPins.set(key,pin);
    layer.append(pin);
  }
  for (const {id,name,count,selected,rows} of groups) {
    const place=places.find(item=>item.id===id);
    const located=rows.map(({pin})=>pin&&mapPosition({...pin,accuracy:pin.accuracy??0}));
    const point=place?{x:place.x,z:place.z,y:place.height+1}:
      located[0]&&{x:located[0].x,z:located[0].z,y:1};
    if (!point) continue;
    if (count>1) {
      const lead=rows[0].title.length>6?rows[0].title.slice(0,6)+'…':rows[0].title;
      make('group:'+id,'lost-cluster',point,lead+' '+count,selected,Math.sqrt(count/peak),
        {label:`${name}，${count} 条登记`,action:()=>onSelect(id)},count,selected);
    }
    rows.forEach((row,i)=>{
      const specific=located[i];
      const anchor=specific?{x:specific.x,z:specific.z,y:1}:point;
      const title=row.title.length>12?row.title.slice(0,12)+'…':row.title;
      make(row.id,'lost-item',anchor,title,selected,1,{label:`${row.title}，${name}`,
        action:()=>onSelect(id,row.id)},count,selected);
    });
  }
  invalidate();
}

const campusAccount=setupCampusAccount({openRoute:entry=>navigation.open(entry)});
const campusAssistant = setupCampusAssistant({showLocation,showChatPlace,currentLocation:()=>current,updateLostPins,editPin,
  openAccount:campusAccount.open,accountStatus:campusAccount.accountStatus,claimRecord:campusAccount.claim,pickupAction:campusAccount.pickup,
  showRoute:(id,pin)=>navigation.open({to:id,pin,plan:true}),showLostOverview:()=>{navigation.close(); selectPlace(null);resetView('top');}});
const gpsMarker = new THREE.Group();
const gpsColor = '#147bb4';
const gpsArea = new THREE.Mesh(new THREE.CircleGeometry(1,48),new THREE.MeshBasicMaterial({color:gpsColor,transparent:true,opacity:.22,depthWrite:false,depthTest:false}));
gpsArea.rotation.x=-Math.PI/2;
const gpsRing = new THREE.Mesh(new THREE.RingGeometry(.963,1,48),new THREE.MeshBasicMaterial({color:gpsColor,transparent:true,opacity:.85,depthWrite:false,depthTest:false}));
gpsRing.rotation.x=-Math.PI/2;
const gpsCenter = new THREE.Mesh(new THREE.SphereGeometry(3.1,16,12),new THREE.MeshBasicMaterial({color:gpsColor,depthTest:false}));
gpsArea.renderOrder=4;
gpsRing.renderOrder=5;
gpsCenter.renderOrder=6;
gpsCenter.position.y=3;
gpsMarker.add(gpsArea,gpsRing,gpsCenter);
gpsMarker.visible=false;
scene.add(gpsMarker);

const gridLine=new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(
  campusGridSegments().map(([x,z])=>new THREE.Vector3(x,1.2,z))),
new THREE.LineDashedMaterial({color:'#146f91',dashSize:6,gapSize:4,transparent:true,opacity:.85,depthTest:false,depthWrite:false}));
gridLine.computeLineDistances();
gridLine.renderOrder=3;
const square=new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(
  [[0,0],[gridSize,0],[gridSize,gridSize],[0,gridSize]].map(([x,z])=>new THREE.Vector3(x,1.5,z))),
new THREE.LineBasicMaterial({color:'#085c84',depthTest:false,depthWrite:false}));
gridLine.visible=square.visible=false;
square.renderOrder=7;
scene.add(gridLine,square);
let showGrid=false, gpsFix;
const gridInfo=$('position-grid-info');
const gridButton=$('toggle-position-grid');

function updateGrid() {
  gridLine.visible=showGrid;
  gridInfo.hidden=!showGrid;
  if (!showGrid) {square.visible=false;return;}
  const cell=gpsFix?gpsFix.grid:campusGridCell(controls.target.x,controls.target.z);
  square.visible=Boolean(cell)&&!gpsFix?.limited;
  if (square.visible) square.position.set(cell.west,0,cell.north);
  const detail=cell?(gpsFix?'设备位置 · '+gridLabel(gpsFix):'地图中心 · '+cell.id+' 格 · '+cell.name):
    '将地图移到校区内查看格区';
  const info='蓝色虚线为定位格网 · '+detail;
  if (gridInfo.textContent!==info) gridInfo.textContent=info;
}

gridButton.addEventListener('click',()=>{
  showGrid=!showGrid;
  gridButton.setAttribute('aria-pressed',String(showGrid));
  gridButton.textContent=showGrid?'隐藏定位格网':'显示定位格网';
  invalidate();
});

function paintGps(fix) {
  gpsFix=fix;
  gpsMarker.visible=Boolean(fix);
  if (fix) {
    gpsCenter.visible=!fix.limited;
    gpsMarker.position.set(fix.x,.4,fix.z);
    gpsArea.scale.setScalar(fix.radius);
    gpsRing.scale.copy(gpsArea.scale);
  }
  invalidate();
}

function showGps(fix) {
  paintGps(fix);
  if (fix) {
    if (renderer && controls) {
      autoFit=false;
      const target=new THREE.Vector3(fix.x,1,fix.z);
      const offset=camera.position.clone().sub(controls.target).normalize().multiplyScalar(1050);
      moveTo(target.clone().add(offset),target,Math.max(camera.zoom,1.6));
    }
  }
  invalidate();
}

let requirePinPlace=false, pinSuggestions=[];
function setPinCandidate(value) {
  if (value&&!value.id) {
    const distance=place=>Math.hypot(place.x-value.x,place.z-value.z);
    const closest=places.reduce((best,place)=>distance(place)<distance(best)?place:best,places[0]);
    if (distance(closest)<20) value={...value,id:closest.id};
  }
  editCandidate=value;
  markerEdit.hidden=!value;
  $('pin-confirm').disabled=!value||(requirePinPlace&&!value.id);
  $('pin-selected').hidden=!value;
  if (value) {
    $('pin-place-name').textContent=byLocation.get(value.id)?.name??'校园地图标点';
    $('pin-place-entry').textContent=campusApproaches.find(([id])=>id===value.id)?.[1]??'现场指定位置';
  }
  $('pin-editor-status').textContent=value?
    (value.accuracy!=null?`设备范围约 ${Math.round(value.accuracy)} 米，请核对红点。`:
      requirePinPlace&&!value.id?'请选择附近楼栋，以便登记。':'确认后才会填回登记表。') :
    '可在地图点选，或搜索附近楼栋。';
  invalidate();
}

function choosePinPlace(id) {
  const place=places.find(item=>item.id===canonicalLocationId(id));
  if (!place) return;
  const [x,z]=accessPoints.get(place.id)??[place.x,place.z];
  setPinCandidate({x,z,id:place.id,accuracy:null});
  autoFit=false;
  view='top';
  updateViewButtons();
  const target=new THREE.Vector3(x,0,z);
  moveTo(target.clone().add(new THREE.Vector3(0,1050,.5)),target,Math.max(3,camera.zoom));
}

function drawPinChoices() {
  const input=$('pin-search').value.trim();
  const ids=input?locationResults(input).map(place=>place.id):pinSuggestions;
  const choices=$('pin-choices');
  choices.replaceChildren();
  for (const id of [...new Set(ids.map(canonicalLocationId))].filter(id=>places.some(place=>place.id===id)).slice(0,5)) {
    const button=document.createElement('button');
    button.type='button';
    button.className='service-button';
    button.textContent=byLocation.get(id).name;
    button.addEventListener('click',()=>choosePinPlace(id));
    choices.append(button);
  }
  if (input&&!choices.children.length) choices.textContent='未找到地点，可用地图选点。';
}
$('pin-search').addEventListener('input',drawPinChoices);

function editPin(initial=null,{placeId='',requirePlace=false}={}) {
  if (!renderer) return Promise.reject(new Error('此浏览器未能启动 3D 地图，请选择楼栋。'));
  if (editor) finishPin(false);
  navigation.close();
  showPanel(null,'map-open-lost');
  $('pin-editor').hidden=false;
  $('map').setAttribute('data-editing-pin','');
  requirePinPlace=requirePlace;
  pinSuggestions=initial?.candidates?.map(item=>item.id)??['field','c2','mingzhi','gate'];
  if (initial) initial={...initial,accuracy:initial.accuracy??initial.radius??null};
  $('pin-search').value='';
  drawPinChoices();
  if (initial) {
    const target=new THREE.Vector3(initial.x,0,initial.z);
    view='top';
    updateViewButtons();
    moveTo(target.clone().add(new THREE.Vector3(0,1050,.5)),target,Math.max(3,camera.zoom));
    autoFit=false;
  } else resetView('top');
  if (initial&&requirePlace&&initial.candidates?.length) {
    setPinCandidate({...initial,id:initial.candidates[0].id});
  } else setPinCandidate(initial);
  if (!initial&&placeId) choosePinPlace(placeId);
  return new Promise(resolve=>{editor=resolve;});
}

function finishPin(accepted) {
  if (!editor) return;
  const resolve=editor;
  editor=null;
  const point=editCandidate;
  let data=null;
  if (accepted&&point) {
    const [latitude,longitude]=estimateCoordinates(point.x,point.z);
    data={pin:{latitude,longitude,accuracy:point.accuracy},id:point.id??''};
  }
  setPinCandidate(null);
  $('pin-editor').hidden=true;
  $('map').removeAttribute('data-editing-pin');
  resolve(data);
}
$('pin-confirm').addEventListener('click',()=>finishPin(true));
$('pin-cancel').addEventListener('click',()=>finishPin(false));
document.addEventListener('campus-panel',event=>{if (event.detail&&editor) finishPin(false);});

const navigation=setupNavigation({drawRoute,followRoute,markRoutePosition,showGps,paintGps,
  stopFollow:(keepPosition=false)=>{
    if (!keepPosition) cursor.visible=false;
    restoreRouteOcclusion();
    invalidate();
  },
  overview:showRouteOverview,restoreMap:()=>resetView('3d'),hideLost:campusAssistant.hideLostPins});

const openSchedule=setupSchedule({show:()=>{navigation.close();showPanel('schedule');},openRoute:navigation.open,loadExample:togglePlanningExample});
const {openStudy,openFocus,planner}=setupStudyTools({openSchedule,openRoute:navigation.open,openChatPlanner:entry=>campusChat.openPlanner(entry)});
setupPickupPoints({openRoute:navigation.open,rememberPosition:navigation.rememberFix});
const showReference=setupRouteReference(navigation.open);
$('show-schedule').addEventListener('click',()=>openSchedule());
const campusChat = setupCampusChat({showLocation,showChatPlace,editPin,showGps:fix=>{showGps(fix);navigation.rememberFix(fix);},
  showReport:campusAssistant.showReport,showManual:campusAssistant.open,
  openRoute:({origin,to})=>navigation.open({from:origin,to,plan:true}),openLost:campusAssistant.openLost,openSchedule,openStudy,openFocus,planner});
let homeView;
document.addEventListener('campus-panel-before',event=>{
  if (renderer&&$('workspace').dataset.panel==='home'&&event.detail!=='home') {
    homeView={view,autoFit,position:camera.position.clone(),target:controls.target.clone(),zoom:camera.zoom};
  }
});
document.addEventListener('campus-panel',event=>{
  if (event.detail) navigation.close();
  if (event.detail!=='chat') hideChatPlace();
  if (event.detail==='home') {
    selectPlace(null);
    if (homeView&&renderer) {
      view=homeView.view;
      autoFit=homeView.autoFit;
      updateViewButtons();
      moveTo(homeView.position,homeView.target,homeView.zoom);
      homeView=null;
    } else resetView('3d');
  }
});
$('map-result-close').addEventListener('click',hideChatPlace);
const openTracker=setupLostTracker({showLocation,showChatPlace,openRoute:navigation.open,closeRoute:navigation.close,showTrackerPoints,
  openAccount:campusAccount.open,claimRecord:campusAccount.claim,pickupAction:campusAccount.pickup,showReport:campusAssistant.showReport});
$('map-open-navigation').addEventListener('click',()=>navigation.open());
$('map-open-lost').addEventListener('click',()=>campusAssistant.openLost());
$('dock-lost').addEventListener('click',()=>campusAssistant.openLost());
const params = new URLSearchParams(location.search);
const action = params.get('action');
const destination = params.get('location');
showPanel('home');
if (['lost','found','repair'].includes(action)) {
  campusAssistant.showReport(action,destination);
} else {
  if (params.has('chat')) campusChat.open(false);
  else if (params.has('assistant')) campusAssistant.open();
  if (destination) {showLocation(destination);if(!params.has('chat'))showPanel('index');}
  if (params.has('navigate')) navigation.open({from:params.get('from'),to:params.get('to'),plan:true});
  if (params.has('lost-map')) campusAssistant.openLost({query:params.get('query')??'',kind:params.get('kind')??'all',
    demo:params.has('demo')?params.get('demo')==='1':undefined});
  if (params.has('account')) campusAccount.open();
  if (params.has('schedule')) openSchedule();
  if (params.has('study')) openStudy();
  if (params.has('pickup-points')) $('show-pickup-points').click();
  if (params.has('focus')) openFocus();
  if (params.has('tracker')) void openTracker({
    caseId:params.get('station')??params.get('case')??'',asStation:params.has('station'),fresh:params.has('new'),
  });
  if (params.has('route-reference')) {showPanel('reference');showReference();}
}
if (!params.has('account')) void campusAccount.initialize(params.size===0);
