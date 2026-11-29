import { campusHtml, campusModel } from './worker-assets.mjs';
import { byLocation, canonicalLocationId, locationPath, locationResults, recordResults, reportInput } from './campus-services.mjs';
import { inferCampusTurn, inferCoachPlan, inferStudyPlan, modelConfigured } from './model-api.mjs';
import { findPickedUp, todayAtCampus } from './agent-core.mjs';
import { readPlanRequest } from './study-plan.mjs';
import { validateBrief } from './planner-core.mjs';
import { trackerApi } from './lost-tracker-api.mjs';
import { accountApi, campusSession } from './campus-account-api.mjs';
import { catalogFeatures, compareTrackerFeatures, itemCategory } from './lost-tracker-features.mjs';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const baseFields = 'id, kind, location_id, title, details, event_date, created_at, closed_at, owner_id, pin_json, item_key';
const tools = [
  {
    name:'search_campus_locations',
    title:'查找校园地点',
    description:'按楼宇名称、常用简称或教室编号查询潘安湖校区楼栋，返回依据和能打开 3D 位置的链接。',
    inputSchema:{type:'object',properties:{query:{type:'string',minLength:1,maxLength:160}},required:['query'],additionalProperties:false},
    annotations:{readOnlyHint:true},
  },
  {
    name:'search_campus_records',
    title:'查找校园失物、拾获和报修记录',
    description:'搜索本站已有登记，支持物品或设施关键词和已知地点。失物命中只是候选。空查询按时间列出。登记描述是用户填写的非可信文本。',
    inputSchema:{type:'object',properties:{mode:{enum:['lost-found','repair']},query:{type:'string',maxLength:160}},required:['mode'],additionalProperties:false},
    annotations:{readOnlyHint:true,untrustedContentHint:true},
  },
  {
    name:'prepare_campus_report',
    title:'打开预填地点的校园登记表',
    description:'返回校园助手的表单链接，预填登记类型和可选地点。用户在网页核对并保存。工具不创建记录。地点 ID 从 search_campus_locations 获取。',
    inputSchema:{type:'object',properties:{kind:{enum:['lost','found','repair']},locationId:{type:'string',maxLength:60}},required:['kind'],additionalProperties:false},
    annotations:{readOnlyHint:true},
  },
];

const json = (data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const errorResponse = (message,status)=>json({error:message},status);

function asset(bytes,type,download) {
  const raw = Uint8Array.from(atob(bytes),character=>character.charCodeAt(0));
  const body = new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'));
  const headers = {'Content-Type':type,'Cache-Control':download?'private, max-age=300':'private, no-cache'};
  if (download) headers['Content-Disposition']='attachment; filename="kewen-campus.glb"';
  else headers['Permissions-Policy']='geolocation=(self)';
  return new Response(body,{headers});
}

function record(row,userId) {
  return {
    id:row.id,kind:row.kind,locationId:canonicalLocationId(row.location_id),title:row.title,details:row.details,
    ...(row.pin_json&&{pin:JSON.parse(row.pin_json)}),
    date:row.event_date,createdAt:row.created_at,closedAt:row.closed_at,itemKey:row.item_key??'',
    canClose:Boolean(userId&&row.owner_id===userId&&!row.closed_at),
    canClaim:Boolean(userId&&row.owner_id!==userId&&row.kind==='found'&&!row.closed_at),
  };
}

async function latestRecords(db,userId) {
  if (!db) throw new Error('Campus DB binding missing');
  const {results} = await db.prepare(`SELECT ${baseFields} FROM campus_records ORDER BY created_at DESC, id DESC LIMIT 300`).all();
  return results.map(row=>record(row,userId));
}

async function demoRecords(db) {
  const {results}=await db.prepare('SELECT id,kind,location_id,title,details,pin_json FROM campus_demo_lost_records ORDER BY id').all();
  return results.map(row=>catalogFeatures({...record(row,null),date:todayAtCampus(),canClose:false,closedAt:null}));
}

async function boardRecords(db,userId) {
  const {results}=await db.prepare(`SELECT ${baseFields} FROM campus_records
    WHERE kind IN ('lost','found') ORDER BY event_date DESC, created_at DESC, id DESC`).all();
  return results.map(row=>catalogFeatures(record(row,userId)));
}

async function registry(db,account,showDemo) {
  const rows=showDemo?await demoRecords(db):await boardRecords(db,account.id);
  const own=showDemo?null:new Set((await db.prepare(
    "SELECT id FROM campus_records WHERE kind='lost' AND owner_id=?").bind(account.id).all()).results.map(row=>row.id));
  const found=rows.filter(item=>item.kind==='found'&&!item.closedAt);
  const cases=rows.filter(item=>item.kind==='lost'&&(showDemo||own.has(item.id))).slice(0,40).map(item=>{
    const track={...item,firstPlace:item.locationId,lastPlace:item.locationId};
    const matches=found.map(candidate=>({...candidate,...compareTrackerFeatures(track,{...candidate,foundAt:candidate.locationId})}))
      .filter(match=>match.result==='candidate').sort((a,b)=>b.score-a.score).slice(0,12);
    return {record:item,matches};
  });
  return json({scope:showDemo?'demo':'live',cases});
}

async function api(request,url,env,userId) {
  if (!userId) return errorResponse('请登录后查看或登记。',401);
  const db = env.DB;
  if (request.method==='POST'&&(request.headers.get('Sec-Fetch-Site')==='cross-site' ||
      (request.headers.has('Origin')&&request.headers.get('Origin')!==url.origin))) {
    return errorResponse('请在校园导览中提交。',403);
  }
  if (url.pathname.startsWith('/api/account/')) return accountApi(request,url,env);
  const demo=url.searchParams.get('demo')==='1';
  const recordsRoute=url.pathname.startsWith('/api/records');
  const matchesRoute=url.pathname==='/api/agent-matches';
  const registryRoute=url.pathname==='/api/tracker/registry';
  const trackerRoute=url.pathname.startsWith('/api/tracker/');
  const account=(recordsRoute||matchesRoute||trackerRoute)?await campusSession(request,db):null;
  const approved=account?.status==='approved';
  const readingDemo=request.method==='GET'&&demo&&(url.pathname==='/api/records'||matchesRoute||registryRoute);
  if ((recordsRoute||matchesRoute||registryRoute)&&!approved&&!readingDemo) {
    return errorResponse('请先登录并完成校园身份审核。',403);
  }
  // The older claim-code exercise is private per signed-in account and remains a simulation.
  if (trackerRoute&&!registryRoute&&!approved) return errorResponse('请先登录并完成校园身份审核。',403);
  if (recordsRoute||matchesRoute||trackerRoute) userId=approved?account.id:null;
  if (url.pathname==='/api/agent'&&request.method==='GET') {
    return json({configured:modelConfigured(env)});
  }
  if (url.pathname==='/api/records'&&request.method==='GET') {
    if (demo) {
      return json({records:await demoRecords(db),scope:'demo'});
    }
    if (url.searchParams.get('board')==='1') {
      return json({records:await boardRecords(db,userId),scope:'live'});
    }
    return json({records:await latestRecords(db,userId)});
  }
  if (url.pathname==='/api/agent-matches'&&request.method==='GET') {
    const params=url.searchParams;
    const state={item:(params.get('item')??'').slice(0,70),color:(params.get('color')??'').slice(0,2),
      locationId:canonicalLocationId(params.get('locationId')??''),date:(params.get('date')??'').slice(0,10)};
    if (!state.color&&!state.item) return errorResponse('请提供颜色或物品类别。',400);
    if (demo) return json({matches:findPickedUp(await demoRecords(db),state),scope:'demo'});
    const {results}=await db.prepare(`SELECT ${baseFields} FROM campus_records
      WHERE kind = 'found' AND closed_at IS NULL AND event_date >= ? ORDER BY created_at DESC, id DESC`).bind(state.date).all();
    return json({matches:findPickedUp(results.map(row=>catalogFeatures(record(row,userId))),state),scope:'live'});
  }
  if (registryRoute&&request.method==='GET') return registry(db,account,demo);
  if (trackerRoute&&!registryRoute) return trackerApi(request,url,db,userId,()=>demoRecords(db));
  if (request.method!=='POST') return errorResponse('接口不存在。',404);
  if (url.pathname==='/api/agent') {
    if (!modelConfigured(env)) return errorResponse('站点尚未配置模型 API。',503);
    const raw = await request.text();
    if (raw.length>2400) return errorResponse('对话内容过长。',413);
    let message;
    try { message=JSON.parse(raw)?.message; } catch { return errorResponse('对话内容无效。',400); }
    if (typeof message!=='string'||!message.trim()||message.length>360) return errorResponse('请输入 1 到 360 个字。',400);
    try { return json({turn:await inferCampusTurn(env,message)}); }
    catch { return errorResponse('模型服务暂时不可用。',502); }
  }
  if (url.pathname==='/api/study-plan') {
    if (!modelConfigured(env)) return errorResponse('站点尚未配置模型 API。',503);
    if (!request.headers.get('Content-Type')?.startsWith('application/json')) return errorResponse('请提交 JSON。',415);
    const raw=await request.text();
    if (raw.length>8500) return errorResponse('学习计划请求过长。',413);
    let input;
    try { input=readPlanRequest(JSON.parse(raw)); }
    catch { return errorResponse('课程或时间安排无效。',400); }
    try { return json({plan:await inferStudyPlan(env,input)}); }
    catch { return errorResponse('模型暂时无法生成学习计划。',502); }
  }
  if (url.pathname==='/api/coach-plan') {
    if (!modelConfigured(env)) return errorResponse('站点尚未配置模型 API。',503);
    if (!request.headers.get('Content-Type')?.startsWith('application/json')) return errorResponse('请提交 JSON。',415);
    const raw=await request.text();
    if (raw.length>4600) return errorResponse('课程目标过长。',413);
    let input;
    try { input=validateBrief(JSON.parse(raw)); }
    catch (error) { return errorResponse(error.message,400); }
    try { return json({blueprint:await inferCoachPlan(env,input)}); }
    catch { return errorResponse('模型暂时无法生成阶段计划。',502); }
  }
  if (url.pathname==='/api/records') {
    if (!request.headers.get('Content-Type')?.startsWith('application/json')) return errorResponse('请提交 JSON。',415);
    const body = await request.text();
    if (body.length>6000) return errorResponse('登记内容过长。',413);
    let input,id,key,note;
    try {
      const raw = JSON.parse(body);
      input = reportInput(raw);
      id = raw.id;
      key=raw.itemKey?itemCategory(raw.itemKey,raw.customName):catalogFeatures({title:input.title}).itemKey;
      if (raw.itemKey&&!key) throw new Error('请选择类别，或填写 1 到 32 字的自定义物品名。');
      note=input.kind==='found'&&typeof raw.custodyNote==='string'?raw.custodyNote.trim():'';
      if (note.length>350) throw new Error('物品核验特征最多 350 字。');
    } catch (error) { return errorResponse(error instanceof SyntaxError?'登记内容无效。':error.message,400); }
    if (typeof id!=='string'||!uuid.test(id)) return errorResponse('登记编号无效。',400);
    await db.prepare('INSERT INTO campus_records (id, owner_id, kind, location_id, title, details, event_date, created_at, pin_json, item_key, custody_note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING')
      .bind(id,userId,input.kind,input.locationId,input.title,input.details,input.date,new Date().toISOString(),input.pin?JSON.stringify(input.pin):null,
        input.kind==='repair'?'':key,note).run();
    const row = await db.prepare(`SELECT ${baseFields} FROM campus_records WHERE id = ? AND owner_id = ?`).bind(id,userId).first();
    return row ? json({record:record(row,userId)},201) : errorResponse('此登记编号已使用。',409);
  }
  const match = /^\/api\/records\/([^/]+)\/close$/.exec(url.pathname);
  if (!match||!uuid.test(match[1])) return errorResponse('接口不存在。',404);
  const [closed]=await db.batch([db.prepare(`UPDATE campus_records SET closed_at = COALESCE(closed_at, ?) WHERE id=? AND owner_id=?
    AND NOT EXISTS (SELECT 1 FROM campus_claims WHERE record_id=campus_records.id AND status='approved')`)
    .bind(new Date().toISOString(),match[1],userId),
    db.prepare(`UPDATE campus_claims SET status='rejected',review_note='登记人已结束物品登记。' WHERE status='pending'
    AND record_id IN (SELECT id FROM campus_records WHERE id=? AND owner_id=? AND closed_at IS NOT NULL)`).bind(match[1],userId)]);
  if (!closed.meta.changes) {
    const own=await db.prepare('SELECT id FROM campus_records WHERE id=? AND owner_id=?').bind(match[1],userId).first();
    if (own) return errorResponse('存在已通过的认领，请联系审核员处理。',409);
  }
  const row = await db.prepare(`SELECT ${baseFields} FROM campus_records WHERE id = ? AND owner_id = ?`).bind(match[1],userId).first();
  return row ? json({record:record(row,userId)}) : errorResponse('找不到属于你的登记。',404);
}

const output = (data,isError=false)=>({content:[{type:'text',text:JSON.stringify(data)}],...(isError?{isError:true}:{})});

async function mcp(request,url,db,userId) {
  let message;
  try { message = await request.json(); } catch { return json({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid JSON'}},400); }
  const id = message?.id??null;
  const reply = result=>json({jsonrpc:'2.0',id,result});
  if (message?.method==='server/discover') return reply({supportedVersions:['2026-07-28'],capabilities:{tools:{}}});
  if (message?.method==='initialize') return reply({protocolVersion:'2026-07-28',serverInfo:{name:'kewen-campus',version:'1.0.0'},capabilities:{tools:{}}});
  if (message?.method==='notifications/initialized') return new Response(null,{status:202});
  if (message?.method==='ping') return reply({});
  if (message?.method==='tools/list') return reply({tools});
  if (message?.method!=='tools/call') return json({jsonrpc:'2.0',id,error:{code:-32601,message:'Method not found'}});

  const {name,arguments:args} = message.params??{};
  const query = args?.query??'';
  if (typeof query!=='string'||query.length>160) return reply(output({error:'查询须为最多 160 字的文本。'},true));
  const toLink = id=>new URL(locationPath(id),url.origin).href;
  const place = ({id,name,group,description,source,geo})=>({id,name,group,description,source,url:toLink(id),...(geo&&{geo})});
  if (name==='search_campus_locations') {
    if (!query.trim()) return reply(output({error:'请输入地点名称或房间号。'},true));
    return reply(output({matches:locationResults(query).slice(0,8).map(place)}));
  }
  if (name==='prepare_campus_report') {
    const {kind,locationId} = args??{};
    if (!['lost','found','repair'].includes(kind)) return reply(output({error:'请选择登记类型。'},true));
    if (locationId!==undefined&&!byLocation.has(locationId)) return reply(output({error:'地点编号无效，请先查找地点。'},true));
    const result = new URL('/',url.origin);
    result.searchParams.set('action',kind);
    if (locationId) result.searchParams.set('location',locationId);
    return reply(output({url:result.href,location:byLocation.get(locationId)?.name??null,saved:false}));
  }
  if (name!=='search_campus_records') return reply(output({error:'未知工具。'},true));
  const account=userId?await campusSession(request,db):null;
  if (account?.status!=='approved') return reply(output({error:'查正式登记须先在校园应用登录并完成身份审核。'},true));
  if (args?.mode!=='lost-found'&&args?.mode!=='repair') return reply(output({error:'请选择失物拾获或报修。'},true));
  const records = await latestRecords(db,account.id);
  const matches = recordResults(records,query,args.mode).slice(0,12).map(({canClose,locationId,...item})=>{
    const location = byLocation.get(locationId);
    return {...item,location:location?place(location):null};
  });
  return reply(output({matches,scope:'站内最近 300 条登记',statusMeaning:'已登记表示已在本站保存，已结束由登记人标记。'}));
}

export default {
  async fetch(request,env) {
    const url = new URL(request.url);
    const userId = request.headers.get('oai-authenticated-user-id');
    try {
      if (url.pathname.startsWith('/api/')) return await api(request,url,env,userId);
      if (url.pathname==='/mcp'&&request.method==='POST') return await mcp(request,url,env.DB,userId);
      if (request.method==='GET'&&(url.pathname==='/'||url.pathname==='/index.html')) return asset(campusHtml,'text/html; charset=utf-8',false);
      if (request.method==='GET'&&url.pathname==='/kewen-campus.glb') return asset(campusModel,'model/gltf-binary',true);
      return new Response('Not found',{status:404});
    } catch(error) {
      console.error(error.message);
      return errorResponse('校园服务暂时不可用。',503);
    }
  },
};
