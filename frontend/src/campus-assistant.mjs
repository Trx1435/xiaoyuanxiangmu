import { byLocation, canonicalLocationId, locations, locationResults, recordKinds, recordResults, reportInput } from './campus-services.mjs';
import { findPickedUp, ticketFor } from './agent-core.mjs';
import { accessPoints } from './campus-roads.mjs';
import { lostDemoRows, lostGroups, lostMapQuery, lostRecords } from './lost-map.mjs';
import { samplePickupPosition } from './gps.mjs';
import { showPanel } from './shell.mjs';
import { campusDataScope, setCampusDataScope } from './campus-data-scope.mjs';
import { setupItemFields } from './campus-item-fields.mjs';
import { itemName } from './lost-tracker-features.mjs';

const modes = [
  {id:'location',name:'找地点',label:'地点或房间号',example:'教三 415 在哪'},
  {id:'lost-found',name:'失物招领',label:'物品和地点',example:'第二食堂的黑色耳机'},
  {id:'repair',name:'校园报修',label:'设施或地点',example:'教三电梯'},
];
const formTitles = {lost:'登记失物',found:'登记拾获',repair:'登记报修'};
const competitionDemo = document.body.dataset.demo==='true';
const browserOnly = competitionDemo || location.protocol==='file:' ||
  (['127.0.0.1','localhost'].includes(location.hostname)&&new URLSearchParams(location.search).has('local-scans'));
const localKey = competitionDemo?'kewen-competition-demo-v1':'kewen-campus-records-v1';

async function request(path,body) {
  const response = await fetch(path,{
    ...(body&&{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),
    signal:AbortSignal.timeout(10000),
  });
  const data = await response.json().catch(()=>({}));
  if (!response.ok) throw new Error(data.error??'登记服务暂时不可用。');
  return data;
}

function localRecords() {
  const saved = localStorage.getItem(localKey);
  const data = JSON.parse(saved??'[]');
  if (competitionDemo&&!saved) return [{
    id:'10000000-0000-4000-8000-000000000001',kind:'found',locationId:'c2',title:'黑色无线耳机',
    details:'参赛演示记录。二食堂出口旁拾获，带黑色充电盒。',
    date:new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'}),
    createdAt:new Date().toISOString(),closedAt:null,canClose:false,
  }];
  return Array.isArray(data)?data.map(row=>({...row,locationId:canonicalLocationId(row.locationId)})):[];
}

export const campusRecords = {
  async matchLost(state) {
    const demo=campusDataScope()==='demo';
    if (browserOnly) {
      return {matches:findPickedUp(demo?lostDemoRows():localRecords(),state),scope:demo?'demo':'live'};
    }
    const {item,color,locationId,date}=state;
    return request('/api/agent-matches?'+new URLSearchParams({item,color,locationId,date,demo:demo?'1':'0'}));
  },
  async list({demo=false,board=false}={}) {
    if (browserOnly) return demo?lostDemoRows():localRecords();
    const data = await request('/api/records'+(demo?'?demo=1':board?'?board=1':''));
    if (!Array.isArray(data.records)) throw new Error('暂无可用的登记服务。');
    return data.records;
  },
  async save(input) {
    if (!browserOnly) return (await request('/api/records',input)).record;
    const rows = localRecords();
    const existing = rows.find(row=>row.id===input.id);
    if (existing) return existing;
    const record = {...input,createdAt:new Date().toISOString(),closedAt:null,canClose:true};
    localStorage.setItem(localKey,JSON.stringify([record,...rows]));
    return record;
  },
  async close(id) {
    if (!browserOnly) return (await request('/api/records/'+encodeURIComponent(id)+'/close',{})).record;
    const rows = localRecords();
    const record = rows.find(row=>row.id===id);
    if (!record) throw new Error('找不到此登记。');
    record.closedAt ??= new Date().toISOString();
    record.canClose=false;
    localStorage.setItem(localKey,JSON.stringify(rows));
    return record;
  },
};
const storage = campusRecords;

export function setupCampusAssistant({showLocation,showChatPlace,currentLocation,updateLostPins,showLostOverview,showRoute,editPin,openAccount,claimRecord}) {
  const $ = id=>document.getElementById(id);
  const panel = $('services'), results = $('service-results'), status = $('service-status');
  const search = $('service-query'), form = $('service-compose'), locationSelect = $('report-location');
  const message = $('report-message'), save = $('save-report');
  const switches = new Map();
  const inputs = new Map();
  const found = $('register-found'), first = $('register-first');
  const lostFilters=$('lost-filters'), lostColor=$('lost-color'), lostKind=$('lost-kind'), demo=$('lost-demo');
  const includeClosed=$('lost-include-closed');
  const lostPlace=$('lost-place'), lostDate=$('lost-date');
  let mode = modes[0];
  let reportKind, attempt, listing = 0, saving = false;
  let pinnedLocation='', pinnedRecord='', lostVisible=false, formPin=null, sampling=null;
  const lostCache=new Map();
  const freshness=15000;
  let refreshTimer;
  const pinStatus=$('report-pin-status'), pinGps=$('report-gps');
  const syncItemFields=setupItemFields(form,{optional:true});
  demo.checked=campusDataScope()==='demo';
  const listItem = (title,body,metadata,kind) => {
    const card = document.createElement('li');
    card.className='service-result';
    if (kind) card.dataset.kind=kind;
    const name = document.createElement('h3');
    name.textContent=title;
    const meta = document.createElement('small');
    meta.textContent=metadata;
    const detail = document.createElement('p');
    detail.textContent=body;
    detail.hidden=!body;
    const actions = document.createElement('div');
    actions.className='service-result-buttons';
    card.append(name,meta,detail,actions);
    results.append(card);
    return actions;
  };
  const addAction = (parent,label,handler) => {
    const button = document.createElement('button');
    button.type='button';
    button.className='service-button';
    button.textContent=label;
    button.addEventListener('click',handler);
    parent.append(button);
    return button;
  };

  function openServices() {
    showPanel('services',mode.id==='lost-found'?'map-open-lost':'show-services');
  }

  function hideLostPins() {
    lostVisible=false;
    clearInterval(refreshTimer);
    updateLostPins([],()=>{});
  }

  function enterLostMap() {
    lostVisible=true;
    showLostOverview();
    void runQuery();
    clearInterval(refreshTimer);
    refreshTimer=setInterval(refreshLost,freshness);
  }

  async function refreshLost() {
    if (!lostVisible||panel.hidden||demo.checked||document.hidden) return;
    const sequence=listing;
    try {
      const rows=await storage.list({board:true});
      if (sequence!==listing||!lostVisible||demo.checked||JSON.stringify(rows)===JSON.stringify(lostCache.get(false))) return;
      lostCache.set(false,rows);
      results.replaceChildren();
      renderLost(rows,search.value.trim());
    } catch {}
  }
  document.addEventListener('visibilitychange',()=>{if (!document.hidden) void refreshLost();});

  function renderLost(rows,query) {
    const parsed=lostMapQuery(query);
    const matching=lostRecords(rows,{color:parsed.color||lostColor.value,query:parsed.query,kind:lostKind.value,
      includeClosed:includeClosed.checked,locationId:lostPlace.value,date:lostDate.value});
    const {groups,unplaced}=lostGroups(matching,pinnedLocation);
    if (pinnedLocation&&!groups.some(group=>group.id===pinnedLocation)) {pinnedLocation='';pinnedRecord='';}
    $('lost-clear-location').hidden=!pinnedLocation;
    const pins=groups.map(group=>({...group,selected:group.id===pinnedLocation}));
    const group=groups.find(item=>item.id===pinnedLocation);
    const displayed=(group?.rows??matching).filter(row=>!pinnedRecord||row.id===pinnedRecord);
    const scope=group?.name??'全校';
    if (lostVisible&&!panel.hidden) updateLostPins(pins,(id,recordId='')=>{
      pinnedLocation=pinnedLocation===id&&!recordId?'':id;
      pinnedRecord=recordId;
      results.replaceChildren();
      renderLost(rows,search.value.trim());
    });
    status.textContent=(demo.checked?'演示数据 · ':'')+scope+' · '+displayed.length+
      (includeClosed.checked?' 条登记（含已结束）':' 条未结束登记')+
      (pinnedLocation?'':` · ${groups.length} 处地图标记${unplaced?` · ${unplaced} 条地点待确认`:''}`)+
      (displayed.length?'':'。可调整筛选或登记线索。');
    if (!displayed.length&&!demo.checked&&!query&&!lostPlace.value&&!lostDate.value&&!lostColor.value) {
      status.textContent='当前没有可显示的正式'+(lostKind.value==='found'?'拾获':'失物')+'登记。可登记线索或切换到示例。';
    }
    for (const item of displayed.slice(0,60)) renderRecord(item);
    if (displayed.length>60) status.textContent+=' · 列表显示前 60 条';
  }

  function renderRecord(item) {
    const where = byLocation.get(canonicalLocationId(item.locationId));
    const label = [recordKinds[item.kind],item.closedAt?'已结束':'已登记',demo.checked&&mode.id==='lost-found'?'示例':ticketFor(item),item.date,where?.name??'地点待确认'].join(' · ');
    const actions = listItem(item.title,item.details,label,item.kind);
    if (item.itemKey) actions.parentElement.querySelector('small').textContent+=' · '+itemName(item.itemKey);
    if (item.canClaim&&!demo.checked) addAction(actions,'申请认领',()=>claimRecord(item));
    if (mode.id==='lost-found'&&(where||item.pin)) {
      addAction(actions,'地图定位',()=>showChatPlace(where?.id??'',{label:item.title,pin:item.pin,demo:demo.checked}));
    }
    if (where) {
      if (mode.id!=='lost-found') addAction(actions,'地图定位',()=>showLocation(where.id));
      if (accessPoints.has(where.id)||item.pin) addAction(actions,'导航到登记地点',()=>showRoute(where.id,item.pin));
    }
    if (!where&&item.pin) addAction(actions,'导航到登记地点',()=>showRoute('',item.pin));
    if (item.pin) {
      const detail=actions.parentElement.querySelector('p');
      detail.hidden=false;
      detail.textContent=[item.details,'已确认地图红点'].filter(Boolean).join(' · ');
    }
    if (item.canClose) {
      const close=addAction(actions,'标记结束',async()=>{
        close.disabled=true;
        try { await storage.close(item.id); await runQuery(); }
        catch(error) { status.textContent=error.message; close.disabled=false; }
      });
    }
  }

  async function runQuery(reuse=false) {
    const sequence = ++listing;
    const query = search.value.trim();
    inputs.set(mode.id,search.value);
    results.replaceChildren();
    if (mode.id==='location') {
      const matches = query ? locationResults(query).slice(0,10) : ['gewu','gate','fanghu','c2'].map(id=>byLocation.get(id));
      status.textContent = query ? (matches.length?`找到 ${matches.length} 处地点`:'未找到该地点，可试楼名、书院名或教三房间号。') : '常用地点';
      for (const item of matches) {
        const actions = listItem(item.name,item.description,item.group+' · '+item.source);
        addAction(actions,'地图定位',()=>showLocation(item.id));
      }
      return;
    }
    status.textContent='正在读取登记…';
    try {
      if (mode.id==='lost-found') {
        const scope=demo.checked;
        const rows=reuse&&lostCache.has(scope)?lostCache.get(scope):await storage.list({demo:scope,board:true});
        if (sequence!==listing) return;
        lostCache.set(scope,rows);
        renderLost(rows,query);
        return;
      }
      const records = await storage.list();
      if (sequence!==listing) return;
      const matches = recordResults(records,query,mode.id).slice(0,40);
      status.textContent = matches.length ? `显示 ${matches.length} 条${query?'匹配':''}登记` :
        query ? '没有匹配的站内登记。可以换个关键词或登记线索。' : '暂无登记。';
      for (const item of matches) renderRecord(item);
    } catch(error) {
      if (sequence===listing) {
        status.textContent=error.message;
        if (mode.id==='lost-found') updateLostPins([],()=>{});
      }
    }
  }

  function chooseMode(next) {
    inputs.set(mode.id,search.value);
    mode=next;
    pinnedLocation='';
    pinnedRecord='';
    for (const [id,button] of switches) button.setAttribute('aria-pressed',String(id===mode.id));
    $('service-query-label').textContent=mode.label;
    search.placeholder=mode.example;
    $('services').querySelector('h2').textContent=mode.id==='lost-found'?'失物查找':'校园登记';
    if (!browserOnly) $('service-scope').textContent=mode.id==='lost-found'?'查看最近登记和地图标点。':'查找地点或登记校园问题。';
    search.value=inputs.get(mode.id)??'';
    $('service-actions').hidden=mode.id==='location';
    first.textContent=mode.id==='repair'?'登记报修':'登记失物';
    found.hidden=mode.id!=='lost-found';
    lostFilters.hidden=mode.id!=='lost-found';
    if (!saving) form.hidden=true;
    if (mode.id==='lost-found'&&!panel.hidden) {
      if (lostVisible) enterLostMap();
      else showPanel('services','map-open-lost');
    }
    else {hideLostPins(); void runQuery();}
  }

  let afterSave;
  function showReport(kind,placeId='',draft=null,callback=null) {
    if (saving) return;
    openServices();
    const selected = modes.find(item=>item.id===(kind==='repair'?'repair':'lost-found'));
    if (mode!==selected) chooseMode(selected);
    reportKind=kind;
    attempt=null;
    sampling?.abort();
    formPin=null;
    $('report-pin').hidden=false;
    pinStatus.textContent='';
    afterSave=callback;
    form.reset();
    const isItem=kind!=='repair';
    $('report-item-category').hidden=!isItem;
    form.elements.itemKey.disabled=!isItem;
    $('report-custody-note').hidden=kind!=='found';
    form.elements.custodyNote.disabled=kind!=='found';
    syncItemFields();
    form.hidden=false;
    message.hidden=true;
    $('service-form-title').textContent=formTitles[kind];
    $('report-title-label').textContent=kind==='repair'?'设施或问题':'物品名称';
    $('report-hint').textContent = kind==='repair' ? '保存到本站的报修清单。' : '可填写颜色、外观和最后出现位置。';
    locationSelect.options[0].textContent=kind==='repair'?'请选择地点':'地点待确认';
    locationSelect.required=kind==='repair';
    locationSelect.value=byLocation.has(placeId)?placeId:'';
    form.elements.date.value=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
    if (draft) {
      if (draft.date) form.elements.date.value=draft.date;
      form.elements.title.value=draft.title;
      form.elements.details.value=draft.details;
    }
    form.elements.title.focus();
  }

  function guessedLocation() {
    const existing = currentLocation()?.id;
    return locationResults(search.value)[0]?.id??existing??'';
  }

  $('show-services').addEventListener('click',()=>{
    openServices();
    if (mode.id!=='repair') chooseMode(modes[2]);
    showPanel('services','show-services');
  });
  document.addEventListener('campus-panel',event=>{
    if (event.detail!=='services') hideLostPins();
    else if (mode.id==='lost-found'&&!lostVisible&&$('workspace').dataset.panel==='lost') enterLostMap();
  });
  for (const item of modes) {
    const button = addAction($('service-modes'),item.name,()=>chooseMode(item));
    switches.set(item.id,button);
  }
  locationSelect.add(new Option('地点待确认',''));
  for (const entry of locations) {
    locationSelect.add(new Option(entry.name,entry.id));
    lostPlace.add(new Option(entry.name,entry.id));
  }
  if (browserOnly) $('service-scope').textContent=competitionDemo?'参赛示例数据。你填写的演示登记保存在此浏览器。':'离线版的登记保存在当前浏览器。';
  $('service-search').addEventListener('submit',event=>{event.preventDefault(); void runQuery();});
  for (const control of [lostColor,lostKind,lostPlace,lostDate,includeClosed]) control.addEventListener('change',()=>{
    pinnedLocation='';
    pinnedRecord='';
    void runQuery(true);
  });
  demo.addEventListener('change',()=>setCampusDataScope(demo.checked?'demo':'live'));
  document.addEventListener('campus-data-scope',event=>{
    demo.checked=event.detail==='demo';
    pinnedLocation='';
    pinnedRecord='';
    if (mode.id==='lost-found'&&!panel.hidden) void runQuery();
  });
  $('service-account').addEventListener('click',()=>openAccount());
  $('lost-clear-location').addEventListener('click',()=>{
    pinnedLocation='';
    pinnedRecord='';
    void runQuery(true);
  });
  search.addEventListener('input',()=>{
    if (mode.id!=='lost-found'||!lostCache.has(demo.checked)) return;
    pinnedLocation='';
    pinnedRecord='';
    void runQuery(true);
  });
  first.addEventListener('click',()=>showReport(mode.id==='repair'?'repair':'lost',guessedLocation()));
  found.addEventListener('click',()=>showReport('found',guessedLocation()));
  $('cancel-report').addEventListener('click',()=>{
    if (!saving) {sampling?.abort();form.hidden=true;formPin=null;}
  });
  locationSelect.addEventListener('change',()=>{
    formPin=null;
    pinStatus.textContent='';
  });
  async function choosePin(byGps) {
    if (!reportKind||saving) return;
    sampling?.abort();
    const operation=new AbortController();
    sampling=operation;
    pinGps.disabled=true;
    try {
      if (byGps) pinStatus.textContent='正在读取设备位置…';
      const initial=byGps?await samplePickupPosition(operation.signal):null;
      if (sampling!==operation||operation.signal.aborted) return;
      const selected=await editPin(initial,{placeId:locationSelect.value,requirePlace:reportKind==='repair'});
      if (sampling!==operation||operation.signal.aborted) return;
      showPanel('services',reportKind==='repair'?'show-services':'map-open-lost');
      if (selected) {
        formPin=selected.pin;
        if (byLocation.has(selected.id)) locationSelect.value=selected.id;
        else if (reportKind!=='repair') locationSelect.value='';
        pinStatus.textContent='位置已确认。保存后会写入登记。';
      } else if (!formPin) pinStatus.textContent='可选择楼栋或重新标点。';
    } catch(error) {
      if (!operation.signal.aborted) pinStatus.textContent=error.message;
    } finally {
      if (sampling===operation) {sampling=null;pinGps.disabled=false;}
    }
  }
  pinGps.addEventListener('click',()=>void choosePin(true));
  $('report-pick').addEventListener('click',()=>void choosePin(false));
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if (saving) return;
    saving=true;
    save.disabled=true;
    message.hidden=false;
    message.textContent='正在保存…';
    try {
      const input = reportInput({kind:reportKind,...Object.fromEntries(new FormData(form)),pin:formPin});
      attempt ??= crypto.randomUUID();
      const record = await storage.save({...input,id:attempt,itemKey:form.elements.itemKey.value,
        customName:form.elements.customName.value,custodyNote:form.elements.custodyNote.value});
      if (!record?.id) throw new Error('保存结果暂时无法确认，请重试。');
      form.hidden=true;
      formPin=null;
      search.value='';
      if (record.kind!=='repair') setCampusDataScope('live');
      await runQuery();
      status.textContent='已保存「'+record.title+'」'+ticketFor(record)+'。'+status.textContent;
      const complete = afterSave;
      afterSave=null;
      complete?.(record);
    } catch(error) { message.textContent=error.message; }
    finally { saving=false; save.disabled=false; }
  });
  chooseMode(mode);
  return {showReport,open:openServices,hideLostPins,openLost({query='',demo:sample,kind='lost'}={}) {
    const parsed=lostMapQuery(query);
    lostColor.value=parsed.color;
    lostKind.value=kind;
    if (sample!==undefined) setCampusDataScope(sample?'demo':'live');
    demo.checked=campusDataScope()==='demo';
    lostPlace.value='';
    lostDate.value='';
    includeClosed.checked=false;
    pinnedLocation='';
    pinnedRecord='';
    inputs.set('lost-found',parsed.query);
    if (mode.id==='lost-found') search.value=parsed.query;
    const wasVisible=lostVisible&&!panel.hidden;
    openServices();
    if (mode.id!=='lost-found') chooseMode(modes[1]);
    else if (wasVisible) enterLostMap();
  }};
}
