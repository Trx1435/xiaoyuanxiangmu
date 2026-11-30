import { accessPoints } from '../../frontend/src/campus-roads.mjs';
import { byLocation,reportInput } from '../../frontend/src/campus-services.mjs';
import { defaultPickupRules,pickupPoints } from '../../frontend/src/pickup-policy.mjs';

const json=(data,status=200)=>Response.json(data,{status});
const fail=(error,status=400)=>json({error},status);
const places=[...accessPoints.keys()].map(id=>byLocation.get(id)).filter(Boolean).map(({id,name})=>({id,name}));
const placeNames=new Map(places.map(({id,name})=>[id,name]));
const clean=(value,limit)=>typeof value==='string'?value.trim().slice(0,limit):'';
const repairStates=['submitted','in_progress','resolved','rejected'];
const settled=['resolved','rejected'];
const putLog=(state,target,action,note)=>{
  state.changes.unshift({target,action,note,actor:'评审值班员',createdAt:new Date().toISOString()});
  state.changes.splice(100);
  return json({saved:true});
};

export function directory(state) {
  const byId=new Map(pickupPoints.map(point=>[point.id,point]));
  for (const [id,point] of Object.entries(state.points)) byId.set(id,point);
  return {byId,points:[...byId.values()],policy:state.policy??defaultPickupRules};
}

export function operationsRead(state,path,params) {
  if (path.endsWith('/points')) {
    const {points,policy}=directory(state);
    return json({places,policy,points:points.map(point=>({...point,
      active:state.records.filter(row=>row.pickupPointId===point.id&&!row.closedAt).length}))});
  }
  if (path.endsWith('/members')) {
    const q=clean(params.get('q'),50);
    return json({members:state.accounts.filter(row=>(row.campusId+' '+row.name).includes(q))});
  }
  if (path.endsWith('/changes')) return json({changes:state.changes});
  return fail('找不到演示管理接口。',404);
}

export function operationsWrite(state,path,data) {
  const [, , , ,section,id,tail]=path.split('/');
  if (tail!==undefined) return fail('找不到演示管理接口。',404);
  const settings=directory(state);
  if (section==='points') {
    const previous=id&&settings.byId.get(id);
    if (id&&!previous) return fail('未找到该保管点。',404);
    const {routeId,status,type}=data;
    const desk=clean(data.desk,60),address=clean(data.address,140),hours=clean(data.hours,100);
    if (!placeNames.has(routeId)||!desk||!['planned','open','paused'].includes(status)||
      !['teaching','dorm','service'].includes(type)||(status==='open'&&!address)) return fail('请选择导航终点，填写点位名称和开放地址。');
    const revision=previous?.revision??0;
    if (data.revision!==revision) return fail('点位已更新，请刷新。',409);
    const key=id??crypto.randomUUID();
    state.points[key]={id:key,building:placeNames.get(routeId),routeId,status,type,desk,address,hours,revision:revision+1};
    return putLog(state,key,'保管点',[desk,address,status].filter(Boolean).join(' · '));
  }
  if (section==='policy'&&!id) {
    const {reviewValue,extraKeywords,revision}=data;
    if (revision!==settings.policy.revision) return fail('规则已更新，请刷新。',409);
    if (!Number.isInteger(reviewValue)||reviewValue<1||reviewValue>1_000_000||!Array.isArray(extraKeywords)||
      extraKeywords.length>20||extraKeywords.some(word=>typeof word!=='string'||!word.trim()||word.trim().length>24)) return fail('请检查门槛和关键词。');
    state.policy={reviewValue,extraKeywords:extraKeywords.map(word=>word.normalize('NFKC').trim()),revision:revision+1};
    return putLog(state,'pickup-policy','分级规则','贵重门槛 '+reviewValue+' 元');
  }
  const reason=clean(data.reason,300);
  if (!reason) return fail('请填写处理原因。');
  if (section==='members') {
    const account=state.accounts.find(row=>row.id===id&&row.status==='approved');
    if (!account||!['suspend','restore'].includes(data.action)) return fail('找不到可变更的账号。',409);
    account.suspendedAt=data.action==='suspend'?new Date().toISOString():null;
    return putLog(state,id,account.suspendedAt?'停用账号':'恢复账号',reason);
  }
  if (section==='records') {
    const row=state.records.find(record=>record.id===id);
    if (!row||row.closedAt&&row.kind!=='repair') return fail('没有可更正的登记。',409);
    if (data.revision!==(row.revision??0)) return fail('登记已更新，请刷新。',409);
    let input;
    try {input=reportInput({kind:row.kind,date:row.date,title:data.title,details:data.details,locationId:data.locationId});}
    catch(error) {return fail(error.message);}
    if (row.kind==='found') {
      const policy=data.pickupPolicy??row.pickupPolicy;
      const pointId=policy==='protected'?(data.pointId??row.pickupPointId):'';
      if (!['ordinary','protected'].includes(policy)) return fail('请选择分级。');
      if (policy!==row.pickupPolicy&&state.claims.some(claim=>claim.recordId===id&&['pending','approved'].includes(claim.status))) {
        return fail('需要先处理现有认领。',409);
      }
      if (pointId!==row.pickupPointId&&policy==='protected'&&(!settings.byId.has(pointId)||settings.byId.get(pointId).status==='paused')) {
        return fail('请选择可收件的保管点。');
      }
      if (policy==='ordinary'&&!input.details) return fail('请填写普通物品的放置位置。');
      Object.assign(row,{pickupPolicy:policy,pickupPointId:pointId});
    }
    if (row.kind==='repair') {
      const staffNote=clean(data.staffNote,300);
      if (!repairStates.includes(data.status)||(settled.includes(data.status)&&!staffNote)) return fail('请选择报修状态和处理说明。');
      Object.assign(row,{staffStatus:data.status,staffNote,closedAt:settled.includes(data.status)?row.closedAt??new Date().toISOString():null});
    }
    Object.assign(row,{...input,pin:input.locationId===row.locationId?row.pin:null,revision:data.revision+1});
    return putLog(state,id,row.kind==='repair'?'报修进度':'登记更正',reason);
  }
  return fail('找不到演示管理接口。',404);
}
