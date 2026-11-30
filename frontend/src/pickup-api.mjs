import { normalizeContact, pickupPointLabel, pickupPointStatus } from './pickup-policy.mjs';
import { pickupSettings } from './campus-operations.mjs';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const fail=(error,status=400)=>json({error},status);

export async function pickupPhone(db,accountId,input) {
  if (input!==undefined&&input!=='') return normalizeContact(input);
  const stored=await db.prepare('SELECT contact_phone AS phone FROM campus_accounts WHERE id=?').bind(accountId).first();
  return normalizeContact(stored?.phone);
}

export async function pickupAction(db,account,path,data) {
  if (path==='pickup') {
    const phone=await pickupPhone(db,account.id,data.phone);
    if (!uuid.test(data.recordId??'')||data.confirmed!==true||!phone) return fail('请填写 11 位联系电话，并在拿到物品后勾选确认。');
    const id=crypto.randomUUID(), stamp=new Date().toISOString();
    const [created]=await db.batch([
      db.prepare(`INSERT OR IGNORE INTO campus_pickups(id,record_id,account_id,phone,point_id,mode,created_at)
        SELECT ?,r.id,?,?,r.pickup_point_id,'self',? FROM campus_records r
        WHERE r.id=? AND r.kind='found' AND r.pickup_policy='ordinary' AND r.closed_at IS NULL AND r.owner_id<>?`)
        .bind(id,account.id,phone,stamp,data.recordId,account.id),
      db.prepare(`UPDATE campus_records SET closed_at=? WHERE id=? AND closed_at IS NULL
        AND EXISTS (SELECT 1 FROM campus_pickups p WHERE p.id=? AND p.record_id=campus_records.id)`)
        .bind(stamp,data.recordId,id)
    ]);
    return created.meta.changes?json({saved:true},201):fail('物品已领取、是本人登记，或需要走认领核验。',409);
  }
  if (path==='pickup-appeals') {
    const explanation=typeof data.explanation==='string'?data.explanation.trim():'';
    if (!uuid.test(data.recordId??'')||explanation.length<8||explanation.length>500) return fail('请填写 8 到 500 字的情况说明。');
    const result=await db.prepare(`INSERT OR IGNORE INTO campus_pickup_appeals
      (id,pickup_id,applicant_id,explanation,status,created_at)
      SELECT ?,p.id,?,?,'pending',? FROM campus_pickups p WHERE p.record_id=? AND p.returned_at IS NULL`)
      .bind(crypto.randomUUID(),account.id,explanation,new Date().toISOString(),data.recordId).run();
    return result.meta.changes?json({saved:true},201):fail('物品暂无可申诉的领取记录，或你已有处理中申诉。',409);
  }
  const match=/^pickup-appeal-review\/([a-f\d-]+)$/i.exec(path);
  if (!match||!uuid.test(match[1])) return fail('找不到此项。',404);
  if (account.role!=='admin') return fail('此操作需要管理员权限。',403);
  const status=data.status, note=typeof data.note==='string'?data.note.trim().slice(0,300):'';
  if (!['return_requested','returned','closed'].includes(status)||!note||(status==='returned'&&data.confirmed!==true)) {
    return fail('请填写处理说明。确认归还时须勾选已收到实物。');
  }
  const id=match[1], stamp=new Date().toISOString();
  const transition=status==='return_requested'?"a.status='pending'":status==='returned'?"a.status='return_requested'":"a.status IN ('pending','return_requested')";
  const steps=[db.prepare(`UPDATE campus_pickup_appeals AS a SET status=?,note=?,handled_by=?,handled_at=?
    WHERE a.id=? AND ${transition} AND EXISTS (SELECT 1 FROM campus_pickups p WHERE p.id=a.pickup_id AND p.returned_at IS NULL)`)
    .bind(status,note,account.id,stamp,id)];
  if (status==='returned') {
    const current="SELECT pickup_id FROM campus_pickup_appeals WHERE id=? AND status='returned' AND handled_at=?";
    steps.push(db.prepare(`UPDATE campus_pickups SET returned_at=? WHERE returned_at IS NULL AND id IN (${current})`).bind(stamp,id,stamp));
    steps.push(db.prepare(`UPDATE campus_records SET closed_at=NULL WHERE id IN
      (SELECT record_id FROM campus_pickups WHERE mode='self' AND id IN (${current}))`).bind(id,stamp));
    steps.push(db.prepare(`UPDATE campus_pickup_appeals SET status='closed',note='实物已归还。',handled_at=?,handled_by=?
      WHERE status IN ('pending','return_requested') AND pickup_id IN (${current})`).bind(stamp,account.id,id,stamp));
  }
  const [result]=await db.batch(steps);
  return result.meta.changes?json({saved:true}):fail('申诉状态已变化，请刷新后重试。',409);
}

export async function pickupLists(db,account,path) {
  const {byId}=await pickupSettings(db);
  const location=row=>{
    const point=byId.get(row.pointId);
    return {...row,pointLabel:point?pickupPointLabel(point)+'（'+pickupPointStatus(point)+'）':null};
  };
  if (path==='pickups') {
    const [receipts,appeals]=await Promise.all([
      db.prepare(`SELECT p.record_id AS recordId,p.point_id AS pointId,p.created_at AS pickedAt,p.returned_at AS returnedAt,
        r.title,r.location_id AS locationId,r.details,
        EXISTS(SELECT 1 FROM campus_pickup_appeals a WHERE a.pickup_id=p.id AND a.status='return_requested') AS shouldReturn
        FROM campus_pickups p JOIN campus_records r ON r.id=p.record_id WHERE p.account_id=? ORDER BY p.created_at DESC LIMIT 50`)
        .bind(account.id).all(),
      db.prepare(`SELECT r.title,a.status,a.note,p.point_id AS pointId FROM campus_pickup_appeals a
        JOIN campus_pickups p ON p.id=a.pickup_id JOIN campus_records r ON r.id=p.record_id
        WHERE a.applicant_id=? ORDER BY a.created_at DESC LIMIT 50`).bind(account.id).all()
    ]);
    return json({receipts:receipts.results.map(location),appeals:appeals.results.map(location)});
  }
  if (account.role!=='admin') return fail('此操作需要管理员权限。',403);
  const [receipts,appeals]=await Promise.all([
    db.prepare(`SELECT p.record_id AS recordId,p.point_id AS pointId,p.phone,p.created_at AS pickedAt,p.returned_at AS returnedAt,
      r.title,r.location_id AS locationId,b.name,b.campus_id AS campusId FROM campus_pickups p
      JOIN campus_records r ON r.id=p.record_id JOIN campus_accounts b ON b.id=p.account_id
      ORDER BY p.created_at DESC LIMIT 50`).all(),
    db.prepare(`SELECT a.id,a.status,a.explanation,a.note,r.title,r.location_id AS locationId,p.point_id AS pointId,p.phone,
      b.name,b.campus_id AS campusId
      FROM campus_pickup_appeals a JOIN campus_pickups p ON p.id=a.pickup_id JOIN campus_records r ON r.id=p.record_id
      JOIN campus_accounts b ON b.id=p.account_id ORDER BY a.created_at DESC LIMIT 100`).all()
  ]);
  return json({receipts:receipts.results.map(location),appeals:appeals.results.map(location)});
}
