export const categories = [
  { id: 'academic', name: '教学', color: '#a6533b' },
  { id: 'living', name: '生活', color: '#756443' },
  { id: 'sports', name: '运动', color: '#626d3c' },
  { id: 'landscape', name: '景观', color: '#266d65' },
];

// X increases to the right of the source maps. Z increases toward the south gate.
// Dimensions and storey heights are illustrative estimates from the drawings.
export const campusBoundary = [[-365,-347],[-345,-405],[44,-406],[303,-388],[331,-354],
  [337,214],[323,303],[290,346],[231,368],[-308,368],[-337,334],[-347,281],[-347,-317]];

export const fanghuBridgeOffset = 12;

const westGateCoordinate = {latitude:34.3490, longitude:117.3630, crs:'WGS84',
  basis:'根据西北角道路与宿舍相对位置判读航空影像', estimated:true};

const entries = [
  ['gate','南大门','landscape',0,345,16,1,'校区南端入口。由此沿中轴向北，经过入口广场可到达明志楼。'],
  ['west-gate','西门','landscape',-351,-338,11,1,'校园西北角入口，位于宿舍区西北边、北侧大路西端。外部地图位置根据航空影像估算。',westGateCoordinate],
  ['farmland','田地','landscape',-222,-370,0,1,'第一食堂后侧、商业街西边的农业用地。'],
  ['north-road','北侧大路','landscape',121,-338,0,0,'沿校园北侧宿舍组团后方东西向延伸，西端连接西门。'],
  ['mingzhi','明志楼','academic',0,133,37,1,'图书馆位于中轴线上，南侧面向入口广场，北侧紧邻方湖。'],
  ['fenghua','风华楼','academic',0,-128,26,1,'大学生活动中心位于中轴北段，方湖以北、思齐广场以南。'],
  ['fanghu','方湖','landscape',0,14,0,1,'位于风华楼与明志楼之间，南岸靠近图书馆，中部有横向连桥。'],
  ['xingchui','星垂湖','landscape',173,152,0,1,'东侧建筑群南边的曲岸水景，周围分布草地和环湖小径。'],
  ['field','体育场','sports',-241,43,0,1,'校区西侧的田径场，设有环形跑道、足球场和西侧看台。'],
  ['gym','体育馆','sports',-240,260,29,1,'位于西南角，北侧为田径场，东侧靠近崇德楼。'],
  ['chongde','崇德楼','academic',-107,252,21,1,'位于南门进校后的中轴西侧，介于体育馆与入口广场之间。'],
  ['c1','第一食堂','living',-79,-259,17,1,'位于北部生活区、思齐广场西侧，附近是西侧书院组团。'],
  ['c2','第二食堂','living',79,-259,17,1,'位于思齐广场东侧，靠近求真书院与尚美书院。'],
  ['zhishan','至善书院','living',-235,-286,22,0,'西侧宿舍区北段，靠近商业街和第一食堂。'],
  ['chongdeyuan','崇德书院','living',-235,-226,22,0,'西侧宿舍区南段，南边是工程训练中心。'],
  ['qiuzhen','求真书院','living',215,-285,22,0,'东侧宿舍区北段，位于第二食堂的东侧。'],
  ['shangmei','尚美书院','living',215,-225,22,0,'东侧宿舍区南段，东邻篮球场。'],
  ['clinic','校医院','living',-24,-369,9,0,'位于校园北侧，靠近商业街。'],
  ['shops','商业街','living',-91,-369,12,0,'位于第一食堂北侧，西边是田地，南边接北侧大路。'],
  ['siqi','思齐广场','landscape',0,-221,0,0,'位于两座食堂之间的中轴步行空间。'],
  ['training','工程训练中心','academic',-279,-160,14,0,'位于西侧道路旁，南面隔着球场是体育场。'],
  ['zhiguang','致广楼','academic',-104,-91,21,0,'位于西侧教学区北段，沿折转连廊接笃行楼。'],
  ['duxing','笃行楼','academic',-104,-27,16,0,'位于西侧教学区中段。与致广楼同为带凹口的三翼构造，两端通过小房与连廊衔接相邻楼栋。'],
  ['gewu','格物楼','academic',-104,43,23,0,'位于西侧教学区南段，北接笃行楼，南临明志报告厅。'],
  ['auditorium','明志报告厅','academic',-105,108,15,0,'位于明志楼西侧、格物楼以南。'],
  ['hongyi','弘毅楼','academic',101,-74,20,0,'位于东侧教学区北段，南邻花园步道，东侧经连廊接精工楼。'],
  ['jinggong','精工楼','academic',207,-74,21,0,'位于东侧教学区东北部，西侧通过架空连廊与弘毅楼相接。'],
  ['boxue','博学楼','academic',103,32,23,0,'位于东侧教学区南段，北邻花园步道，东侧经连廊接匠心楼。'],
  ['teaching-garden','东侧教学区花园','landscape',158,-21,0,0,'沿方湖桥的东西方向布置，西端通过方湖东岸引道接到桥头，中间从弘毅楼和博学楼之间穿过。'],
  ['jiangxin','匠心楼','academic',207,32,23,0,'位于东侧教学区东南部，西连博学楼，南邻星垂湖。'],
  ['basket','篮球场','sports',299,-235,0,0,'位于东侧书院组团东边。'],
  ['basket-north','体育场北篮球场','sports',-243,-65,0,0,'紧挨体育场北边，两排篮球场相对，外围为同一圈围栏。'],
  ['tennis','网球场','sports',-242,171,0,0,'位于体育场南侧篮球场的后方。'],
  ['basket-south','体育场南篮球场','sports',-242,138,0,0,'位于跑道南边，篮球场排成一列，后面是网球场。'],
];

const landmarks = entries.map(([id, name, category, x, z, height, primary, description, geo]) =>
  ({ id, name, category, x, z, height, primary: Boolean(primary), description, ...(geo&&{geo}) }));

export function geographicLabel({latitude,longitude,crs}) {
  return `约北纬 ${latitude.toFixed(4)}°、东经 ${longitude.toFixed(4)}°（${crs}）`;
}

export function aerialMapLink({latitude,longitude},name) {
  const url=new URL('https://www.bing.com/maps');
  url.search=new URLSearchParams({cp:`${latitude}~${longitude}`,lvl:'18',style:'a',
    sp:`point.${latitude}_${longitude}_${name}估算位置`});
  return url.href;
}

export const dormPairs = [
  ['zhishan','H',-274,-286],['zhishan','F',-196,-286],
  ['chongdeyuan','G',-274,-226],['chongdeyuan','E',-196,-226],
  ['qiuzhen','D',176,-285],['qiuzhen','B',254,-285],
  ['shangmei','C',176,-225],['shangmei','A',254,-225],
].map(([court,letter,x,z])=>({court,letter,x,z,innerX:x+(x < (x<0?-235:215)?23:-23)}));

export const dorms = dormPairs.flatMap(({court,letter,x,z}) => [1,2].map(number => ({
  id:'dorm-'+letter.toLowerCase()+number, name:letter+number+'宿舍楼', shortName:letter+number,
  category:'living', x, z:z+(number===1?18:-18), height:23, primary:false, court, number,
  description:'同字母两栋宿舍之间留有开敞间距，并由较长的两层连接楼相接。入口位置为示意。',
})));
export const places = [...landmarks, ...dorms];
