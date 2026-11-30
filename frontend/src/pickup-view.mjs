import { accessPoints } from './campus-roads.mjs';
import { byLocation } from './campus-services.mjs';
import { locateOnce } from './gps.mjs';
import { nearestPickupPoint,pickupPointLabel,pickupPointStatus } from './pickup-policy.mjs';
import { readPickupSettings } from './pickup-client.mjs';
import { showPanel } from './shell.mjs';

const $=id=>document.getElementById(id);

export function setupPickupPoints({openRoute,rememberPosition}) {
  const origin=$('pickup-origin'), status=$('pickup-points-status'), list=$('pickup-points-list');
  let position,points=[];
  origin.add(new Option('选择校园地点',''));
  const here=new Option('我的设备位置','@here');
  here.disabled=true;
  origin.add(here);
  const locations=[...accessPoints.keys()].map(id=>byLocation.get(id)).filter(Boolean);
  for (const place of locations) origin.add(new Option(place.name,place.id));
  const start=()=>origin.value==='@here'?position:origin.value;
  function route(point) {
    const selected=start();
    const destination=point.routeId??point.id;
    if (selected&&typeof selected!=='string') {
      openRoute({to:destination});
      rememberPosition(selected);
      $('nav-origin').value='@device';
      $('nav-form').requestSubmit();
    } else openRoute({from:selected,to:destination,plan:Boolean(selected)});
  }
  async function refresh() {
    status.textContent='正在读取保管点…';
    try {
      ({points}=await readPickupSettings());
      list.replaceChildren();
      for (const point of points) {
        const card=document.createElement('li'), title=document.createElement('h3'), details=document.createElement('p');
        const button=document.createElement('button');
        card.className='service-result';
        title.textContent=pickupPointLabel(point);
        details.textContent=[pickupPointStatus(point),point.hours,'导航到楼栋或地点入口'].filter(Boolean).join(' · ');
        button.type='button';
        button.className='service-button';
        button.textContent='查看路线';
        button.onclick=()=>route(point);
        card.append(title,details,button);
        list.append(card);
      }
      status.textContent=points.length?'':'暂无可收件的保管点。';
    } catch {
      points=[];
      list.replaceChildren();
      status.textContent='暂时无法读取保管点，请重试。';
    }
  }
  $('pickup-locate').onclick=async()=>{
    const button=$('pickup-locate');
    button.disabled=true;
    try {
      const fix=await locateOnce();
      if (!fix?.inside||fix.limited) {
        status.textContent='设备位置偏差较大，请手动选择校园地点。';
        return;
      }
      position=fix;
      here.disabled=false;
      origin.value='@here';
      status.textContent='已取得设备位置，可以查找最近保管点。';
    } catch(error) {status.textContent=error.message;}
    finally {button.disabled=false;}
  };
  $('pickup-nearest').onclick=()=>{
    const point=nearestPickupPoint(start(),points);
    if (!point) { status.textContent='请先选择一个可以步行到达的校园起点。';return; }
    route(point);
  };
  $('pickup-refresh').onclick=refresh;
  $('show-pickup-points').onclick=()=>{
    showPanel('pickup','show-pickup-points');
    void refresh();
  };
}
