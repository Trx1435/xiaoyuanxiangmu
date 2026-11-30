import { readCampusSchedule, scheduleKey } from './schedule.mjs';
import { addDays, campusDay, campusTime, classesOn, clockAt, courseEnd, timeMinutes, weekday } from './study-plan.mjs';
import { basicBlueprint, courseTimeBlocks, newLocalId, planFromBlueprint, planIntent, planKinds, plannerKey, readPlanBrief, taskCategories, taskDeadline, validateBlueprint, validateBrief } from './planner-core.mjs';
import { examplePlans, planningExampleActive, togglePlanningExample } from './planning-example.mjs';

const $=id=>document.getElementById(id);
const key=plannerKey+(planningExampleActive()?'-example':'');

function read() {
  try {
    const stored=JSON.parse(localStorage.getItem(key));
    if (Array.isArray(stored?.plans)&&Array.isArray(stored?.focus)) return stored;
  } catch {}
  return planningExampleActive()?examplePlans():{plans:[],focus:[]};
}

const allTasks=state=>state.plans.flatMap(plan=>plan.tasks.map(task=>({...task,planId:plan.id,planTitle:plan.title})));
const period=course=>'第 '+course.first+(course.last>course.first?'–'+course.last:'')+' 节';
const weekLabels=[...'一二三四五六日'];
const shortDate=date=>date.slice(5).replace('-','/');

function el(tag,text,classes) {
  const item=document.createElement(tag);
  if (text) item.textContent=text;
  if (classes) item.className=classes;
  return item;
}

function action(text,handler,primary=false) {
  const button=el('button',text,primary?'service-primary':'service-button');
  button.type='button';
  button.addEventListener('click',handler);
  return button;
}

function field(label,name,{type='text',value='',attrs={}}={}) {
  const wrap=el('label',label);
  const input=el(type==='textarea'?'textarea':'input');
  if (type!=='textarea') input.type=type;
  Object.assign(input,{name,value},attrs);
  wrap.append(input);
  return {wrap,input};
}

export async function makeCoachDraft(brief) {
  const schedule=readCampusSchedule();
  const request=validateBrief({...brief,courses:[...new Set(schedule.courses.map(course=>course.name))]});
  let blueprint, source='模型生成';
  try {
    const response=await fetch('/api/coach-plan',{method:'POST',signal:AbortSignal.timeout(14500),
      headers:{'Content-Type':'application/json'},body:JSON.stringify(request)});
    if (!response.ok) throw new Error('No planner response');
    blueprint=validateBlueprint((await response.json()).blueprint);
  } catch {
    blueprint=basicBlueprint(brief.kind,request.goal);
    source='计划模板';
  }
  return {id:newLocalId(),brief:request,blueprint,source,plan:planFromBlueprint(request,blueprint,schedule,{tasks:allTasks(read())})};
}

export function setupPlanner({openFocus,onOpen,openSchedule,openRoute,openChatPlanner}) {
  const host=$('planner-list'), status=$('planner-notice');
  let state=read(), range='today', selected=campusDay(), month=selected.slice(0,7)+'-01';
  const dialog=el('dialog','', 'planner-dialog');
  dialog.setAttribute('aria-label','学习任务编辑');
  document.body.append(dialog);
  const coachForm=$('planner-coach'), coachInput=$('planner-coach-input'), coachStatus=$('planner-coach-status');
  const coachSend=$('planner-agent');

  function store() {
    try {localStorage.setItem(key,JSON.stringify(state));}
    catch { status.textContent='浏览器暂时无法保存这次修改。';return false;}
    return true;
  }

  function change(callback) {
    const previous=state;
    state=read();
    const result=callback();
    if (!store()) {state=previous;return null;}
    draw();
    return result;
  }

  function saveDraft(draft,plan=draft.plan) {
    if (!plan.tasks.length) {status.textContent='这个草稿没有可加入的安排。';return false;}
    const saved=change(()=>{
      if (state.plans.some(group=>group.id===draft.id)) return 0;
      const existing=allTasks(state);
      const booked=plannerOptions(existing);
      const generated=[];
      const current=campusDay()+'T'+campusTime();
      let scheduled=0;
      for (const item of plan.tasks) {
        if (item.date+'T'+item.time<=current) continue;
        if (item.generation&&existing.some(task=>task.generation===item.generation)) continue;
        const task=item.existingId?state.plans.flatMap(group=>group.tasks).find(task=>task.id===item.existingId):null;
        if (item.existingId&&(!task||task.done||task.time||task.minutes!==item.minutes||taskDeadline(task)!==taskDeadline(item)||task.date>item.date)) continue;
        if (conflicts(item,booked)) continue;
        if (task) {task.date=item.date;task.time=item.time;}
        else generated.push({...item,id:newLocalId(),due:item.date});
        booked.tasks.push(item);
        scheduled++;
      }
      if (generated.length) {
        const {unavailable,...details}=plan;
        state.plans.push({...details,id:draft.id,tasks:generated});
      }
      return scheduled;
    });
    if (saved===null) return false;
    onOpen();
    if (saved) selectDate(plan.tasks[0].date);
    status.textContent=saved?'已加入 '+saved+' 项安排。'+(saved<plan.tasks.length?'其余时段已改变，请重新生成查看。':''):
      '安排已存在，或课表和任务有变动。请重新生成草稿。';
    return Boolean(saved);
  }

  function plannerOptions(tasks=allTasks(state)) {
    return {schedule:readCampusSchedule(),tasks:tasks.filter(task=>!task.done||task.time)};
  }

  function conflicts(item,{schedule,tasks},exceptId) {
    if (!item.time) return false;
    const start=timeMinutes(item.time), end=start+item.minutes;
    return courseTimeBlocks(schedule,item.date).some(course=>start<course.end&&end>course.start)
      || tasks.some(task=>(!exceptId||task.id!==exceptId)&&task.date===item.date&&task.time&&
        start<timeMinutes(task.time)+task.minutes&&end>timeMinutes(task.time));
  }

  function newForm(title) {
    dialog.replaceChildren();
    const form=el('form','', 'planner-form'), header=el('div','', 'pin-card-head');
    header.append(el('h3',title),action('取消',()=>dialog.close()));
    form.append(header);
    dialog.append(form);
    if (!dialog.open) dialog.showModal();
    return form;
  }

  function submit(form,label,apply) {
    const warning=el('p','', 'service-result-status');
    warning.setAttribute('role','status');
    const button=el('button',label,'service-primary');
    button.type='submit';
    form.append(warning,button);
    form.addEventListener('submit',event=>{
      event.preventDefault();
      try { if (apply(Object.fromEntries(new FormData(form)))!==false) dialog.close(); }
      catch(error) {warning.textContent=error.message;}
    });
  }

  function editDraft(draft) {
    const form=newForm('预览学习计划');
    const title=field('计划名称','title',{value:draft.plan.title,attrs:{maxLength:54,required:true}});
    const start=field('开始日期','start',{type:'date',value:draft.brief.start,attrs:{required:true}});
    const end=field('截止日期','end',{type:'date',value:draft.brief.end,attrs:{required:true}});
    const duration=field('每天分钟','duration',{type:'number',value:draft.brief.duration,attrs:{min:1,max:180,required:true}});
    const grid=el('div','', 'planner-form-grid');
    grid.append(start.wrap,end.wrap,duration.wrap);
    const preview=el('div','', 'planner-draft');
    function plan() {
      return planFromBlueprint({...draft.brief,start:start.input.value,end:end.input.value,duration:Number(duration.input.value)},
        {...draft.blueprint,title:title.input.value.trim()||draft.plan.title},readCampusSchedule(),{tasks:allTasks(read())});
    }
    function renderPreview() {
      preview.replaceChildren();
      try {
        const current=plan();
        preview.append(el('p',draft.source+' · '+current.tasks.length+' 项可安排'),el('p',current.summary));
        const days=el('details');
        days.open=true;
        days.append(el('summary','查看每日任务'));
        const list=el('ul');
        for (const item of current.tasks) list.append(el('li',item.date+' '+item.time+'–'+
          clockAt(timeMinutes(item.time)+item.minutes)+' · '+item.title));
        days.append(list);
        if (current.tasks.length) preview.append(days);
        if (current.unavailable.length) {
          const skipped=el('ul');
          for (const item of current.unavailable) skipped.append(el('li',item.date+' · '+item.title+' · '+item.reason));
          preview.append(el('strong','暂未排入'),skipped);
        }
      } catch(error) {preview.append(el('p',error.message));}
    }
    form.append(title.wrap,grid,preview);
    form.addEventListener('input',renderPreview);
    renderPreview();
    submit(form,'加入学习计划',()=>{
      const revised=plan();
      if (!revised.tasks.length) throw new Error('没有可加入的安排，请查看草稿中的原因。');
      return saveDraft(draft,revised);
    });
  }

  const coachStart=()=>selected<campusDay()?campusDay():selected;
  async function generateDraft(event) {
    event.preventDefault();
    const text=coachInput.value.trim();
    if (!text||coachSend.disabled) return;
    const intent=planIntent(text);
    const brief=readPlanBrief(text,intent&&intent!=='analyse'?intent:'weekly',{start:coachStart()});
    if (!brief.end||!brief.duration) {
      coachStatus.textContent='请补充计划持续多久、每天可用多久，或去智能对话继续补充。';
      return;
    }
    coachSend.disabled=true;
    coachStatus.textContent='正在检查课表和已有任务…';
    try {
      const draft=await makeCoachDraft(brief);
      coachStatus.textContent='';
      if (!$('study-panel').hidden) editDraft(draft);
    } catch(error) {coachStatus.textContent=error.message;}
    finally {coachSend.disabled=false;}
  }

  function editPlan(existing) {
    const form=newForm(existing?'编辑计划':'新建计划');
    const title=field('计划名称','title',{value:existing?.title??'',attrs:{required:true,maxLength:54}});
    const type=el('label','计划类别');
    const kind=el('select');
    kind.name='kind';
    for (const [id,name] of Object.entries(planKinds)) kind.add(new Option(name,id));
    kind.value=existing?.kind??'custom';
    type.append(kind);
    const grid=el('div','', 'planner-form-grid');
    grid.append(field('开始日期','start',{type:'date',value:existing?.start??selected,attrs:{required:true}}).wrap,
      field('截止日期','end',{type:'date',value:existing?.end??addDays(selected,6),attrs:{required:true}}).wrap);
    form.append(title.wrap,type,grid);
    submit(form,'保存计划',values=>{
      if (!values.title.trim()) throw new Error('请输入计划名称。');
      if (values.end<values.start) throw new Error('截止日期须在开始日期当天或之后。');
      const saved=change(()=>{
        const plan=existing&&state.plans.find(item=>item.id===existing.id);
        if (plan) Object.assign(plan,{...values,title:values.title.trim()});
        else state.plans.push({...values,title:values.title.trim(),id:newLocalId(),tasks:[],stages:[]});
        return true;
      });
      if (saved) draw();
      return saved;
    });
  }

  function editTask(planId,existing) {
    const form=newForm(existing?'编辑任务':'添加任务');
    const relation=el('label','所属计划');
    const assignment=el('select');
    assignment.name='plan';
    assignment.add(new Option('个人待办',''));
    for (const plan of state.plans.filter(item=>item.id!=='personal')) assignment.add(new Option(plan.title,plan.id));
    assignment.value=planId==='personal'?'':planId??'';
    relation.append(assignment);
    const grid=el('div','', 'planner-form-grid');
    grid.append(field('开始日期','date',{type:'date',value:existing?.date??selected,attrs:{required:true}}).wrap,
      field('截止日期','due',{type:'date',value:existing?.due??existing?.date??selected,attrs:{required:true}}).wrap,
      field('开始时间（可选）','time',{type:'time',value:existing?.time??''}).wrap,
      field('截止时间（可选）','dueTime',{type:'time',value:existing?.dueTime??''}).wrap,
      field('预计分钟','minutes',{type:'number',value:existing?.minutes??25,attrs:{required:true,min:1,max:180}}).wrap,
      field('地点（可选）','place',{value:existing?.place??'',attrs:{maxLength:80}}).wrap);
    const type=el('label','任务类别'), category=el('select');
    category.name='category';
    for (const [id,name] of Object.entries(taskCategories)) category.add(new Option(name,id));
    category.value=existing?.category??'personal';
    type.append(category);
    form.append(field('任务名称','title',{value:existing?.title??'',attrs:{required:true,maxLength:110}}).wrap,relation,type,grid);
    submit(form,'保存任务',({title,plan,date,due,time,dueTime,minutes,category,place})=>{
      if (!title.trim()) throw new Error('请输入任务名称。');
      if (due<date) throw new Error('截止日期须在开始日期当天或之后。');
      if (time&&timeMinutes(time)+Number(minutes)>1440) throw new Error('任务须在当天结束。');
      if (time&&dueTime&&date===due&&timeMinutes(time)+Number(minutes)>timeMinutes(dueTime)) throw new Error('任务结束时间晚于截止时间。');
      if (conflicts({date,time,minutes:Number(minutes)},plannerOptions(allTasks(read())),existing?.id)) {
        throw new Error('与授课、课间通行缓冲或其他任务冲突，请换一个时段。');
      }
      return change(()=>{
        const old=state.plans.find(item=>item.id===planId)?.tasks.find(item=>item.id===existing?.id);
        const id=plan||'personal';
        let group=state.plans.find(item=>item.id===id);
        if (!group) {group={id:'personal',title:'个人待办',kind:'custom',tasks:[],stages:[]};state.plans.push(group);}
        if (old) {
          const before=state.plans.find(item=>item.id===planId);
          before.tasks=before.tasks.filter(item=>item!==old);
        }
        group.tasks.push({...old,id:old?.id??newLocalId(),title:title.trim(),date,due,time,dueTime,minutes:Number(minutes),
          category,place:place.trim(),done:Boolean(old?.done)});
        return true;
      });
    });
  }

  function recordFocus(log) {
    if (!log.taskId||!log.id) return;
    change(()=>{
      if (!state.focus.some(item=>item.id===log.id)) state.focus.push(log);
      return true;
    });
  }

  function selectDate(date) {
    selected=date;
    month=date.slice(0,7)+'-01';
    draw();
  }

  function shiftMonth(delta) {
    const date=new Date(month+'T00:00Z');
    date.setUTCMonth(date.getUTCMonth()+delta);
    month=date.toISOString().slice(0,10);
    draw();
  }

  function dailyTasks(tasks,date) {
    return tasks.filter(task=>task.date===date||(!task.done&&task.date<=date&&
      ((!task.time&&(task.due||task.date)>=date)||(task.due||task.date)===date||date===campusDay()&&(task.due||task.date)<date)));
  }

  function drawCalendar(schedule,tasks,today,courses) {
    const grid=$('planner-calendar'), summary=$('planner-calendar-summary');
    grid.replaceChildren();
    $('planner-month').textContent=Number(month.slice(0,4))+' 年 '+Number(month.slice(5,7))+' 月';
    for (const name of weekLabels) grid.append(el('span',name,'calendar-week-day'));
    const first=addDays(month,1-weekday(month));
    for (let i=0;i<42;i++) {
      const date=addDays(first,i);
      const button=action(String(Number(date.slice(-2))),()=>selectDate(date));
      button.setAttribute('aria-label',date);
      button.setAttribute('aria-pressed',String(date===selected));
      if (date===today) button.setAttribute('aria-current','date');
      button.toggleAttribute('data-outside',date.slice(0,7)!==month.slice(0,7));
      if (classesOn(schedule,date).length||tasks.some(task=>task.date===date)) button.dataset.events='true';
      grid.append(button);
    }
    const dateLine=el('strong',Number(selected.slice(5,7))+' 月 '+Number(selected.slice(-2))+' 日');
    summary.replaceChildren(dateLine,el('small','星期'+weekLabels[weekday(selected)-1]));
    if (courses.length) summary.append(el('p',courses.length+' 门课程 · 共 '+courses.reduce((sum,c)=>sum+c.last-c.first+1,0)+' 节'));
    else summary.append(el('p','当天无课'));
  }

  function dueLabel(task) {
    return '截止 '+shortDate(task.due||task.date)+(task.dueTime?' '+task.dueTime:'');
  }

  function drawAgenda(schedule,tasks,all) {
    const into=$('planner-agenda'), courses=classesOn(schedule,selected);
    const timed=tasks.filter(task=>task.time&&task.date===selected);
    const entries=[
      ...courses.map(course=>({time:course.start,course})),
      ...timed.map(task=>({time:task.time,task})),
    ].sort((a,b)=>a.time.localeCompare(b.time));
    $('planner-day-count').textContent=courses.length+' 门课 · '+tasks.length+' 项任务';
    into.replaceChildren();
    for (const {time,course,task} of entries) {
      const start=timeMinutes(time);
      const row=el('div','','agenda-entry');
      const timeCell=el('div','','agenda-time');
      const content=el('div','','agenda-content');
      row.toggleAttribute('data-course',Boolean(course));
      row.toggleAttribute('data-done',Boolean(task?.done));
      timeCell.append(el('strong',time),el('small',clockAt(course?courseEnd(course):start+task.minutes)));
      if (course) {
        content.append(el('small',[period(course),course.movedFrom?'已调课':''].filter(Boolean).join(' · ')),
          el('strong',course.name),el('span',course.place));
        if (course.locationId) content.append(action('到上课楼',()=>openRoute({to:course.locationId})));
      } else {
        const clash=!task.done&&conflicts(task,{schedule,tasks:all},task.id);
        content.append(el('small',(taskCategories[task.category]??'任务')+(task.done?' · 已完成':'')),
          el('strong',task.title),el('span',[task.place,dueLabel(task)].filter(Boolean).join(' · ')));
        if (clash) content.append(el('small','时段冲突，请调整','agenda-clash'));
        content.append(action('调整时间',()=>editTask(task.planId,task)));
      }
      row.append(timeCell,content);
      into.append(row);
    }
    if (!entries.length) into.append(el('p','当天没有已排定的课程或任务。','plan-empty'));
    const unscheduled=tasks.filter(task=>!task.done&&(!task.time||task.date!==selected));
    if (unscheduled.length) {
      const section=el('section','','agenda-unscheduled');
      section.append(el('h4','待安排与到期任务'));
      for (const task of unscheduled) section.append(action(task.title+' · '+dueLabel(task),()=>editTask(task.planId,task)));
      into.append(section);
    }
  }

  function setTaskStatus(task,next) {
    change(()=>{
      const saved=state.plans.find(plan=>plan.id===task.planId)?.tasks.find(item=>item.id===task.id);
      if (saved) {
        saved.done=next==='done';
        saved.doing=next==='doing';
      }
      return true;
    });
  }

  function drawBoard(tasks,daily,monday,sunday) {
    const visible=range==='all'?tasks:range==='week'?tasks.filter(task=>task.date<=sunday&&(task.due||task.date)>=monday):daily;
    host.replaceChildren();
    const stateOf=task=>task.done?'done':task.doing?'doing':'todo';
    for (const [key,title] of [['todo','待办'],['doing','进行中'],['done','已完成']]) {
      const items=visible.filter(task=>stateOf(task)===key).sort((a,b)=>taskDeadline(a).localeCompare(taskDeadline(b)));
      const lane=el('section','','plan-lane');
      lane.dataset.state=key;
      const header=el('h4',title);
      header.append(el('span',String(items.length)));
      lane.append(header);
      for (const task of items) {
        const card=el('article','','plan-task-card');
        card.dataset.task=task.id;
        const minutes=state.focus.filter(log=>log.taskId===task.id).reduce((sum,log)=>sum+log.minutes,0);
        card.append(el('small',taskCategories[task.category]??task.planTitle),el('strong',task.title),
          el('p',dueLabel(task)),el('small',task.minutes+' 分钟'+(minutes?' · 已专注 '+minutes+' 分钟':'')));
        const buttons=el('div','','plan-task-actions');
        buttons.append(action('编辑',()=>editTask(task.planId,task)));
        if (key==='todo') buttons.append(action('开始',()=>setTaskStatus(task,'doing')));
        if (key==='doing') buttons.append(action('专注',()=>openFocus({id:task.id,title:task.title,minutes:task.minutes})));
        buttons.append(key==='done'?action('恢复',()=>setTaskStatus(task,'todo')):action('完成',()=>setTaskStatus(task,'done')));
        card.append(buttons);
        lane.append(card);
      }
      if (!items.length) lane.append(el('p','暂无任务','plan-empty'));
      host.append(lane);
    }
  }

  function drawProgress(monday,sunday) {
    const progress=$('planner-progress');
    progress.replaceChildren();
    const table=el('div','','plan-track');
    table.append(el('span','计划 / 完成进度','plan-track-label'));
    for (let i=0;i<7;i++) {
      const date=addDays(monday,i);
      const label=el('span',shortDate(date),'plan-track-date');
      label.toggleAttribute('data-selected',date===selected);
      table.append(label);
    }
    let row=1;
    for (const plan of state.plans) {
      const dates=plan.tasks.flatMap(task=>[task.date,task.due||task.date]).sort();
      const start=plan.start??dates[0], end=plan.end??dates.at(-1);
      if (!start||!end||start>sunday||end<monday) continue;
      row++;
      const title=plan.id==='personal'?el('span',plan.title):action(plan.title,()=>editPlan(plan));
      title.classList.add('plan-track-name');
      title.style.gridRow=String(row);
      const first=start<monday?0:weekday(start)-1, last=end>sunday?6:weekday(end)-1;
      const completed=plan.tasks.filter(task=>task.done).length;
      const bar=el('div',completed+'/'+plan.tasks.length,'plan-track-bar');
      bar.style.gridArea=row+' / '+(first+2)+' / '+(row+1)+' / '+(last+3);
      bar.style.setProperty('--progress',100*completed/Math.max(1,plan.tasks.length)+'%');
      bar.title=plan.title+' · '+start+' 至 '+end+' · '+completed+' 项已完成';
      table.append(title,bar);
    }
    if (row===1) progress.append(el('p','所选周暂无跨日计划。','plan-empty'));
    else progress.append(table);
  }

  function draw() {
    const today=campusDay(), monday=addDays(selected,1-weekday(selected)), sunday=addDays(monday,6);
    const schedule=readCampusSchedule(), tasks=allTasks(state), courses=classesOn(schedule,selected), daily=dailyTasks(tasks,selected);
    for (const chip of $('planner-filters').querySelectorAll('button')) chip.setAttribute('aria-pressed',String(chip.dataset.range===range));
    drawCalendar(schedule,tasks,today,courses);
    drawAgenda(schedule,daily,tasks);
    drawBoard(tasks,daily,monday,sunday);
    drawProgress(monday,sunday);
  }
  $('planner-new').addEventListener('click',()=>editPlan());
  $('planner-add').addEventListener('click',()=>editTask());
  $('planner-today').onclick=()=>selectDate(campusDay());
  $('planner-prev').onclick=()=>shiftMonth(-1);
  $('planner-next').onclick=()=>shiftMonth(1);
  $('planner-example').textContent=planningExampleActive()?'退出示例':'试用示例';
  $('planner-example').onclick=togglePlanningExample;
  $('planner-open-course').onclick=()=>openSchedule('all');
  coachForm.addEventListener('submit',generateDraft);
  $('planner-chat').onclick=()=>openChatPlanner({text:coachInput.value.trim(),start:coachStart()});
  $('planner-filters').addEventListener('click',event=>{
    const target=event.target.closest('[data-range]');
    if (target) {range=target.dataset.range;draw();}
  });
  addEventListener('campus-schedule-change',draw);
  addEventListener('storage',event=>{
    if (event.key===key||event.key===null) state=read();
    if ([key,scheduleKey,null].includes(event.key)) draw();
  });
  draw();
  return {draw,saveDraft,editDraft,recordFocus};
}
