import { reportInput } from '../../frontend/src/campus-services.mjs';
import { findPickedUp, todayAtCampus } from '../../frontend/src/agent-core.mjs';
import { catalogFeatures, compareTrackerFeatures } from '../../frontend/src/lost-tracker-features.mjs';
import locations from '../../admin/campus-places.json';
import { extraReviewReports } from '../review-fixtures.mjs';
import { nearestPickupPoint,pickupAssessment,pickupPointLabel,pickupPointStatus,schoolVerification } from '../../frontend/src/pickup-policy.mjs';
import { directory, operationsRead, operationsWrite } from './review-operations.mjs';
const member={id:'demo-student',campusId:'9900000101',name:'模拟认领人 B',role:'member',status:'approved'};
const finder={id:'finder',campusId:'9900000104',name:'模拟拾获人 A',role:'member',status:'approved'};
const admin={id:'demo-admin',campusId:'9900000102',name:'评审值班员',role:'admin',status:'approved'};
const dayAtCampus=value=>new Date(value).toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const error=(message,status=400)=>json({error:message},status);

export function fresh() {
  const now=new Date().toISOString(), date=todayAtCampus();
  const add=(id,kind,title,locationId,owner,details,custodyNote='',closedAt=null)=>
    ({id,kind,title,locationId,owner,details,custodyNote,date,createdAt:now,closedAt});
  const records=[
    add('r-demo-headphones','found','【演示】黑色无线耳机','c2','finder','第二食堂出口附近拾获。','充电盒内侧有浅灰色划痕。'),
    add('r-demo-case','lost','【演示】蓝色笔袋','mingzhi',member.id,'可能遗失在图书馆附近。'),
    add('r-demo-umbrella','found','【演示】深绿折叠伞','field','finder','体育场入口附近拾获。','柄底贴有银色三角贴纸。',now),
    add('r-demo-cup','found','【演示】银灰色保温杯','gewu','finder','格物楼一层拾获。','杯盖内有月牙刻痕。'),
    add('r-demo-repair','repair','【演示】教学楼走廊照明不亮','jiangxin',member.id,'匠心楼三楼东侧走廊。')
  ];
  const claims=[
    {id:'claim-demo-headphones',recordId:records[0].id,status:'pending',evidence:'我的耳机充电盒内侧有浅灰色划痕。',createdAt:now,reviewNote:''},
    {id:'claim-demo-umbrella',recordId:records[2].id,status:'handed',evidence:'深绿折叠伞的柄底贴有银色三角贴纸。',createdAt:now,handedAt:now,reviewNote:'演示记录，已现场归还。'}
  ];
  const accounts=[{id:'account-demo-new',campusId:'9900000103',name:'待审核的模拟学生',role:'member',status:'pending',createdAt:now}];
  for (const sample of extraReviewReports) {
    const record=add('r-'+sample.id,sample.kind,'【演示】'+sample.title,sample.place,
      sample.kind==='found'?finder.id:member.id,sample.description,sample.feature);
    record.date=dayAtCampus(Date.now()-sample.days*86400000);
    records.push(record);
    if (sample.claim) claims.push({id:'claim-'+sample.id,recordId:record.id,claimantId:member.id,status:sample.claim,
      evidence:sample.claim==='rejected'?'大约在上周丢失，只记得是灰色。':sample.feature+' 请协助核对。',
      createdAt:now,reviewNote:sample.claim==='rejected'?'线索暂不足，请联系保管点补充独有特征。':''});
  }
  return upgradeReview({records,claims,accounts});
}

const claimOwner=claim=>claim.claimantId??member.id;

export function upgradeReview(state) {
  if (state.demoVersion===4) return state;
  state.changes??=[];
  state.points??={};
  for (const account of [member,finder]) {
    if (!state.accounts.some(row=>row.id===account.id)) state.accounts.push({...account});
  }
  state.pickups??=[];
  state.appeals??=[];
  for (const record of state.demoVersion===3?[]:state.records.filter(record=>record.kind==='found')) {
    const assessment=pickupAssessment(record);
    const linked=state.claims.filter(claim=>claim.recordId===record.id);
    const policy=linked.length?'protected':assessment.tier;
    record.pickupPolicy=policy;
    record.pickupPointId=policy==='protected'?(assessment.pickupPointId||nearestPickupPoint(record.locationId)?.id||''):'';
    const done=linked.find(claim=>claim.status==='handed');
    if (done&&!state.pickups.some(pickup=>pickup.recordId===record.id)) {
      state.pickups.push({id:'pickup-'+record.id,recordId:record.id,accountId:claimOwner(done),pointId:record.pickupPointId,
        pickedAt:done.handedAt??record.createdAt,returnedAt:null,mode:'reviewed'});
    }
  }
  state.demoVersion=4;
  return state;
}

function present(record,actor,state,settings=directory(state)) {
  const {owner,custodyNote,staffNote,...safe}=record;
  const related=state.claims.filter(claim=>claim.recordId===record.id);
  const own=related.find(claim=>claimOwner(claim)===actor.id);
  const reserved=related.some(claim=>['approved','handed'].includes(claim.status));
  const eligible=owner!==actor.id&&record.kind==='found'&&!record.closedAt&&!own&&!reserved;
  return catalogFeatures({...safe,canClose:owner===actor.id&&!record.closedAt&&!record.staffStatus,
    canClaim:eligible&&record.pickupPolicy==='protected',canCollect:eligible&&record.pickupPolicy==='ordinary',
    canAppeal:state.pickups.some(pickup=>pickup.recordId===record.id&&!pickup.returnedAt),
    custodyPoint:settings.byId.get(record.pickupPointId)??null,
    ...(record.kind==='repair'&&{repairStatus:record.staffStatus||(record.closedAt?'closed':'submitted'),repairNote:staffNote??''}),
    ...(own&&{claimStatus:own.status}),...(reserved&&{claimReserved:true})});
}

function claimRows(data,privacy) {
  const {byId}=directory(data);
  return data.claims.map(claim=>{
    const record=data.records.find(item=>item.id===claim.recordId);
    const applicant=claimOwner(claim)===finder.id?finder:member;
    return {...claim,title:record.title,locationId:record.locationId,
      custodyPoint:byId.get(record.pickupPointId)??null,
      ...(privacy?{custodyNote:record.custodyNote,claimantName:applicant.name,campusId:applicant.campusId}:{})};
  });
}

function ledger(state,params) {
  const today=todayAtCampus(), day=params.get('day')||today;
  const days=Array.from({length:5},(_,index)=>dayAtCampus(Date.now()-index*86400000));
  const claims=state.claims;
  const settings=directory(state);
  const records=state.records.map(record=>{
    const current=claims.find(claim=>claim.recordId===record.id&&claim.status==='handed') ??
      claims.find(claim=>claim.recordId===record.id&&claim.status==='approved') ??
      claims.find(claim=>claim.recordId===record.id&&claim.status==='pending');
    return {...present(record,member,state,settings),pointId:record.pickupPointId,revision:record.revision??0,staffNote:record.staffNote??'',
      state:record.kind==='repair'?record.staffStatus||(record.closedAt?'closed':'submitted'):
        current?.status==='handed'?'handed':record.closedAt?'closed':current?.status||'open'};
  });
  const events=records.filter(record=>dayAtCampus(record.createdAt)===day).map(record=>({
    id:record.id,title:record.title,locationId:record.locationId,at:record.createdAt,action:record.kind
  }));
  for(const claim of claims.filter(r=>r.status==='handed'&&dayAtCampus(r.handedAt)===day)) {
    const record=records.find(row=>row.id===claim.recordId);
    events.push({id:record.id,title:record.title,locationId:record.locationId,at:claim.handedAt,action:'handed'});
  }
  const counts=Object.fromEntries(['lost','found','repair','handed'].map(key=>[key,events.filter(row=>row.action===key).length]));
  counts.claims=claims.filter(claim=>claim.status==='pending').length;
  counts.accounts=state.accounts.filter(account=>account.status==='pending').length;
  const q=(params.get('q')||'').trim().toLowerCase().replace(/^kw-(?=[0-9a-z-]{8}$)/,'');
  const filtered=records.filter(row=>(!q||(row.title+' '+row.details+' '+row.id).toLowerCase().includes(q))&&
    (!params.get('kind')||row.kind===params.get('kind'))&&(!params.get('state')||row.state===params.get('state')));
  const page=Math.max(1,Math.min(1000,Number(params.get('page'))||1));
  return {day,today,days,counts,events:events.sort((a,b)=>b.at.localeCompare(a.at)),records:filtered.slice((page-1)*30,page*30),page,total:filtered.length,pageSize:30};
}

async function lookup(db,id) {
  return id?db.prepare('SELECT payload, revision FROM review_sessions WHERE id=? AND expires> ?').bind(id,Date.now()).first():null;
}

async function change(db,id,operation) {
  for(let retry=0;retry<3;retry++) {
    const current=await lookup(db,id);
    if (!current) return error('请从评审首页进入演示。',401);
    const state=upgradeReview(JSON.parse(current.payload));
    const output=operation(state);
    if (!output.ok) return output;
    const result=await db.prepare('UPDATE review_sessions SET payload=?, revision=revision+1 WHERE id=? AND revision=?')
      .bind(JSON.stringify(state),id,current.revision).run();
    if (result.meta.changes===1) return output;
  }
  return error('演示记录正在更新，请重试。',409);
}

function claimReview(state,id,input) {
  const claim=state.claims.find(row=>row.id===id);
  if (!claim) return error('找不到演示认领。',404);
  const record=state.records.find(row=>row.id===claim.recordId);
  const now=new Date().toISOString();
  if (input.status==='approved'&&input.confirmed===true&&claim.status==='pending'&&!record.closedAt&&
      !state.claims.some(r=>r.recordId===record.id&&['approved','handed'].includes(r.status))) {
    claim.status='approved';
  } else if (input.status==='handed'&&input.confirmed===true&&claim.status==='approved'&&!record.closedAt) {
    claim.status='handed';
    claim.handedAt=now;
    record.closedAt=now;
    state.pickups.push({id:crypto.randomUUID(),recordId:record.id,accountId:claimOwner(claim),
      pointId:record.pickupPointId,pickedAt:now,returnedAt:null,mode:'reviewed'});
    for(const pending of state.claims.filter(row=>row.recordId===record.id&&row.status==='pending')) {
      pending.status='rejected';
      pending.reviewNote='物品已交付。';
    }
  } else if (input.status==='rejected'&&typeof input.note==='string'&&input.note.trim()&&['pending','approved'].includes(claim.status)) {
    claim.status='rejected';
  } else {
    return error('请先核验资料，或刷新查看申请状态。',409);
  }
  claim.reviewNote=String(input.note??'').slice(0,300);
  claim.reviewedAt=now;
  return json({saved:true});
}

async function payload(request) {
  if (!request.headers.get('content-type')?.includes('application/json')) return null;
  const reader=request.body?.getReader();
  if (!reader) return null;
  const decoder=new TextDecoder();
  let raw='',size=0;
  for (;;) {
    const {done,value}=await reader.read();
    if (done) break;
    size+=value.length;
    if (size>8192) {await reader.cancel();return null;}
    raw+=decoder.decode(value,{stream:true});
  }
  raw+=decoder.decode();
  try { const value=JSON.parse(raw); return value&&typeof value==='object'&&!Array.isArray(value)?value:null; }
  catch {return null;}
}

function demoPickupLists(state,actor,back) {
  const {byId}=directory(state);
  const describe=pickup=>{
    const r=state.records.find(row=>row.id===pickup.recordId);
    const point=byId.get(pickup.pointId);
    const user=pickup.accountId===finder.id?finder:member;
    return {...pickup,title:r.title,details:r.details,locationId:r.locationId,
      pointLabel:point?pickupPointLabel(point)+'（'+pickupPointStatus(point)+'）':null,
      shouldReturn:state.appeals.some(issue=>issue.pickupId===pickup.id&&issue.status==='return_requested'),
      ...(back?{phone:'模拟联系方式',name:user.name,campusId:user.campusId}:{})};
  };
  const receipts=state.pickups.filter(row=>back||row.accountId===actor.id).map(describe);
  const appeals=state.appeals.filter(row=>back||row.applicantId===actor.id).map(row=>{
    const receipt=describe(state.pickups.find(item=>item.id===row.pickupId));
    return {...receipt,...row};
  });
  return {receipts,appeals};
}

function demoPickupChange(state,actor,path,input) {
  const record=state.records.find(row=>row.id===input.recordId);
  const now=new Date().toISOString();
  if (path==='/api/account/pickup') {
    if (input.confirmed!==true||!record||!present(record,actor,state).canCollect) return error('请确认已拿到仍可领取的普通物品。',409);
    record.closedAt=now;
    state.pickups.unshift({id:crypto.randomUUID(),recordId:record.id,accountId:actor.id,pointId:'',
      pickedAt:now,returnedAt:null,mode:'self'});
    return json({saved:true},201);
  }
  if (path==='/api/account/pickup-appeals') {
    const pickup=state.pickups.find(row=>row.recordId===input.recordId&&!row.returnedAt);
    const description=typeof input.explanation==='string'?input.explanation.trim():'';
    if (!pickup||description.length<8||description.length>500||
      state.appeals.some(row=>row.pickupId===pickup.id&&row.applicantId===actor.id&&['pending','return_requested'].includes(row.status))) {
      return error('请填写有效说明，且同一次领取只提交一项处理中申诉。',409);
    }
    state.appeals.unshift({id:crypto.randomUUID(),pickupId:pickup.id,applicantId:actor.id,
      status:'pending',explanation:description,note:'',createdAt:now});
    return json({saved:true},201);
  }
  const appeal=state.appeals.find(row=>row.id===path.split('/').at(-1));
  const pickup=appeal&&state.pickups.find(row=>row.id===appeal.pickupId);
  const note=String(input.note??'').trim().slice(0,300);
  if (!pickup||pickup.returnedAt||!note) return error('请核对申诉及处理说明。',409);
  if (input.status==='return_requested'&&appeal.status==='pending') appeal.status=input.status;
  else if (input.status==='returned'&&appeal.status==='return_requested'&&input.confirmed===true) {
    appeal.status=input.status;
    pickup.returnedAt=now;
    if (pickup.mode==='self') state.records.find(row=>row.id===pickup.recordId).closedAt=null;
    for (const other of state.appeals.filter(row=>row.pickupId===pickup.id&&['pending','return_requested'].includes(row.status))) {
      Object.assign(other,{status:'closed',note:'实物已归还。'});
    }
  } else if(input.status==='closed'&&['pending','return_requested'].includes(appeal.status)) appeal.status=input.status;
  else return error('申诉状态已变化，请重新核对。',409);
  appeal.note=note;
  return json({saved:true});
}

export async function demoApi(db,request,url,role) {
  const id='browser-demo';
  const current=await lookup(db,id);
  const path=url.pathname;
  const back=path.startsWith('/admin/api/');
  if (!current) return error('请从评审首页进入。',401);
  const state=upgradeReview(JSON.parse(current.payload));
  const actor=state.accounts.find(row=>row.id===(role==='finder'?finder.id:member.id));
  const settings=directory(state);
  const params=url.searchParams;
  const method=request.method;
  if (method==='GET') {
    if (path==='/api/pickup-points') return json({points:settings.points.filter(point=>point.status!=='paused'),policy:settings.policy});
    if (path==='/api/identity-options') return json(schoolVerification);
    if (path==='/api/account/pickups'||path==='/admin/api/account/pickup-review') {
      return json(demoPickupLists(state,actor,back));
    }
    if (path==='/api/account/session'||path==='/admin/api/account/session') return json({account:back?admin:actor.suspendedAt?null:actor,setupAvailable:false});
    if (path==='/admin/api/admin/config') return json({front:url.origin+'/campus/',account:url.origin+'/campus/?account=1',locations});
    if (path==='/admin/api/admin/ledger') return json(ledger(state,params));
    if (path.startsWith('/admin/api/admin/')) return operationsRead(state,path,params);
    if (path==='/admin/api/account/review') return json({
      accounts:state.accounts.filter(account=>account.status==='pending'),
      claims:claimRows(state,true).filter(claim=>['pending','approved'].includes(claim.status))
    });
    if (actor.suspendedAt) return error('此模拟账号已停用。',403);
    if (path==='/api/account/claims') return json({claims:claimRows(state,false).filter(claim=>claimOwner(claim)===actor.id)});
    if (path==='/api/agent') return json({configured:false});
    if (path==='/api/records') {
      const rows=state.records.filter(record=>record.kind!=='repair'||(params.get('board')!=='1'&&record.owner===actor.id));
      return json({scope:'live',records:rows.map(record=>present(record,actor,state,settings))});
    }
    if (path==='/api/agent-matches') return json({scope:'live',matches:findPickedUp(
      state.records.filter(record=>record.kind==='found'&&!record.closedAt).map(record=>present(record,actor,state,settings)),{
        item:params.get('item')||'',color:params.get('color')||'',locationId:params.get('locationId')||'',date:params.get('date')||''
      })});
    if (path==='/api/tracker/registry') {
      const found=state.records.filter(record=>record.kind==='found'&&!record.closedAt).map(record=>present(record,actor,state,settings));
      const cases=state.records.filter(record=>record.kind==='lost'&&record.owner===actor.id).map(record=>present(record,actor,state,settings)).map(record=>({
        record,matches:found.map(candidate=>({...candidate,...compareTrackerFeatures(
          {...record,firstPlace:record.locationId,lastPlace:record.locationId},{...candidate,foundAt:candidate.locationId})}))
          .filter(match=>match.result==='candidate')
      }));
      return json({scope:'live',cases});
    }
    if (path==='/api/tracker/cases') return json({cases:[]});
  }
  if (method!=='POST') return error('找不到演示接口。',404);
  const input=await payload(request);
  if (!input) return error('请提交有效表单。');
  if (path.startsWith('/admin/api/admin/')) return change(db,id,working=>operationsWrite(working,path,input));
  if (!back&&actor.suspendedAt) return error('此模拟账号已停用。',403);
  const review=path.match(/^\/admin\/api\/account\/(review|claim-review)\/([\w-]+)$/);
  if (review) return change(db,id,working=>{
    if (review[1]==='claim-review') return claimReview(working,review[2],input);
    const account=working.accounts.find(row=>row.id===review[2]&&row.status==='pending');
    if (!account||!['approved','rejected'].includes(input.status)||(input.status==='approved'&&input.confirmed!==true)||
      (input.status==='rejected'&&!String(input.note??'').trim())) return error('请核对身份或填写退回原因。',409);
    account.status=input.status;
    return json({saved:true});
  });
  if (path==='/api/records') return change(db,id,working=>{
    const settings=directory(working);
    if (working.records.length>=120) return error('本次演示已达登记上限。',409);
    let record;
    try {record=reportInput(input);} catch (e) {return error(e.message);}
    const existing=working.records.find(row=>row.id===input.id&&row.owner===actor.id);
    if (existing) return json({record:present(existing,actor,working,settings)},201);
    record={...record,id:/^[a-f0-9-]{36}$/i.test(input.id)?input.id:crypto.randomUUID(),owner:actor.id,
      createdAt:new Date().toISOString(),closedAt:null,itemKey:String(input.itemKey??'').slice(0,60),
      custodyNote:String(input.custodyNote??'').slice(0,350)};
    if (record.kind==='found') {
      let assessment;
      try {
        const point=settings.byId.get(input.pickupPointId);
        if (input.pickupPointId&&(!point||point.status==='paused')) return error('保管点已暂停，请重新选择。');
        assessment=pickupAssessment({...record,estimatedValue:input.estimatedValue,pickupPointId:input.pickupPointId},null,settings);
      }
      catch(problem) {return error(problem.message);}
      if (assessment.tier==='protected'&&!assessment.pickupPointId) return error('请选择拟设保管点。');
      if (assessment.tier==='ordinary'&&!record.details) return error('请写清物品的具体放置位置。');
      record.pickupPolicy=assessment.tier;
      record.pickupPointId=assessment.pickupPointId;
    }
    if(working.records.some(row=>row.id===record.id)) return error('该登记编号已使用。',409);
    working.records.unshift(record);
    return json({record:present(record,actor,working,settings)},201);
  });
  if (path==='/api/account/claims') return change(db,id,working=>{
    const record=working.records.find(row=>row.id===input.recordId);
    const evidence=typeof input.evidence==='string'?input.evidence.trim():'';
    if(evidence.length<8||evidence.length>500) return error('请填写 8 至 500 字的模拟核验说明。');
    if (!record||!present(record,actor,working).canClaim||working.claims.length>=120) {
      return error('此物品当前无法再次认领。',409);
    }
    working.claims.unshift({id:crypto.randomUUID(),recordId:record.id,claimantId:actor.id,status:'pending',evidence,createdAt:new Date().toISOString(),reviewNote:''});
    return json({saved:true},201);
  });
  if (path==='/api/account/pickup'||path==='/api/account/pickup-appeals'||/^\/admin\/api\/account\/pickup-appeal-review\//.test(path)) {
    return change(db,id,working=>demoPickupChange(working,actor,path,input));
  }
  const close=path.match(/^\/api\/records\/([\w-]+)\/close$/);
  if (close) return change(db,id,working=>{
    const record=working.records.find(row=>row.id===close[1]&&row.owner===actor.id);
    if (!record||record.staffStatus) return error('找不到可结束的登记。',404);
    record.closedAt??=new Date().toISOString();
    return json({record:present(record,actor,working)});
  });
  if (['/api/agent','/api/study-plan','/api/coach-plan'].includes(path)) return error('评审演示未启用大模型接口。',503);
  return error('请用模拟身份体验评审流程。',403);
}
