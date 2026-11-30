import { pickupAction, pickupLists, pickupPhone } from './pickup-api.mjs';
import { normalizeContact } from './pickup-policy.mjs';
import { pickupSettings } from './campus-operations.mjs';

const cookieName='kw_campus_session';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const encoder=new TextEncoder();
const seconds=7*86400;
const now=()=>new Date().toISOString();
const hex=bytes=>Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('');
const hash=async value=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(value))));
const json=(data,status=200,headers={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store',...headers}});
const fail=(error,status=400)=>json({error},status);
const accountFields='id,campus_id AS campusId,name,role,status,review_note AS reviewNote,created_at AS createdAt,reviewed_at AS reviewedAt';

function same(a,b) {
  if (a.length!==b.length) return false;
  let different=0;
  for (let i=0;i<a.length;i++) different|=a.charCodeAt(i)^b.charCodeAt(i);
  return different===0;
}

async function passwordHash(password,salt) {
  const key=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
  const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt:encoder.encode(salt),iterations:600000,hash:'SHA-256'},key,256);
  return hex(new Uint8Array(bits));
}

function tokenFrom(request) {
  return request.headers.get('Cookie')?.match(/(?:^|;\s*)kw_campus_session=([0-9a-f]{64})(?:;|$)/)?.[1];
}

function cookie(url,value,maxAge) {
  return `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${url.protocol==='https:'?'; Secure':''}`;
}

export async function campusSession(request,db) {
  const token=tokenFrom(request);
  if (!token) return null;
  return await db.prepare(`SELECT a.id,a.campus_id AS campusId,a.name,a.role,a.status,a.review_note AS reviewNote
    FROM campus_sessions s JOIN campus_accounts a ON a.id=s.account_id
    WHERE s.token_hash=? AND s.expires_at>? AND a.suspended_at IS NULL`).bind(await hash(token),now()).first()??null;
}

function campusId(value) {
  const clean=typeof value==='string'?value.normalize('NFKC').trim():'';
  return /^[0-9]{10}$/.test(clean)?clean:'';
}

function validPassword(value) {
  return typeof value==='string'&&value.length>=6&&value.length<=128;
}

async function requestBody(request) {
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) return null;
  const raw=await request.text();
  if (raw.length>5000) return null;
  try {
    const value=JSON.parse(raw);
    return value&&typeof value==='object'&&!Array.isArray(value)?value:null;
  } catch {return null;}
}

async function startSession(db,url,account) {
  const token=hex(crypto.getRandomValues(new Uint8Array(32)));
  const expiry=new Date(Date.now()+seconds*1000).toISOString();
  const tokenHash=await hash(token);
  const [,created]=await db.batch([
    db.prepare('DELETE FROM campus_sessions WHERE expires_at<=?').bind(now()),
    db.prepare(`INSERT INTO campus_sessions (token_hash,account_id,expires_at) SELECT ?,?,?
      WHERE EXISTS (SELECT 1 FROM campus_accounts WHERE id=? AND suspended_at IS NULL)`).bind(tokenHash,account.id,expiry,account.id),
  ]);
  if (!created.meta.changes) return fail('此校园账号已停用，请联系值班人员。',403);
  return json({account},200,{'Set-Cookie':cookie(url,token,seconds)});
}

async function createAccount(db,url,data,env,setup) {
  const id=campusId(data.campusId);
  const name=typeof data.name==='string'?data.name.normalize('NFKC').trim():'';
  if (!id||name.length<2||name.length>40||/[\x00-\x1f]/.test(name)||!validPassword(data.password)) {
    return fail('请填写姓名、10 位数字校园编号及至少 6 位密码。');
  }
  const phone=normalizeContact(data.phone);
  if (data.phone&&!phone) return fail('请填写有效的 11 位联系电话。');
  if (setup) {
    if (!env.CAMPUS_ADMIN_SETUP_TOKEN||typeof data.setupToken!=='string'||data.setupToken.length>128||
      !same(await hash(data.setupToken),await hash(env.CAMPUS_ADMIN_SETUP_TOKEN))) return fail('管理员初始化凭据无效。',403);
    if (await db.prepare("SELECT 1 FROM campus_accounts WHERE role='admin'").first()) return fail('管理员已初始化。',409);
  }
  const account={id:crypto.randomUUID(),campusId:id,name,role:setup?'admin':'member',
    status:setup?'approved':'pending',reviewNote:''};
  const salt=hex(crypto.getRandomValues(new Uint8Array(16)));
  const credentials=await passwordHash(data.password,salt);
  const saved=await db.prepare(`INSERT OR IGNORE INTO campus_accounts
    (id,campus_id,name,salt,password_hash,role,status,created_at,contact_phone)
    SELECT ?,?,?,?,?,?,?,?,?${setup?" WHERE NOT EXISTS (SELECT 1 FROM campus_accounts WHERE role='admin')":''}`)
    .bind(account.id,id,name,salt,credentials,account.role,account.status,now(),phone).run();
  if (!saved.meta.changes) return fail('无法创建该账号，请核对校园编号或使用登录入口。',409);
  return startSession(db,url,account);
}

async function login(db,url,data) {
  const id=campusId(data.campusId);
  if (!id||!validPassword(data.password)) return fail('校园编号或密码不正确。',401);
  const row=await db.prepare(`SELECT ${accountFields},salt,password_hash,suspended_at FROM campus_accounts WHERE campus_id=?`).bind(id).first();
  const calculated=await passwordHash(data.password,row?.salt??'d49de7e51d8ff80c76177d9b2550dd84');
  if (!row||!same(row.password_hash,calculated)) return fail('校园编号或密码不正确。',401);
  if (row.suspended_at) return fail('此校园账号已停用，请联系值班人员。',403);
  const {salt,password_hash,suspended_at,...account}=row;
  return startSession(db,url,account);
}

async function claimsFor(db,condition,args) {
  const rows=await db.prepare(`SELECT c.id,c.record_id AS recordId,c.status,c.evidence,c.review_note AS reviewNote,
    c.created_at AS createdAt,c.reviewed_at AS reviewedAt,c.handed_at AS handedAt,r.title,r.location_id AS locationId,r.pickup_point_id AS pointId
    ${condition==='c.claimant_id=?'?'':',a.name AS claimantName,a.campus_id AS campusId,r.custody_note AS custodyNote'}
    FROM campus_claims c JOIN campus_records r ON r.id=c.record_id JOIN campus_accounts a ON a.id=c.claimant_id
    WHERE ${condition} ORDER BY c.created_at DESC LIMIT 100`).bind(...args).all();
  const {byId}=await pickupSettings(db);
  return rows.results.map(row=>({...row,custodyPoint:byId.get(row.pointId)??null}));
}

async function submitClaim(db,account,data) {
  const recordId=data.recordId;
  const evidence=typeof data.evidence==='string'?data.evidence.trim():'';
  if (typeof recordId!=='string'||!uuid.test(recordId)||evidence.length<8||evidence.length>500) {
    return fail('请提供 8 到 500 字的遗失经过及独有特征。');
  }
  const saved=await db.prepare(`INSERT OR IGNORE INTO campus_claims
    (id,record_id,claimant_id,evidence,status,created_at)
    SELECT ?,?,?,?,'pending',? WHERE EXISTS (SELECT 1 FROM campus_records WHERE id=?
    AND kind='found' AND pickup_policy<>'ordinary' AND closed_at IS NULL AND owner_id<>?)
    AND NOT EXISTS (SELECT 1 FROM campus_claims WHERE record_id=? AND status IN ('approved','handed'))`)
    .bind(crypto.randomUUID(),recordId,account.id,evidence,now(),recordId,account.id,recordId).run();
  return saved.meta.changes?json({saved:true},201):fail('此物品不可申请、已在审核中，或已有认领人。',409);
}

async function reviewAccount(db,account,id,data) {
  if (!['approved','rejected'].includes(data.status)) return fail('请选择通过或退回。');
  if (data.status==='approved'&&data.confirmed!==true) return fail('请先核对校园身份。');
  const note=typeof data.note==='string'?data.note.trim().slice(0,300):'';
  if (data.status==='rejected'&&!note) return fail('请填写退回原因。');
  const review=await db.prepare(`UPDATE campus_accounts SET status=?,review_note=?,reviewed_by=?,reviewed_at=?
    WHERE id=? AND role='member' AND status='pending'`).bind(data.status,note,account.id,now(),id).run();
  return review.meta.changes?json({saved:true}):fail('该账号已处理或不存在。',409);
}

async function reviewClaim(db,account,id,data) {
  const note=typeof data.note==='string'?data.note.trim().slice(0,300):'';
  if (!['approved','rejected','handed'].includes(data.status)) return fail('请选择认领审核结果。');
  if (data.status==='handed') {
    if (data.confirmed!==true) return fail('请先现场核对身份和实物。');
    const request=await db.prepare("SELECT claimant_id AS claimantId FROM campus_claims WHERE id=? AND status='approved'").bind(id).first();
    if (!request) return fail('请先通过认领审核。',409);
    const phone=await pickupPhone(db,request.claimantId,data.phone);
    if (!phone) return fail('请核对领取人的 11 位联系电话。');
    const stamp=now();
    const [changed]=await db.batch([
      db.prepare(`UPDATE campus_claims SET status='handed',handed_at=?,handed_by=? WHERE id=? AND status='approved'
        AND EXISTS (SELECT 1 FROM campus_records r WHERE r.id=campus_claims.record_id AND r.closed_at IS NULL)
        AND EXISTS (SELECT 1 FROM campus_accounts a WHERE a.id=campus_claims.claimant_id AND a.status='approved' AND a.suspended_at IS NULL)`)
        .bind(stamp,account.id,id),
      db.prepare(`INSERT INTO campus_pickups(id,record_id,account_id,phone,point_id,mode,handled_by,created_at)
        SELECT ?,c.record_id,c.claimant_id,?,r.pickup_point_id,'reviewed',?,? FROM campus_claims c
        JOIN campus_records r ON r.id=c.record_id WHERE c.id=? AND c.status='handed' AND c.handed_at=? AND r.closed_at IS NULL`)
        .bind(crypto.randomUUID(),phone,account.id,stamp,id,stamp),
      db.prepare(`UPDATE campus_records SET closed_at=? WHERE id IN
        (SELECT record_id FROM campus_claims WHERE id=? AND handed_at=? AND status='handed') AND closed_at IS NULL`)
        .bind(stamp,id,stamp),
      db.prepare(`UPDATE campus_claims SET status='rejected',reviewed_at=?,reviewed_by=?,review_note='物品已由值班人员交付。'
        WHERE status='pending' AND record_id IN (SELECT record_id FROM campus_claims WHERE id=? AND handed_at=? AND status='handed')`)
        .bind(stamp,account.id,id,stamp),
    ]);
    return changed.meta.changes?json({saved:true}):fail('申请尚未通过、物品已交付或登记已结束。',409);
  }
  if (data.status==='rejected'&&!note) return fail('请填写退回原因。');
  const approved=data.status==='approved';
  if (approved&&data.confirmed!==true) return fail('请先核对认领人提供的物品归属线索。');
  const guard=approved?`AND status='pending'
    AND EXISTS (SELECT 1 FROM campus_records r WHERE r.id=campus_claims.record_id AND r.closed_at IS NULL)
    AND EXISTS (SELECT 1 FROM campus_accounts a WHERE a.id=campus_claims.claimant_id AND a.status='approved' AND a.suspended_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM campus_claims c WHERE c.record_id=campus_claims.record_id AND c.status IN ('approved','handed'))`:
    "AND status IN ('pending','approved')";
  const changed=await db.prepare(`UPDATE campus_claims SET status=?,review_note=?,reviewed_at=?,reviewed_by=?
    WHERE id=? ${guard}`).bind(data.status,note,now(),account.id,id).run();
  return changed.meta.changes?json({saved:true}):fail('该申请已处理或物品已由其他申请占用。',409);
}

export async function accountApi(request,url,env) {
  const db=env.DB;
  const path=url.pathname.slice('/api/account/'.length);
  if (request.method==='POST') {
    const data=await requestBody(request);
    if (!data) return fail('请输入有效表单。');
    if (path==='register') return createAccount(db,url,data,env,false);
    if (path==='setup') return createAccount(db,url,data,env,true);
    if (path==='login') return login(db,url,data);
    if (path==='logout') {
      const token=tokenFrom(request);
      if (token) await db.prepare('DELETE FROM campus_sessions WHERE token_hash=?').bind(await hash(token)).run();
      return json({account:null},200,{'Set-Cookie':cookie(url,'',0)});
    }
    const account=await campusSession(request,db);
    if (path==='resubmit'&&account?.status==='rejected') {
      const name=typeof data.name==='string'?data.name.normalize('NFKC').trim():'';
      if (name.length<2||name.length>40||/[\x00-\x1f]/.test(name)) return fail('请核对姓名。');
      await db.prepare("UPDATE campus_accounts SET name=?,status='pending',review_note='',reviewed_by=NULL,reviewed_at=NULL WHERE id=? AND status='rejected'")
        .bind(name,account.id).run();
      return json({saved:true});
    }
    if (account?.status!=='approved') return fail('请先登录并完成校园身份审核。',403);
    if (path==='claims') return submitClaim(db,account,data);
    if (['pickup','pickup-appeals'].includes(path)||path.startsWith('pickup-appeal-review/')) return pickupAction(db,account,path,data);
    if (account.role!=='admin') return fail('此操作需要审核员权限。',403);
    const [kind,id]=path.split('/');
    if (!id||!uuid.test(id)) return fail('找不到此项。',404);
    if (kind==='review') return reviewAccount(db,account,id,data);
    if (kind==='claim-review') return reviewClaim(db,account,id,data);
  }
  if (request.method==='GET') {
    const account=await campusSession(request,db);
    if (path==='session') {
      const setupAvailable=Boolean(env.CAMPUS_ADMIN_SETUP_TOKEN)&&!await db.prepare("SELECT 1 FROM campus_accounts WHERE role='admin'").first();
      return json({account,setupAvailable});
    }
    if (account?.status!=='approved') return fail('请先登录并完成校园身份审核。',403);
    if (path==='claims') return json({claims:await claimsFor(db,'c.claimant_id=?',[account.id])});
    if (['pickups','pickup-review'].includes(path)) return pickupLists(db,account,path);
    if (path==='review') {
      if (account.role!=='admin') return fail('此操作需要审核员权限。',403);
      const [accounts,claims]=await Promise.all([
        db.prepare(`SELECT ${accountFields} FROM campus_accounts WHERE status='pending' AND role='member' ORDER BY created_at LIMIT 100`).all(),
        claimsFor(db,"c.status IN ('pending','approved')",[]),
      ]);
      return json({accounts:accounts.results,claims});
    }
  }
  return fail('接口不存在。',404);
}
