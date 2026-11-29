import { unzipSync, strFromU8 } from 'three/addons/libs/fflate.module.js';
import { locationResults } from './campus-services.mjs';
import { accessPoints } from './campus-roads.mjs';
import { addDays, campusDay, campusTime, classOnDate, weekday } from './study-plan.mjs';

const key='kewen-schedule-v1';
const defaultStarts=['08:00','08:55','10:00','10:55','12:00','13:40','14:35','15:40','16:35','17:30','19:00','19:55'];
const template='课程名,星期,节次,周次,上课地点,开始时间\n软件工程,周一,1-2,1-16,教三 415,08:00\n数据分析,周三,3-4,1-15单周,匠心楼,10:00\n';
const columns={
  name:['课程名','课程名称','课程','科目'],day:['星期','星期几','周几','上课星期'],
  periods:['节次','上课节次','第几节'],weeks:['周次','上课周次','教学周'],
  place:['上课地点','上课教室','教室','地点'],time:['开始时间','上课时间','起始时间'],
};

export function csvRows(value) {
  const text=value.replace(/^\uFEFF/,'');
  const sep=text.split(/\r?\n/,1)[0].includes('\t')?'\t':',';
  const rows=[];
  let row=[], cell='', quote=false;
  for (let i=0;i<text.length;i++) {
    const ch=text[i];
    if (ch==='"') {
      if (quote&&text[i+1]==='"') {cell+='"';i++;}
      else if (quote||!cell.trim()) quote=!quote;
      else cell+=ch;
    } else if (!quote&&ch===sep) {row.push(cell.trim());cell='';}
    else if (!quote&&(ch==='\n'||ch==='\r')) {
      if (ch==='\r'&&text[i+1]==='\n') i++;
      row.push(cell.trim()); rows.push(row); row=[];cell='';
    } else cell+=ch;
  }
  if (quote) throw new Error('CSV 中有未闭合的引号。');
  if (cell||row.length) rows.push([...row,cell.trim()]);
  return rows;
}

function xlsxRows(bytes) {
  let total=0;
  const tables=unzipSync(bytes,{filter:file=>{
    if (!/^xl\/(?:sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/.test(file.name)) return false;
    total+=file.originalSize;
    if (file.originalSize>4e6||total>8e6) throw new Error('课表中的工作表过大。');
    return true;
  }});
  const parser=new DOMParser();
  const element=(xml,name)=>Array.from(xml.getElementsByTagNameNS('*',name));
  const text=node=>element(node,'t').map(n=>n.textContent).join('');
  const parse=bytes=>parser.parseFromString(strFromU8(bytes),'application/xml');
  const shared=tables['xl/sharedStrings.xml']?element(parse(tables['xl/sharedStrings.xml']),'si').map(text):[];
  const sheets=Object.keys(tables).filter(name=>name.includes('/worksheets/')).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
  for (const sheet of sheets) {
    const xml=parse(tables[sheet]), rows=[];
    for (const r of element(xml,'row').slice(0,501)) {
      const row=[];
      for (const c of element(r,'c').slice(0,80)) {
        const label=c.getAttribute('r')?.match(/^[A-Z]+/)?.[0]??'';
        const column=[...label].reduce((n,l)=>n*26+l.charCodeAt(0)-64,0)-1;
        if (column<0||column>=80) continue;
        const raw=element(c,'v')[0]?.textContent??'';
        row[column]=c.getAttribute('t')==='s'?shared[Number(raw)]??'':text(c)||raw;
      }
      rows.push(row);
    }
    if (rows.some(row=>row.some(cell=>columns.name.includes(cell?.trim())))) return rows;
  }
  throw new Error('找不到带课程名列的工作表，请使用 CSV 模板。');
}

function weekNumbers(value) {
  if (!value.trim()) return null;
  const pattern=value.normalize('NFKC').replace(/[～~至]/g,'-');
  const odd=pattern.includes('单'), even=pattern.includes('双');
  const result=new Set();
  for (const [,lo,hi] of pattern.matchAll(/(\d{1,2})(?:\s*-\s*(\d{1,2}))?/g)) {
    const start=Number(lo), end=hi?Number(hi):start;
    if (start<1||end<start||end>32) return [];
    for (let week=start;week<=end;week++) if ((odd===even)||(odd?week%2:!(week%2))) result.add(week);
  }
  return [...result].sort((a,b)=>a-b);
}

export function validateSchedule(rows) {
  const header=rows.slice(0,20).findIndex(row=>row.some(cell=>columns.name.includes(cell?.trim())));
  if (header<0) throw new Error('找不到课程名表头。请下载模板或使用学校导出的表格。');
  const indices=Object.fromEntries(Object.entries(columns).map(([key,values])=>[key,
    rows[header].findIndex(cell=>values.includes(cell?.trim()))]));
  if (['name','day','periods','place'].some(key=>indices[key]<0)) throw new Error('表头须包含课程名、星期、节次和上课地点。');
  const courses=[], warnings=[], fingerprints=new Set();
  for (let i=header+1;i<Math.min(rows.length,501);i++) {
    const row=rows[i];
    if (!row.some(cell=>cell?.trim())) continue;
    const value=key=>(row[indices[key]]??'').trim().normalize('NFKC');
    const name=value('name'), place=value('place');
    const weekday=value('day').replace(/星期|礼拜|周/g,'');
    const day=/^[1-7]$/.test(weekday)?+weekday:'一二三四五六日'.indexOf(weekday==='天'?'日':weekday)+1;
    const periods=[...value('periods').matchAll(/\d{1,2}/g)].map(m=>Number(m[0]));
    const first=periods[0], last=periods.at(-1);
    const weeks=weekNumbers(value('weeks'));
    let time=value('time');
    if (/^0?\.\d+$/.test(time)) {
      const mins=Math.round(Number(time)*1440);
      time=String(Math.floor(mins/60)).padStart(2,'0')+':'+String(mins%60).padStart(2,'0');
    }
    if (time) time=time.padStart(5,'0');
    if (!name||!place||!weekday||!day||!first||last<first||last>12||weeks?.length===0||
      (time&&!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))) {
      warnings.push(`第 ${i+1} 行 · 请核对课程、地点、星期、节次、周次或时间。`);
      continue;
    }
    const locationId=locationResults(place).find(item=>accessPoints.has(item.id))?.id??'';
    if (!locationId) warnings.push(`第 ${i+1} 行 · 「${place}」暂未匹配到校园楼门。`);
    const course={name,day,first,last,weeks,place,locationId,start:time||defaultStarts[first-1],estimated:!time};
    const fingerprint=JSON.stringify(course);
    if (!fingerprints.has(fingerprint)) {fingerprints.add(fingerprint);courses.push(course);}
  }
  return {courses,warnings};
}

export function readCampusSchedule() {
  try {
    const stored=JSON.parse(localStorage.getItem(key));
    if (Array.isArray(stored?.courses)) return {courses:stored.courses,start:stored.start||''};
  } catch {}
  return {courses:[],start:''};
}

export function setupSchedule({show,openRoute}) {
  const $=id=>document.getElementById(id);
  const start=$('term-start'), file=$('schedule-file'), status=$('schedule-status'), list=$('schedule-results');
  let stored=readCampusSchedule(), preview=null, selected='today', generation=0;
  start.value=stored.start;
  const activeOn=(course,date)=>classOnDate(course,date,start.value);
  const sorted=courses=>[...courses].sort((a,b)=>a.day-b.day||a.start.localeCompare(b.start));
  function display(mode=selected) {
    selected=mode;
    list.replaceChildren();
    const date=campusDay();
    let shownOn='';
    let rows=preview?preview.courses:stored.courses;
    const all=rows;
    if (!preview&&mode==='today') rows=rows.filter(course=>activeOn(course,date));
    if (!preview&&mode==='next') {
      const now=campusTime();
      rows=[];
      for (let i=0;i<=224&&!rows.length;i++) {
        const upcoming=addDays(date,i);
        rows=sorted(all.filter(course=>activeOn(course,upcoming)&&(i||course.start>now))).slice(0,1);
        if (rows.length) shownOn=upcoming;
      }
    }
    status.textContent=preview?`待导入 ${rows.length} 门课程 · ${preview.warnings.length} 条需核对`:
      !stored.courses.length?'请选择课表文件。':`${shownOn|| (mode==='today'?'今天':'课表')} · ${rows.length} 门课程`+
      (!start.value?' · 未设学期起始日，按每周展示':'');
    for (const warning of preview?.warnings??[]) {
      const li=document.createElement('li');li.className='schedule-warning';li.textContent=warning;list.append(li);
    }
    for (const row of sorted(rows)) {
      const li=document.createElement('li'); li.className='service-result';
      const h=document.createElement('h3');h.textContent=row.name;
      const meta=document.createElement('p');
      meta.textContent=`周${'一二三四五六日'[row.day-1]} · 第 ${row.first}${row.first===row.last?'':'–'+row.last} 节 · ${row.estimated?'约 ':''}${row.start} · ${row.place}`;
      li.append(h,meta);
      if (row.locationId&&!preview) {
        const button=document.createElement('button');
        button.type='button';button.className='service-button';button.textContent='导航到上课楼';
        button.addEventListener('click',()=>openRoute({to:row.locationId}));
        li.append(button);
      }
      list.append(li);
    }
  }
  file.addEventListener('change',async()=>{
    const id=++generation;
    preview=null;
    $('schedule-save').hidden=true;
    const selectedFile=file.files[0];
    if (!selectedFile) {display();return;}
    try {
      if (selectedFile.size>4e6) throw new Error('课表文件请控制在 4 MB 内。');
      const bytes=new Uint8Array(await selectedFile.arrayBuffer());
      if (id!==generation) return;
      let rows;
      if (/\.xlsx$/i.test(selectedFile.name)) rows=xlsxRows(bytes);
      else if (/\.csv$/i.test(selectedFile.name)) {
        const decoded=new TextDecoder().decode(bytes);
        rows=csvRows(decoded.includes('\uFFFD')?new TextDecoder('gb18030').decode(bytes):decoded);
      } else throw new Error('请选择 .xlsx 或 .csv 文件。');
      preview=validateSchedule(rows);
      $('schedule-save').hidden=!preview.courses.length;
      display();
    } catch(error) {
      if (id===generation) {display();status.textContent=error.message;}
    }
  });
  function store(next) {
    try {localStorage.setItem(key,JSON.stringify(next));return true;}
    catch {status.textContent='浏览器暂时无法保存课表。';return false;}
  }
  $('schedule-save').addEventListener('click',()=>{
    if (!preview?.courses.length) return;
    const next={courses:preview.courses,start:start.value};
    if (!store(next)) return;
    stored=next;
    preview=null;
    file.value='';
    $('schedule-save').hidden=true;
    display('all');
  });
  start.addEventListener('change',()=>{
    if (start.value&&weekday(start.value)!==1) {
      start.value=stored.start;
      status.textContent='请填写学期第一周的周一日期。';
      return;
    }
    const next={...stored,start:start.value};
    if (store(next)) {stored=next;display();}
  });
  $('schedule-template').addEventListener('click',()=>{
    const href=URL.createObjectURL(new Blob(['\uFEFF',template],{type:'text/csv;charset=utf-8'}));
    Object.assign(document.createElement('a'),{href,download:'科文课表模板.csv'}).click();
    setTimeout(()=>URL.revokeObjectURL(href),500);
  });
  for (const mode of ['today','next','all']) $('schedule-'+mode).addEventListener('click',()=>{preview=null;$('schedule-save').hidden=true;file.value='';display(mode);});
  return mode=>{show();display(mode??selected);};
}
