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

    const member={campusId:'0123456789',name:'测试学生',password,phone:'13900000026'};
    await request(front,'/api/account/register',{data:{...member,campusId:'012345678'},status:400});
    await request(front,'/api/account/register',{data:{...member,password:'short'},status:400});
    const {json:registered,cookie:student}=await request(front,'/api/account/register',{data:member});
    assert.equal(registered.account.status,'pending');
    await request(admin,'/api/admin/ledger',{cookie:student,status:403});
    const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
    const repair={id:randomUUID(),kind:'repair',locationId:'jiangxin',title:'模拟报修 走廊灯不亮',
      details:'三楼东侧走廊的照明不亮。',date:day};
    await request(front,'/api/records',{cookie:student,data:repair,status:403});
    const {json:review}=await request(admin,'/api/account/review',{cookie:staff});
    assert.ok(review.accounts.some(item=>item.id===registered.account.id));
    await request(admin,'/api/account/review/'+registered.account.id,{
      cookie:staff,data:{status:'approved',confirmed:true}
    });
    assert.equal((await request(front,'/api/account/session',{cookie:student})).json.account.status,'approved');

    const initialPoints=(await request(front,'/api/pickup-points')).json;
    const initialDesk=initialPoints.points.find(point=>point.id==='dorm-c1');
    const deskChange={...initialDesk,routeId:'mingzhi',desk:'东门招领服务台',address:'明志楼一层 105 室',hours:'周一至周五 09:00–17:00',status:'open'};
    await request(admin,'/api/admin/points/dorm-c1',{cookie:student,data:deskChange,status:403});
    await request(admin,'/api/admin/points/dorm-c1',{cookie:staff,data:deskChange});
    await request(admin,'/api/admin/points/dorm-c1',{cookie:staff,data:deskChange,status:409});
    const moved=(await request(front,'/api/pickup-points')).json.points.find(point=>point.id==='dorm-c1');
    assert.equal(moved.routeId,'mingzhi');
    assert.equal(moved.building,'明志楼');
    assert.equal(moved.address,deskChange.address);
    await request(admin,'/api/admin/points',{cookie:staff,data:{routeId:'c2',desk:'食堂失物窗口',address:'西侧值班窗口',
      hours:'10:00–17:00',status:'open',type:'service',revision:0}});
    const newDesk=(await request(front,'/api/pickup-points')).json.points.find(point=>point.desk==='食堂失物窗口');
    assert.equal(newDesk.routeId,'c2');
    const {revision}=initialPoints.policy;
    await request(admin,'/api/admin/policy',{cookie:staff,data:{revision,reviewValue:900,extraKeywords:['实验器材']}});
    assert.equal((await request(front,'/api/pickup-points')).json.policy.reviewValue,900);

    const {json:receipt}=await request(front,'/api/records',{cookie:student,data:repair,status:201});
    assert.equal(receipt.record.id,repair.id);
    const ownReports=(await request(front,'/api/records',{cookie:student})).json.records;
    assert.equal(ownReports.find(item=>item.id===repair.id).details,repair.details);
    assert.equal(ownReports.find(item=>item.id===repair.id).repairStatus,'submitted');
    const repairEdit={...repair,revision:0,reason:'值班员现场核对后受理。',status:'in_progress',staffNote:'已联系楼栋值班员排查。'};
    await request(admin,'/api/admin/records/'+repair.id,{cookie:staff,data:repairEdit});
    const trackedRepair=(await request(front,'/api/records',{cookie:student})).json.records.find(item=>item.id===repair.id);
    assert.equal(trackedRepair.repairStatus,'in_progress');
    assert.equal(trackedRepair.repairNote,repairEdit.staffNote);
    await request(front,'/api/records/'+repair.id+'/close',{cookie:student,data:{},status:409});

    const record={
      id:randomUUID(),kind:'found',locationId:'c2',title:'集成测试耳机',
      details:'测试拾物登记。',date:day,custodyNote:'盒盖内侧有银色标记。'
    };
    const protectedRecord=(await request(front,'/api/records',{cookie:staff,data:{...record,pickupPointId:moved.id},status:201})).json.record;
    assert.equal(protectedRecord.custodyPoint.address,deskChange.address);
    const umbrella={id:randomUUID(),kind:'found',locationId:'c2',title:'测试普通折叠伞',
      details:'二食堂入口旁的长凳。',estimatedValue:28,date:day};
    const ordinary=(await request(front,'/api/records',{cookie:staff,data:umbrella,status:201})).json.record;
    assert.equal(ordinary.pickupPolicy,'ordinary');
    await request(front,'/api/account/claims',{cookie:student,
      data:{recordId:umbrella.id,evidence:'我在二食堂遗失带条纹的折叠伞。'},status:409});
    await request(front,'/api/account/pickup',{cookie:student,data:{recordId:record.id,confirmed:true},status:409});
    await request(front,'/api/account/pickup',{cookie:student,data:{recordId:umbrella.id,confirmed:true},status:201});
    await request(front,'/api/account/pickup',{cookie:student,data:{recordId:umbrella.id,confirmed:true},status:409});
    await request(front,'/api/account/pickup-appeals',{cookie:student,
      data:{recordId:umbrella.id,explanation:'这把伞的伞柄标记和我的伞不一致。'},status:201});
    await request(front,'/api/account/pickup-review',{cookie:student,status:403});
    const pickups=(await request(admin,'/api/account/pickup-review',{cookie:staff})).json;
    assert.equal(pickups.receipts.find(row=>row.recordId===umbrella.id).phone,member.phone);
    const appeal=pickups.appeals.find(row=>row.title===umbrella.title);
    for (const status of ['return_requested','returned']) {
      await request(admin,'/api/account/pickup-appeal-review/'+appeal.id,
        {cookie:staff,data:{status,note:'通知归还至二食堂，演示处理。',confirmed:true}});
    }
    const reopened=(await request(front,'/api/records?board=1',{cookie:student})).json.records.find(row=>row.id===umbrella.id);
    assert.equal(reopened.canCollect,true);
    assert.equal(reopened.closedAt,null);
    assert.equal(reopened.phone,undefined);
    const proof={recordId:record.id,evidence:'我的耳机盒盖内侧有银色标记。'};
    const ownItem=(await request(front,'/api/records?board=1',{cookie:staff})).json.records.find(item=>item.id===record.id);
    assert.equal(ownItem.canClaim,false);
    const unclaimed=(await request(front,'/api/records?board=1',{cookie:student})).json.records.find(item=>item.id===record.id);
    assert.equal(unclaimed.canClaim,true);
    await request(front,'/api/account/claims',{cookie:student,data:proof,status:201});
    await request(front,'/api/account/claims',{cookie:student,data:proof,status:409});
    await request(admin,'/api/admin/points/dorm-c1',{cookie:staff,data:{...moved,status:'paused'}});
    assert.ok(!(await request(front,'/api/pickup-points')).json.points.some(point=>point.id==='dorm-c1'));
    const outdated={...record,id:randomUUID(),pickupPointId:moved.id};
    await request(front,'/api/records',{cookie:staff,data:outdated,status:400});
    await request(admin,'/api/admin/records/'+record.id,{cookie:staff,data:{...record,pickupPolicy:'ordinary',pointId:'',
      revision:0,reason:'有未处理认领，不应变更分级。'},status:409});
    await request(admin,'/api/admin/records/'+record.id,{cookie:staff,data:{...record,pointId:newDesk.id,
      revision:0,reason:'已把实物移到食堂窗口。'}});
    const pending=(await request(front,'/api/records?board=1',{cookie:student})).json.records.find(item=>item.id===record.id);
    assert.equal(pending.canClaim,false);
    assert.equal(pending.claimStatus,'pending');
    assert.equal(pending.custodyNote,undefined);
    assert.equal(pending.custodyPoint.desk,newDesk.desk);
    const claims=(await request(admin,'/api/account/review',{cookie:staff})).json.claims;
    const claim=claims.find(item=>item.recordId===record.id);
    assert.equal(claim.custodyNote,record.custodyNote);
    assert.equal(claim.custodyPoint.routeId,newDesk.routeId);
    for (const status of ['approved','handed']) {
      await request(admin,'/api/account/claim-review/'+claim.id,{cookie:staff,data:{status,confirmed:true}});
    }
    const {json:ledger}=await request(admin,'/api/admin/ledger?day='+day,{cookie:staff});
    assert.equal(ledger.counts.handed,1);
    assert.equal(ledger.counts.repair,1);
    assert.equal(ledger.records.find(item=>item.id===record.id).state,'handed');
    assert.equal(ledger.events.find(item=>item.id===repair.id).action,'repair');
    const repairs=(await request(admin,'/api/admin/ledger?kind=repair',{cookie:staff})).json.records;
    assert.ok(repairs.some(item=>item.id===repair.id&&item.details===repair.details));
    const ticket='KW-'+repair.id.slice(0,8).toUpperCase();
    const byTicket=(await request(admin,'/api/admin/ledger?q='+ticket,{cookie:staff})).json.records;
    assert.deepEqual(byTicket.map(item=>item.id),[repair.id]);
    const publicRecords=(await request(front,'/api/records?board=1',{cookie:student})).json.records;
    const returned=publicRecords.find(item=>item.id===record.id);
    assert.ok(returned.closedAt);
    assert.equal(returned.custodyNote,undefined);
    const personal=(await request(front,'/api/account/claims',{cookie:student})).json.claims;
    assert.equal(personal.find(item=>item.id===claim.id).status,'handed');
    assert.equal(personal.find(item=>item.id===claim.id).custodyPoint.address,newDesk.address);
    await request(admin,'/api/admin/members/'+registered.account.id,{cookie:staff,data:{action:'suspend',reason:'模拟校园账号停用。'}});
    assert.equal((await request(front,'/api/account/session',{cookie:student})).json.account,null);
    await request(front,'/api/account/login',{data:member,status:403});
    await request(admin,'/api/admin/members/'+registered.account.id,{cookie:staff,data:{action:'restore',reason:'模拟校园账号恢复。'}});
    await request(front,'/api/account/login',{data:member});
    const logs=(await request(admin,'/api/admin/changes',{cookie:staff})).json.changes;
    assert.ok(logs.some(row=>row.action==='登记更正'));
    assert.ok(logs.some(row=>row.action==='保管点'&&row.note.includes(deskChange.address)));
  } finally {
    await campus?.close();
    await Promise.all(['','-wal','-shm','-journal'].map(suffix=>rm(database+suffix,{force:true})));
    await rmdir(dir);
  }
});
