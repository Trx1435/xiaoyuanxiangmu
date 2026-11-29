import source from './route-reference.json' with {type:'json'};

const index=new Map(source.pois.map((p,i)=>[p.id,i]));
const native={gate:'gate',act:'fenghua',lib:'mingzhi',stadium:'field',t3:'zhiguang',c1:'c1',c2:'c2',shop:'shops'};
for (const {id} of source.pois) if (/^[A-H][12]$/.test(id)) native[id]='dorm-'+id.toLowerCase();
const external=new Map(Object.entries(native).map(([a,b])=>[b,a]));
const adjacency=new Map(Object.keys(source.nodes).map(id=>[id,[]]));
for (const [a,b,length,name] of source.edges) {
  adjacency.get(a).push({node:b,length,name});
  adjacency.get(b).push({node:a,length,name});
}

export function referenceDistance(from,to) {
  return source.matrix[index.get(external.get(from))]?.[index.get(external.get(to))];
}

export function referenceRoute(from,to) {
  const origin=source.pois[index.get(from)]?.node, target=source.pois[index.get(to)]?.node;
  if (!origin||!target) return null;
  const costs=new Map([[origin,0]]), previous=new Map(), queue=new Set([origin]);
  while (queue.size) {
    const at=[...queue].reduce((a,b)=>costs.get(a)<=costs.get(b)?a:b);
    if (at===target) break;
    queue.delete(at);
    for (const edge of adjacency.get(at)) {
      const next=costs.get(at)+edge.length;
      if (next>=(costs.get(edge.node)??Infinity)) continue;
      costs.set(edge.node,next);
      previous.set(edge.node,{...edge,from:at});
      queue.add(edge.node);
    }
  }
  const points=[source.nodes[target]], segments=[];
  for (let step=previous.get(target);step;step=previous.get(step.from)) {
    points.unshift(source.nodes[step.from]);
    if (step.length) segments.unshift(step);
  }
  return {distance:source.matrix[index.get(from)][index.get(to)],points,segments};
}

export function setupRouteReference(openRoute) {
  const $=id=>document.getElementById(id);
  const svg=$('reference-map'), from=$('reference-from'), to=$('reference-to');
  const ns='http://www.w3.org/2000/svg';
  const shape=(tag,attrs)=> {
    const node=document.createElementNS(ns,tag);
    for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,value);
    svg.append(node);
    return node;
  };
  const points=coords=>coords.map(([x,y])=>x+','+(source.H-y)).join(' ');
  svg.setAttribute('viewBox',`65 25 ${source.W-155} ${source.H-50}`);
  for (const p of source.pois) {
    from.add(new Option(p.short,p.id)); to.add(new Option(p.short,p.id));
  }
  from.value='G2'; to.value='t3';
  function render() {
    const route=referenceRoute(from.value,to.value);
    svg.replaceChildren();
    for (const road of source.roads) shape('polyline',{points:points(road.pts),class:'reference-road'});
    for (const {cx,cy,w,h} of source.buildings) shape('rect',{x:cx-w/2,y:source.H-cy-h/2,width:w,height:h,rx:8,class:'reference-building'});
    shape('polyline',{points:points(route.points),class:'reference-route'});
    for (const [i,[cx,y]] of [route.points[0],route.points.at(-1)].entries()) {
      shape('circle',{cx,cy:source.H-y,r:17,class:i?'reference-end':'reference-start'});
    }
    $('reference-summary').textContent=`材料里程 ${route.distance} 米 · 约 ${Math.ceil(route.distance/72)} 分钟 · 示意`;
    const steps=$('reference-steps');
    steps.replaceChildren();
    const merged=[];
    for (const segment of route.segments) {
      const [x,y]=source.nodes[segment.from], [endX,endY]=source.nodes[segment.node];
      const dir=Math.abs(endX-x)>Math.abs(endY-y)?endX>x?'东':'西':endY>y?'北':'南';
      const label=segment.name+'向'+dir, last=merged.at(-1);
      if (last?.label===label) last.length+=segment.length;
      else merged.push({label,length:segment.length});
    }
    for (const step of merged) {
      const li=document.createElement('li');
      li.textContent=step.label+' · '+Math.round(step.length)+' 米';
      steps.append(li);
    }
    $('reference-campus').disabled=!(native[from.value]&&native[to.value]);
  }
  from.addEventListener('change',render);
  to.addEventListener('change',render);
  $('reference-campus').addEventListener('click',()=>openRoute({from:native[from.value],to:native[to.value],plan:true}));
  $('reference-download').addEventListener('click',()=>{
    const labels=source.pois.map(p=>p.short);
    const csv=[['起点\\终点',...labels],...source.matrix.map((row,i)=>[labels[i],...row.map((distance,j)=>i===j?'':distance)])]
      .map(row=>row.join(',')).join('\r\n');
    const href=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));
    Object.assign(document.createElement('a'),{href,download:'科文学院最短距离矩阵.csv'}).click();
    setTimeout(()=>URL.revokeObjectURL(href),500);
  });
  return render;
}
