import { CatmullRomCurve3, Vector3 } from 'three';
import { dorms, fanghuBridgeOffset, places } from './places.mjs';

const place = id => places.find(entry=>entry.id===id);
const north = place('north-road').z;
const bridgeZ = place('fanghu').z+fanghuBridgeOffset;
const gardenZ = place('teaching-garden').z;

const mainRoads = [
  ['西侧道路',[[-329,-338],[-329,292],[-312,328],[-304,335]]],
  ['西侧教学路',[[-167,-338],[-167,205],[-174,299],[-154,318]]],
  ['东侧道路',[[318,-338],[318,207],[300,290],[275,328]]],
  ['北区横路',[[-329,-192],[-162,-192],[-48,-192],[-19,-165],[19,-165],[54,-192],[319,-192]]],
  ['体育场北路',[[-329,-114],[-168,-114],[-151,-123],[-74,-123],[-58,-109]]],
  ['东区北路',[[54,-109],[143,-116],[319,-113]]],
  ['南区横路',[[-329,203],[318,203]]],
  ['南门内环路',[[-315,321],[280,321]]],
  ['中轴西路',[[-59,-162],[-58,203],[-50,222],[-50,321]]],
  ['中轴东路',[[59,-162],[58,204],[50,222],[50,321]]],
  ['东区南路',[[59,81],[319,81]]],
];

export const campusRoads = mainRoads.map(([name,points])=>({
  name,
  points:points.length<3 ? points : new CatmullRomCurve3(points.map(([x,z])=>new Vector3(x,0,z)))
    .getPoints(points.length*8).map(({x,z})=>[x,z]),
}));

export const northRoadPoints = [[-357,north],[323,north]];
export const eastGardenPoints = [[46,bridgeZ],[66,bridgeZ],[66,gardenZ],[253,gardenZ]];
export const bridgePoints = [[-59,bridgeZ,0],[-51,bridgeZ,0],[-46,bridgeZ,3.16],
  [46,bridgeZ,3.16],[52.6,bridgeZ,0]];

// Each approach also becomes visible pavement in the campus model. Endpoints at
// buildings follow the modeled ground entrances and are approximate.
export const campusApproaches = [
  ['gate','南大门入口',[[0,352],[0,321]]],
  ['mingzhi','明志楼入口',[[0,166],[0,203]]],
  ['fenghua','风华楼入口',[[0,-161],[0,-168]]],
  ['west-gate','西门入口',[[-351,north],[-329,north]]],
  ['farmland','田地入口',[[-278,-349],[-278,north]]],
  ['shops','商业街入口',[[-91,-355],[-91,north]]],
  ['clinic','校医院入口',[[-24,-357],[-24,north]]],
  ['siqi','思齐广场步道',[[0,-221],[0,-165]]],
  ['c1','第一食堂入口',[[-78,-237],[-78,-191]]],
  ['c2','第二食堂入口',[[78,-237],[78,-191]]],
  ['training','工程训练中心入口',[[-312,-158],[-343,-158]]],
  ['zhiguang','致广楼入口',[[-72,-91],[-58,-91]]],
  ['duxing','笃行楼入口',[[-72,-27],[-58,-27]]],
  ['gewu','格物楼入口',[[-72,43],[-58,43]]],
  ['auditorium','明志报告厅入口',[[-74,108],[-58,108]]],
  ['hongyi','弘毅楼入口',[[68,-74],[58,-74]]],
  ['jinggong','精工楼入口',[[235,-74],[331,-74]]],
  ['boxue','博学楼入口',[[70,32],[58,32]]],
  ['jiangxin','匠心楼南侧入口',[[202,57],[202,81]]],
  ['field','体育场东侧入口',[[-185,45],[-166,45]]],
  ['gym','体育馆入口',[[-193,266],[-170,266]]],
  ['chongde','崇德楼东侧入口',[[-73,252],[-49,252]]],
  ['basket-north','体育场北篮球场入口',[[-181,-66],[-166,-66]]],
  ['basket-south','体育场南篮球场入口',[[-181,138],[-166,138]]],
  ['tennis','网球场入口',[[-192,172],[-167,172]]],
  ['basket','东篮球场入口',[[308,-235],[318,-235]]],
  ['xingchui','星垂湖南岸',[[177,191],[177,203]]],
  ['zhishan','至善书院通道',[[-235,-317],[-329,-317]]],
  ['chongdeyuan','崇德书院通道',[[-235,-206],[-167,-206]]],
  ['qiuzhen','求真书院通道',[[215,-317],[318,-317]]],
  ['shangmei','尚美书院通道',[[215,-204],[318,-204]]],
  ...dorms.map(({id,shortName,x,z})=>{
    const approach = x===-274?-329:x===-196?-167:318;
    const sidewalk = z+13;
    const entrance = [x-11,z+9];
    return x===176
      ? [id,shortName[0]+'组团入口',[entrance,[x-11,sidewalk],[144,sidewalk],[144,-190]]]
      : [id,shortName[0]+'组团入口',[entrance,[x-11,sidewalk],[approach,sidewalk]]];
  }),
];

export const accessPoints = new Map(campusApproaches.map(([id,,points])=>[id,points[0]]));
accessPoints.set('fanghu',[0,bridgeZ,3.16]);
accessPoints.set('north-road',[121,north]);
accessPoints.set('teaching-garden',[158,gardenZ]);

export const walkingPaths = [
  ...campusRoads,
  {name:'北侧大路',points:northRoadPoints},
  {name:'方湖桥',points:bridgePoints},
  {name:'方湖桥东侧园路',points:eastGardenPoints},
  ...campusApproaches.map(([,name,points])=>({name,points})),
];
