import { readCampusSchedule } from './schedule.mjs';
import { basicStudyPlan, campusDay, studyAvailability } from './study-plan.mjs';
import { showPanel } from './shell.mjs';
import { setupPlanner } from './planner-view.mjs';
import { newLocalId } from './planner-core.mjs';
import { planningExampleActive } from './planning-example.mjs';

const $=id=>document.getElementById(id);
const exampleSuffix=planningExampleActive()?'-example':'';
const planKey='kewen-study-plans-v1'+exampleSuffix, timerKey='kewen-focus-timer-v1'+exampleSuffix;
const timerLength={work:25*60*1000,rest:5*60*1000};
const example={start:'',courses:[
  {name:'数据分析',day:1,first:3,last:4,start:'10:00'},
  {name:'软件工程',day:2,first:5,last:6,start:'13:40'},
  {name:'数据分析',day:3,first:1,last:2,start:'08:00'},
  {name:'英语口语',day:4,first:11,last:12,start:'19:00'},
  {name:'计算机网络',day:5,first:3,last:4,start:'10:00'},
]};

function readStorage(key,fallback) {
  try { return JSON.parse(localStorage.getItem(key))??fallback; }
  catch { return fallback; }
}

function saveStorage(key,value) {
  try { localStorage.setItem(key,JSON.stringify(value)); }
  catch {}
}

function makeButton(label,onClick) {
  const button=document.createElement('button');
  button.type='button';
  button.textContent=label;
  button.className='service-button';
  button.addEventListener('click',onClick);
  return button;
}

function setupFocus({recordFocus,openStudy}) {
  const output=$('focus-clock'), status=$('focus-status'), toggle=$('focus-toggle');
  const workInput=$('focus-work-length'), restInput=$('focus-rest-length');
  let timer;
  let tick;

  function initial(mode='work',context={}) {
    const {task='',taskId='',work=timerLength.work,rest=timerLength.rest}=context;
    return {mode,task,taskId,work,rest,left:mode==='work'?work:rest,until:0,finished:false,sessionId:newLocalId()};
  }
  function restored() {
    const stored=readStorage(timerKey,null);
    if (!stored||!Object.hasOwn(timerLength,stored.mode)||!Number.isFinite(stored.left)||!Number.isFinite(stored.until)) return initial();
    return {...initial(stored.mode,stored),...stored};
  }
  timer=restored();
  function settings() {workInput.value=timer.work/60000;restInput.value=timer.rest/60000;}
  settings();

  function render() {
    clearTimeout(tick);
    const left=Math.max(0,timer.until?timer.until-Date.now():timer.left);
    if (timer.until&&!left) {
      if (timer.mode==='work') recordFocus({id:timer.sessionId,taskId:timer.taskId,minutes:timer.work/60000,endedAt:new Date(timer.until).toISOString()});
      Object.assign(timer,{until:0,left:0,finished:true});
      saveStorage(timerKey,timer);
    }
    const seconds=Math.ceil(left/1000);
    output.textContent=[Math.floor(seconds/60),seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
    const label=timer.mode==='work'?'专注':'休息';
    toggle.textContent=timer.until?'暂停':timer.finished?(timer.mode==='work'?'开始休息':'开始下一轮专注'):
      left<timer[timer.mode]?'继续'+label:'开始'+label;
    const message=timer.finished?(timer.mode==='work'?'本轮专注已完成。':'休息结束。'):
      timer.until?'正在'+label:left<timer[timer.mode]?'已暂停':'';
    if (status.textContent!==message) status.textContent=message;
    $('focus-task').textContent=timer.task?'当前任务 · '+timer.task:`专注 ${timer.work/60000} 分钟，休息 ${timer.rest/60000} 分钟。`;
    $('focus-work').setAttribute('aria-pressed',String(timer.mode==='work'));
    $('focus-rest').setAttribute('aria-pressed',String(timer.mode==='rest'));
    if (timer.until) tick=setTimeout(render,left%1000||1000);
  }

  function save() {saveStorage(timerKey,timer);render();}
  function switchMode(mode) {
    if (timer.mode===mode) return;
    timer=initial(mode,timer);
    save();
  }
  $('focus-work').addEventListener('click',()=>switchMode('work'));
  $('focus-rest').addEventListener('click',()=>switchMode('rest'));
  $('focus-reset').addEventListener('click',()=>{timer=initial(timer.mode,timer);save();});
  $('focus-back').addEventListener('click',openStudy);
  $('focus-settings').addEventListener('submit',event=>{
    event.preventDefault();
    if (timer.until) {status.textContent='请先暂停，再修改时长。';return;}
    timer=initial(timer.mode,{...timer,work:Number(workInput.value)*60000,rest:Number(restInput.value)*60000});
    save();
  });
  toggle.addEventListener('click',()=>{
    if (timer.until&&timer.until>Date.now()) {
      Object.assign(timer,{left:timer.until-Date.now(),until:0});
    } else {
      if (timer.finished||timer.until) timer=initial(timer.mode==='work'?'rest':'work',timer);
      timer.until=Date.now()+timer.left;
    }
    save();
  });
  document.addEventListener('visibilitychange',render);
  addEventListener('storage',event=>{
    if (event.key!==timerKey) return;
    timer=restored();
    settings();
    render();
  });
  render();
  return task=>{
    if (typeof task==='string') task={title:task};
    showPanel('focus');
    if (task&&!timer.until) {
      if (timer.task!==task.title||timer.taskId!==(task.id??'')||timer.finished||timer.mode!=='work') {
        timer=initial('work',{...timer,task:task.title,taskId:task.id??'',work:task.minutes?task.minutes*60000:timer.work});
        settings();
      }
      timer.until=Date.now()+timer.left;
      save();
    } else if (task&&timer.task!==task.title) {
      status.textContent='正在计时，请先暂停或完成当前任务。';
    }
  };
}

export function setupStudyTools({openSchedule,openRoute,openChatPlanner}) {
  const planner=setupPlanner({openFocus:item=>openFocus(item),onOpen:()=>openStudy(),openSchedule,openRoute,openChatPlanner});
  const openFocus=setupFocus({recordFocus:planner.recordFocus,openStudy:()=>openStudy()});
  const info=$('study-schedule-info'), status=$('study-status'), summary=$('study-summary'), list=$('study-results');
  const goal=$('study-goal'), length=$('study-length'), button=$('study-generate');
  let source='my', schedule=readCampusSchedule(), requestId=0;
  const plans=readStorage(planKey,{});

  function scheduleSource() {
    schedule=source==='example'?example:readCampusSchedule();
    const count=new Set(schedule.courses.map(course=>course.name)).size;
    info.textContent=source==='example'?'示例课表 · 数据分析、软件工程、英语口语、计算机网络':
      schedule.demo?`示例课表 · ${count} 门模拟课程`:
      count?`我的课表 · 已导入 ${count} 门课程${schedule.start?'':'，未设学期起始日，按每周上课估算'}`:
        '请先导入课表，也可以用示例课表体验。';
    button.disabled=!count;
    $('study-example').textContent=source==='example'?'返回我的课表':'试用示例课表';
  }

  const signature=()=>JSON.stringify(schedule);
  function drawStudy() {
    list.replaceChildren();
    const current=plans[source];
    const plan=current?.signature===signature()?current:null;
    const upcoming=plan?.sessions.filter(item=>item.date>=campusDay())??[];
    summary.hidden=!upcoming.length;
    status.textContent=upcoming.length?
      `${plan.ai?'AI 生成':'课表规则生成'} · ${source==='example'?'示例课表':'我的课表'} · ${upcoming.length} 项学习任务`:'';
    if (!upcoming.length) return;
    summary.textContent=plan.summary;
    for (const item of upcoming) {
      const row=document.createElement('li');
      row.className='study-block';
      row.toggleAttribute('data-done',Boolean(item.done));
      const when=document.createElement('time');
      when.dateTime=item.date+'T'+item.start+'+08:00';
      when.textContent=item.date.slice(5)+' '+item.start;
      const content=document.createElement('div');
      const title=document.createElement('strong');
      title.textContent=item.course+' · '+item.duration+' 分钟';
      const detail=document.createElement('p');
      detail.textContent=item.task;
      content.append(title,detail);
      const actions=document.createElement('div');
      actions.className='study-actions';
      const done=document.createElement('label');
      const checkbox=document.createElement('input');
      checkbox.type='checkbox';
      checkbox.checked=Boolean(item.done);
      checkbox.setAttribute('aria-label',item.course+' '+item.date+' 已完成');
      checkbox.addEventListener('change',()=>{
        item.done=checkbox.checked;
        row.toggleAttribute('data-done',checkbox.checked);
        saveStorage(planKey,plans);
      });
      done.append(checkbox,' 完成');
      actions.append(makeButton('开始专注',()=>openFocus(item.course+' · '+item.task)),done);
      if (source==='my'&&!item.done) actions.append(makeButton('加入每日计划',()=>{
        const task={title:item.course+' · '+item.task,date:item.date,time:item.start,minutes:item.duration,
          category:'review',generation:JSON.stringify(['study',item.course,item.task,item.date,item.start])};
        planner.saveDraft({id:newLocalId(),plan:{title:'课表学习安排',kind:'course',start:item.date,end:item.date,stages:[],tasks:[task]}});
      }));
      row.append(when,content,actions);
      list.append(row);
    }
  }

  async function generatePlan() {
    if (!schedule.courses.length||button.disabled) return;
    const {courses,slots}=studyAvailability(schedule,Number(length.value));
    if (!courses.length||!slots.length) {
      status.textContent=courses.length?'最近七天暂未找到一个足够长的空闲时段。':'最近七天没有排课，可在课表里检查学期起始日和课程周次。';
      return;
    }
    const input={courses,slots,goal:goal.value.trim()};
    const id=++requestId;
    const from=source, fingerprint=signature();
    button.disabled=true;
    status.textContent='已避开课表中的上课时段，正在分析学习安排…';
    let plan, ai=false;
    try {
      const response=await fetch('/api/study-plan',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(input),signal:AbortSignal.timeout(18500)});
      if (!response.ok) throw new Error('Study plan service unavailable');
      plan=(await response.json()).plan;
      if (!Array.isArray(plan?.sessions)) throw new Error('Invalid study plan');
      ai=true;
    } catch {
      plan=basicStudyPlan(input);
    }
    if (id!==requestId) return;
    plans[from]={...plan,ai,signature:fingerprint};
    saveStorage(planKey,plans);
    button.disabled=false;
    drawStudy();
    if (!ai) status.textContent+=' · AI 暂未响应';
  }

  function openStudy({goal:initialGoal,generate=false}={}) {
    showPanel('study');
    planner.draw();
    if (initialGoal||generate) $('study-schedule-detail').open=true;
    ++requestId;
    source='my';
    scheduleSource();
    if (initialGoal) goal.value=initialGoal.slice(0,180);
    drawStudy();
    if (generate) void generatePlan();
  }

  $('show-study').addEventListener('click',()=>openStudy());
  $('show-focus').addEventListener('click',()=>openFocus());
  $('schedule-study').addEventListener('click',()=>openStudy());
  $('study-open-schedule').addEventListener('click',()=>openSchedule('all'));
  $('study-form').addEventListener('submit',event=>{event.preventDefault();void generatePlan();});
  $('study-example').addEventListener('click',()=>{
    ++requestId;
    source=source==='my'?'example':'my';
    scheduleSource();
    drawStudy();
    if (source==='example'&&!plans.example) void generatePlan();
  });
  return {openStudy,openFocus,planner};
}
