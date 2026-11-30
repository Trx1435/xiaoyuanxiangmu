import { accessPoints } from './campus-roads.mjs';
import { nearestProgress, positionAlong, routeDirection, walkingInstruction, walkingRoute } from './campus-routing.mjs';
import { byLocation, locationResults, normalize } from './campus-services.mjs';
import { inEmbeddedView, locateOnce, mapPosition, stabilizePositions, watchCampus } from './gps.mjs';
import { referenceDistance } from './route-reference.mjs';
import { returnToWorkspace, showPanel } from './shell.mjs';

const $ = id=>document.getElementById(id);
const options=[...accessPoints.keys()].map(id=>byLocation.get(id))
  .sort((a,b)=>a.name.localeCompare(b.name,'zh-Hans',{numeric:true}));
const gpsOrigin='@device';
const pinDestination='@pin';
const groupName=item=>/^dorm-[a-h][12]$/.test(item?.id)?item.id[5].toUpperCase()+' 组团':item?.name;

export function navigationRequest(text) {
  const query=normalize(text);
  if (/捡到|拾获|报修|丢了|遗失|失物/.test(query)) return null;
  if (!/怎么走|怎么去|导航|规划.*路线|步行路线/.test(query)) return null;
  const read = value=>locationResults(value).find(item=>accessPoints.has(item.id));
  const trip=query.match(/(?:从|我(?:现在)?在|起点(?:是)?)(.+?)(?:出发前往|出发去|前往|然后去|到|去)(.+)/)
    ?? query.match(/^(.+?)(?:到|前往)(.+)/);
  if (trip) return {origin:read(trip[1])?.id,destination:read(trip[2])?.id};
  const names=locationResults(query).filter(item=>accessPoints.has(item.id));
  const mentioned = names.map(item=>({item,at:[item.name,...item.aliases]
    .map(name=>query.indexOf(normalize(name))).filter(index=>index>=0).sort((a,b)=>a-b)[0]}))
    .filter(({at})=>at!==undefined).sort((a,b)=>a.at-b.at);
  if (mentioned.length>1 && /我(?:现在)?在|从/.test(query)) {
    return {origin:mentioned[0].item.id,destination:mentioned.at(-1).item.id};
  }
  return {destination:mentioned.at(-1)?.item.id??names[0]?.id};
}

export function setupNavigation({drawRoute,followRoute,markRoutePosition,showGps,paintGps,stopFollow,overview,restoreMap,hideLost}) {
  const card=$('nav-card'), form=$('nav-form'), origin=$('nav-origin'), destination=$('nav-destination');
  const status=$('nav-status'), guidance=$('nav-guidance'), controls=$('nav-controls'), locate=$('nav-locate');
  const live=$('nav-live'), preview=$('nav-preview'), external=$('nav-external');
  const inspect=$('nav-inspect'), reference=$('nav-reference');
  let fix=null, route=null, progress=0, stopWatch=null, animation, mode='', request=0, offRouteSamples=0;
  let follow=true, filterPosition=stabilizePositions(), routePin=null;

  origin.add(new Option('选择起点',''));
  const detected=new Option('当前位置（设备定位）',gpsOrigin);
  detected.disabled=true;
  origin.add(detected);
  const pinOption=new Option('拾获红点附近步道',pinDestination);
  destination.add(new Option('选择终点',''));
  for (const select of [origin,destination]) {
    const groups=new Map();
    for (const item of options) {
      if (/^dorm-/.test(item.id)) {
        const label=groupName(item);
        if (!groups.has(label)) {
          const group=document.createElement('optgroup');
          group.label=label;
          groups.set(label,group);
        }
        groups.get(label).append(new Option(item.name,item.id));
      } else select.add(new Option(item.name,item.id));
    }
    [...groups.values()].sort((a,b)=>a.label.localeCompare(b.label)).forEach(group=>select.append(group));
  }

  function open({from,to,pin,plan=false}={}) {
    hideLost();
    showPanel(null,'map-open-navigation');
    card.hidden=false;
    if (from||to||pin) {
      clearRoute();
      routePin=pin&&mapPosition({...pin,accuracy:pin.accuracy??0});
      pinOption.remove();
      if (accessPoints.has(from)) origin.value=from;
      if (accessPoints.has(to)) destination.value=to;
      if (routePin?.inside) {
        destination.add(pinOption);
        destination.value=pinDestination;
      }
      if (plan && origin.value && destination.value) makeRoute();
    }
  }

  function stopMotion() {
    stopWatch?.();
    stopWatch=null;
    cancelAnimationFrame(animation);
    animation=null;
    mode='';
    live.textContent='开始导航';
    preview.textContent='演示行走';
    document.removeEventListener('visibilitychange',handleVisibility);
  }

  function handleVisibility() {
    if (!document.hidden && mode==='live') status.textContent='正在更新当前位置…';
  }

  function clearRoute() {
    request++;
    locate.disabled=false;
    stopMotion();
    route=null;
    guidance.hidden=true;
    controls.hidden=true;
    inspect.hidden=true;
    reference.hidden=true;
    form.hidden=false;
    status.textContent='';
    external.hidden=true;
    $('map').removeAttribute('data-navigating');
    $('map').removeAttribute('data-inspecting');
    drawRoute(null);
    stopFollow();
    follow=true;
    inspect.textContent='自由观察';
  }

  function updateGuidance() {
    if (!route) return;
    const instruction=walkingInstruction(route,progress);
    $('nav-instruction').textContent=instruction;
    $('nav-direction').textContent=instruction.endsWith('左转')?'↰':instruction.endsWith('右转')?'↱':
      instruction==='已到达附近'?'●':'↑';
    const place=destination.value===pinDestination?'拾获红点附近步道':byLocation.get(destination.value)?.name;
    $('nav-distance').textContent=place+' · 剩余约 '+Math.round(route.length-progress)+' 米';
  }

  function makeRoute() {
    if (!origin.value||!destination.value) return false;
    const start=origin.value===gpsOrigin?fix:origin.value;
    route=start&&walkingRoute(start,destination.value===pinDestination?routePin:destination.value);
    if (!route) {
      status.textContent=destination.value===pinDestination?'红点或起点附近暂未匹配到步道，请选择附近楼门。':'起点附近没有匹配到已建模的道路。请选一个校园入口。';
      return false;
    }
    progress=0;
    drawRoute(route);
    form.hidden=true;
    guidance.hidden=false;
    controls.hidden=false;
    external.hidden=true;
    updateGuidance();
    status.textContent=route.length<3 ? '起点已在目的地附近。' : '校园道路和楼门按模型估算，请以现场通行为准。';
    live.disabled=route.length<3;
    preview.disabled=route.length<3;
    const fromMaterial=referenceDistance(origin.value,destination.value);
    reference.hidden=!fromMaterial;
    if (fromMaterial) reference.textContent=`材料示意 ${fromMaterial} 米 · 校园模型约 ${Math.round(route.length)} 米`;
    overview(route);
    return true;
  }

  function browserLink() {
    if (!inEmbeddedView()) return;
    const url=new URL(location.href);
    url.search='';
    url.searchParams.set('navigate','1');
    if (destination.value) url.searchParams.set('to',destination.value);
    if (origin.value&&origin.value!==gpsOrigin) url.searchParams.set('from',origin.value);
    external.href=url.href;
    external.hidden=false;
  }

  function confirmFix(position) {
    const acceptable=position?.inside&&!position.tooCoarse;
    fix=acceptable?position:null;
    showGps(fix);
    detected.disabled=!acceptable||position.limited;
    if (!acceptable) {
      if (origin.value===gpsOrigin) origin.value='';
      status.textContent=position?.tooCoarse?'定位精度不足，请手动选起点。':'当前位置可能在校外，请手动选校园起点。';
      return;
    }
    const candidates=position.candidates.filter(({id})=>accessPoints.has(id)).map(({id})=>byLocation.get(id).name);
    if (!position.limited) origin.value=gpsOrigin;
    else if (origin.value===gpsOrigin) origin.value='';
    status.textContent='设备定位精度约 '+Math.round(position.radius)+' 米。'+
      (candidates.length?'附近有 '+candidates.join('、')+'。':'')+
      (position.limited?'请手动选起点。':'可用当前位置规划。');
  }

  function arrive() {
    stopMotion();
    live.disabled=true;
    status.textContent='已到达目的地附近。';
  }

  function onLiveFix(position) {
    if (!position?.inside||position.limited) {
      paintGps(position?.inside&&!position.tooCoarse?position:null);
      status.textContent='定位暂时偏差较大，路线已保留。请选择开阔处确认位置。';
      return;
    }
    position=filterPosition(position);
    if (!position) {
      status.textContent='正在复核跳动的位置读数…';
      return;
    }
    paintGps(position);
    const onRoute=nearestProgress(route,position,progress);
    if (!onRoute) return;
    offRouteSamples=onRoute.gap>Math.max(14,position.radius)?offRouteSamples+1:0;
    if (offRouteSamples>=2) {
      const recalculated=walkingRoute(position,destination.value===pinDestination?routePin:destination.value);
      if (!recalculated) {
        status.textContent='已偏离路线，附近暂未匹配到校园道路。';
        return;
      }
      route=recalculated;
      progress=0;
      drawRoute(route);
      offRouteSamples=0;
    } else {
      if (offRouteSamples) {
        status.textContent='正在确认当前位置…';
        return;
      }
      progress=Math.max(progress-3,onRoute.travelled);
    }
    status.textContent='设备定位精度约 '+Math.round(position.radius)+' 米 · '+(follow?'视角沿路前进':'自由观察中');
    if (follow) followRoute(positionAlong(route,progress),routeDirection(route,progress));
    else markRoutePosition([position.x,position.z],routeDirection(route,progress));
    updateGuidance();
    if (route.length-progress<Math.min(10,Math.max(5,position.radius*.6))) arrive();
  }

  form.addEventListener('submit',event=>{event.preventDefault(); makeRoute();});
  locate.addEventListener('click',async()=>{
    const id=++request;
    locate.disabled=true;
    external.hidden=true;
    status.textContent='正在请求设备位置…';
    try {
      const position=await locateOnce();
      if (id===request) confirmFix(position);
    } catch(error) {
      if (id===request) {
        status.textContent=error.message;
        browserLink();
      }
    } finally {
      if (id===request) locate.disabled=false;
    }
  });
  live.addEventListener('click',()=>{
    if (!route) return;
    if (mode==='live') {stopMotion(); status.textContent='导航已暂停。'; return;}
    stopMotion();
    try {
      mode='live';
      offRouteSamples=0;
      filterPosition=stabilizePositions();
      follow=true;
      $('map').removeAttribute('data-inspecting');
      inspect.hidden=false;
      inspect.textContent='自由观察';
      live.textContent='暂停导航';
      status.textContent='正在请求持续定位…';
      external.hidden=true;
      $('map').setAttribute('data-navigating','');
      followRoute(positionAlong(route,progress),routeDirection(route,progress));
      document.addEventListener('visibilitychange',handleVisibility);
      stopWatch=watchCampus(onLiveFix,(error,code)=>{
        if (code===1) stopMotion();
        status.textContent=error.message;
        browserLink();
      });
    } catch(error) {
      stopMotion();
      status.textContent=error.message;
      browserLink();
    }
  });
  preview.addEventListener('click',()=>{
    if (!route) return;
    if (mode==='preview') {stopMotion(); status.textContent='路线演示已暂停。'; return;}
    stopMotion();
    mode='preview';
    paintGps(null);
    progress=0;
    follow=true;
    $('map').removeAttribute('data-inspecting');
    inspect.hidden=false;
    inspect.textContent='自由观察';
    preview.textContent='暂停演示';
    status.textContent='路线演示 · 位置为模拟';
    $('map').setAttribute('data-navigating','');
    followRoute(positionAlong(route,0),routeDirection(route,0));
    const start=performance.now();
    let last=0;
    const tick=now=>{
      progress=Math.min(route.length,(now-start)*.024);
      if (now-last>65||progress===route.length) {
        if (follow) followRoute(positionAlong(route,progress),routeDirection(route,progress));
        else markRoutePosition(positionAlong(route,progress),routeDirection(route,progress));
        updateGuidance();
        last=now;
      }
      if (progress===route.length) {stopMotion(); status.textContent='路线演示结束。';}
      else animation=requestAnimationFrame(tick);
    };
    animation=requestAnimationFrame(tick);
  });
  function inspectMap() {
    if (!route||!follow||!$('map').hasAttribute('data-navigating')) return;
    follow=false;
    $('map').setAttribute('data-inspecting','');
    inspect.textContent='回到路线';
    stopFollow(true);
    status.textContent=mode==='preview'?'自由观察 · 路线演示继续':'自由观察 · 定位与路线继续更新';
  }
  $('nav-overview').addEventListener('click',()=>{
    inspectMap();
    overview(route);
    status.textContent='全程预览 · 楼门位置按模型估算';
  });
  inspect.addEventListener('click',()=>{
    if (follow) {inspectMap();return;}
    $('map').removeAttribute('data-inspecting');
    follow=true;
    inspect.textContent='自由观察';
    status.textContent=mode==='preview'?'路线演示 · 位置为模拟':'已回到路线';
    followRoute(positionAlong(route,progress),routeDirection(route,progress));
  });
  $('nav-edit').addEventListener('click',clearRoute);
  function close() {
    card.hidden=true;
    clearRoute();
  }
  $('nav-close').addEventListener('click',()=>{close();restoreMap();returnToWorkspace();});
  addEventListener('pagehide',stopMotion);
  return {open,close,inspectMap,refreshFollow(){
    if (!route||!follow) return false;
    followRoute(positionAlong(route,progress),routeDirection(route,progress));
    return true;
  },rememberFix(position){
    fix=position?.inside&&!position.limited?position:null;
    detected.disabled=!fix;
    if (fix&&form.hidden===false&&!origin.value) origin.value=gpsOrigin;
    if (!fix&&origin.value===gpsOrigin) origin.value='';
  }};
}
