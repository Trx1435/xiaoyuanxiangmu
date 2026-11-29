import { accessPoints, walkingPaths } from './campus-roads.mjs';

const clamp = value=>Math.max(0,Math.min(1,value));
const distance = (a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1]);
const cross = (ax,az,bx,bz)=>ax*bz-az*bx;
const height = point=>point[2]??0;
const mix = (a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,height(a)+(height(b)-height(a))*t];

function project(point,a,b) {
  const dx=b[0]-a[0], dz=b[1]-a[1];
  return clamp(((point[0]-a[0])*dx+(point[1]-a[1])*dz)/(dx*dx+dz*dz));
}

function roadGraph() {
  const segments=walkingPaths.flatMap(({points,name})=>points.slice(1).flatMap((b,i)=>{
    const a=points[i];
    return distance(a,b)>.05 ? [{a,b,name,cuts:[0,1]}] : [];
  }));
  const nodes=[], edges=[];
  const nodeAt = point=>{
    const existing=nodes.find(node=>distance(node.point,point)<.13 && Math.abs(height(node.point)-height(point))<.18);
    if (existing) return existing;
    const node={point,edges:[]};
    nodes.push(node);
    return node;
  };
  function connect(a,b,name,road=false) {
    if (a===b) return;
    const edge={a,b,name,length:distance(a.point,b.point),road};
    a.edges.push(edge);
    b.edges.push(edge);
    edges.push(edge);
  }
  const junctions=[];
  for (const [i,first] of segments.entries()) {
    const {a,b}=first;
    const dx=b[0]-a[0], dz=b[1]-a[1];
    for (let j=i+1;j<segments.length;j++) {
      const second=segments[j], {a:c,b:d}=second;
      if (Math.max(a[0],b[0])+2.5<Math.min(c[0],d[0])||Math.max(c[0],d[0])+2.5<Math.min(a[0],b[0])
          ||Math.max(a[1],b[1])+2.5<Math.min(c[1],d[1])||Math.max(c[1],d[1])+2.5<Math.min(a[1],b[1])) continue;
      const ex=d[0]-c[0], ez=d[1]-c[1];
      const denominator=cross(dx,dz,ex,ez);
      function join(t,u,maxGap) {
        const left=mix(a,b,t), right=mix(c,d,u);
        if (distance(left,right)>maxGap || Math.abs(height(left)-height(right))>.30) return;
        first.cuts.push(t);
        second.cuts.push(u);
        if (distance(left,right)>.1) junctions.push([left,right,first.name]);
      }
      if (Math.abs(denominator)>1e-6) {
        const bx=c[0]-a[0], bz=c[1]-a[1];
        const t=cross(bx,bz,ex,ez)/denominator, u=cross(bx,bz,dx,dz)/denominator;
        if (t>=0&&t<=1&&u>=0&&u<=1) join(t,u,.01);
      }
      for (const end of [0,1]) {
        join(end,project(end===0?a:b,c,d),2.5);
        join(project(end===0?c:d,a,b),end,2.5);
      }
    }
  }
  for (const point of accessPoints.values()) {
    const closest=nearestSegment(point,segments);
    if (closest) closest.segment.cuts.push(closest.fraction);
  }
  for (const {a,b,name,cuts} of segments) {
    const steps=[...new Set(cuts)].sort((left,right)=>left-right);
    for (let i=1;i<steps.length;i++) {
      connect(nodeAt(mix(a,b,steps[i-1])),nodeAt(mix(a,b,steps[i])),name,true);
    }
  }
  for (const [a,b,name] of junctions) connect(nodeAt(a),nodeAt(b),name);
  return {nodes,edges};
}

function nearestSegment(point,segments) {
  let nearest;
  for (const segment of segments) {
    const fraction=project(point,segment.a,segment.b);
    const position=mix(segment.a,segment.b,fraction);
    const gap=Math.hypot(distance(point,position),height(point)-height(position));
    if (!nearest||gap<nearest.gap) nearest={segment,fraction,position,gap};
  }
  return nearest;
}

let graph;

export function walkingRoute(origin, destination) {
  graph ??= roadGraph();
  const temporary=new Map();
  function connect(a,b,name) {
    const edge={a,b,name,length:distance(a.point,b.point)};
    for (const node of [a,b]) {
      const added=temporary.get(node)??[];
      added.push(edge);
      temporary.set(node,added);
    }
  }
  function endpoint(place) {
    const named=typeof place==='string';
    const point=named?accessPoints.get(place):place&&[place.x,place.z];
    if (!point?.slice(0,2).every(Number.isFinite)) return null;
    const existing=graph.nodes.find(node=>distance(node.point,point)<.2&&Math.abs(height(node.point)-height(point))<.25);
    if (existing||named) return existing;
    const segments=graph.edges.filter(edge=>edge.road).map(edge=>({a:edge.a.point,b:edge.b.point,edge}));
    const match=nearestSegment(point,segments);
    if (!match||match.gap>30) return null;
    const sourceEdge=match.segment.edge;
    const node={point:match.position,edges:[],sourceEdge};
    connect(node,sourceEdge.a,sourceEdge.name);
    connect(node,sourceEdge.b,sourceEdge.name);
    return node;
  }
  const start=endpoint(origin), finish=endpoint(destination);
  if (!start||!finish) return null;
  if (start.sourceEdge&&start.sourceEdge===finish.sourceEdge) connect(start,finish,start.sourceEdge.name);
  const costs=new Map([[start,0]]), previous=new Map(), pending=new Set([start]);
  while (pending.size) {
    let node;
    for (const candidate of pending) if (!node||costs.get(candidate)<costs.get(node)) node=candidate;
    if (node===finish) break;
    pending.delete(node);
    for (const edge of [...node.edges,...(temporary.get(node)??[])]) {
      const next=edge.a===node?edge.b:edge.a;
      const cost=costs.get(node)+edge.length;
      if (cost>=(costs.get(next)??Infinity)) continue;
      costs.set(next,cost);
      previous.set(next,{node,name:edge.name});
      pending.add(next);
    }
  }
  if (!costs.has(finish)) return null;
  const points=[], names=[];
  for (let node=finish;node;) {
    points.push(node.point);
    const step=previous.get(node);
    if (step) names.push(step.name);
    node=step?.node;
  }
  points.reverse();
  names.reverse();
  const marks=[0];
  for (let i=1;i<points.length;i++) marks.push(marks[i-1]+distance(points[i-1],points[i]));
  return {points,names,marks,length:marks.at(-1)};
}

export function positionAlong(route, travelled) {
  const {points,marks}=route;
  const index=marks.findIndex((mark,i)=>i>0&&mark>=travelled);
  if (index<0) return points.at(-1);
  return mix(points[index-1],points[index],clamp((travelled-marks[index-1])/(marks[index]-marks[index-1]||1)));
}

export function nearestProgress(route,fix,previous=0) {
  const {points,marks}=route;
  let best=null, nearestScore=Infinity;
  for (let i=1;i<points.length;i++) {
    const t=project([fix.x,fix.z],points[i-1],points[i]);
    const gap=distance([fix.x,fix.z],mix(points[i-1],points[i],t));
    const travelled=marks[i-1]+(marks[i]-marks[i-1])*t;
    const bearing=Math.atan2(points[i][0]-points[i-1][0],-(points[i][1]-points[i-1][1]));
    const direction=Number.isFinite(fix.heading)&&fix.speed>.7?3*(1-Math.cos(bearing-fix.heading*Math.PI/180)):0;
    const score=gap+Math.abs(travelled-previous)*.035+direction;
    if (score<nearestScore) {best={travelled,gap}; nearestScore=score;}
  }
  return best;
}

export function routeDirection(route,progress) {
  const here=positionAlong(route,progress), ahead=positionAlong(route,Math.min(progress+13,route.length));
  if (distance(here,ahead)>1) return [ahead[0]-here[0],ahead[1]-here[1]];
  const before=positionAlong(route,Math.max(0,progress-9));
  return [here[0]-before[0],here[1]-before[1]];
}

export function walkingInstruction(route,progress) {
  const remaining=route.length-progress;
  if (remaining<3) return '已到达附近';
  const currentName=route.names[route.marks.findIndex(mark=>mark>progress)-1];
  for (let at=progress+7;at+5<route.length&&at<=progress+60;at+=5) {
    const [ax,az]=routeDirection(route,at-7);
    const [bx,bz]=routeDirection(route,at+5);
    const angle=Math.atan2(cross(ax,az,bx,bz),ax*bx+az*bz);
    if (Math.abs(angle)>.65) {
      const direction=angle>0?'右转':'左转';
      return `约 ${Math.max(5,Math.round((at-progress)/5)*5)} 米后${direction}`;
    }
  }
  return currentName ? '沿'+currentName+'前行' : '沿高亮路线前行';
}
