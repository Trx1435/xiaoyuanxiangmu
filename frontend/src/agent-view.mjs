import { advanceTurn, blankState, nextAction, ticketFor } from './agent-core.mjs';
import { extractTurn, inferenceKind } from './agent-model.mjs';
import { campusRecords } from './campus-assistant.mjs';
import { byLocation, locationResults, normalize } from './campus-services.mjs';
import { inEmbeddedView, locateOnce } from './gps.mjs';
import { aerialMapLink, geographicLabel } from './places.mjs';
import { accessPoints } from './campus-roads.mjs';
import { navigationRequest } from './navigation-view.mjs';
import { showPanel } from './shell.mjs';
import { planIntent, planKinds, readPlanBrief, skillPrompts } from './planner-core.mjs';
import { makeCoachDraft } from './planner-view.mjs';
import { readCampusSchedule } from './schedule.mjs';
import { campusDay, classesOn } from './study-plan.mjs';
import { planningExampleActive } from './planning-example.mjs';

const $ = id=>document.getElementById(id);
const historyKey='kewen-campus-chats-v1'+(planningExampleActive()?'-example':'');

export function setupCampusChat({showLocation,showChatPlace,editPin,showGps,showReport,showManual,openRoute,openLost,openSchedule,openStudy,openFocus,planner}) {
  const panel=$('campus-chat'), log=$('chat-log'), input=$('chat-input'), status=$('chat-status');
  const send=$('chat-send'), gps=$('chat-gps'), reset=$('chat-reset');
  const threadList=$('chat-threads'), historyToggle=$('chat-history-toggle');
  let state=blankState(), selectedPlace='', sequence=0, replying=false;
  let nextMessage='';
  let coachBrief=null, activeSkill='', plannerStart='';
  let threads=[], current;
  try {
    const saved=JSON.parse(localStorage.getItem(historyKey));
    if (Array.isArray(saved?.threads)) {
      threads=saved.threads.filter(thread=>thread?.id&&Array.isArray(thread.entries));
      current=threads.find(thread=>thread.id===saved.active);
    }
  } catch {}

  function open(focus=true) {
    showPanel('chat');
    if (focus) input.focus({preventScroll:true});
  }

  function add(text,author='校园助手') {
    const entry=document.createElement('article');
    entry.className=author==='你'?'chat-entry chat-user':'chat-entry';
    const role=document.createElement('small');
    const body=document.createElement('p');
    role.textContent=author;
    body.textContent=text;
    entry.append(role,body);
    log.append(entry);
    log.scrollTop=log.scrollHeight;
    return entry;
  }

  function button(parent,label,handler) {
    const action=document.createElement('button');
    action.type='button';
    action.className='service-button chat-action';
    action.textContent=label;
    action.addEventListener('click',handler);
    parent.append(action);
    return action;
  }

  const chatActions={
    map:({id,label,pin,demo})=>showChatPlace(id,{label,pin,demo}),
    route:({id,origin})=>openRoute({origin,to:id}),
    lost:({query,demo,kind})=>openLost({query,demo,kind}),
    study:({goal})=>openStudy({goal}),
    schedule:({mode})=>openSchedule(mode),
    planEdit:({draft})=>planner.editDraft(draft),
    planSave:({draft})=>planner.saveDraft(draft),
    focus:()=>openFocus(),
  };
  function action(parent,label,data) {
    const node=button(parent,label,()=>chatActions[data.type]?.(data));
    node.dataset.chatAction=JSON.stringify(data);
    return node;
  }

  function setHistory(visible) {
    panel.toggleAttribute('data-history',visible);
    historyToggle.setAttribute('aria-expanded',String(visible));
  }

  function readPart(node) {
    if (node.tagName==='P'||node.tagName==='STRONG') return {tag:node.tagName,text:node.textContent};
    if (node.dataset.chatAction) return {data:JSON.parse(node.dataset.chatAction),text:node.textContent};
    if (node.classList.contains('chat-hit')) return {hit:[...node.children].map(readPart).filter(Boolean)};
    return null;
  }

  function writePart(parent,part) {
    if (part.data && Object.hasOwn(chatActions,part.data.type)) action(parent,part.text,part.data);
    else if (Array.isArray(part.hit)) {
      const hit=document.createElement('div');
      hit.className='chat-hit';
      parent.append(hit);
      for (const child of part.hit) writePart(hit,child);
    } else if (part.tag==='P'||part.tag==='STRONG') {
      const node=document.createElement(part.tag);
      node.textContent=part.text;
      parent.append(node);
    }
  }

  function persist() {
    if (!current) return;
    const entries=[...log.children].slice(-100).map(entry=>{
      const [role,body,...rest]=entry.children;
      return {author:role.textContent,text:body.textContent,parts:rest.map(readPart).filter(Boolean)};
    });
    const title=entries.find(entry=>entry.author==='你')?.text.slice(0,32)||current.title||'新对话';
    const titleChanged=current.title!==title;
    Object.assign(current,{entries,title,state,selectedPlace,coachBrief,activeSkill,plannerStart});
    try { localStorage.setItem(historyKey,JSON.stringify({active:current.id,threads})); } catch {}
    if (titleChanged) renderThreads();
  }

  function renderThreads() {
    threadList.replaceChildren();
    for (const thread of threads) {
      const tab=button(threadList,thread.title,()=>loadThread(thread));
      tab.title=thread.title;
      tab.setAttribute('aria-current',String(thread===current));
    }
  }

  function loadThread(thread) {
    persist();
    sequence++;
    replying=false;
    nextMessage='';
    current=thread;
    state={...blankState(),...thread.state};
    coachBrief=thread.coachBrief??null;
    activeSkill=thread.activeSkill??'';
    plannerStart=thread.plannerStart??'';
    paintSkill();
    selectedPlace=byLocation.has(thread.selectedPlace)?thread.selectedPlace:'';
    log.replaceChildren();
    for (const entry of thread.entries) {
      const card=add(entry.text,entry.author);
      for (const part of entry.parts??[]) writePart(card,part);
    }
    log.scrollTop=log.scrollHeight;
    input.value='';
    send.textContent='发送';
    $('chat-examples').hidden=Boolean(thread.entries.length);
    renderSelectedPlace();
    setHistory(false);
    notice('');
    renderThreads();
    persist();
  }

  function newThread() {
    const empty=threads.find(thread=>!thread.entries.length);
    if (empty&&empty!==current) {loadThread(empty);return;}
    if (empty) {setHistory(false);return;}
    const thread={id:crypto.randomUUID?.()??String(Date.now()),title:'新对话',entries:[]};
    threads.unshift(thread);
    loadThread(thread);
  }

  function openPlanner({text,start}) {
    newThread();
    plannerStart=start;
    coachBrief=null;
    activeSkill='weekly';
    paintSkill();
    open();
    input.value=text;
    notice('可继续补充时间和优先事项。生成草稿后，可以加入「我的计划」。');
    persist();
  }

  function notice(value) { status.textContent=value; }

  function chooseOnMap(card) {
    button(card,'地图选点',async()=>{
      const seq=sequence;
      try {
        const point=await editPin(null,{placeId:selectedPlace,requirePlace:true});
        if (seq!==sequence) return;
        open(false);
        if (point?.id) usePlace(point.id,true);
      } catch(error) {notice(error.message);}
    });
  }

  function addBrowserLink(card) {
    const url = new URL(location.href);
    if (url.protocol!=='https:'&&url.protocol!=='http:') return;
    url.search='';
    url.hash='';
    url.searchParams.set('chat','1');
    const link=document.createElement('a');
    link.className='service-button chat-action';
    link.href=url.href;
    link.target='_blank';
    link.rel='noopener noreferrer';
    link.textContent='在新标签页打开定位';
    card.append(link);
  }

  function selectPlace(id) {
    if (!byLocation.has(id)) return;
    selectedPlace=id;
    if (state.intent==='repair' || (state.intent==='lost'&&!state.locationId)) state.locationId=id;
    renderSelectedPlace();
    persist();
  }

  function renderSelectedPlace() {
    $('chat-place').hidden=!selectedPlace;
    if (selectedPlace) $('chat-place').textContent='地图选点 · '+byLocation.get(selectedPlace).name;
  }

  function usePlace(id,focusMap=false) {
    selectPlace(id);
    open(false);
    if (focusMap) showLocation(id);
    add('已选 '+byLocation.get(id).name+'。可以继续描述失物或故障。','地图选点');
  }

  function offerDraft(card,draft) {
    if (!draft) return;
    button(card,'核对'+{lost:'报失',found:'拾获',repair:'报修'}[draft.kind]+'草稿',()=>{
      if (draft.locationId&&!byLocation.get(draft.locationId)?.area) showLocation(draft.locationId);
      showReport(draft.kind,draft.locationId,draft,record=>{
        open(false);
        const saved=add('已保存「'+record.title+'」。站内单号 '+ticketFor(record)+'。','登记结果');
        if (record.locationId) action(saved,'地图定位',{type:'map',id:record.locationId});
        state=blankState();
      });
    });
  }

  function presentLocation(place) {
    const card=add(place.name+'。'+place.description,'查校园地点');
    if (place.geo) {
      const coordinates=document.createElement('p');
      coordinates.textContent=geographicLabel(place.geo);
      card.append(coordinates);
      const link=document.createElement('a');
      link.className='service-button chat-action';
      link.href=aerialMapLink(place.geo,place.name);
      link.target='_blank';
      link.rel='noopener noreferrer';
      link.textContent='在卫星图查看';
      card.append(link);
    }
    action(card,'地图定位',{type:'map',id:place.id});
    if (accessPoints.has(place.id)) action(card,'导航到这里',{type:'route',id:place.id,origin:selectedPlace});
  }

  async function answer(next,seq) {
    const step=nextAction(next);
    if (step.question) {add(step.question);return;}
    if (step.location) return presentLocation(byLocation.get(step.location));
    if (step.lookup) {
      const records=await campusRecords.list();
      if (seq!==sequence) return;
      const record=records.find(item=>ticketFor(item)===step.lookup);
      add(record?`${step.lookup} · ${record.title} · ${record.closedAt?'已结束':'已登记'}`:'最近登记中未找到这个单号。','查登记状态');
      return;
    }
    if (step.search) {
      const {matches,scope}=await campusRecords.matchLost(next);
      if (seq!==sequence) return;
      const demo=scope==='demo';
      const card=add(demo?`共享演示 · 有 ${matches.length} 条拾获示例。`:
        matches.length?`正式登记找到 ${matches.length} 条拾获候选。请核对物品特征。`:'正式登记暂无匹配的拾获记录。','查询拾获记录');
      for (const {item,reasons} of matches) {
        const where=byLocation.get(item.locationId);
        const hit=document.createElement('div');
        hit.className='chat-hit';
        const title=document.createElement('strong');
        title.textContent=item.title;
        const detail=document.createElement('p');
        detail.textContent=[where?.name,demo?'示例':item.date,reasons.join('、'),item.details].filter(Boolean).join(' · ');
        hit.append(title,detail);
        card.append(hit);
        if (where||item.pin) {
          action(hit,'在地图上查看',{type:'map',id:where?.id||'',label:item.title,pin:item.pin,demo});
        }
      }
      if (step.clarify) {
        const clarification=document.createElement('p');
        clarification.textContent=step.clarify;
        card.append(clarification);
      }
      action(card,'在失物地图查看',{type:'lost',query:[next.color,next.item].filter(Boolean).join(' '),demo,kind:'found'});
      offerDraft(card,step.draft);
      if (step.draft?.locationId) action(card,'查看遗失地点',{type:'map',id:step.draft.locationId});
      return;
    }
    const draft=step.draft;
    const card=add([draft.title,byLocation.get(draft.locationId)?.name,draft.details].filter(Boolean).join(' · '),step.tool);
    offerDraft(card,draft);
    if (draft.locationId) action(card,'地图定位',{type:'map',id:draft.locationId});
  }

  async function handleCoach(text,type) {
    if (type==='analyse') {
      const schedule=readCampusSchedule();
      const subjects=[...new Set(schedule.courses.map(course=>course.name))];
      const today=campusDay();
      const active=classesOn(schedule,today);
      const periods=active.reduce((total,course)=>total+course.last-course.first+1,0);
      const card=add(subjects.length?`课表有 ${subjects.length} 门课程，今天 ${periods} 节。${active.length?' '+active.map(course=>course.start+' '+course.name).join('、')+'。':''}`:
        '上传 Excel 或 CSV 课表后，我可以找出课程之间的空档，再安排预习和复盘。','课表分析');
      action(card,subjects.length?'查看今天的课表':'导入课表',{type:'schedule',mode:subjects.length?'today':'all'});
      return;
    }
    coachBrief=readPlanBrief(text,type,coachBrief?.kind===type?coachBrief:plannerStart?{start:plannerStart}:{});
    if (!coachBrief.end||!coachBrief.duration) {
      add(!coachBrief.end&&!coachBrief.duration?'你准备学多久，每天能安排多少时间？可以说「六周，工作日每天 40 分钟」。':
        !coachBrief.end?'计划要持续多久，或者哪天截止？':'每天能安排多少分钟？','制定'+planKinds[type]);
      persist();
      return;
    }
    const seq=sequence;
    notice('正在整理阶段和空闲时段…');
    try {
      const draft=await makeCoachDraft(coachBrief);
      if (seq!==sequence) return;
      const card=add(draft.plan.title+' · '+draft.source,'学习计划草稿');
      const details=document.createElement('p');
      details.textContent=draft.plan.start+' 至 '+draft.plan.end+' · '+draft.plan.stages.join(' → ')+' · '+draft.plan.tasks.length+' 项任务';
      const summary=document.createElement('p');
      summary.textContent=draft.plan.summary;
      card.append(details,summary);
      for (const item of draft.plan.tasks.slice(0,2)) {
        const row=document.createElement('p');
        row.textContent=item.date+' '+item.time+' · '+item.title;
        card.append(row);
      }
      if (draft.plan.unavailable.length) {
        const skipped=document.createElement('p');
        skipped.textContent='暂未排入 '+draft.plan.unavailable.length+' 项，原因见预览。';
        card.append(skipped);
      }
      action(card,'预览和修改日期',{type:'planEdit',draft});
      if (draft.plan.tasks.length) action(card,'加入我的计划',{type:'planSave',draft});
      plannerStart='';
      notice('');
      log.scrollTop=log.scrollHeight;
    } catch(error) {
      if (seq===sequence) notice(error.message);
    } finally {if (seq===sequence) persist();}
  }

  async function respond(text,seq) {
    open(false);
    $('chat-examples').hidden=true;
    add(text,'你');
    const query=normalize(text);
    const followup=/(?:分钟|小时|\d月|\d日|[一二两三四五六七八九十\d](?:周|天)|工作日|周末|^(?:把|改|换|延长|缩短|再|只|先|每天)|^这(?:个|份)计划)/.test(text)&&
      !/丢了|捡到|失物|报修|怎么走|导航|课表在哪/.test(text);
    const planType=planIntent(text)||(followup&&coachBrief?.kind)||(plannerStart?'weekly':'');
    if (planType) {
      await handleCoach(text,planType);
      return;
    }
    if (/番茄钟|专注计时/.test(query)) {
      action(add('计时器已打开。可以开始一轮 25 分钟的专注。','番茄钟'),'打开番茄钟',{type:'focus'});
      openFocus();
      return;
    }
    if (/课表|(?:今[天日]|下一节|下节).*(?:课|教室)|上什么课/.test(query)&&!/报修|失物/.test(query)) {
      openSchedule(/下一节|下节/.test(query)?'next':/今[天日]/.test(query)?'today':undefined);
      return;
    }
    if (/^(?:(?:请问|请|帮我|能不能|我要|我想|可以|能否))*?(?:我在哪(?:儿|里|个位置)?|我的位置在哪(?:儿|里)?|我在哪里|我现在在哪(?:儿|里|个位置)?|我在什么位置|定位(?:一下)?(?:我|我的位置|当前位置|位置)?|使用我的位置|获取我的位置)(?:吗|呀)?$/.test(query)) {
      const card=add('点「使用我的位置」授权设备定位，也可以直接选择你所在的地点。','校园定位');
      button(card,'使用我的位置',()=>gps.click());
      chooseOnMap(card);
      if (inEmbeddedView()) addBrowserLink(card);
      return;
    }
    if (/失物地图|拾获地图/.test(query)||(/失物|拾获/.test(query)&&/看|筛选|显示/.test(query)&&!/丢了|遗失|登记/.test(query))) {
      openLost({query:text});
      return;
    }
    const trip=navigationRequest(text);
    if (trip?.destination) {
      const origin=trip.origin??selectedPlace;
      const card=add('目的地 · '+byLocation.get(trip.destination).name,'步行导航');
      action(card,'查看步行路线',{type:'route',id:trip.destination,origin});
      return;
    }
    if (!/丢|遗失|失物|报修|故障|损坏|捡|拾获|登记|不亮|坏了/.test(query)
        && /^(?:请|帮我)*(?:定位|查找|搜索|找一下)|在哪(?:里|儿)?$|怎么走$|(?:地理位置|坐标)$/.test(query)) {
      const campusPlace=locationResults(text).find(place=>[place.name,...place.aliases]
        .some(name=>normalize(name).length>1&&query.includes(normalize(name))));
      if (campusPlace) {
        presentLocation(campusPlace);
        return;
      }
    }
    try {
      let parsed=null, apiFailed=false;
      const direct=advanceTurn(state,text,null,{placeId:selectedPlace});
      const isDirect=nextAction(direct).search&&(direct.item!==state.item||/色(?:的)?(?:东西|物品)?[吗吧。！!？?]*$/.test(text));
      if (!isDirect&&await inferenceKind()==='api'&&seq===sequence) {
        notice('正在理解这句话…');
        try {
          const {intent,item,color,locationId}=state;
          parsed=await extractTurn(text,{intent,item,color,place:byLocation.get(locationId)?.name});
        }
        catch {apiFailed=true;}
      }
      if (seq!==sequence) return;
      state=parsed?advanceTurn(state,text,parsed,{placeId:selectedPlace}):direct;
      await answer(state,seq);
      if (seq===sequence) notice(apiFailed?'模型 API 暂不可用 · 已使用基础对话':
        parsed?'模型 API 已处理':isDirect?'已查询校园失物数据库':'基础校园对话');
    } catch(error) {
      if (seq!==sequence) return;
      notice('对话未处理');
      button(add(error.message||'模型或登记服务暂时不可用。','系统'),'打开手动查询与登记',showManual);
    }
  }

  async function submit(text) {
    if (!text) return;
    if (replying) {
      if (nextMessage) {notice('已有一条消息在等待发送，请先等上一条回复。');return;}
      nextMessage=text;
      input.value='';
      notice('这条消息已排队，上一条结束后会自动发送。');
      return;
    }
    input.value='';
    replying=true;
    const seq=++sequence;
    send.textContent='发送追问';
    try {await respond(text,seq);}
    catch(error) {
      if (seq===sequence) {add(error.message||'暂时无法处理，可以再试一次。','系统');notice('');}
    } finally {
      if (seq===sequence) {
        replying=false;
        send.textContent='发送';
        const queued=nextMessage;
        nextMessage='';
        if (queued) {
          const unsent=input.value;
          void submit(queued);
          input.value=unsent;
        }
        input.focus({preventScroll:true});
      }
    }
  }

  $('show-chat').addEventListener('click',()=>open());
  $('chat-manual').addEventListener('click',showManual);
  $('chat-form').addEventListener('submit',event=>{event.preventDefault();void submit(input.value.trim());});
  for (const example of $('chat-examples').querySelectorAll('button')) {
    example.addEventListener('click',()=>{input.value=example.dataset.example;input.focus();});
  }
  const skills=[...$('chat-study-skills').querySelectorAll('button')];
  function paintSkill() {
    for (const shortcut of skills) shortcut.setAttribute('aria-pressed',String(shortcut.dataset.skill===activeSkill));
  }
  for (const shortcut of skills) {
    shortcut.addEventListener('click',()=>{
      if (activeSkill!==shortcut.dataset.skill) {
        sequence++;
        replying=false;
        nextMessage='';
        coachBrief=null;
        state=blankState();
        send.textContent='发送';
        activeSkill=shortcut.dataset.skill;
        notice('');
        paintSkill();
        persist();
      }
      input.value=skillPrompts[activeSkill];
      input.focus();
    });
  }
  historyToggle.addEventListener('click',()=>setHistory(!panel.hasAttribute('data-history')));
  reset.addEventListener('click',()=>{newThread();showGps(null);input.focus({preventScroll:true});});
  const savedThread=current;
  current=null;
  if (savedThread) loadThread(savedThread);
  else newThread();
  new MutationObserver(persist).observe(log,{childList:true,subtree:true,characterData:true});
  gps.addEventListener('click',async()=>{
    gps.disabled=true;
    const seq=sequence;
    notice('正在获取当前位置…');
    try {
      const fix=await locateOnce();
      if (seq!==sequence) return;
      if (fix?.tooCoarse) {
        showGps(null);
        notice('设备只返回了约 '+Math.round(fix.radius)+' 米精度的位置，无法确定校内楼栋。');
        chooseOnMap(add('请选择你附近的楼栋、道路或场地。','当前位置'));
        return;
      }
      if (!fix?.inside) {
        showGps(null);
        notice('当前位置可能在校外，请在地图手选地点。');
        chooseOnMap(add('如果你已经在校内，可直接选择所在地点。','当前位置'));
        return;
      }
      showGps(fix);
      notice('设备精度约 '+Math.round(fix.radius)+' 米。'+(fix.limited?'请用地图确认楼栋。':''));
      const card=add(fix.candidates.length?'请选择附近的地点，再继续描述。':'已显示蓝点。请在地图选择实际地点。','当前位置');
      for (const {id} of fix.candidates) button(card,byLocation.get(id).name,()=>{
        usePlace(id,true);
        notice('已选择 '+byLocation.get(id).name);
      });
      chooseOnMap(card);
    } catch(error) {
      if (seq===sequence) {
        showGps(null);
        notice(error.message);
        const card=add(error.message,'校园定位');
        if (inEmbeddedView()) addBrowserLink(card);
        chooseOnMap(card);
      }
    } finally {gps.disabled=false;}
  });
  void inferenceKind().then(result=>{
    $('chat-model').textContent=result==='api'?'模型 API 已配置':'基础校园对话';
  });
  return {open,usePlace,openPlanner};
}
