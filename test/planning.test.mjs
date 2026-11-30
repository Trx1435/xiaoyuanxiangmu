import assert from 'node:assert/strict';
import test from 'node:test';
import { basicBlueprint, courseTimeBlocks, planFromBlueprint, readPlanBrief, validateBlueprint } from '../frontend/src/planner-core.mjs';
import { calibrationChecks, campusGridCell, campusGridSegments, estimateCoordinates, gridLabel, mapPosition } from '../frontend/src/gps.mjs';
import { addDays, classesOn, courseEnd, courseKey, timeMinutes } from '../frontend/src/study-plan.mjs';

const monday='2026-11-30';
const tuesday=addDays(monday,1);
const lesson={name:'数据库',day:1,first:1,last:2,weeks:[1,3],locationId:'jiangxin',place:'匠心楼 203',start:'08:00'};
const english={...lesson,name:'英语',first:3,last:4,weeks:null,locationId:'duxing',place:'笃行楼 201',start:'10:00'};
const schedule={start:monday,courses:[lesson,english]};
const brief={kind:'weekly',goal:'先完成数据库作业',start:monday,end:tuesday,duration:60};
const state={today:monday,now:'07:10'};

test('natural language from the plan workspace picks the requested days and duration',()=>{
  const today=readPlanBrief('今天先做数据库作业，留 60 分钟','weekly',{},monday);
  assert.deepEqual([today.start,today.end,today.duration],[monday,monday,60]);
  const tomorrow=readPlanBrief('明天复习英语，留半小时','weekly',{},monday);
  assert.deepEqual([tomorrow.start,tomorrow.end,tomorrow.duration],[tuesday,tuesday,30]);
  const nextWeek=readPlanBrief('下周每天 40 分钟复习','weekly',{},tuesday);
  assert.deepEqual([nextWeek.start,nextWeek.end,nextWeek.duration],['2026-12-07','2026-12-13',40]);
  assert.equal(basicBlueprint('weekly','后天整理数据库学习重点，留 45 分钟').stages[0].tasks[0],
    '整理数据库学习重点');
});

test('timetable filters teaching weeks and moves only the selected occurrence',()=>{
  const moved={...schedule,moves:[{key:courseKey(lesson),from:monday,to:tuesday,start:'13:40',place:'博学楼 204',locationId:'boxue'}]};
  assert.deepEqual(classesOn(moved,monday).map(course=>course.name),['英语']);
  const [course]=classesOn(moved,tuesday);
  assert.deepEqual([course.locationId,course.first,course.last,course.movedFrom,courseEnd(course)],
    ['boxue',6,7,monday,920]);
  assert.equal(classesOn(moved,addDays(monday,7)).some(course=>course.name==='数据库'),false);
  assert.equal(classesOn(moved,addDays(monday,14)).some(course=>course.name==='数据库'),true);
});

test('mock study week prioritizes deadlines, leaves walking time, and avoids the club meeting',()=>{
  const tasks=[
    {id:'report',title:'软件工程报告',date:monday,due:tuesday,dueTime:'17:00',minutes:35},
    {id:'homework',title:'数据库作业',date:monday,due:monday,dueTime:'14:45',minutes:40},
    {id:'club',title:'社团会议',date:monday,time:'13:00',minutes:60},
  ];
  const plan=planFromBlueprint(brief,basicBlueprint('weekly'),schedule,{...state,tasks});
  assert.deepEqual(plan.tasks.map(task=>task.existingId),['homework','report']);
  assert.equal(plan.tasks[0].time,'14:00');
  assert.ok(timeMinutes(plan.tasks[0].time)+40<=timeMinutes('14:45'));
  const mondayBlocks=courseTimeBlocks(schedule,monday);
  assert.ok(mondayBlocks[0].end>=mondayBlocks[1].start);
  assert.ok(plan.tasks.every(task=>task.time!=='13:00'));
  assert.equal(plan.unavailable.length,0);
});

test('fully booked days explain skipped work and a repeat draft preserves completed work',()=>{
  const everyWindowBooked=[
    ['08:00',180],['11:00',60],['13:00',180],['16:00',120],['19:00',180],
  ].map(([time,minutes],i)=>({id:'booked'+i,title:'既有活动',date:monday,time,minutes}));
  const due={id:'due',title:'到期作业',date:monday,due:monday,dueTime:'18:00',minutes:40};
  const blueprint=validateBlueprint(basicBlueprint('weekly'));
  const first=planFromBlueprint(brief,blueprint,schedule,{...state,tasks:[...everyWindowBooked,due]});
  assert.equal(first.tasks.filter(task=>task.date===monday).length,0);
  assert.deepEqual(first.unavailable,[{title:'到期作业',date:monday,reason:'截止前没有足够的连续空档'}]);
  const generated=planFromBlueprint(brief,blueprint,schedule,state).tasks.map(task=>({...task,done:true}));
  assert.equal(generated.length,2);
  assert.equal(planFromBlueprint(brief,blueprint,schedule,{...state,tasks:generated}).tasks.length,0);
});

test('GPS and the grid share coordinates and show a region for a coarse fix',()=>{
  const [latitude,longitude]=estimateCoordinates(207,32);
  const precise=mapPosition({latitude,longitude,accuracy:8});
  const coarse=mapPosition({latitude,longitude,accuracy:55});
  assert.equal(precise.grid.name,'匠心楼附近');
  assert.match(gridLabel(precise),/^[A-Z][0-9]+ 格 · /);
  assert.equal(gridLabel(coarse),'东部教学区');
  assert.equal(gridLabel(mapPosition({latitude,longitude,accuracy:170})), '');
  assert.equal(campusGridCell(-500,-500),null);
  assert.equal(campusGridSegments().length%2,0);
  assert.ok(Math.hypot(precise.x-207,precise.z-32)<.01);
  const heldOut=calibrationChecks.filter(point=>point.role==='影像留出核对');
  assert.equal(heldOut.length,3);
  assert.ok(Math.max(...heldOut.map(point=>point.modelResidual))<Math.max(...heldOut.map(point=>point.affineResidual)));
});
