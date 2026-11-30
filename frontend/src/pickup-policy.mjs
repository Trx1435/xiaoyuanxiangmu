import { places } from './places.mjs';
import { accessPoints } from './campus-roads.mjs';
import { walkingRoute } from './campus-routing.mjs';
import { projectCoordinates } from './gps.mjs';

export const REVIEW_VALUE=1000;
export const defaultPickupRules={reviewValue:REVIEW_VALUE,extraKeywords:[],revision:0};
const important=/(手机|iphone|耳机|airpods|平板|ipad|笔记本电脑|macbook|电脑|相机|镜头|学生证|校园卡|身份证|护照|证件|银行卡|门禁|钥匙|钱包|智能手表|首饰|现金|医疗器械)/i;
const common=/(雨伞|折叠伞|长柄伞|水杯|保温杯|笔记本|书本|教材|文具|笔袋|帆布袋|衣服|外套|帽子|手套|充电宝|纸巾|作业本|绘图尺)/i;
export const pickupPoints=places.filter(place=>(place.court||place.category==='academic')&&accessPoints.has(place.id))
  .map(place=>({id:place.id,routeId:place.id,building:place.name,desk:place.court?'宿管值班处':'楼栋值班处',
    type:place.court?'dorm':'teaching',status:'planned',address:'',hours:'',floor:null,room:null,revision:0}));
export const pickupPointById=new Map(pickupPoints.map(point=>[point.id,point]));
const distanceCache=new WeakMap();
export const pickupPointLabel=point=>[point.building,point.desk,point.address].filter(Boolean).join(' · ');
export const pickupPointStatus=point=>({open:'开放',planned:'拟设',paused:'暂停新收件'}[point.status]??'拟设');

export function nearestPickupPoint(origin,points=pickupPoints) {
  if (typeof origin==='string'&&!accessPoints.has(origin)) return null;
  if (!origin) return null;
  if (!distanceCache.has(points)) distanceCache.set(points,new Map());
  const nearestByName=distanceCache.get(points);
  if (nearestByName.has(origin)) return nearestByName.get(origin);
  let nearest=null;
  for (const point of points) {
    if (point.status==='paused') continue;
    const route=walkingRoute(origin,point.routeId??point.id);
    if (route&&(!nearest||route.length<nearest.distance)) nearest={...point,distance:route.length};
  }
  if (typeof origin==='string') nearestByName.set(origin,nearest);
  return nearest;
}

export function parsePrice(value) {
  if (value===undefined||value===null||value==='') return null;
  const price=typeof value==='number'?value:typeof value==='string'&&/^\d+(\.\d{1,2})?$/.test(value.trim())?Number(value):NaN;
  if (!Number.isFinite(price)||price<0||price>1000000) throw new Error('请填写 0 至 1000000 元之间的参考估值。');
  return price;
}

export function classifyPickup(item,model,rules=defaultPickupRules) {
  const label=[item.title,item.itemKey].filter(Boolean).join(' ').normalize('NFKC');
  const price=parsePrice(item.estimatedValue);
  if (important.test(label)) return {tier:'protected',price,source:'rules',reason:'设备、证件或通行用品需要保管点核验。'};
  if (rules.extraKeywords.some(keyword=>label.toLowerCase().includes(keyword.toLowerCase()))) {
    return {tier:'protected',price,source:'rules',reason:'符合校园增设的重要物品规则。'};
  }
  if (price!==null&&price>=rules.reviewValue) return {tier:'protected',price,source:'estimate',reason:'登记参考估值达到 '+rules.reviewValue+' 元。'};
  if (model?.important===true) return {tier:'protected',price,source:'model',reason:'模型识别到可能涉及通行、身份或个人财产，交值班员确认。'};
  if (price!==null||common.test(label)) return {tier:'ordinary',price,source:price===null?'rules':'estimate',reason:'目前未触发贵重或重要物品的核验条件。'};
  return {tier:'protected',price,source:'unconfirmed',reason:'物品类别或价值暂不明确，请送保管点核验。'};
}

export function pickupAssessment(item,model,{points=pickupPoints,policy=defaultPickupRules}={}) {
  const assessment=classifyPickup(item,model,policy);
  const coordinates=item.pin?projectCoordinates(item.pin.latitude,item.pin.longitude):null;
  const point=assessment.tier==='protected'
    ?(points.find(point=>point.id===item.pickupPointId&&point.status!=='paused')??
      (coordinates&&nearestPickupPoint({x:coordinates[0],z:coordinates[1]},points))??nearestPickupPoint(item.locationId,points))
    :null;
  return {...assessment,pickupPointId:point?.id??'',pickupPoint:point??null};
}

export const normalizeContact=value=>typeof value==='string'&&/^1[3-9]\d{9}$/.test(value.trim())?value.trim():'';

export const schoolVerification={
  mode:'campus-review',
  institution:'pending-integration',
  studentCardPhoto:'requires-school-authorization',
  requiredAssertion:['campusId','verifiedAt','issuer']
};
