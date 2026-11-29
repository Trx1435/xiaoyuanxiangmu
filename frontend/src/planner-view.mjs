import { readCampusSchedule } from './schedule.mjs';
import { addDays, campusDay, weekday } from './study-plan.mjs';
import { basicBlueprint, newLocalId, planFromBlueprint, planKinds, validateBlueprint, validateBrief } from './planner-core.mjs';

const $=id=>document.getElementById(id);
const key='kewen-workspace-planner-v1';

function read() {
  try {
    const stored=JSON.parse(localStorage.getItem(key));
    if (Array.isArray(stored?.plans)&&Array.isArray(stored?.focus)) return stored;
  } catch {}
  return {plans:[],focus:[]};
}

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
  let blueprint, source='DeepSeek';
  try {
    const response=await fetch('/api/coach-plan',{method:'POST',signal:AbortSignal.timeout(14500),
      headers:{'Content-Type':'application/json'},body:JSON.stringify(request)});
    if (!response.ok) throw new Error('No planner response');
    blueprint=validateBlueprint((await response.json()).blueprint);
  } catch {
    blueprint=basicBlueprint(brief.kind);
    source='计划模板';
  }
  return {id:newLocalId(),brief:request,blueprint,source,plan:planFromBlueprint(request,blueprint,schedule)};
}

export function setupPlanner({openFocus,onOpen}) {
  const host=$('planner-list'), status=$('planner-notice');
  let state=read(), range='today';
  const dialog=el('dialog','', 'planner-dialog');
  dialog.setAttribute('aria-label','学习任务编辑');
  document.body.append(dialog);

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
    if (!plan.tasks.length) {status.textContent='该日期范围没有合适的学习时段，请调整后再保存。';return false;}
    const saved=change(()=>{
      if (state.plans.some(item=>item.id===draft.id)) return true;
      state.plans.push({...plan,id:draft.id,tasks:plan.tasks.map(item=>({...item,id:newLocalId(),due:item.date}))});
      return true;
    });
    if (saved) {
      range='all';
      onOpen();
      draw();
      status.textContent='已加入「'+plan.title+'」。';
    }
    return saved;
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
        {...draft.blueprint,title:title.input.value.trim()||draft.plan.title},readCampusSchedule());
    }
    function renderPreview() {
      preview.replaceChildren();
      try {
        const current=plan();
        preview.append(el('p',current.stages.join(' → ')+' · '+current.tasks.length+' 项'));
        const days=el('details');
        days.open=true;
        days.append(el('summary','查看每日任务'));
        const list=el('ul');
        for (const item of current.tasks) list.append(el('li',item.date+' '+item.time+' · '+item.title));
        days.append(list);
        preview.append(days);
      } catch(error) {preview.append(el('p',error.message));}
    }
    form.append(title.wrap,grid,preview);
    form.addEventListener('input',renderPreview);
    renderPreview();
    submit(form,'加入学习计划',()=>{
      const revised=plan();
      if (!revised.tasks.length) throw new Error('该日期范围没有合适的学习时段。');
      return saveDraft(draft,revised);
    });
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
    grid.append(field('开始日期','start',{type:'date',value:existing?.start??campusDay(),attrs:{required:true}}).wrap,
      field('截止日期','end',{type:'date',value:existing?.end??addDays(campusDay(),6),attrs:{required:true}}).wrap);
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
      if (saved) {range='all';draw();}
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
    grid.append(field('开始日期','date',{type:'date',value:existing?.date??campusDay(),attrs:{required:true}}).wrap,
      field('截止日期','due',{type:'date',value:existing?.due??existing?.date??campusDay(),attrs:{required:true}}).wrap,
      field('预计分钟','minutes',{type:'number',value:existing?.minutes??25,attrs:{required:true,min:1,max:180}}).wrap);
    form.append(field('任务名称','title',{value:existing?.title??'',attrs:{required:true,maxLength:110}}).wrap,relation,grid);
    submit(form,'保存任务',({title,plan,date,due,minutes})=>{
      if (!title.trim()) throw new Error('请输入任务名称。');
      if (due<date) throw new Error('截止日期须在开始日期当天或之后。');
      return change(()=>{
        const old=state.plans.find(item=>item.id===planId)?.tasks.find(item=>item.id===existing?.id);
        const id=plan||'personal';
        let group=state.plans.find(item=>item.id===id);
        if (!group) {group={id:'personal',title:'个人待办',kind:'custom',tasks:[],stages:[]};state.plans.push(group);}
        if (old) {
          const before=state.plans.find(item=>item.id===planId);
          before.tasks=before.tasks.filter(item=>item!==old);
        }
        group.tasks.push({...old,id:old?.id??newLocalId(),title:title.trim(),date,due,minutes:Number(minutes),
          time:old?.date===date?old.time:'',done:Boolean(old?.done)});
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

  function draw() {
    host.replaceChildren();
    for (const chip of $('planner-filters').querySelectorAll('button')) chip.setAttribute('aria-pressed',String(chip.dataset.range===range));
    const today=campusDay(), weekStart=addDays(today,1-weekday(today)), weekEnd=addDays(weekStart,6);
    const visible=task=>range==='all'||(range==='today'?task.date<=today&&(task.due||task.date)>=today:
      task.date<=weekEnd&&(task.due||task.date)>=weekStart);
    let total=0;
    for (const plan of state.plans) {
      const tasks=plan.tasks.filter(visible).sort((a,b)=>a.date.localeCompare(b.date)||String(a.time??'').localeCompare(b.time??''));
      if (!tasks.length&&range!=='all') continue;
      total+=tasks.length;
      const section=el('section','', 'planner-group');
      const heading=el('header','', 'planner-group-head');
      const info=el('div');
      info.append(el('h3',plan.title),el('p',[planKinds[plan.kind],plan.start&&[plan.start,plan.end].join(' 至 '),
        plan.tasks.filter(item=>item.done).length+' / '+plan.tasks.length+' 已完成'].filter(Boolean).join(' · ')));
      const buttons=el('div','', 'study-actions');
      if (plan.id!=='personal') buttons.append(action('编辑计划',()=>editPlan(plan)));
      buttons.append(action('添加任务',()=>editTask(plan.id)));
      heading.append(info,buttons);
      section.append(heading);
      const list=el('ul');
      for (const task of tasks) {
        const row=el('li','', 'planner-task');
        row.dataset.task=task.id;
        row.toggleAttribute('data-done',task.done);
        const done=el('input');
        done.type='checkbox';
        done.checked=task.done;
        done.setAttribute('aria-label',task.title+' 已完成');
        done.addEventListener('change',()=>change(()=>{
          const saved=state.plans.find(item=>item.id===plan.id)?.tasks.find(item=>item.id===task.id);
          if (saved) saved.done=done.checked;
          return true;
        }));
        const details=el('div');
        const rounds=state.focus.filter(log=>log.taskId===task.id);
        const focused=rounds.reduce((sum,log)=>sum+log.minutes,0);
        details.append(el('strong',task.title),el('small',[
          task.date+(task.time?' '+task.time:''),task.due&&task.due!==task.date?'截止 '+task.due:'',
          task.stage,task.minutes+' 分钟',rounds.length?`已专注 ${focused} 分钟 · ${rounds.length} 轮`:'',
        ].filter(Boolean).join(' · ')));
        const actions=el('div','', 'study-actions');
        actions.append(action('编辑日期',()=>editTask(plan.id,task)),
          action('开始专注',()=>openFocus({id:task.id,title:task.title,minutes:task.minutes}),true));
        row.append(done,details,actions);
        list.append(row);
      }
      section.append(list);
      host.append(section);
    }
    if (!total) host.append(el('p',range==='today'?'今天暂无待办。添加一条任务，或打开「全部」查看计划。':'这个时间范围暂无任务。','service-result-status'));
  }
  $('planner-new').addEventListener('click',()=>editPlan());
  $('planner-add').addEventListener('click',()=>editTask());
  $('planner-filters').addEventListener('click',event=>{
    const target=event.target.closest('[data-range]');
    if (target) {range=target.dataset.range;draw();}
  });
  addEventListener('storage',event=>{if(event.key===key){state=read();draw();}});
  draw();
  return {draw,saveDraft,editDraft,recordFocus};
}
