import { addDays, campusDay, weekday } from './study-plan.mjs';

export const planningExampleActive=()=>typeof location!=='undefined'&&new URLSearchParams(location.search).has('example');

export function togglePlanningExample() {
  const url=new URL(location.href);
  url.search='?study=1';
  if (!planningExampleActive()) url.searchParams.set('example','1');
  location.assign(url);
}

export function exampleSchedule(today=campusDay()) {
  const start=addDays(today,1-weekday(today));
  const lessons=[
    [weekday(today),1,2,'数据库原理','匠心楼 203','jiangxin','08:00',null],
    [weekday(today),6,7,'大学英语','博学楼 204','boxue','13:40',null],
    [weekday(addDays(today,1)),3,4,'软件工程','致广楼 302','zhiguang','10:00',null],
    [weekday(addDays(today,2)),1,2,'数据分析','弘毅楼 201','hongyi','08:00',[1,3,5,7]],
    [weekday(addDays(today,3)),7,8,'计算机网络','精工楼 305','jinggong','14:35',[2,4,6,8]],
    [weekday(addDays(today,4)),3,4,'数据库实验','匠心楼 205','jiangxin','10:00',null],
  ];
  const courses=lessons.map(([day,first,last,name,place,locationId,start,weeks])=>
    ({day,first,last,name,place,locationId,start,weeks,estimated:false}));
  return {start,courses,moves:[],demo:true};
}

export function examplePlans(today=campusDay()) {
  const later=addDays(today,2);
  return {focus:[],plans:[{
    id:'example-week',title:'数据库与软件工程',kind:'weekly',start:today,end:addDays(today,4),stages:[],
    tasks:[
      {id:'example-assignment',title:'完成数据库查询练习 1–3 题',date:today,due:today,dueTime:'18:00',time:'10:10',minutes:40,category:'assignment'},
      {id:'example-review',title:'整理英语口语提纲',date:today,due:later,time:'',minutes:25,category:'review'},
      {id:'example-club',title:'社团会议 · 确认活动分工',date:today,due:today,time:'16:10',minutes:30,category:'activity',place:'风华楼'},
      {id:'example-reading',title:'阅读软件工程案例',date:today,due:later,time:'11:05',minutes:25,category:'review',doing:true},
      {id:'example-materials',title:'下载实验数据和课程资料',date:today,due:today,time:'',minutes:10,category:'personal',done:true},
      {id:'example-report',title:'提交数据库实验报告',date:later,due:addDays(today,4),dueTime:'20:00',time:'',minutes:40,category:'assignment'},
    ],
  }]};
}
