import { byLocation, locationResults, normalize } from './campus-services.mjs';

const intents = ['lost','found','repair','location','status',''];
const fields = {item:70,color:12,place:48,date:16,detail:170,ticket:24};
const colors = ['黑','白','灰','银','红','粉','蓝','黄','绿','橙','紫','棕','米'];

export const turnSchema = {
  type:'object',
  properties:{
    intent:{type:'string',enum:intents},
    ...Object.fromEntries(Object.keys(fields).map(key=>[key,{type:'string'}])),
  },
  required:['intent',...Object.keys(fields)],additionalProperties:false,
};

export const modelInstructions = [
  '你从一条中文校园对话提取字段，只输出一个符合给定格式的 JSON 对象。',
  '意图只选 lost（失物查找/报失）、found（拾获登记）、repair（报修）、location（找地点）、status（查单号）、空串（只补充前文）。',
  '只抽取当前用户明确提供或修改的内容，缺失字段填空串。不要猜地点、日期、状态或编造数据库结果。',
  'item 是物品或故障设施的简短类别，color 是颜色，place 是建筑名或楼号，date 是明确的日期表达，detail 是楼层、入口、故障或其他辨认信息，ticket 是登记号。',
  '示例「昨晚在二食堂丢了黑色耳机」输出 {"intent":"lost","item":"耳机","color":"黑色","place":"二食堂","date":"昨晚","detail":"","ticket":""}。',
  '示例「是白色的」输出 {"intent":"","item":"","color":"白色","place":"","date":"","detail":"","ticket":""}。',
  '示例「G1四楼走廊的灯不亮」输出 {"intent":"repair","item":"照明灯","color":"","place":"G1","date":"","detail":"四楼走廊，灯不亮","ticket":""}。',
].join('\n');

export function readAgentRequest(value) {
  const {message,context}=value??{};
  if (typeof message!=='string'||!message.trim()||message.length>360) throw Error('请输入 1 到 360 个字。');
  const prior=context&&typeof context==='object'&&!Array.isArray(context)
    ?Object.fromEntries(['intent','item','color','place'].filter(key=>typeof context[key]==='string'&&context[key])
      .map(key=>[key,context[key].slice(0,70)])):undefined;
  return {message:message.trim(),context:prior};
}

export function modelMessages(message,context) {
  return [{role:'system',content:modelInstructions+
    '\n如果提供了已知对话状态，仅用来理解当前消息，仍只输出本轮新增或变更的字段。'},
    {role:'user',content:JSON.stringify({当前消息:message,已知对话状态:context})}];
}

export function cleanTurn(value) {
  const raw = typeof value==='string' ? JSON.parse(value.trim()) : value;
  if (!raw || typeof raw!=='object' || Array.isArray(raw) || !intents.includes(raw.intent)) {
    throw new Error('模型没有返回有效的校园任务字段。');
  }
  return {
    intent:raw.intent,
    ...Object.fromEntries(Object.entries(fields)
      .map(([key,length])=>[key, typeof raw[key]==='string'?raw[key].trim().slice(0,length):''])),
  };
}

const empty = {intent:'',item:'',color:'',locationId:'',date:'',detail:'',ticket:''};
export const blankState = () => ({...empty});
export const todayAtCampus = () => new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
const knownItems = ['校园卡','学生证','耳机盒','耳机','充电宝','保温杯','水杯','雨伞','钥匙扣','钥匙','眼镜盒','眼镜','手机','钱包','书包',
  '电梯','漏水','投影仪','插座','水龙头','空调','门锁','照明灯','路灯','灯','风扇','洗衣机'];
const datePattern = /\d{4}-\d{2}-\d{2}|前晚|前天|昨晚|昨天|今早|今晚|今天|刚才|刚刚/;
const ticketPattern = /\bKW-[0-9a-f]{8}\b/i;
const correction = /(?:改成|改为|记错|说错|是|其实|换成|不是)/;
const locationRequest = /在哪|哪里|怎么走|我在(?:哪|哪里)|找(?:一下)?(?:教[一二三]|方湖|图书馆)/;

function campusDate(value, today) {
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(value+'T00:00:00Z');
    return Number.isFinite(date.valueOf())&&date.toISOString().slice(0,10)===value?value:'';
  }
  const offset = /前/.test(value)?2:/昨/.test(value)?1:0;
  if (!datePattern.test(value)) return '';
  const date = new Date(today+'T00:00:00Z');
  date.setUTCDate(date.getUTCDate()-offset);
  return date.toISOString().slice(0,10);
}

export function advanceTurn(previous, message, parsed, context = {}) {
  const text = message.normalize('NFKC').trim();
  const turn = parsed?cleanTurn(parsed):null;
  const ticket = text.match(ticketPattern)?.[0].toUpperCase();
  const matches = locationResults(text);
  const normalizedText = normalize(text);
  const direct = matches.filter(place=>[place.name,...place.aliases].some(name=>normalizedText.includes(normalize(name))));
  const namedBuilding = direct.find(place=>!place.area);
  // A generic floor description cannot move an existing draft to another building.
  const chosen = namedBuilding&&namedBuilding.id!=='gewu'?namedBuilding:direct[0];
  const known = knownItems.find(item=>text.toLowerCase().includes(item)) ?? (/airpods/i.test(text)?'耳机':/双肩包|背包/.test(text)?'书包':'');
  const phrase=text.match(/(?:掉了|丢了|遗失了?|捡到|拾到|帮我找(?:一下)?|找一下)(?:一[件个把副支本]|[件个把副支本])?(?:[黑白灰银红粉蓝黄绿橙紫棕米]色(?:的)?)?([^。。，！？,？!\s]{2,25})/)?.[1];
  const custom=phrase?.replace(/(?:在哪里|在哪|有人捡到吗|有没有|怎么办|附近|吗)$/, '');
  const customItem=custom&&custom.length>=2&&!/^(?:东西|物品|失物|一个)$/.test(custom)?custom:'';
  const colorMatches = [...text.matchAll(new RegExp('('+colors.join('|')+')色','g'))];
  const color = colorMatches.at(-1)?.[0];
  const fault = /坏了|不亮|故障|坏掉|不工作|断电|渗水|漏水|打不开|锁不上|卡住|失灵|维修|报修/;
  const explicit = ticket&&/查|状态|进度/.test(text) ? 'status'
    : /丢了|掉了|遗失|报失|找失物|找回|有人(?:捡到|拾到)|是否(?:捡到|拾获)/.test(text) ||
      ((color||known||customItem&&!chosen)&&/查|找|看看/.test(text)&&!/捡到|拾到|登记/.test(text)) ||
      (!previous.intent&&color&&/^(?:[黑白灰银红粉蓝黄绿橙紫棕米]色)(?:的)?(?:东西|物品)?$/.test(text)) ? 'lost'
    : /捡到|拾到|拾获/.test(text) ? 'found'
    : fault.test(text) ? 'repair' : locationRequest.test(text)?'location':'';
  const newLoss=/丢了|掉了|我遗失了|^(?:请)?帮我找|^找一下/.test(text);
  const fresh = explicit&&previous.intent&&(explicit!==previous.intent||newLoss&&explicit==='lost');
  const state = fresh?blankState():{...previous};
  state.intent = explicit || state.intent || turn?.intent || (chosen?'location':'');
  if (ticket) state.ticket=ticket;
  if (chosen) state.locationId=chosen.id;
  if (!chosen&&!state.locationId&&byLocation.has(context.placeId)
      && (state.intent==='repair'||/这里|当前位置|我这儿/.test(text))) state.locationId=context.placeId;
  const extractedItem = turn?.item&&text.includes(turn.item)&&!/(?:东西|物品|不明|未知)/.test(turn.item)?turn.item:'';
  if (extractedItem||known||(customItem&&/^(lost|found)$/.test(state.intent))) state.item=known||extractedItem||customItem;
  if (state.item==='灯') state.item='照明灯';
  if (color) state.color=color;
  const date = campusDate(text.match(datePattern)?.[0], context.today??todayAtCampus());
  if (date) state.date=date;
  if (state.intent==='repair') {
    const detail = text.match(/(?:[一二三四五六七八九十\d]+楼|楼梯|走廊|入口|门口|教室|厕所|洗手间|室外|路边)[^，。！？,]{0,28}/)?.[0];
    const previousFault = state.detail.includes('｜')?state.detail.split('｜').at(-1):state.detail;
    if (detail) state.detail=[detail, fault.test(text)?text.slice(0,130):previousFault].filter(Boolean).join('｜').slice(0,250);
    else if (fault.test(text)) state.detail=text.slice(0,150);
  } else if (!correction.test(text)&&turn?.detail&&text.includes(turn.detail)) {
    state.detail=turn.detail;
  }
  return state;
}

export const ticketFor = record => 'KW-'+record.id.slice(0,8).toUpperCase();

export function nextAction(state) {
  if (state.intent==='status') return state.ticket ? {tool:'查登记状态',lookup:state.ticket} : {question:'把登记号发给我，例如 KW-1234ABCD。'};
  if (state.intent==='location') return state.locationId ? {tool:'查校园地点',location:state.locationId} : {question:'你想找哪栋楼或哪个房间？'};
  if (state.intent==='repair') {
    if (!state.item || !state.detail) return {question:'什么设施出了问题？可以说「灯不亮」或「水龙头漏水」。'};
    if (!state.locationId) return {question:'在哪栋楼或哪个地标附近？也可以点「使用我的位置」或在地图选点。'};
    if (!/楼层|[一二三四五六七八九十\d]+楼|走廊|入口|门口|楼梯|教室|厕所|洗手间|室外|路边/.test(state.detail)) {
      return {question:'请补充楼层或附近位置，例如「四楼走廊」或「楼外入口旁」。'};
    }
    return {tool:'生成报修草稿',draft:{kind:'repair',locationId:state.locationId,title:state.item,details:state.detail,date:state.date||todayAtCampus()}};
  }
  if (state.intent==='lost'&&(state.item||state.color)) {
    const draft=state.item?{kind:'lost',locationId:state.locationId,title:state.color+state.item,details:state.detail,date:state.date}:null;
    return {tool:'查询拾获记录',search:true,draft,clarify:!state.item?
      '可以再告诉我物品类别或遗失地点，我会缩小范围。':!state.locationId?'补充遗失地点，我可以把附近的登记排在前面。':''};
  }
  if (state.intent==='found'||state.intent==='lost') {
    if (!state.item) return {question:'是什么物品？可以说「黑色耳机」或「蓝色保温杯」。'};
    if (!state.locationId) return {question:'大概在哪丢失或拾获？可输入楼名，也可在地图选点。'};
    const draft = {kind:state.intent,locationId:state.locationId,title:state.color+state.item,details:state.detail,date:state.date};
    return draft.date?{tool:'生成拾获草稿',draft}:{question:'是哪一天捡到的？可以说「今天」。'};
  }
  return {question:'可以描述一件失物、设施故障，或说出要查的楼栋。'};
}

export function findPickedUp(records,state) {
  if (!state.item&&!state.color) return [];
  const aliases={耳机:['耳机','airpods','耳塞'],耳机盒:['耳机盒','充电盒'],钥匙扣:['钥匙扣'],
    雨伞:['雨伞','折叠伞','遮阳伞'],水杯:['水杯','水壶','保温杯'],书包:['书包','背包','双肩包']};
  const terms=(aliases[state.item]??[state.item]).map(normalize);
  const stated=value=>colors.filter(color=>value.includes(color+'色')||
    new RegExp(color+'(?:耳机|钥匙|雨伞|水杯|书包|背包|眼镜|手机|钱包|充电宝)').test(value));
  return records.filter(item=>item.kind==='found'&&!item.closedAt).flatMap(item=>{
    const title=normalize(item.title), body=title+normalize(item.details)+
      (item.itemKey?.startsWith('custom:')?normalize(item.itemKey.slice(7)):'');
    if (state.item&&!terms.some(term=>body.includes(term))) return [];
    if (state.date&&item.date<state.date) return [];
    const titleColors=stated(title), recorded=titleColors.length?titleColors:stated(body);
    const colorMatches=recorded.includes(state.color[0]);
    if (state.color&&!colorMatches&&(recorded.length||!state.item)) return [];
    const reasons = state.item?['物品相符']:[];
    if (state.locationId&&item.locationId===state.locationId) reasons.push('地点相符');
    if (state.color) reasons.push(colorMatches?'颜色相符':'颜色待核对');
    if (state.date&&item.date===state.date) reasons.push('日期相符');
    return [{item,reasons}];
  }).sort((a,b)=>b.reasons.length-a.reasons.length||b.item.date.localeCompare(a.item.date)).slice(0,state.item?4:8);
}
