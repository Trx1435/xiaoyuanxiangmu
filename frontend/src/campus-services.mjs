import { categories, places } from './places.mjs';

const names = new Map(categories.map(category=>[category.id,category.name]));
const aliases = {
  gate:['南门','校南门'], fanghu:['方湖桥'], c1:['一食堂','一餐','食堂一'],
  c2:['二食堂','二餐','食堂二'], field:['操场','田径场'], clinic:['医务室','卫生室'],
  training:['实训中心','工程实训中心'], auditorium:['明志楼报告厅'],
  mingzhi:['图书馆','图文信息中心'], fenghua:['大活','大学生活动中心','大学生文化活动中心'],
  zhiguang:['教一','教学一号楼','一号教学楼','教1'],
  duxing:['教二','教学二号楼','二号教学楼','教2'],
  gewu:['教三','教学三号楼','三号教学楼','教3','教三415','415室'],
  'west-gate':['西大门','西北门','校西门'],
  farmland:['农业中心','田','农田','农业用地'],
  'north-road':['北路','北侧道路','宿舍后面的大路'],
  'basket-north':['北篮球场','体育场北边篮球场'],
  'basket-south':['南篮球场','体育场南边篮球场'],
  tennis:['体育场南网球场','南网球场'],
  'teaching-garden':['花园','弘毅博学间花园','弘毅楼博学楼花园','博学楼弘毅楼之间的花园','方湖桥东侧花园'],
  jiangxin:['降心楼','匠新楼'],
};

const sketchLocations = new Set(['west-gate','farmland','north-road','training','zhiguang','duxing','gewu',
  'hongyi','jinggong','boxue','jiangxin','basket-north','basket-south','tennis','teaching-garden','fanghu']);
const outdoor = places.map(({id,name,category,description,shortName,geo})=>({
  id,name,description,group:names.get(category),aliases:shortName?[shortName,shortName+'楼',shortName[0]+'组团']:aliases[id]??[],
  source:sketchLocations.has(id)?'校园现场反馈':'校园导览图',...(geo&&{geo}),
}));
export const locations = outdoor;
export const byLocation = new Map(locations.map(location=>[location.id,location]));
export const canonicalLocationId=id=>/^indoor-(?:lobby|corridor|415|elevator)$/.test(id)?'gewu':
  id==='g-study'?'dorm-g1':id;
export const recordKinds = {lost:'失物',found:'拾获',repair:'报修'};
const kindKeys = Object.keys(recordKinds);

export const normalize = (value) => value.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu,'');
const searchable = locations.map(location=>({
  location, terms:[location.name,...location.aliases].map(normalize),
}));

export function locationResults(query) {
  const text = normalize(query);
  if (!text) return [];
  const shortened = text.replace(/^(请问|帮我找一下|帮我找|我想去|想去|我在|从)/,'')
    .replace(/(在哪儿|在哪里|怎么走|怎么去|在哪|的位置|在哪边|附近|吗|呀)+$/,'');
  if (!shortened) return [];
  return searchable.map(({location,terms})=>{
    const score = terms.reduce((best,term)=>{
      if (shortened===term) return Math.max(best,100+term.length);
      if (term.length>1 && shortened.includes(term)) return Math.max(best,60+term.length);
      if (shortened.length>1 && term.includes(shortened)) return Math.max(best,20+shortened.length);
      return best;
    },0);
    return {location,score};
  }).filter(result=>result.score>0).sort((a,b)=>b.score-a.score)
    .map(({location})=>location);
}

const keywordGroups = [
  ['校园卡','学生卡','一卡通'], ['耳机','airpods','耳塞'], ['充电宝','移动电源'],
  ['水杯','水壶','保温杯'], ['书包','背包','双肩包'], ['钥匙','门禁钥匙'],
  ['雨伞','遮阳伞'], ['手机','iphone'], ['眼镜','镜盒'], ['钱包','卡包'],
  ['路灯','照明','灯坏','灯不亮','灯光'], ['空调','暖气'], ['投影仪','投影','多媒体'],
  ['电梯','升降梯'], ['漏水','渗水','滴水'], ['插座','电源插孔'],
];
const colors = ['黑','白','红','蓝','黄','绿','紫','粉','灰','银','棕'];

export function recordResults(records, query, mode) {
  const scope = (mode==='repair' ? records.filter(row=>row.kind==='repair') :
    records.filter(row=>row.kind==='found'||row.kind==='lost'));
  const text = normalize(query);
  if (!text) return scope;
  const compact = text.replace(/(帮我|能否|有没有|有人|我|今天|昨天|刚刚|在|丢了|捡到|在哪里|附近|找一下|查一下|请问|吗)/g,'');
  const desired = locationResults(query).slice(0,2);
  const terms = keywordGroups.filter(group=>group.some(word=>text.includes(word)));
  const matchingColors = colors.filter(color=>text.includes(color+'色'));
  return scope.map(row=>{
    const body = normalize(row.title+row.details+(row.itemKey?.startsWith('custom:')?row.itemKey.slice(7):''));
    const place = byLocation.get(row.locationId);
    const label = normalize(place?.name??'');
    const match = terms.filter(group=>group.some(word=>body.includes(word))).length;
    const span = compact && (body.includes(compact)||label.includes(compact)) ? 5 : 0;
    const location = desired.some(item=>item.id===row.locationId) ? 2 : 0;
    const color = matchingColors.some(value=>body.includes(value)) ? 1 : 0;
    const score = match*8 + span + location + color;
    if (terms.length && !match && !span) return {row,score:0};
    if (!terms.length && !span && !location) return {row,score:0};
    return {row,score:score+(row.kind==='found'?1:0)};
  }).filter(result=>result.score>0).sort((a,b)=>b.score-a.score).map(({row})=>row);
}

export function reportInput(data) {
  const kind = data?.kind;
  const locationId = data?.locationId;
  const title = typeof data?.title==='string' ? data.title.trim() : '';
  const details = typeof data?.details==='string' ? data.details.trim() : '';
  const date = data?.date;
  if (!kindKeys.includes(kind)) throw new Error('请选择登记类型。');
  if ((locationId!==''&&!byLocation.has(locationId)) || (!locationId&&kind==='repair')) throw new Error('请选择一个有效地点。');
  if (title.length<2||title.length>70) throw new Error('名称须为 2 到 70 个字。');
  if (details.length>500) throw new Error('补充说明最多 500 个字。');
  if (typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('请选择发生日期。');
  const parsed = new Date(date+'T00:00:00Z');
  if (Number.isNaN(parsed.getTime())||parsed.toISOString().slice(0,10)!==date) throw new Error('日期无效。');
  let pin=null;
  if (data.pin!==undefined&&data.pin!==null) {
    const {latitude,longitude,accuracy}=data.pin;
    if (![latitude,longitude].every(Number.isFinite)||
        latitude<34.337||latitude>34.357||longitude<117.357||longitude>117.377||
        (accuracy!=null&&(!Number.isFinite(accuracy)||accuracy<0||accuracy>160))) {
      throw new Error('红点位置无效，请重新确认。');
    }
    pin={latitude,longitude,accuracy:accuracy??null};
  }
  return {kind,locationId,title,details,date,pin};
}

export function locationPath(locationId) {
  return '/?location='+encodeURIComponent(locationId);
}
