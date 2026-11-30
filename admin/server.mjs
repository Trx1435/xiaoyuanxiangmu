import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const defaultDatabase = fileURLToPath(new URL('../.data/campus.sqlite', import.meta.url));
const assets = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/admin.css': ['admin.css', 'text/css; charset=utf-8'],
  '/admin.js': ['admin.js', 'text/javascript; charset=utf-8']
};
const formRoutes = /^\/api\/account\/(?:login|logout|(?:review|claim-review|pickup-appeal-review)\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;
const operationsRead=/^\/api\/admin\/(points|members|changes)$/;
const operationsWrite=/^\/api\/admin\/(?:policy|points(?:\/[a-z0-9-]{1,60})?|(?:records|members)\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/;
const cookiePattern = /(?:^|;\s*)(kw_campus_session=[a-f0-9]{64})(?:;|$)/;
const campusTime = new Intl.DateTimeFormat('sv-SE', { timeZone:'Asia/Shanghai', dateStyle:'short' });
const labels = JSON.parse(await readFile(new URL('./campus-places.json', import.meta.url), 'utf8'));

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function send(res, status, data) {
  res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function validDate(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const time = new Date(day);
  return Number.isFinite(+time) && time.toISOString().slice(0,10) === day;
}

function addDay(day, delta) {
  return new Date(+new Date(day) + delta*86400_000).toISOString().slice(0,10);
}

async function readBody(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new HttpError(415,'请提交 JSON。');
  const chunks = [];
  let size = 0;
  for await (const part of req.iterator({ destroyOnReturn:false })) {
    size += part.length;
    if (size > 8000) throw new HttpError(413,'提交内容过长。');
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}

function readLedger(db, params) {
  const today = campusTime.format(new Date());
  const day = params.get('day') || today;
  if (!validDate(day)) throw new HttpError(400,'日期格式不正确。');
  const from = new Date(day+'T00:00:00+08:00').toISOString();
  const until = new Date(addDay(day,1)+'T00:00:00+08:00').toISOString();
  const q = (params.get('q') ?? '').trim().slice(0,100).replace(/^KW-(?=[0-9a-f]{8}$)/i,'');
  const kind = params.get('kind') ?? '';
  const state = params.get('state') ?? '';
  const page = Number(params.get('page') ?? 1);
  const pageSize = 30;
  if (!Number.isInteger(page) || page<1 || page>100000) throw new HttpError(400,'页码无效。');
  const datedReports = db.prepare(`SELECT count(*) AS n,kind FROM campus_records
    WHERE created_at>=? AND created_at<? AND kind IN ('lost','found','repair') GROUP BY kind`).all(from,until);
  const returned = db.prepare(`SELECT count(*) AS n FROM campus_claims WHERE status='handed' AND handed_at>=? AND handed_at<?`).get(from,until).n;
  const counts = {
    lost: datedReports.find(row=>row.kind==='lost')?.n ?? 0,
    found: datedReports.find(row=>row.kind==='found')?.n ?? 0,
    repair: datedReports.find(row=>row.kind==='repair')?.n ?? 0,
    handed: returned,
    claims: db.prepare("SELECT count(*) AS n FROM campus_claims c JOIN campus_records r ON r.id=c.record_id WHERE c.status='pending' AND r.closed_at IS NULL AND NOT EXISTS (SELECT 1 FROM campus_claims a WHERE a.record_id=c.record_id AND a.status='approved')").get().n,
    accounts: db.prepare("SELECT count(*) AS n FROM campus_accounts WHERE role='member' AND status='pending'").get().n
  };
  const events = db.prepare(`SELECT r.id,r.title,r.location_id AS locationId,r.created_at AS at,r.kind AS action FROM campus_records r
    WHERE r.kind IN ('lost','found','repair') AND r.created_at>=? AND r.created_at<?
    UNION ALL SELECT r.id,r.title,r.location_id,c.handed_at,'handed' FROM campus_claims c
    JOIN campus_records r ON r.id=c.record_id WHERE c.status='handed' AND c.handed_at>=? AND c.handed_at<?
    ORDER BY at DESC, id DESC`).all(from,until,from,until);
  const query = `WITH entries AS (
    SELECT r.id,r.title,r.details,r.kind,r.location_id AS locationId,r.event_date AS date,r.created_at AS createdAt,r.closed_at AS closedAt,
      r.pickup_policy AS pickupPolicy,r.pickup_point_id AS pointId,
      r.staff_status AS staffStatus,r.staff_note AS staffNote,r.staff_revision AS revision,
      CASE WHEN r.kind='repair' THEN coalesce(nullif(r.staff_status,''),CASE WHEN r.closed_at IS NULL THEN 'submitted' ELSE 'closed' END)
           WHEN EXISTS(SELECT 1 FROM campus_claims c WHERE c.record_id=r.id AND c.status='handed') THEN 'handed'
           WHEN r.closed_at IS NOT NULL THEN 'closed'
           WHEN EXISTS(SELECT 1 FROM campus_claims c WHERE c.record_id=r.id AND c.status='approved') THEN 'approved'
           WHEN EXISTS(SELECT 1 FROM campus_claims c WHERE c.record_id=r.id AND c.status='pending') THEN 'pending'
           ELSE 'open' END AS state
    FROM campus_records r WHERE r.kind IN ('lost','found','repair'))
    `;
  const filter = `WHERE (?='' OR kind=?) AND (?='' OR state=?)
    AND (?='' OR instr(lower(title||' '||details||' '||id),lower(?))>0)`;
  const values = [kind,kind,state,state,q,q];
  const total = db.prepare(query+'SELECT count(*) AS n FROM entries '+filter).get(...values).n;
  const records = db.prepare(query+'SELECT * FROM entries '+filter+' ORDER BY createdAt DESC,id DESC LIMIT ? OFFSET ?')
    .all(...values,pageSize,(page-1)*pageSize);
  return { day,today,counts,events,records,total,page,pageSize,days:Array.from({length:5},(_,i)=>addDay(today,-i)) };
}

export function createAdmin({ database=defaultDatabase, frontend='http://127.0.0.1:4341' }={}) {
  const front = new URL(frontend);
  if (front.protocol!=='http:' || front.hostname!=='127.0.0.1' || !front.port || front.username || front.password ||
      front.pathname!=='/' || front.search || front.hash) throw Error('原站需要是本机 127.0.0.1 的 HTTP 地址。');
  const db = new DatabaseSync(database,{readOnly:true});
  db.exec('PRAGMA busy_timeout=5000');
  const needed = db.prepare(`SELECT count(*) AS n FROM sqlite_master
    WHERE type='table' AND name IN ('campus_records','campus_accounts','campus_sessions','campus_claims')`).get().n;
  if (needed!==4) {
    db.close();
    throw Error('所选数据库不是原站的校园账号与失物数据库。');
  }

  async function original(path,req,data) {
    const headers = {};
    const cookie = req.headers.cookie?.match(cookiePattern)?.[1];
    if (cookie) headers.cookie = cookie;
    if (data!==undefined) Object.assign(headers,{ 'Content-Type':'application/json', Origin:front.origin });
    try {
      return await fetch(new URL(path,front),{
        method:data===undefined?'GET':'POST',body:data,headers,redirect:'error',signal:AbortSignal.timeout(6000)
      });
    } catch {
      throw new HttpError(502,'暂时无法连接原 3D 校园，请确认原站已启动。');
    }
  }

  const server = createServer(async (req,res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      const host = req.headers.host ?? '';
      const expected = '127.0.0.1:'+server.address().port;
      if (host!==expected) throw new HttpError(403,'请从提供的本机后台网址进入。');
      const url = new URL(req.url,'http://'+expected);
      if (url.origin!=='http://'+expected) throw new HttpError(403,'请求地址无效。');
      const path = url.pathname;
      if (req.method==='GET' && Object.hasOwn(assets,path)) {
        const [file,mime] = assets[path];
        const bytes = await readFile(new URL('./web/'+file,import.meta.url));
        res.writeHead(200,{'Content-Type':mime});
        return res.end(bytes);
      }
      if (req.method==='GET' && path==='/api/admin/config') {
        return send(res,200,{front:front.origin,account:new URL('/?account=1',front).href,locations:labels});
      }
      if (req.method==='GET' && path==='/api/admin/ledger') {
        const upstream = await original('/api/account/session',req);
        if (!upstream.ok) throw new HttpError(502,'无法核对原站登录状态。');
        const { account } = await upstream.json();
        if (account?.role!=='admin' || account.status!=='approved') throw new HttpError(403,'请用原站管理员账号登录。');
        return send(res,200,readLedger(db,url.searchParams));
      }

      const reading = req.method==='GET' && (operationsRead.test(path)||['/api/account/session','/api/account/review','/api/account/pickup-review'].includes(path));
      const writing = req.method==='POST' && (formRoutes.test(path)||operationsWrite.test(path));
      if (reading || writing) {
        if (writing && ((req.headers.origin && req.headers.origin!==url.origin) ||
            (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site']!=='same-origin'))) {
          throw new HttpError(403,'请在管理后台提交。');
        }
        const upstream = await original(path+url.search,req,writing?await readBody(req):undefined);
        const sessionCookie = upstream.headers.get('set-cookie');
        if (sessionCookie) res.setHeader('Set-Cookie',sessionCookie);
        res.writeHead(upstream.status,{'Content-Type':upstream.headers.get('content-type') ?? 'application/json; charset=utf-8'});
        return res.end(Buffer.from(await upstream.arrayBuffer()));
      }
      throw new HttpError(404,'接口不存在。');
    } catch (error) {
      if (!res.headersSent) send(res,error.status ?? 500,{error:error.status?error.message:'后台暂时无法读取记录。'});
      if (!error.status) console.error(error.message);
    }
  });
  server.on('close',()=>db.close());
  return server;
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const server = createAdmin({ database:process.env.CAMPUS_DB_PATH, frontend:process.env.CAMPUS_FRONTEND });
  server.listen(Number(process.env.CAMPUS_ADMIN_PORT ?? 4342),'127.0.0.1',()=>{
    console.log('失物招领后台 http://127.0.0.1:'+server.address().port+'/');
  });
}
