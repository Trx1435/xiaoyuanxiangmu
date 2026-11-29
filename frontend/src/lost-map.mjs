import { byLocation, canonicalLocationId, normalize, recordResults } from './campus-services.mjs';
import { estimateCoordinates, projectCoordinates } from './gps.mjs';

const colors = '黑白灰蓝红绿黄粉紫橙棕银米';
const colorPattern = new RegExp(`([${colors}])色`,'g');

export function lostMapQuery(input) {
  const text=normalize(input);
  const color=text.match(new RegExp(`^([${colors}])(?:色)?$`))?.[1]??[...text.matchAll(colorPattern)].at(-1)?.[1]??'';
  const query=color&&text===color ? '' : text.replace(colorPattern,'')
    .replace(/看一下|查看|筛选|查找|帮我|请|所有|打开|显示|有哪些|在哪里|在哪|(?:我)?(?:掉了|丢了|遗失了?)(?:一个|个)?|失物地图|拾获地图|失物招领|失物|拾获|物品|东西/g,'')
    .replace(/^的|的$/g,'');
  return {color,query};
}

export function lostRecords(rows,{color,query,kind,locationId='',date='',includeClosed=false}) {
  const base=rows.filter(row=>(row.kind==='lost'||row.kind==='found')&&(includeClosed||!row.closedAt)
    &&(kind==='all'||row.kind===kind)&&(!locationId||canonicalLocationId(row.locationId)===locationId)&&(!date||row.date===date));
  const matchColor=color?new RegExp(`${color}色|${color}(?:的)?(?:耳机|水杯|背包|书包|雨伞|手机|钥匙|钱包|充电宝|纸袋|外套|眼镜|笔袋|帽子|充电盒)`):null;
  const statedColor=new RegExp(`[${colors}]色`);
  const colored=matchColor?base.filter(row=>{
    const title=normalize(row.title);
    return matchColor.test(statedColor.test(title)?title:normalize(row.title+' '+row.details));
  }):base;
  return recordResults(colored,query,'lost-found');
}

export function lostGroups(rows,selected) {
  const groups=new Map();
  let unplaced=0;
  for (const row of rows) {
    const location=byLocation.get(canonicalLocationId(row.locationId));
    if (!location&&!row.pin) {unplaced++;continue;}
    const pointKey=row.pin&&projectCoordinates(row.pin.latitude,row.pin.longitude).map(value=>Math.round(value/20)).join('/');
    const id=location?.id??'pin:'+pointKey;
    const current=groups.get(id)??{id,name:location?.name??'校园地图标点',count:0,selected:id===selected,rows:[]};
    current.count++;
    current.rows.push(row);
    groups.set(id,current);
  }
  return {groups:[...groups.values()],unplaced};
}

export function lostDemoRows() {
  const date=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
  const entries=[
    ['lost','c2','白色无线耳机','二食堂出口附近',[76,-236]],
    ['found','c2','白色保温杯','餐厅一楼饮水处',[72,-233]],
    ['found','c2','白色充电宝','东侧出口外',[90,-235]],
    ['lost','c2','白色纸袋','餐桌旁'],
    ['found','dorm-g2','白色雨伞','G2 宿舍楼入口附近'],
    ['lost','dorm-g2','白色笔袋','宿舍门口'],
    ['found','jiangxin','白色耳机盒','匠心楼南侧入口附近'],
    ['found','mingzhi','白色钥匙扣','图书馆入口旁'],
    ['found','gewu','白色有线耳机','格物楼入口旁'],
    ['lost','field','黑色书包','体育场东侧入口',[-183,45]],
    ['found','dorm-g2','书包','G2 入口旁',[-285,-235]],
    ['lost','field','深蓝色书包','体育场东侧步道',[-177,54]],
    ['found','gym','蓝色水杯','体育馆门口'],
    ['found','c1','红色眼镜盒','第一食堂出口'],
    ['lost','mingzhi','黑色磨砂耳机盒','图书馆出来后经过二食堂'],
    ['found','c2','黑色亮面耳机盒','在二食堂出口拾获'],
    ['found','c2','黑色磨砂耳机盒','在二食堂出口拾获'],
    ['found','field','蓝色透明绘图尺','体育场东侧步道拾获'],
    ['lost','field','蓝色绘图尺','体育场附近遗失'],
  ];
  return entries.map(([kind,locationId,title,details,point],i)=>{
    const [latitude,longitude]=point?estimateCoordinates(...point):[];
    return {id:`d${String(i+1).padStart(7,'0')}-0000-4000-8000-000000000001`,
      kind,locationId,title,details:'演示 · '+details,date,canClose:false,
      ...(point&&{pin:{latitude,longitude,accuracy:null}})};
  });
}
