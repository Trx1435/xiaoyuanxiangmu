import { byLocation, canonicalLocationId, locations, locationResults, recordKinds, recordResults, reportInput } from './campus-services.mjs';
import { findPickedUp, ticketFor } from './agent-core.mjs';
import { accessPoints } from './campus-roads.mjs';
import { lostDemoRows, lostGroups, lostMapQuery, lostRecords } from './lost-map.mjs';
import { samplePickupPosition } from './gps.mjs';
import { showPanel } from './shell.mjs';
import { campusDataScope, setCampusDataScope } from './campus-data-scope.mjs';
import { setupItemFields } from './campus-item-fields.mjs';
import { pickupAssessment,pickupPointLabel,pickupPointStatus } from './pickup-policy.mjs';
import { offlineCampus,readPickupSettings } from './pickup-client.mjs';
import { itemName } from './lost-tracker-features.mjs';

const modes = [
  {id:'location',name:'找地点',label:'地点或房间号',example:'教三 415 在哪'},
  {id:'lost-found',name:'失物招领',label:'物品和地点',example:'第二食堂的黑色耳机'},
  {id:'repair',name:'校园报修',label:'设施或地点',example:'教三电梯'},
];
const formTitles = {lost:'登记失物',found:'登记拾获',repair:'登记报修'};
const competitionDemo = document.body.dataset.demo==='true';
const interactiveReview=document.documentElement.dataset.review==='interactive';
const browserOnly = offlineCampus();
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

export function setupCampusAssistant({showLocation,showChatPlace,currentLocation,updateLostPins,showLostOverview,showRoute,editPin,openAccount,accountStatus,claimRecord,pickupAction}) {
  const $ = id=>document.getElementById(id);
  const panel = $('services'), results = $('service-results'), status = $('service-status');
  const search = $('service-query'), form = $('service-compose'), locationSelect = $('report-location');
  const repairAccess=$('service-repair-access'), repairSearch=$('report-location-search');
  const message = $('report-message'), save = $('save-report');
  const switches = new Map();
  const inputs = new Map();
  const found = $('register-found'), first = $('register-first');
  const findFound=$('show-found-records');
  const pickupFields=$('report-pickup-fields'), pointSelect=$('report-pickup-point'), pickupRoute=$('report-pickup-route');
  const lostFilters=$('lost-filters'), lostColor=$('lost-color'), lostKind=$('lost-kind'), demo=$('lost-demo');
  const includeClosed=$('lost-include-closed');
  const lostPlace=$('lost-place'), lostDate=$('lost-date');
  let mode = modes[0];
  let reportKind, attempt, listing = 0, saving = false;
  let pickupSettings,pointsLoading=false;
  let pinnedLocation='', pinnedRecord='', lostVisible=false, formPin=null, sampling=null;
  const lostCache=new Map();
  const freshness=15000;
  let refreshTimer;
  let manuallySelectedScope=false, scopeRequest=0;
  const pinStatus=$('report-pin-status'), pinGps=$('report-gps');
  const syncItemFields=setupItemFields(form,{optional:true});
  if (interactiveReview) {
    $('lost-demo-control').hidden=true;
    setCampusDataScope('live');
  }
  demo.checked=!interactiveReview&&campusDataScope()==='demo';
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
    const repairStatus={submitted:'待受理',in_progress:'处理中',resolved:'已完成',rejected:'已退回',closed:'已结束'}[item.repairStatus];
    const label = [recordKinds[item.kind],repairStatus??(item.closedAt?'已结束':'已登记'),demo.checked&&mode.id==='lost-found'?'示例':ticketFor(item),item.date,where?.name??'地点待确认'].join(' · ');
    const body=[item.details,item.repairNote&&'处理进度：'+item.repairNote].filter(Boolean).join(' · ');
    const actions = listItem(item.title,body,label,item.kind);
    if (item.itemKey) actions.parentElement.querySelector('small').textContent+=' · '+itemName(item.itemKey);
    if (item.kind==='found'&&!item.closedAt) {
      const card=actions.parentElement;
      let indicator='';
      if (demo.checked) indicator='只读示例';
      else if (item.claimStatus) indicator={pending:'我的申请待审核',approved:'我的申请已通过',rejected:'我的申请已退回',handed:'已现场交付'}[item.claimStatus];
      else if (item.claimReserved) indicator='待失主领取';
      else if (item.canClose) indicator='你登记的拾物';
      else if (item.canClaim) {
        const button=addAction(actions,'申请认领',()=>claimRecord(item));
        button.className='service-primary';
      }
      if (item.canCollect&&!demo.checked) addAction(actions,'我要领取',()=>pickupAction(item,'pickup')).className='service-primary';
      if (indicator) card.querySelector('small').append(' · '+indicator);
    }
    if (item.kind==='found'&&item.pickupPolicy) {
      const details=actions.parentElement.querySelector('small');
      details.append(item.pickupPolicy==='protected'?' · 贵重或重要物品':' · 普通物品');
      if (item.custodyPoint) {
        const point=item.custodyPoint;
        details.append(' · '+pickupPointLabel(point)+'（'+pickupPointStatus(point)+'）'+(point.hours?' · '+point.hours:''));
        if (point.status!=='paused') addAction(actions,'导航到保管点',()=>showRoute(point.routeId??point.id));
      }
      if (item.canAppeal&&!demo.checked) addAction(actions,'申诉领错',()=>pickupAction(item,'appeal'));
    }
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
      detail.textContent=[body,'已确认地图红点'].filter(Boolean).join(' · ');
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
    $('services').querySelector('h2').textContent={location:'找地点','lost-found':'失物查找',repair:'校园报修'}[mode.id];
    if (!browserOnly) $('service-scope').textContent={location:'按楼栋或房间号搜索。','lost-found':'捡到物品点「我捡到了」。找到自己的拾物记录，点卡片上的「申请认领」。',
      repair:'在校园站内登记设施问题，提交后可用编号查询。'}[mode.id];
    search.value=inputs.get(mode.id)??'';
    $('service-actions').hidden=mode.id==='location';
    first.textContent=mode.id==='repair'?'新建报修':'我丢了';
    first.hidden=false;
    repairAccess.hidden=true;
    found.hidden=mode.id!=='lost-found';
    findFound.hidden=mode.id!=='lost-found';
    lostFilters.hidden=mode.id!=='lost-found';
    if (!saving) form.hidden=true;
    if (mode.id==='lost-found'&&!panel.hidden) {
      if (lostVisible) enterLostMap();
      else showPanel('services','map-open-lost');
    }
    else {hideLostPins(); void runQuery();}
  }

  let afterSave;
  let repairRequest=0;

  function setLocations(filter='',selected='') {
    const matches=filter?locationResults(filter):locations;
    const options=matches.length||!filter?matches:locations.filter(entry=>entry.name.includes(filter));
    locationSelect.replaceChildren(new Option(options.length?'请选择地点':'未找到匹配楼栋',''),
      ...options.map(entry=>new Option(entry.name,entry.id)));
    locationSelect.value=options.some(entry=>entry.id===selected)?selected:'';
  }

  async function openRepair(placeId,draft,callback) {
    if (saving) return;
    if (mode.id!=='repair') chooseMode(modes[2]);
    openServices();
    form.hidden=true;
    first.hidden=false;
    repairAccess.hidden=true;
    const id=++repairRequest;
    let approved=browserOnly;
    if (!approved) {
      repairAccess.hidden=false;
      repairAccess.textContent='正在确认报修权限…';
      try { approved=await accountStatus()==='approved'; }
      catch(error) {
        if (id===repairRequest&&!panel.hidden&&mode.id==='repair') repairAccess.textContent=error.message;
        return;
      }
    }
    if (id!==repairRequest||panel.hidden||mode.id!=='repair') return;
    if (!approved) {
      repairAccess.textContent='请在个人中心登录并完成身份审核，再提交校园报修。';
      return;
    }
    repairAccess.hidden=true;
    showReport('repair',placeId,draft,callback);
  }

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
    $('report-location-filter').hidden=isItem;
    setLocations('',placeId);
    first.hidden=!isItem;
    $('report-item-category').hidden=!isItem;
    form.elements.itemKey.disabled=!isItem;
    $('report-custody-note').hidden=kind!=='found';
    form.elements.custodyNote.disabled=kind!=='found';
    pickupFields.hidden=kind!=='found';
    form.elements.estimatedValue.disabled=kind!=='found';
    form.elements.details.required=false;
    syncItemFields();
    form.hidden=false;
    message.hidden=true;
    $('service-form-title').textContent=formTitles[kind];
    $('report-title-label').textContent=kind==='repair'?'设施或问题':'物品名称';
    form.elements.title.placeholder=isItem?'':'例如 走廊照明不亮';
    $('report-details-label').textContent=isItem?'公开说明':'具体位置和故障情况（本人和值班员可见）';
    form.elements.details.placeholder=isItem?'':'例如 3 楼东侧，靠近 301 教室。';
    $('report-hint').textContent = {
      repair:'保存到本站的报修清单。',
      found:'公开说明写大致地点和保管方式。独有特征请填在核验栏，留给值班员比对。',
      lost:'可填写颜色、外观和最后出现位置。'
    }[kind];
    $('report-date-label').firstElementChild.textContent=kind==='found'?'拾获日期':'发生日期';
    save.textContent=kind==='found'?'提交拾获登记':kind==='lost'?'提交失物登记':'提交报修';
    locationSelect.options[0].textContent=kind==='repair'?'请选择地点':'地点待确认';
    locationSelect.required=kind==='repair';
    locationSelect.value=byLocation.has(placeId)?placeId:'';
    form.elements.date.value=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
    if (draft) {
      if (draft.date) form.elements.date.value=draft.date;
      form.elements.title.value=draft.title;
      form.elements.details.value=draft.details;
    }
    if (kind==='found') void refreshPickupOptions();
    else updatePickupPreview();
    (isItem||placeId?form.elements.title:repairSearch).focus();
  }

  pointSelect.add(new Option('按拾获地点推荐',''));
  async function refreshPickupOptions() {
    pointsLoading=true;
    pickupSettings=null;
    updatePickupPreview();
    const selected=pointSelect.value;
    try {
      pickupSettings=await readPickupSettings();
      pointSelect.replaceChildren(new Option('按拾获地点推荐',''),...pickupSettings.points
        .map(point=>new Option(pickupPointLabel(point)+'（'+pickupPointStatus(point)+'）',point.id)));
      if (pickupSettings.points.some(point=>point.id===selected)) pointSelect.value=selected;
    } catch {}
    finally {pointsLoading=false;updatePickupPreview();}
  }
  function updatePickupPreview() {
    if (reportKind!=='found') {
      pointSelect.disabled=true;
      return;
    }
    const label=$('report-pickup-category');
    if (!pickupSettings) {
      $('report-pickup-location').hidden=true;
      pointSelect.disabled=true;
      pickupRoute.hidden=true;
      label.textContent=pointsLoading?'正在读取保管点与分级规则…':'暂时无法读取保管点。重新打开发现登记可重试。';
      return;
    }
    try {
      const title=form.elements.title.value;
      const info=pickupAssessment({
        title,itemKey:form.elements.itemKey.value,locationId:locationSelect.value,pin:formPin,
        estimatedValue:form.elements.estimatedValue.value,pickupPointId:pointSelect.value
      },null,pickupSettings);
      const secure=info.tier==='protected', point=info.pickupPoint;
      $('report-pickup-location').hidden=!secure;
      pointSelect.disabled=!secure;
      pointSelect.required=secure&&!point;
      pickupRoute.hidden=!point;
      pickupRoute.onclick=point?()=>showRoute(point.routeId??point.id):null;
      form.elements.details.required=!secure;
      form.elements.details.placeholder=secure?'公开说明可写拾获地点。私密特征填在下方。':'例如 第二食堂出口的长凳旁。';
      const reference=$('report-price-reference');
      const official=/airpods|苹果耳机/i.test(title)?'https://www.apple.com.cn/shop/buy-airpods':
        /iphone|苹果手机/i.test(title)?'https://www.apple.com.cn/shop/buy-iphone':'';
      reference.hidden=!official;
      if (official) reference.href=official;
      label.textContent=secure?
        ['贵重或重要 · '+info.reason,point?'保管点 '+pickupPointLabel(point):'请选择可收件的保管点'].join(' '):
        '普通物品 · 写清具体放置位置，失主拿到后可直接确认领取。';
    } catch(error) {label.textContent=error.message;}
  }
  for (const input of [form.elements.title,form.elements.itemKey,form.elements.estimatedValue,pointSelect]) {
    input.addEventListener('input',updatePickupPreview);
    input.addEventListener('change',updatePickupPreview);
  }

  async function openItemReport(kind,placeId,draft,callback) {
    if (!browserOnly) {
      try {
        if (await accountStatus()!=='approved') {
          openAccount('请登录并完成校园身份审核，再提交校园登记。');
          return;
        }
      } catch(error) {openAccount(error.message);return;}
    }
    showReport(kind,placeId,draft,callback);
  }

  function guessedLocation() {
    const existing = currentLocation()?.id;
    return locationResults(search.value)[0]?.id??existing??'';
  }

  $('show-services').addEventListener('click',()=>void openRepair(currentLocation()?.id??''));
  document.addEventListener('campus-panel',event=>{
    if (event.detail!=='services') hideLostPins();
    else if (mode.id==='lost-found'&&!lostVisible&&$('workspace').dataset.panel==='lost') enterLostMap();
  });
  for (const item of modes) {
    const button = addAction($('service-modes'),item.name,()=>chooseMode(item));
    switches.set(item.id,button);
  }
  setLocations();
  for (const entry of locations) lostPlace.add(new Option(entry.name,entry.id));
  repairSearch.addEventListener('input',()=>{
    const previous=locationSelect.value;
    setLocations(repairSearch.value.trim(),previous);
    if (previous!==locationSelect.value) {formPin=null;pinStatus.textContent='';}
  });
  if (browserOnly) $('service-scope').textContent=competitionDemo?'参赛示例数据。你填写的演示登记保存在此浏览器。':'离线版的登记保存在当前浏览器。';
  $('service-search').addEventListener('submit',event=>{event.preventDefault(); void runQuery();});
  for (const control of [lostColor,lostKind,lostPlace,lostDate,includeClosed]) control.addEventListener('change',()=>{
    pinnedLocation='';
    pinnedRecord='';
    void runQuery(true);
  });
  demo.addEventListener('change',()=>{
    manuallySelectedScope=true;
    setCampusDataScope(demo.checked?'demo':'live');
  });
  document.addEventListener('campus-data-scope',event=>{
    demo.checked=!interactiveReview&&event.detail==='demo';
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
  first.addEventListener('click',()=>{
    if (mode.id==='repair') void openRepair(guessedLocation());
    else void openItemReport('lost',guessedLocation());
  });
  found.addEventListener('click',()=>void openItemReport('found',guessedLocation()));
  findFound.addEventListener('click',()=>{
    lostKind.value='found';
    pinnedLocation=pinnedRecord='';
    if (!interactiveReview&&!browserOnly&&demo.checked) {
      void showSignedInRecords(true);
    } else void runQuery(true);
  });
  $('cancel-report').addEventListener('click',()=>{
    if (!saving) {sampling?.abort();form.hidden=true;formPin=null;first.hidden=false;}
  });
  locationSelect.addEventListener('change',()=>{
    formPin=null;
    pinStatus.textContent='';
    updatePickupPreview();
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
        if (byLocation.has(selected.id)) {
          repairSearch.value='';
          setLocations('',selected.id);
        }
        else if (reportKind!=='repair') locationSelect.value='';
        pinStatus.textContent='位置已确认。保存后会写入登记。';
        updatePickupPreview();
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
    if (reportKind==='found'&&!pickupSettings) {
      message.hidden=false;
      message.textContent='正在重新读取保管点。载入后请核对再提交。';
      void refreshPickupOptions();
      return;
    }
    saving=true;
    save.disabled=true;
    message.hidden=false;
    message.textContent='正在保存…';
    try {
      const input = reportInput({kind:reportKind,...Object.fromEntries(new FormData(form)),pin:formPin});
      attempt ??= crypto.randomUUID();
      const record = await storage.save({...input,id:attempt,itemKey:form.elements.itemKey.value,
        customName:form.elements.customName.value,custodyNote:form.elements.custodyNote.value,
        ...(reportKind==='found'&&{estimatedValue:form.elements.estimatedValue.value,pickupPointId:pointSelect.disabled?'':pointSelect.value})});
      if (!record?.id) throw new Error('保存结果暂时无法确认，请重试。');
      form.hidden=true;
      first.hidden=false;
      formPin=null;
      search.value='';
      if (record.kind!=='repair') {
        lostKind.value=record.kind;
        for (const field of [lostColor,lostPlace,lostDate]) field.value='';
        pinnedLocation=pinnedRecord='';
        setCampusDataScope('live');
      }
      await runQuery();
      status.textContent='已保存「'+record.title+'」 · 编号 '+ticketFor(record)+'。'+status.textContent;
      const complete = afterSave;
      afterSave=null;
      complete?.(record);
    } catch(error) { message.textContent=error.message; }
    finally { saving=false; save.disabled=false; }
  });
  async function showSignedInRecords(prompt=false) {
    if (!demo.checked||interactiveReview||browserOnly) return;
    const request=++scopeRequest;
    try {
      const approved=await accountStatus()==='approved';
      if (request!==scopeRequest||mode.id!=='lost-found'||panel.hidden) return;
      if (approved&&(prompt||!manuallySelectedScope)) setCampusDataScope('live');
      else if (prompt) openAccount('请登录并完成校园身份审核，即可查看可认领拾物和提交申请。');
    } catch(error) {if(prompt&&request===scopeRequest) status.textContent=error.message;}
  }
  chooseMode(mode);
  return {showReport(kind,placeId,draft,callback) {
    if (kind==='repair') return openRepair(placeId,draft,callback);
    return openItemReport(kind,placeId,draft,callback);
  },open:openServices,hideLostPins,openLost({query='',demo:sample,kind='all'}={}) {
    const parsed=lostMapQuery(query);
    lostColor.value=parsed.color;
    lostKind.value=['all','found','lost'].includes(kind)?kind:'all';
    if (sample!==undefined&&!interactiveReview) setCampusDataScope(sample?'demo':'live');
    demo.checked=!interactiveReview&&campusDataScope()==='demo';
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
    if (sample===undefined&&!manuallySelectedScope) void showSignedInRecords();
  }};
}
