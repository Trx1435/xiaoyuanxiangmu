import { accessPoints } from './campus-roads.mjs';
import { byLocation, reportInput } from './campus-services.mjs';
import { defaultPickupRules, pickupPoints } from './pickup-policy.mjs';

const pointPrefix='pickup-point/';
const policyKey='pickup-policy';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const fail=(error,status=400)=>json({error},status);
const text=(value,length)=>typeof value==='string'&&value.trim().length<=length?value.trim():null;
export const repairStates={submitted:'待受理',in_progress:'处理中',resolved:'已完成',rejected:'已退回'};
const validRevision=value=>Number.isSafeInteger(value)&&value>=0;
const places=[...accessPoints.keys()].map(id=>byLocation.get(id)).filter(Boolean).map(({id,name})=>({id,name}));

export async function pickupSettings(db) {
  const {results}=await db.prepare("SELECT key,value,revision FROM campus_settings WHERE key='pickup-policy' OR key LIKE 'pickup-point/%'").all();
  const points=new Map(pickupPoints.map(point=>[point.id,point]));
  let policy=defaultPickupRules;
  for (const {key,value,revision} of results) {
    const stored=JSON.parse(value);
    if (key===policyKey) policy={...stored,revision};
    else {
      const id=key.slice(pointPrefix.length);
      points.set(id,{...stored,id,revision,building:byLocation.get(stored.routeId)?.name??stored.routeId});
    }
  }
  return {points:[...points.values()],policy,byId:points};
}

function audit(db,account,target,action,note,stamp) {
  return db.prepare(`INSERT INTO campus_operations_log(id,target,action,note,actor_id,created_at)
    SELECT ?,?,?,?,?,? WHERE changes()>0`).bind(crypto.randomUUID(),target,action,note,account.id,stamp);
}

async function updateSetting(db,account,key,data,revision,action,note) {
  const now=new Date().toISOString();
  const [saved]=await db.batch([
    db.prepare(`INSERT INTO campus_settings(key,value,revision,updated_by,updated_at)
      SELECT ?,?,1,?,? WHERE ?=0 OR EXISTS(SELECT 1 FROM campus_settings WHERE key=?)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value,revision=campus_settings.revision+1,
        updated_by=excluded.updated_by,updated_at=excluded.updated_at WHERE campus_settings.revision=?`)
      .bind(key,JSON.stringify(data),account.id,now,revision,key,revision),
    audit(db,account,key,action,note,now)
  ]);
  return saved.meta.changes?json({saved:true}):fail('已有其他人更新，请刷新后重新编辑。',409);
}

function updatePolicy(db,account,data) {
  const {reviewValue,revision,extraKeywords}=data;
  if (!validRevision(revision)||!Number.isInteger(reviewValue)||reviewValue<1||reviewValue>1_000_000||
      !Array.isArray(extraKeywords)||extraKeywords.length>20||extraKeywords.some(word=>!text(word,24))) {
    return fail('请输入 1 至 1000000 元的整数，附加关键词最多 20 个，每个最多 24 字。');
  }
  const keywords=[...new Set(extraKeywords.map(word=>word.normalize('NFKC').trim()))];
  return updateSetting(db,account,policyKey,{reviewValue,extraKeywords:keywords},revision,'分级规则','贵重门槛 '+reviewValue+' 元');
}

async function updatePoint(db,account,id,data) {
  const {routeId,type,status,revision}=data;
  const desk=text(data.desk,60),address=text(data.address,140),hours=text(data.hours,100);
  if (!accessPoints.has(routeId)||!byLocation.has(routeId)||!desk||address===null||hours===null||
      !['dorm','teaching','service'].includes(type)||!['planned','open','paused'].includes(status)||!validRevision(revision)||
      (status==='open'&&!address)) return fail('请选择可导航的校园地点并填写点位名称。开放点需填写详细地址。');
  const previous=id?(await pickupSettings(db)).byId.get(id):null;
  if (id&&!previous) return fail('找不到该保管点。',404);
  if (!id&&revision!==0) return fail('新增保管点的版本无效。');
  const savedId=id??crypto.randomUUID();
  return updateSetting(db,account,pointPrefix+savedId,{routeId,desk,address,hours,type,status},revision,'保管点',
    [previous?'修改':'新增',byLocation.get(routeId).name,desk,address,hours,status].filter(Boolean).join(' · '));
}

async function updateRecord(db,account,id,data) {
  const row=await db.prepare(`SELECT kind,location_id AS locationId,event_date AS date,closed_at AS closedAt,
    pickup_policy AS pickupPolicy,pickup_assessment AS assessment,pickup_point_id AS pointId,pin_json AS pinJson,staff_revision AS revision
    FROM campus_records WHERE id=? AND kind IN ('lost','found','repair')`).bind(id).first();
  if (!row) return fail('找不到该登记。',404);
  if (!validRevision(data.revision)||data.revision!==row.revision) return fail('登记已更新，请刷新后再改。',409);
  const reason=text(data.reason,300);
  if (!reason) return fail('请写明此项更正或处理的原因。');
  if (row.kind!=='repair'&&row.closedAt) return fail('登记已经结束，原记录留作备查。',409);
  let input;
  try { input=reportInput({kind:row.kind,title:data.title,details:data.details,date:row.date,locationId:data.locationId}); }
  catch(error) { return fail(error.message); }
  const previousPolicy=row.kind==='found'?row.pickupPolicy||'protected':'';
  const policy=data.pickupPolicy??previousPolicy;
  if (row.kind==='found'?!['ordinary','protected'].includes(policy):policy!=='') return fail('请选择有效的物品分级。');
  const reclassified=policy!==previousPolicy;
  const protectedItem=policy==='protected';
  const pointId=protectedItem?(data.pointId??row.pointId):'';
  if (protectedItem&&pointId!==row.pointId) {
    const point=(await pickupSettings(db)).byId.get(pointId);
    if (!point||point.status==='paused') return fail('请选择一个可收件保管点。');
  }
  if (protectedItem&&reclassified&&!pointId) return fail('请给贵重或重要物品指定保管点。');
  if (policy==='ordinary'&&!input.details) return fail('请填写普通物品的放置位置。');
  const assessment=reclassified?JSON.stringify({price:row.assessment?JSON.parse(row.assessment).price:null,
    source:'staff',reason:'值班员复核后调整分级。'}):row.assessment;
  const staffStatus=row.kind==='repair'?data.status:'';
  const staffNote=row.kind==='repair'?text(data.staffNote,300):'';
  if (row.kind==='repair'&&(!Object.hasOwn(repairStates,staffStatus)||staffNote===null||
      (['resolved','rejected'].includes(staffStatus)&&!staffNote))) return fail('请选择报修状态，完成或退回时需填写对学生可见的处理说明。');
  const now=new Date().toISOString();
  const closedAt=['resolved','rejected'].includes(staffStatus)?row.closedAt??now:null;
  const [changed]=await db.batch([
    db.prepare(`UPDATE campus_records SET title=?,details=?,location_id=?,pin_json=?,pickup_point_id=?,pickup_policy=?,
      pickup_assessment=?,staff_status=?,staff_note=?,staff_revision=staff_revision+1,closed_at=?
      WHERE id=? AND staff_revision=? AND (?='repair' OR closed_at IS NULL)
      AND (?=0 OR NOT EXISTS(SELECT 1 FROM campus_claims WHERE record_id=? AND status IN ('pending','approved')))
      AND (?=0 OR NOT EXISTS(SELECT 1 FROM campus_settings WHERE key='pickup-point/'||? AND json_extract(value,'$.status')='paused'))`)
      .bind(input.title,input.details,input.locationId,row.locationId===input.locationId?row.pinJson:'',
        pointId,policy,assessment,staffStatus,staffNote,closedAt,id,row.revision,row.kind,Number(reclassified),id,
        Number(protectedItem&&pointId!==row.pointId),pointId),
    audit(db,account,id,row.kind==='repair'?'报修进度':'登记更正',reason,now)
  ]);
  return changed.meta.changes?json({saved:true}):fail('登记或保管点已变更，或有待处理的认领。请刷新确认后再改。',409);
}

async function updateMember(db,account,id,data) {
  const reason=text(data.reason,300);
  if (!reason||!['suspend','restore'].includes(data.action)) return fail('请选择账号操作并说明原因。');
  const now=new Date().toISOString();
  const suspend=data.action==='suspend';
  const actions=[db.prepare(`UPDATE campus_accounts SET suspended_at=? WHERE id=? AND role='member'
    AND status='approved' AND (suspended_at IS NULL)=?`).bind(suspend?now:null,id,suspend?1:0),
    audit(db,account,id,suspend?'停用账号':'恢复账号',reason,now)];
  if (suspend) actions.push(db.prepare('DELETE FROM campus_sessions WHERE account_id=? AND EXISTS (SELECT 1 FROM campus_accounts WHERE id=? AND suspended_at=?)').bind(id,id,now));
  const [changed]=await db.batch(actions);
  return changed.meta.changes?json({saved:true}):fail('账号已变更，或该账号无法执行此操作。',409);
}

export async function operationsApi(request,url,db,account) {
  if (account?.role!=='admin'||account.status!=='approved') return fail('请使用已审核的管理员账号。',403);
  const [, , ,section,id,tail]=url.pathname.split('/');
  if (tail!==undefined) return fail('接口不存在。',404);
  if (request.method==='GET'&&!id) {
    if (section==='points') {
      const {points,policy}=await pickupSettings(db);
      const {results}=await db.prepare(`SELECT pickup_point_id AS id,count(*) AS total FROM campus_records
        WHERE kind='found' AND closed_at IS NULL AND pickup_point_id<>'' GROUP BY pickup_point_id`).all();
      const active=new Map(results.map(row=>[row.id,row.total]));
      return json({points:points.map(point=>({...point,active:active.get(point.id)??0})),policy,places});
    }
    if (section==='members') {
      const q=(url.searchParams.get('q')??'').trim().slice(0,50);
      const {results}=await db.prepare(`SELECT id,campus_id AS campusId,name,status,suspended_at AS suspendedAt,review_note AS reviewNote
        FROM campus_accounts WHERE role='member' AND (?='' OR instr(campus_id||' '||name,?)>0)
        ORDER BY created_at DESC LIMIT 100`).bind(q,q).all();
      return json({members:results});
    }
    if (section==='changes') {
      const {results}=await db.prepare(`SELECT l.target,l.action,l.note,l.created_at AS createdAt,a.name AS actor
        FROM campus_operations_log l JOIN campus_accounts a ON a.id=l.actor_id ORDER BY l.created_at DESC,l.id DESC LIMIT 100`).all();
      return json({changes:results});
    }
  }
  if (request.method==='POST'&&request.headers.get('Content-Type')?.startsWith('application/json')) {
    const raw=await request.text();
    let data;
    try { if (raw.length<=5000) data=JSON.parse(raw); } catch {}
    if (!data||typeof data!=='object'||Array.isArray(data)) return fail('提交内容无效。');
    if (section==='points') return updatePoint(db,account,id,data);
    if (section==='policy'&&!id) return updatePolicy(db,account,data);
    if (section==='records'&&uuid.test(id??'')) return updateRecord(db,account,id,data);
    if (section==='members'&&uuid.test(id??'')) return updateMember(db,account,id,data);
  }
  return fail('接口不存在。',404);
}
