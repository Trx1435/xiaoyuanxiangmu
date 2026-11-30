import { campusBoundary, dorms, places } from './places.mjs';
import { accessPoints } from './campus-roads.mjs';

// Landmarks read from the north-up Bing aerial image. Coordinates are WGS84 estimates.
const aerialAnchors = {
  gate:[34.342196,117.368113],mingzhi:[34.344348,117.367866],fenghua:[34.347103,117.367405],
  fanghu:[34.345757,117.367555],field:[34.344907,117.364926],gym:[34.342665,117.365409],
  c1:[34.348645,117.366332],c2:[34.348751,117.367909],training:[34.346660,117.364132],
  zhiguang:[34.346350,117.366385],duxing:[34.345748,117.366407],gewu:[34.345163,117.366579],
  xingchui:[34.344162,117.369647],
};

const reserved=new Set(['duxing','gewu','xingchui']);
const metric=(latitude,longitude)=>[(longitude-117.367555)*91910,(34.345757-latitude)*111320,1];
const controls=places.filter(place=>aerialAnchors[place.id]&&!reserved.has(place.id));
const design=controls.map(place=>metric(...aerialAnchors[place.id]));

function fit(values) {
  const indices=[0,1,2];
  const normal=indices.map(i=>[
    ...indices.map(j=>design.reduce((sum,row)=>sum+row[i]*row[j],0)),
    design.reduce((sum,row,k)=>sum+row[i]*values[k],0),
  ]);
  for (const i of indices) {
    const pivot=normal[i][i];
    normal[i]=normal[i].map(value=>value/pivot);
    for (const j of indices) {
      if (j===i) continue;
      const factor=normal[j][i];
      normal[j]=normal[j].map((value,k)=>value-factor*normal[i][k]);
    }
  }
  return normal.map(row=>row[3]);
}

const [xe,xs,x0]=fit(controls.map(place=>place.x));
const [ze,zs,z0]=fit(controls.map(place=>place.z));
export const gridSize=40;
const gridOrigin=[-400,-440];
const positionedLandmarks=places.filter(place=>place.height>0||place.primary);
function affinePosition(latitude,longitude) {
  const [east,south]=metric(latitude,longitude);
  return [xe*east+xs*south+x0,ze*east+zs*south+z0];
}

const offsets=controls.map(place=>{
  const [x,z]=affinePosition(...aerialAnchors[place.id]);
  return {x,z,dx:place.x-x,dz:place.z-z};
});

function localOffset(x,z) {
  let sum=0, dx=0, dz=0;
  for (const control of offsets) {
    // Smoothing prevents a single estimated landmark from pulling a fix to its point.
    const weight=1/(85**2+(x-control.x)**2+(z-control.z)**2);
    sum+=weight;
    dx+=weight*control.dx;
    dz+=weight*control.dz;
  }
  return [dx/sum,dz/sum];
}

export function projectCoordinates(latitude,longitude) {
  const [x,z]=affinePosition(latitude,longitude);
  const [dx,dz]=localOffset(x,z);
  return [x+dx,z+dz];
}

export function estimateCoordinates(x,z) {
  let guessX=x, guessZ=z;
  for (let pass=0;pass<6;pass++) {
    const [dx,dz]=localOffset(guessX,guessZ);
    guessX=x-dx;
    guessZ=z-dz;
  }
  const dx=guessX-x0, dz=guessZ-z0, determinant=xe*zs-xs*ze;
  const east=(dx*zs-dz*xs)/determinant, south=(xe*dz-ze*dx)/determinant;
  return [34.345757-south/111320,117.367555+east/91910];
}

export const calibrationChecks=places.filter(place=>aerialAnchors[place.id]).map(({id,name,x,z})=>{
  const [latitude,longitude]=aerialAnchors[id];
  const [mapX,mapZ]=projectCoordinates(latitude,longitude);
  const [baseX,baseZ]=affinePosition(latitude,longitude);
  return {id,name,latitude,longitude,estimated:true,role:reserved.has(id)?'影像留出核对':'影像拟合',
    affineResidual:Math.round(Math.hypot(x-baseX,z-baseZ)),modelResidual:Math.round(Math.hypot(x-mapX,z-mapZ))};
});
const landmarks={...aerialAnchors};
for (const {id,x,z} of dorms) landmarks[id]=estimateCoordinates(x,z);
for (const id of ['jiangxin','west-gate','hongyi','boxue','jinggong']) {
  landmarks[id]=estimateCoordinates(...accessPoints.get(id));
}

export function inCampus(x,z) {
  let inside=false;
  for (let i=0,j=campusBoundary.length-1;i<campusBoundary.length;j=i++) {
    const [ax,az]=campusBoundary[i], [bx,bz]=campusBoundary[j];
    if ((az>z)!==(bz>z)&&x<(bx-ax)*(z-az)/(bz-az)+ax) inside=!inside;
  }
  return inside;
}

export function campusGridCell(x,z) {
  if (!inCampus(x,z)) return null;
  const column=Math.floor((x-gridOrigin[0])/gridSize), row=Math.floor((z-gridOrigin[1])/gridSize);
  const west=gridOrigin[0]+column*gridSize, north=gridOrigin[1]+row*gridSize;
  const center=[west+gridSize/2,north+gridSize/2];
  let nearest, distance=35;
  for (const place of positionedLandmarks) {
    const gap=Math.hypot(place.x-center[0],place.z-center[1]);
    if (gap<distance) { nearest=place;distance=gap; }
  }
  const [east,south]=center;
  const region=south<-175?'北部生活区':south>215?'南门片区':east<-75?'西部教学与运动区':east>75?'东部教学区':'中轴与方湖片区';
  return {id:String.fromCharCode(65+column)+String(row+1),name:nearest?nearest.name+'附近':region,region,west,north,
    center,coordinate:estimateCoordinates(...center)};
}

export function campusGridSegments() {
  const extent=[Math.max(...campusBoundary.map(p=>p[0])),Math.max(...campusBoundary.map(p=>p[1]))];
  const segments=[];
  for (const axis of [0,1]) {
    for (let coordinate=gridOrigin[axis];coordinate<=extent[axis];coordinate+=gridSize) {
      const crossing=[];
      for (let i=0,j=campusBoundary.length-1;i<campusBoundary.length;j=i++) {
        const a=campusBoundary[j], b=campusBoundary[i];
        if ((a[axis]<=coordinate)===(b[axis]<=coordinate)) continue;
        const proportion=(coordinate-a[axis])/(b[axis]-a[axis]);
        crossing.push(a[1-axis]+proportion*(b[1-axis]-a[1-axis]));
      }
      crossing.sort((a,b)=>a-b);
      for (let i=0;i+1<crossing.length;i+=2) {
        segments.push(...[crossing[i],crossing[i+1]].map(value=>axis===0?[coordinate,value]:[value,coordinate]));
      }
    }
  }
  return segments;
}

export function gridLabel(fix) {
  if (!fix?.inside||fix.tooCoarse) return '';
  if (fix.limited) return fix.grid?.region??'校区附近';
  return fix.grid?fix.grid.id+' 格 · '+fix.grid.name:'';
}

export function mapPosition({latitude,longitude,accuracy,heading,speed},timestamp=Date.now()) {
  if (![latitude,longitude,accuracy].every(Number.isFinite)||accuracy<0) return null;
  const [x,z]=projectCoordinates(latitude,longitude);
  const inside=inCampus(x,z);
  const limited=accuracy>35;
  const tooCoarse=accuracy>160;
  const candidates=Object.entries(landmarks).map(([id,[lat,lon]])=>({
    id,distance:Math.hypot((lat-latitude)*111320,(lon-longitude)*91910),
  })).sort((a,b)=>a.distance-b.distance)
    .filter(item=>item.distance<=Math.max(90,Math.min(150,accuracy+45))).slice(0,3);
  return {x,z,latitude,longitude,heading,speed,timestamp,radius:Math.max(4,accuracy),inside,limited,tooCoarse,
    grid:inside?campusGridCell(x,z):null,candidates:inside&&!tooCoarse?candidates:[]};
}

export const inEmbeddedView = () => window.top!==window.self;

function checkAvailability() {
  if (!isSecureContext) throw new Error('定位需要安全网页。请打开在线版，或先在地图选地点。');
  if (!navigator.geolocation) throw new Error('当前浏览器没有提供设备定位。请在地图选地点。');
  const policy = document.permissionsPolicy ?? document.featurePolicy;
  if (policy?.allowsFeature?.('geolocation')===false) {
    throw new Error('这个嵌入页面禁止定位。请在新标签页打开校园网站后再使用定位。');
  }
}

function locationError({code}) {
  const phone=matchMedia('(pointer: coarse)').matches;
  return new Error({
    1:inEmbeddedView()?'当前视图未获得定位权限。可在新标签页打开，或直接选地点。':
      phone?'定位权限未开启。请在系统设置为浏览器开启定位服务，再允许本站使用位置。':
        '定位权限未开启。请在地址栏的站点权限里允许定位，并检查系统定位服务，或直接选地点。',
    2:'系统未返回位置。请检查设备的定位服务，或直接选地点。',
    3:'设备定位超时。可以重试或直接选地点。',
  }[code]??'定位暂不可用。请在地图选点。');
}

export async function locateOnce() {
  checkAvailability();
  return new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(
    position=>resolve(mapPosition(position.coords,position.timestamp)),error=>reject(locationError(error)),
    {enableHighAccuracy:matchMedia('(pointer: coarse)').matches,timeout:10000,maximumAge:0}));
}

export function watchCampus(onFix,onError) {
  checkAvailability();
  const id=navigator.geolocation.watchPosition(position=>onFix(mapPosition(position.coords,position.timestamp)),
    error=>onError(locationError(error),error.code),{enableHighAccuracy:true,timeout:12000,maximumAge:4000});
  return ()=>navigator.geolocation.clearWatch(id);
}

export function stabilizePositions() {
  let previous=null, pending=null;
  const gap=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
  return fix=>{
    if (!fix?.inside||fix.limited) return null;
    if (previous&&fix.timestamp<previous.timestamp) return null;
    if (previous&&fix.timestamp-previous.timestamp<18000) {
      const seconds=Math.max(0,(fix.timestamp-previous.timestamp)/1000);
      const limit=Math.max(20,previous.radius+fix.radius)+seconds*4;
      if (gap(fix,previous)>limit) {
        if (!pending||gap(fix,pending)>Math.max(12,fix.radius)) {
          pending=fix;
          return null;
        }
      } else if ((fix.speed??0)<.65&&gap(fix,previous)<Math.min(12,fix.radius)) {
        const weight=fix.radius<previous.radius ? .8 : .45;
        const x=previous.x+(fix.x-previous.x)*weight, z=previous.z+(fix.z-previous.z)*weight;
        const [latitude,longitude]=estimateCoordinates(x,z);
        fix={...fix,x,z,latitude,longitude,grid:campusGridCell(x,z)};
      }
    }
    pending=null;
    previous=fix;
    return fix;
  };
}

export function samplePickupPosition(signal) {
  return new Promise((resolve,reject)=>{
    const good=[];
    let stop, finished=false;
    const finish=error=>{
      if (finished) return;
      finished=true;
      clearTimeout(timer);
      signal?.removeEventListener('abort',cancel);
      stop?.();
      const best=good.sort((a,b)=>a.radius-b.radius)[0];
      if (signal?.aborted) reject(signal.reason);
      else if (best) resolve(best);
      else reject(error??new Error('未获取可用的校内位置，请在地图标点。'));
    };
    const timer=setTimeout(()=>finish(),8000);
    const cancel=()=>finish();
    if (signal?.aborted) {finish();return;}
    signal?.addEventListener('abort',cancel,{once:true});
    try {
      stop=watchCampus(fix=>{
        if (fix?.inside&&!fix.tooCoarse) good.push(fix);
        if (good.length>=3||good.some(point=>point.radius<=12)) finish();
      },error=>finish(error));
    } catch(error) {finish(error);}
  });
}
