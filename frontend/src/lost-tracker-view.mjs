import { byLocation } from './campus-services.mjs';
import { extractTurn, inferenceKind } from './agent-model.mjs';
import { todayAtCampus } from './agent-core.mjs';
import { finishes, itemName, parseTrackerText, storyIntake, storyText, trackerColors } from './lost-tracker-features.mjs';
import { showPanel } from './shell.mjs';
import { campusDataScope, setCampusDataScope } from './campus-data-scope.mjs';
import { setupItemFields } from './campus-item-fields.mjs';

const $=id=>document.getElementById(id);
const name=id=>byLocation.get(id)?.name??'地点待确认';
const points=['mingzhi','c2','c1','dorm-g2','jiangxin','clinic','gate','fenghua','field'];
const trackApi='/api/tracker/cases';
const pollMs=2200;

async function request(url,body) {
  const response=await fetch(url,{
    ...(body&&{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),
    signal:AbortSignal.timeout(10000),cache:'no-store',
  });
  const result=await response.json().catch(()=>null);
  if (!response.ok||!result) throw new Error(result?.error??'寻物数据库暂时无法连接。');
  return result;
}

export function setupLostTracker({showLocation,showChatPlace,openRoute,closeRoute,showTrackerPoints,openAccount,claimRecord,pickupAction,showReport}) {
  const panel=$('lost-tracker'), caseForm=$('tracker-case-form'), intakeForm=$('tracker-intake'), redeemForm=$('tracker-redeem');
  const notice=$('tracker-notice'), list=$('tracker-matches'), summary=$('tracker-summary');
  const drafts=new Map(), codeCache=new Map();
  let data=null, id='', station=false, timer, generation=0, readPending=false, caseAttempt, intakeAttempt;
  let registryRequest=0, registryTimer;
  const fieldsSync=new Map([[caseForm,setupItemFields(caseForm)],[intakeForm,setupItemFields(intakeForm)]]);

  function announce(text,isError=false) {
    notice.textContent=text;
    notice.toggleAttribute('data-error',isError);
  }

  function controls(form) {
    form.elements.color.add(new Option('未注明',''));
    for (const value of trackerColors) form.elements.color.add(new Option(value+'色',value));
    for (const [value,label] of Object.entries(finishes)) form.elements.finish.add(new Option(label,value));
    form.elements.finish.value='unknown';
    form.elements.date.max=todayAtCampus();
  }
  controls(caseForm);
  controls(intakeForm);
  for (const key of ['firstPlace','lastPlace']) {
    caseForm.elements[key].add(new Option('地点待确认',''));
    for (const placeId of points) caseForm.elements[key].add(new Option(name(placeId),placeId));
    for (const place of byLocation.values()) {
      if (!points.includes(place.id)) caseForm.elements[key].add(new Option(place.name,place.id));
    }
  }
  for (const placeId of points) intakeForm.elements.foundAt.add(new Option(name(placeId),placeId));
  intakeForm.elements.custodyAt.add(new Option('图书馆服务台（演示）','mingzhi'));
  intakeForm.elements.custodyAt.add(new Option('北侧服务点（演示）','clinic'));

  function fill(form,values) {
    if (values.itemKey?.startsWith('custom:')) values={...values,itemKey:'custom',customName:itemName(values.itemKey)};
    for (const [key,value] of Object.entries(values)) {
      if (form.elements[key]) form.elements[key].value=value;
    }
    fieldsSync.get(form)?.();
  }

  function capture(form) {
    return Object.fromEntries(new FormData(form));
  }

  function add(parent,tag,value,style) {
    const node=document.createElement(tag);
    if (style) node.className=style;
    if (value!==undefined) node.textContent=value;
    parent.append(node);
    return node;
  }

  function button(parent,label,handler,style='service-button') {
    const action=add(parent,'button',label,style);
    action.type='button';
    action.addEventListener('click',handler);
    return action;
  }

  function codeFor(intake) {
    const key='tracker-code:'+id+':'+intake;
    return {get(){
      try {return JSON.parse(sessionStorage.getItem(key)??'null')??codeCache.get(key);}
      catch {return codeCache.get(key);}
    },set(value){
      codeCache.set(key,value);
      try {sessionStorage.setItem(key,JSON.stringify(value));} catch {}
    }};
  }

  function address(caseId,asStation=false) {
    const url=new URL(location.href);
    url.search='';
    url.hash='';
    url.searchParams.set('tracker','1');
    if (caseId) url.searchParams.set(asStation?'station':'case',caseId);
    return url;
  }

  function updateMode() {
    caseForm.hidden=!!data;
    $('tracker-work').hidden=!data;
    $('tracker-owner').hidden=!data||station;
    $('tracker-station').hidden=!data||!station;
    $('tracker-subtitle').textContent=station?'演示拾物台 · 同一任务的入库与验码':'演示数据库 · 报失、拾获入库和候选自动更新';
    if (data) $('tracker-station-link').href=address(data.track.id,true).href;
  }

  function navigate(from,to) {
    openRoute({from:from&&from!==to?from:undefined,to,plan:true});
  }

  function matchCard(match) {
    const card=add(list,'li',undefined,'tracker-match');
    card.dataset.result=match.result;
    const header=add(card,'header');
    add(header,'strong',match.title);
    add(header,'small',match.handedOverAt?'已交付':match.result==='excluded'?'已排除':
      match.verifiedAt?'已核验':'待核验候选');
    for (const conflict of match.conflicts) add(card,'p',conflict);
    if (match.result==='excluded') return;
    add(card,'p',match.reasons.join('、'));
    add(card,'p','发现点 '+name(match.foundAt)+' · 保管点 '+name(match.custodyAt));
    const actions=add(card,'div',undefined,'tracker-actions');
    button(actions,'看发现点',()=>showLocation(match.foundAt));
    button(actions,'看保管点',()=>showLocation(match.custodyAt));
    button(actions,match.verifiedAt?'规划领取路线':'查看到保管点路线',()=>navigate(data.track.lastPlace,match.custodyAt));
    if (match.handedOverAt||data.track.closedAt) return;
    const code=codeFor(match.id).get();
    if (code?.verifiedAt===match.verifiedAt&&match.claimExpires>new Date().toISOString()) {
      add(card,'p','领取码 '+code.value,'tracker-code');
      return;
    }
    const form=add(card,'form',undefined,'tracker-verify');
    const input=add(form,'input');
    input.type='text';input.maxLength=32;input.required=true;
    input.placeholder='输入非公开归属细节';
    input.setAttribute('aria-label','归属细节');
    input.value=drafts.get(match.id)??'';
    input.addEventListener('input',()=>drafts.set(match.id,input.value));
    const send=add(form,'button',match.verifiedAt?'重新核验取码':'演示归属核验','service-primary');
    send.type='submit';
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      const caseId=id;
      send.disabled=true;
      try {
        const next=await request(trackApi+'/'+caseId+'/verify',{intakeId:match.id,proof:input.value});
        if (caseId!==id) return;
        codeFor(match.id).set({value:next.code,verifiedAt:next.matches.find(row=>row.id===match.id)?.verifiedAt});
        drafts.delete(match.id);
        announce('归属细节通过。请向值班台出示一次性领取码。');
        accept(next,true);
      } catch(error) {
        if (caseId===id) {announce(error.message,true);void refresh();}
      } finally {send.disabled=false;}
    });
  }

  function render() {
    updateMode();
    if (!data) {showTrackerPoints([]);return;}
    const {track,matches,events}=data;
    const candidates=matches.filter(row=>row.result==='candidate');
    const best=candidates[0];
    const labels=best?[{id:best.foundAt,role:'发现点'},{id:best.custodyAt,role:'保管点'}]:
      [{id:track.firstPlace,role:'最后确认'},{id:track.lastPlace,role:'建议排查'}];
    if (!panel.hidden) showTrackerPoints(labels);
    const verified=candidates.some(row=>row.verifiedAt);
    const status=track.closedAt?'已找回':verified?'已核验 · 待领取':candidates.length?
      '新线索 · '+candidates.length+' 条候选':'等待新线索';
    summary.replaceChildren();
    summary.dataset.state=candidates.length?'candidate':'waiting';
    add(summary,'strong',status);
    add(summary,'span',itemName(track.itemKey)+(track.color?' · '+track.color+'色':'')+
      (track.finish==='unknown'?'':' · '+finishes[track.finish])+' · '+track.date);
    add(summary,'span',track.query);
    add(summary,'span','已比对 '+matches.length+' 条入库记录 · '+(matches.length-candidates.length)+' 条有冲突');
    const route=$('tracker-route-history');
    route.replaceChildren();
    if (track.firstPlace) button(route,'先查 '+name(track.firstPlace),()=>showLocation(track.firstPlace));
    if (track.lastPlace&&track.lastPlace!==track.firstPlace) {
      button(route,'再查 '+name(track.lastPlace),()=>showLocation(track.lastPlace));
      if (track.firstPlace) button(route,'查看回忆路线',()=>navigate(track.firstPlace,track.lastPlace));
    }
    list.replaceChildren();
    for (const match of matches) matchCard(match);
    const current=redeemForm.elements.intakeId.value;
    redeemForm.elements.intakeId.replaceChildren();
    const ready=candidates.filter(item=>item.verifiedAt&&!item.handedOverAt);
    for (const row of ready) redeemForm.elements.intakeId.add(new Option(row.title,row.id));
    if (ready.some(item=>item.id===current)) redeemForm.elements.intakeId.value=current;
    redeemForm.hidden=!!track.closedAt||!ready.length;
    intakeForm.hidden=!!track.closedAt;
    const history=$('tracker-events');
    history.replaceChildren();
    for (const entry of events) {
      const line=add(history,'li',entry.message);
      const formatted=new Date(entry.createdAt).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
      const time=add(line,'time',formatted);time.dateTime=entry.createdAt;
    }
  }

  function accept(next,force=false) {
    if (!force&&data&&next.revision===data.revision) return;
    if (data&&next.track.id===data.track.id&&next.revision<data.revision) return;
    data=next;
    render();
  }

  function schedule() {
    clearTimeout(timer);
    if (id&&!panel.hidden&&!document.hidden) timer=setTimeout(refresh,pollMs);
  }

  async function refresh() {
    if (!id||readPending||panel.hidden) {schedule();return;}
    const caseId=id;
    readPending=true;
    try {
      const next=await request(trackApi+'/'+caseId);
      if (caseId===id) {
        const oldCount=data?.matches.filter(item=>item.result==='candidate').length??0;
        if (!station&&data&&oldCount<next.matches.filter(item=>item.result==='candidate').length) {
          announce('收到新线索。任务已自动更新。');
        }
        accept(next);
      }
    } catch(error) {
      if (caseId===id) announce(error.message,true);
    } finally {readPending=false;schedule();}
  }

  async function open({caseId='',asStation=false,fresh=false}={}) {
    clearTimeout(registryTimer);
    registryRequest++;
    $('tracker-registry').hidden=true;
    $('tracker-exercise').hidden=false;
    if (caseId||fresh) {
      id=caseId;
      data=null;
      station=asStation;
      intakeForm.reset();
      redeemForm.reset();
      intakeAttempt=null;
    }
    const turn=++generation;
    closeRoute();
    showPanel('tracker');
    if (!data) render();
    else updateMode();
    if (location.protocol==='file:') {
      caseForm.hidden=true;
      announce('双端追踪需要连到站内数据库，请从在线校园打开。');
      return;
    }
    if (fresh) {
      fill(caseForm,{query:storyText,...parseTrackerText(storyText)});
      announce('核对后保存，可开启一轮新的演示任务。');
      return;
    }
    try {
      if (!id) {
        const recent=await request(trackApi);
        if (turn!==generation) return;
        id=recent.cases[0]?.id??'';
        if (!id) {
          fill(caseForm,{query:storyText,...parseTrackerText(storyText)});
          announce('核对示例线索后保存，开始一次双端演示。');
          return;
        }
      }
      const next=await request(trackApi+'/'+id);
      if (turn!==generation) return;
      accept(next,true);
      announce('');
    } catch(error) {
      if (turn===generation) announce(error.message,true);
    } finally {schedule();}
  }

  $('tracker-example').addEventListener('click',()=>fill(caseForm,{query:storyText,...parseTrackerText(storyText)}));
  $('tracker-extract').addEventListener('click',async()=>{
    const value=caseForm.elements.query.value.trim();
    if (!value) {announce('请先输入报失描述。');return;}
    const action=$('tracker-extract');
    action.disabled=true;
    try {
      const enabled=await inferenceKind()==='api';
      let inferred=null;
      if (enabled) {
        try {inferred=await extractTurn(value);} catch {}
      }
      if (caseForm.elements.query.value.trim()!==value) return;
      const details=parseTrackerText(value,inferred);
      fill(caseForm,details);
      announce(details.itemKey==='earbud-case'&&details.finish==='unknown'?'耳机盒是磨砂还是亮面？补充表面质感有助于区分同色物品。':
        inferred?'已提取线索，请核对类别、颜色、地点和日期。':'已从描述提取常见特征，请核对后保存。');
    } finally {action.disabled=false;}
  });
  caseForm.addEventListener('submit',async event=>{
    event.preventDefault();
    const submit=caseForm.querySelector('[type=submit]');
    if (submit.disabled) return;
    const turn=generation;
    submit.disabled=true;
    caseAttempt??=crypto.randomUUID();
    try {
      const next=await request(trackApi,{...capture(caseForm),id:caseAttempt});
      if (turn!==generation) return;
      id=next.track.id;station=false;
      caseAttempt=null;
      history.replaceState(null,'',address(id));
      accept(next,true);
      announce('追踪已开启。另一个窗口可以登记新拾物。');
      schedule();
    } catch(error) {if (turn===generation) announce(error.message,true);}
    finally {submit.disabled=false;}
  });
  $('tracker-new').addEventListener('click',()=>{
    caseAttempt=null;intakeAttempt=null;drafts.clear();
    history.replaceState(null,'',address(''));
    void open({fresh:true});
  });
  $('tracker-station-switch').addEventListener('click',()=>{
    station=true;updateMode();
    if (!intakeForm.elements.title.value) $('tracker-fill-intake').click();
  });
  $('tracker-owner-switch').addEventListener('click',()=>{station=false;render();announce('');});
  $('tracker-fill-intake').addEventListener('click',()=>{
    if (!data) return;
    const {track}=data;
    const color=track.color||'黑', finish=track.finish==='unknown'?'matte':track.finish;
    const title=track.itemKey==='earbud-case'&&color==='黑'&&finish==='matte'?
      storyIntake.title:color+'色'+finishes[finish]+itemName(track.itemKey);
    fill(intakeForm,{...storyIntake,title,itemKey:track.itemKey,color,finish,
      foundAt:points.includes(track.lastPlace)?track.lastPlace:'c2',date:todayAtCampus()});
  });
  intakeForm.addEventListener('submit',async event=>{
    event.preventDefault();
    const submit=intakeForm.querySelector('[type=submit]'), caseId=id;
    if (submit.disabled||!caseId) return;
    submit.disabled=true;
    intakeAttempt??=crypto.randomUUID();
    try {
      const next=await request(trackApi+'/'+caseId+'/intake',{...capture(intakeForm),id:intakeAttempt});
      if (caseId!==id) return;
      intakeAttempt=null;
      intakeForm.reset();
      accept(next,true);
      announce('拾物已入库。失主页会自动读取最新比对结果。');
    } catch(error) {if (caseId===id) announce(error.message,true);}
    finally {submit.disabled=false;}
  });
  redeemForm.addEventListener('submit',async event=>{
    event.preventDefault();
    const submit=redeemForm.querySelector('[type=submit]'), caseId=id;
    if (submit.disabled||!caseId) return;
    submit.disabled=true;
    try {
      const next=await request(trackApi+'/'+caseId+'/redeem',capture(redeemForm));
      if (caseId!==id) return;
      redeemForm.reset();
      accept(next,true);
      announce('验码交付成功，任务已找回。');
    } catch(error) {if (caseId===id) announce(error.message,true);}
    finally {submit.disabled=false;}
  });
  async function renderRegistry() {
    clearTimeout(registryTimer);
    const current=++registryRequest;
    const realm=campusDataScope();
    const hint=$('tracker-registry-status'), ledger=$('tracker-registry-list');
    $('tracker-live').setAttribute('aria-pressed',String(realm==='live'));
    $('tracker-demo').setAttribute('aria-pressed',String(realm==='demo'));
    try {
      const info=await request('/api/tracker/registry'+(realm==='demo'?'?demo=1':''));
      if (current!==registryRequest||panel.hidden||$('tracker-registry').hidden) return;
      hint.textContent=(realm==='demo'?'演示登记':'我的正式登记')+' · '+info.cases.length+' 条 · 与失物查找共用登记编号。';
      ledger.replaceChildren();
      for (const {record,matches} of info.cases) {
        const card=add(ledger,'article',undefined,'tracker-match');
        card.dataset.recordId=record.id;
        add(card,'h3',record.title+' · '+(record.closedAt?'已结束':matches.length?matches.length+' 条候选':'等待线索'));
        add(card,'p',itemName(record.itemKey)+' · '+name(record.locationId)+' · '+record.date);
        if (record.locationId||record.pin) button(card,'看遗失地点',()=>showChatPlace(record.locationId,{label:record.title,pin:record.pin,demo:realm==='demo'}));
        for (const match of matches) {
          const row=add(card,'div',undefined,'account-row');
          row.dataset.recordId=match.id;
          add(row,'strong',match.title);
          add(row,'p',[name(match.locationId),...match.reasons].join(' · '));
          if (match.locationId||match.pin) button(row,'看拾获地点',()=>showChatPlace(match.locationId,{label:match.title,pin:match.pin,demo:realm==='demo'}));
          if (match.canClaim&&realm==='live') button(row,'申请认领',()=>claimRecord(match));
          if (match.canCollect&&realm==='live') button(row,'我要领取',()=>pickupAction(match,'pickup'));
        }
      }
    } catch(error) {
      if (current!==registryRequest) return;
      ledger.replaceChildren();
      hint.textContent=error.message;
      if (realm==='live') button(ledger,'登录与身份审核',()=>openAccount());
    }
    if (current===registryRequest&&!panel.hidden&&!$('tracker-registry').hidden) registryTimer=setTimeout(renderRegistry,15000);
  }

  function openRegistry() {
    showPanel('tracker');
    $('tracker-registry').hidden=false;
    $('tracker-exercise').hidden=true;
    $('tracker-subtitle').textContent='正式登记与共享演示';
    $('tracker-new').textContent='认领流程演练';
    announce('');
    clearTimeout(timer);
    void renderRegistry();
  }
  $('tracker-live').addEventListener('click',()=>setCampusDataScope('live'));
  $('tracker-demo').addEventListener('click',()=>setCampusDataScope('demo'));
  $('tracker-register').addEventListener('click',()=>showReport('lost'));
  $('tracker-back-registry').addEventListener('click',openRegistry);
  $('show-tracker').addEventListener('click',openRegistry);
  document.addEventListener('campus-data-scope',()=>{
    if (!panel.hidden&&!$('tracker-registry').hidden) void renderRegistry();
  });
  document.addEventListener('campus-panel',event=>{
    if (event.detail!=='tracker') {clearTimeout(timer);clearTimeout(registryTimer);registryRequest++;showTrackerPoints([]);}
  });
  document.addEventListener('visibilitychange',()=>{if (document.hidden) clearTimeout(timer);else void refresh();});
  addEventListener('pagehide',()=>{clearTimeout(timer);clearTimeout(registryTimer);});
  return (options={})=>options.caseId||options.asStation||options.fresh?open(options):openRegistry();
}
