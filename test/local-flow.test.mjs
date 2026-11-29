import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { startCampus } from '../tools/start.mjs';

async function twoAvailablePorts() {
  const sockets=[createServer(),createServer()];
  try {
    await Promise.all(sockets.map(socket=>{
      socket.listen(0,'127.0.0.1');
      return once(socket,'listening');
    }));
    return sockets.map(socket=>String(socket.address().port));
  } finally {
    await Promise.all(sockets.filter(socket=>socket.listening).map(socket=>new Promise(done=>socket.close(done))));
  }
}

async function request(origin,path,{cookie,data,status=200}={}) {
  const headers={};
  if (cookie) headers.Cookie=cookie;
  if (data!==undefined) Object.assign(headers,{'Content-Type':'application/json',Origin:origin});
  const response=await fetch(origin+path,{
    method:data===undefined?'GET':'POST',headers,
    body:data===undefined?undefined:JSON.stringify(data),
    signal:AbortSignal.timeout(5000)
  });
  const json=await response.json();
  assert.equal(response.status,status,path+' '+JSON.stringify(json));
  return {json,cookie:response.headers.get('set-cookie')?.split(';')[0]};
}

test('a clean local instance shares registrations, claims and returns between both ports',async()=>{
  const [frontPort,adminPort]=await twoAvailablePorts();
  const dir=await mkdtemp(join(tmpdir(),'kewen-campus-test-'));
  const database=join(dir,'campus.sqlite');
  const setupToken=randomBytes(24).toString('hex');
  let campus;
  try {
    campus=await startCampus({
      ...process.env,
      CAMPUS_PORT:frontPort,CAMPUS_ADMIN_PORT:adminPort,
      CAMPUS_DB_PATH:database,CAMPUS_ADMIN_SETUP_TOKEN:setupToken
    },{stdout:null});
    const {front,admin}=campus;
    const root=await fetch(front+'/');
    assert.match(await root.text(),/id="campus-welcome"/);
    const {json:config}=await request(admin,'/api/admin/config');
    assert.equal(config.front,front);
    await request(admin,'/api/admin/ledger',{status:403});

    const password='Qa67!z';
    const credentials={campusId:'9100000000',password};
    await request(front,'/api/account/setup',{
      data:{...credentials,name:'测试管理员',setupToken}
    });
    const staff=(await request(admin,'/api/account/login',{data:credentials})).cookie;
    const frontSession=await request(front,'/api/account/session',{cookie:staff});
    assert.equal(frontSession.json.account.role,'admin');
    assert.equal(frontSession.json.setupAvailable,false);

    const member={campusId:'0123456789',name:'测试学生',password};
    await request(front,'/api/account/register',{data:{...member,campusId:'012345678'},status:400});
    await request(front,'/api/account/register',{data:{...member,password:'short'},status:400});
    const {json:registered,cookie:student}=await request(front,'/api/account/register',{data:member});
    assert.equal(registered.account.status,'pending');
    await request(admin,'/api/admin/ledger',{cookie:student,status:403});
    const {json:review}=await request(admin,'/api/account/review',{cookie:staff});
    assert.ok(review.accounts.some(item=>item.id===registered.account.id));
    await request(admin,'/api/account/review/'+registered.account.id,{
      cookie:staff,data:{status:'approved',confirmed:true}
    });
    assert.equal((await request(front,'/api/account/session',{cookie:student})).json.account.status,'approved');

    const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
    const record={
      id:randomUUID(),kind:'found',locationId:'c2',title:'集成测试耳机',
      details:'测试拾物登记。',date:day,custodyNote:'盒盖内侧有银色标记。'
    };
    await request(front,'/api/records',{cookie:staff,data:record,status:201});
    const proof={recordId:record.id,evidence:'我的耳机盒盖内侧有银色标记。'};
    await request(front,'/api/account/claims',{cookie:student,data:proof,status:201});
    await request(front,'/api/account/claims',{cookie:student,data:proof,status:409});
    const claims=(await request(admin,'/api/account/review',{cookie:staff})).json.claims;
    const claim=claims.find(item=>item.recordId===record.id);
    assert.equal(claim.custodyNote,record.custodyNote);
    for (const status of ['approved','handed']) {
      await request(admin,'/api/account/claim-review/'+claim.id,{cookie:staff,data:{status,confirmed:true}});
    }
    const {json:ledger}=await request(admin,'/api/admin/ledger?day='+day,{cookie:staff});
    assert.equal(ledger.counts.handed,1);
    assert.equal(ledger.records.find(item=>item.id===record.id).state,'handed');
    const publicRecords=(await request(front,'/api/records?board=1',{cookie:student})).json.records;
    const returned=publicRecords.find(item=>item.id===record.id);
    assert.ok(returned.closedAt);
    assert.equal(returned.custodyNote,undefined);
    const personal=(await request(front,'/api/account/claims',{cookie:student})).json.claims;
    assert.equal(personal.find(item=>item.id===claim.id).status,'handed');
  } finally {
    await campus?.close();
    await Promise.all(['','-wal','-shm','-journal'].map(suffix=>rm(database+suffix,{force:true})));
    await rmdir(dir);
  }
});
