import { byLocation, normalize } from './campus-services.mjs';
import { todayAtCampus } from './agent-core.mjs';
import { compareTrackerFeatures, finishes, itemCategory, trackerColors } from './lost-tracker-features.mjs';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const intakeId=/^(?:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|seed-(?:white|before|glossy|umbrella|keys))$/i;
const caseFields='id,query,item_key AS itemKey,color,finish,first_place AS firstPlace,last_place AS lastPlace,event_date AS date,created_at AS createdAt,closed_at AS closedAt';
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const error=(message,status=400)=>json({error:message},status);
const now=()=>new Date().toISOString();

function validDate(value) {
  if (typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date=new Date(value+'T00:00:00Z');
  return Number.isFinite(+date)&&date.toISOString().slice(0,10)===value;
}

async function digest(trackId,id,kind,value) {
  const bytes=new TextEncoder().encode([trackId,id,kind,normalize(value)].join('|'));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)))
    .map(byte=>byte.toString(16).padStart(2,'0')).join('');
}

async function bodyOf(request) {
  const raw=await request.text();
  if (raw.length>5000) throw new Error('请求内容过长。');
  const data=JSON.parse(raw);
  if (!data||typeof data!=='object'||Array.isArray(data)) throw new Error('请输入登记内容。');
  return data;
}

function fields(data) {
  const itemKey=itemCategory(data.itemKey,data.customName), color=data.color??'', finish=data.finish??'unknown';
  if (!itemKey||!Object.hasOwn(finishes,finish)||!['',...trackerColors].includes(color)) {
    throw new Error('请选择物品类别、颜色和表面特征。');
  }
  return {itemKey,color,finish};
}

function validateCase(data) {
  if (typeof data.id!=='string'||!uuid.test(data.id)) throw new Error('任务编号无效。');
  const query=typeof data.query==='string'?data.query.trim():'';
  if (query.length<2||query.length>360) throw new Error('请描述 2 到 360 字的报失线索。');
  const firstPlace=data.firstPlace||'', lastPlace=data.lastPlace||'';
  if ((firstPlace&&!byLocation.has(firstPlace))||(lastPlace&&!byLocation.has(lastPlace))) {
    throw new Error('请选择校园地点。');
  }
  const date=data.date||todayAtCampus();
  if (!validDate(date)||date>todayAtCampus()||date<'2000-01-01') throw new Error('请选择有效的遗失日期。');
  return {id:data.id,query,...fields(data),firstPlace,lastPlace,date};
}

function validateIntake(data) {
  if (typeof data.id!=='string'||!uuid.test(data.id)) throw new Error('拾获编号无效。');
  const title=typeof data.title==='string'?data.title.trim():'';
  if (title.length<2||title.length>70) throw new Error('物品名称须为 2 到 70 个字。');
  if (!byLocation.has(data.foundAt)||!byLocation.has(data.custodyAt)) throw new Error('请选择发现点和保管点。');
  const date=data.date||todayAtCampus();
  if (!validDate(date)||date>todayAtCampus()) throw new Error('请选择有效的拾获日期。');
  const proof=typeof data.proof==='string'?normalize(data.proof):'';
  if (proof.length<3||proof.length>32) throw new Error('请填写 3 到 32 字的非公开核验特征。');
  return {id:data.id,title,...fields(data),foundAt:data.foundAt,custodyAt:data.custodyAt,date,proof};
}

function selectCase(db,id,owner) {
  return db.prepare(`SELECT ${caseFields} FROM lost_tracker_cases WHERE id=? AND owner_id=?`).bind(id,owner).first();
}

function event(db,id,owner,key,message,stamp,predicate='',args=[]) {
  return db.prepare(`INSERT OR IGNORE INTO lost_tracker_events (case_id,event_key,message,created_at)
    SELECT ?,?,?,? WHERE EXISTS (SELECT 1 FROM lost_tracker_cases WHERE id=? AND owner_id=?)
    ${predicate}`).bind(id,key,message,stamp,id,owner,...args);
}

function intakeStatements(db,track,owner,item,stamp,proofHash,addEvent) {
  const decision=compareTrackerFeatures(track,item);
  const insert=db.prepare(`INSERT OR IGNORE INTO lost_tracker_intakes
    (case_id,id,title,item_key,color,finish,found_at,custody_at,event_date,proof_hash,created_at)
    SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM lost_tracker_cases WHERE id=? AND owner_id=? AND closed_at IS NULL)`)
    .bind(track.id,item.id,item.title,item.itemKey,item.color,item.finish,item.foundAt,item.custodyAt,item.date,proofHash,stamp,track.id,owner);
  const match=db.prepare(`INSERT OR IGNORE INTO lost_tracker_matches (case_id,intake_id,result,evidence,score)
    SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM lost_tracker_intakes i JOIN lost_tracker_cases c ON c.id=i.case_id
    WHERE i.case_id=? AND i.id=? AND c.owner_id=? AND c.closed_at IS NULL)`)
    .bind(track.id,item.id,decision.result,JSON.stringify(decision),decision.score,track.id,item.id,owner);
  const statements=[insert,match];
  if (addEvent) statements.push(event(db,track.id,owner,'intake:'+item.id,
    decision.result==='candidate'?'新拾物已入库，自动比对后发现 1 条新候选。':'新拾物已入库，自动比对已记录冲突原因。',
    stamp,'AND EXISTS (SELECT 1 FROM lost_tracker_intakes WHERE case_id=? AND id=? AND created_at=?)',[track.id,item.id,stamp]));
  return statements;
}

async function snapshot(db,track) {
  const [found,history]=await Promise.all([
    db.prepare(`SELECT i.id,i.title,i.item_key AS itemKey,i.color,i.finish,i.found_at AS foundAt,i.custody_at AS custodyAt,
      i.event_date AS date,i.created_at AS createdAt,m.result,m.evidence,m.score,m.claim_expires AS claimExpires,
      m.verified_at AS verifiedAt,m.handed_over_at AS handedOverAt FROM lost_tracker_intakes i
      JOIN lost_tracker_matches m ON m.case_id=i.case_id AND m.intake_id=i.id
      WHERE i.case_id=? ORDER BY m.result,m.score DESC,i.created_at DESC,i.id`).bind(track.id).all(),
    db.prepare('SELECT id,message,created_at AS createdAt FROM lost_tracker_events WHERE case_id=? ORDER BY id DESC LIMIT 35')
      .bind(track.id).all(),
  ]);
  const matches=found.results.map(({evidence,...row})=>({...row,...JSON.parse(evidence)}));
  return {track,matches,events:history.results,revision:history.results[0]?.id??0};
}

async function createCase(db,owner,data,loadDemo) {
  const track=validateCase(data), stamp=now();
  const prior=await selectCase(db,track.id,owner);
  if (prior) return json(await snapshot(db,prior));
  const insert=db.prepare(`INSERT OR IGNORE INTO lost_tracker_cases
    (id,owner_id,query,item_key,color,finish,first_place,last_place,event_date,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).bind(track.id,owner,track.query,track.itemKey,track.color,track.finish,
    track.firstPlace,track.lastPlace,track.date,stamp);
  const source=(await loadDemo()).filter(item=>item.kind==='found')
    .map(item=>({...item,foundAt:item.locationId,custodyAt:item.locationId}));
  const sourceStatements=source.flatMap(item=>intakeStatements(db,track,owner,item,stamp,'',false));
  const candidates=source.filter(item=>compareTrackerFeatures(track,item).result==='candidate').length;
  await db.batch([insert,...sourceStatements,
    event(db,track.id,owner,'created',`任务已保存。首次核对 ${source.length} 条演示拾物，找到 ${candidates} 条候选。`,stamp)]);
  const saved=await selectCase(db,track.id,owner);
  return saved?json(await snapshot(db,saved),201):error('任务编号已使用。',409);
}

async function addIntake(db,track,owner,data) {
  const item=validateIntake(data);
  if (track.closedAt) return error('任务已结束。',409);
  const previous=await db.prepare('SELECT id FROM lost_tracker_intakes WHERE case_id=? AND id=?').bind(track.id,item.id).first();
  if (!previous) {
    const proof=await digest(track.id,item.id,'proof',item.proof);
    await db.batch(intakeStatements(db,track,owner,item,now(),proof,true));
  }
  return json(await snapshot(db,await selectCase(db,track.id,owner)),previous?200:201);
}

async function verify(db,track,owner,data) {
  if (track.closedAt) return error('任务已结束。',409);
  if (typeof data.intakeId!=='string'||!intakeId.test(data.intakeId)) return error('请选择待核验候选。');
  const item=await db.prepare(`SELECT i.proof_hash,m.result FROM lost_tracker_intakes i JOIN lost_tracker_matches m
    ON m.case_id=i.case_id AND m.intake_id=i.id WHERE i.case_id=? AND i.id=?`).bind(track.id,data.intakeId).first();
  if (!item||item.result!=='candidate') return error('这条拾物记录不可核验。',409);
  const answer=typeof data.proof==='string'?normalize(data.proof.slice(0,64)):'';
  const stamp=now();
  if (!item.proof_hash||!answer||await digest(track.id,data.intakeId,'proof',answer)!==item.proof_hash) {
    await event(db,track.id,owner,'mismatch:'+data.intakeId,
      '归属细节未通过核验，候选仍待确认。',stamp).run();
    return error('归属细节不一致，仍待核验。',422);
  }
  const code=crypto.randomUUID().slice(0,8).toUpperCase();
  const hash=await digest(track.id,data.intakeId,'code',code);
  const expires=new Date(Date.now()+30*60000).toISOString();
  const updated=db.prepare(`UPDATE lost_tracker_matches SET claim_hash=?,claim_expires=?,verified_at=?
    WHERE case_id=? AND intake_id=? AND result='candidate' AND handed_over_at IS NULL
    AND EXISTS (SELECT 1 FROM lost_tracker_cases WHERE id=? AND owner_id=? AND closed_at IS NULL)`)
    .bind(hash,expires,stamp,track.id,data.intakeId,track.id,owner);
  const [result]=await db.batch([updated,event(db,track.id,owner,'verified:'+data.intakeId+':'+hash.slice(0,12),
    '演示值班台核验通过，生成一次性领取码。',stamp,
    'AND EXISTS (SELECT 1 FROM lost_tracker_matches WHERE case_id=? AND intake_id=? AND claim_hash=?)',
    [track.id,data.intakeId,hash])]);
  if (!result.meta.changes) return error('候选状态已更新。',409);
  return json({...await snapshot(db,await selectCase(db,track.id,owner)),code,expires});
}

async function redeem(db,track,owner,data) {
  if (track.closedAt) return error('任务已交付，领取码已失效。',409);
  const id=data.intakeId, code=typeof data.code==='string'?normalize(data.code):'';
  if (typeof id!=='string'||!intakeId.test(id)||!/^[0-9a-f]{8}$/.test(code)) return error('请输入有效的领取码。');
  const stamp=now();
  const hash=await digest(track.id,id,'code',code);
  const [used]=await db.batch([
    db.prepare(`UPDATE lost_tracker_matches SET handed_over_at=?,claim_hash=NULL WHERE case_id=? AND intake_id=?
      AND claim_hash=? AND claim_expires>? AND handed_over_at IS NULL
      AND EXISTS (SELECT 1 FROM lost_tracker_cases WHERE id=? AND owner_id=? AND closed_at IS NULL)`)
      .bind(stamp,track.id,id,hash,stamp,track.id,owner),
    db.prepare(`UPDATE lost_tracker_cases SET closed_at=? WHERE id=? AND owner_id=? AND closed_at IS NULL
      AND EXISTS (SELECT 1 FROM lost_tracker_matches WHERE case_id=? AND intake_id=? AND handed_over_at=?)`)
      .bind(stamp,track.id,owner,track.id,id,stamp),
    event(db,track.id,owner,'handed-over','演示值班台验码交付，任务已找回。',stamp,
      'AND EXISTS (SELECT 1 FROM lost_tracker_matches WHERE case_id=? AND intake_id=? AND handed_over_at=?)',
      [track.id,id,stamp]),
  ]);
  if (!used.meta.changes) return error('领取码无效、已过期或已使用。',409);
  return json(await snapshot(db,await selectCase(db,track.id,owner)));
}

const actions={intake:addIntake,verify,redeem};

export async function trackerApi(request,url,db,owner,loadDemo) {
  if (request.method==='GET'&&url.pathname==='/api/tracker/cases') {
    const {results}=await db.prepare(`SELECT ${caseFields} FROM lost_tracker_cases WHERE owner_id=?
      ORDER BY created_at DESC LIMIT 25`).bind(owner).all();
    return json({cases:results});
  }
  const parts=url.pathname.match(/^\/api\/tracker\/cases\/([^/]+)(?:\/(intake|verify|redeem))?$/);
  if (request.method==='GET'&&parts&&!parts[2]&&uuid.test(parts[1])) {
    const track=await selectCase(db,parts[1],owner);
    return track?json(await snapshot(db,track)):error('找不到这个演示任务。',404);
  }
  if (request.method!=='POST') return error('接口不存在。',404);
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) return error('请提交 JSON。',415);
  let body;
  try {body=await bodyOf(request);} catch {return error('请求数据无效。');}
  try {
    if (url.pathname==='/api/tracker/cases') return await createCase(db,owner,body,loadDemo);
    if (!parts||!uuid.test(parts[1])||!parts[2]) return error('接口不存在。',404);
    const track=await selectCase(db,parts[1],owner);
    return track?await actions[parts[2]](db,track,owner,body):error('找不到这个演示任务。',404);
  } catch(errorValue) {
    if (errorValue instanceof Error&&/^请|^任务编号|^拾获编号|^物品名称/.test(errorValue.message)) return error(errorValue.message);
    throw errorValue;
  }
}
