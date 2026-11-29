import { locationResults, normalize } from './campus-services.mjs';
import { todayAtCampus } from './agent-core.mjs';

export const trackerItems={
  'earbud-case':'耳机盒',headphones:'耳机',umbrella:'雨伞',keys:'钥匙',bag:'书包',cup:'水杯',
  card:'证件与卡片',phone:'手机',glasses:'眼镜',power:'充电宝',custom:'自定义',
};
export const finishes={matte:'磨砂',glossy:'亮面',unknown:'未注明'};
export const trackerColors=['黑','白','灰','蓝','红','绿','黄','粉','紫','橙','棕','银','米'];
const patterns={
  'earbud-case':/耳机(?:充电)?[盒仓]|(?:airpods|耳塞).*(?:盒|仓)|充电盒/i,
  umbrella:/雨伞|遮阳伞|折叠伞/,
  keys:/钥匙|钥匙扣/,
  bag:/书包|背包|双肩包/,
  cup:/水杯|水壶|保温杯/,
  headphones:/耳机|airpods|耳塞/i,
  card:/校园卡|学生证|身份证|门禁卡|银行卡/,
  phone:/手机|iphone/i,
  glasses:/眼镜/,
  power:/充电宝|移动电源/,
};

const colorPattern=new RegExp('(['+trackerColors.join('')+'])(?:色|(?=耳机|雨伞|钥匙|书包|背包|水杯|保温杯))');
export const itemName=key=>key?.startsWith('custom:')?key.slice(7):trackerItems[key]??'待分类';

export function itemCategory(key,customName) {
  if (key!=='custom'&&Object.hasOwn(trackerItems,key)) return key;
  if (key!=='custom'||typeof customName!=='string') return '';
  const value=customName.normalize('NFKC').trim();
  return value.length&&value.length<=32&&/^[\p{L}\p{N}\s·+()\-]+$/u.test(value)?'custom:'+value:'';
}

export function catalogFeatures(record) {
  const text=normalize(record.title);
  const common=Object.keys(patterns).find(key=>patterns[key].test(text));
  const name=text.replace(colorPattern,'').replace(/^[浅深]|磨砂|亮面|哑光|透明/g,'').slice(0,32);
  return {...record,itemKey:record.itemKey||common||itemCategory('custom',name),
    color:text.match(colorPattern)?.[1]??'',finish:/磨砂|哑光/.test(text)?'matte':/亮面|镜面|光面/.test(text)?'glossy':'unknown'};
}
export const storyText='昨天从图书馆三楼出来，经过二食堂后发现黑色磨砂耳机盒丢了。';
export const storyIntake={
  title:'黑色磨砂耳机盒',itemKey:'earbud-case',color:'黑',finish:'matte',foundAt:'c2',
  custodyAt:'mingzhi',proof:'K17',
};

function dayOffset(value,offset) {
  const date=new Date(value+'T00:00:00Z');
  date.setUTCDate(date.getUTCDate()+offset);
  return date.toISOString().slice(0,10);
}

export function parseTrackerText(text,turn=null,today=todayAtCampus()) {
  const body=normalize(text);
  const itemKey=Object.keys(patterns).find(key=>patterns[key].test(body))
    ??Object.keys(patterns).find(key=>turn?.item&&patterns[key].test(turn.item));
  const color=body.match(colorPattern)?.[1]??'';
  const finish=/磨砂|哑光/.test(body)?'matte':/亮面|镜面|光面/.test(body)?'glossy':'unknown';
  const matched=locationResults(text).flatMap(place=>{
    const at=[place.name,...place.aliases].map(alias=>body.indexOf(normalize(alias))).filter(i=>i>=0);
    return at.length?[{id:place.id,at:Math.min(...at)}]:[];
  }).sort((a,b)=>a.at-b.at);
  const date=text.match(/\d{4}-\d{2}-\d{2}/)?.[0]??dayOffset(today,/前天/.test(text)?-2:/昨/.test(text)?-1:0);
  return {itemKey:itemKey??'',color,finish,firstPlace:matched[0]?.id??'',
    lastPlace:matched.at(-1)?.id??'',date};
}

export function seedIntakes(track) {
  const date=track.date;
  const nearby=[track.lastPlace,track.firstPlace,'c2'].find(Boolean);
  const other=nearby==='c2'?'c1':'c2';
  return [
    {id:'seed-glossy',title:'黑色亮面耳机盒',itemKey:'earbud-case',color:'黑',finish:'glossy',foundAt:nearby,custodyAt:'mingzhi',date},
    {id:'seed-white',title:'白色磨砂耳机盒',itemKey:'earbud-case',color:'白',finish:'matte',foundAt:nearby,custodyAt:'clinic',date},
    {id:'seed-before',title:'黑色磨砂耳机盒',itemKey:'earbud-case',color:'黑',finish:'matte',foundAt:other,custodyAt:'clinic',date:dayOffset(date,-1)},
    {id:'seed-umbrella',title:'蓝色折叠伞',itemKey:'umbrella',color:'蓝',finish:'unknown',foundAt:'c2',custodyAt:'mingzhi',date},
    {id:'seed-keys',title:'银色钥匙扣',itemKey:'keys',color:'银',finish:'unknown',foundAt:'mingzhi',custodyAt:'clinic',date},
  ];
}

export function compareTrackerFeatures(track,item) {
  const reasons=[], conflicts=[];
  let score=0;
  const a=normalize(itemName(track.itemKey)), b=normalize(itemName(item.itemKey));
  const customMatch=track.itemKey?.startsWith('custom:')&&item.itemKey?.startsWith('custom:')&&
    (a===b||(a.length>=2&&b.length>=2&&(a.includes(b)||b.includes(a))));
  if (track.itemKey!==item.itemKey&&!customMatch) conflicts.push('物品类别不同');
  else {reasons.push('物品类别一致');score+=30;}
  if (track.color&&item.color) {
    if (track.color!==item.color) conflicts.push(`颜色冲突 · 报失为${track.color}色，拾获为${item.color}色`);
    else {reasons.push('颜色一致');score+=20;}
  }
  if (track.finish!=='unknown'&&item.finish!=='unknown') {
    if (track.finish!==item.finish) conflicts.push(`表面冲突 · 报失为${finishes[track.finish]}，拾获为${finishes[item.finish]}`);
    else {reasons.push('表面材质一致');score+=20;}
  }
  if (item.date<track.date) conflicts.push('拾获时间早于报失描述的遗失日期');
  else if (item.date===track.date) {reasons.push('日期一致');score+=10;}
  else reasons.push('拾获在遗失日期之后');
  if (item.foundAt===track.lastPlace||item.foundAt===track.firstPlace) {
    reasons.push('发现地点与经过地点一致');
    score+=20;
  }
  return {result:conflicts.length?'excluded':'candidate',score,reasons,conflicts};
}
