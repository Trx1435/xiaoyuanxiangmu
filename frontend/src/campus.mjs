import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { campusBoundary, dormPairs, dorms, fanghuBridgeOffset, places } from './places.mjs';
import { bridgePoints, campusApproaches, campusRoads, eastGardenPoints, northRoadPoints } from './campus-roads.mjs';

const mat = (color, roughness = .89) => new THREE.MeshStandardMaterial({ color, roughness });
const c = {
  base: mat('#6c775a'), trim: mat('#b0a184'), earth: mat('#8a9a65'), turf: mat('#a3b47b'),
  turfLight: mat('#b9c994'), meadow: mat('#9faf72'), garden: mat('#839c64'), hedge: mat('#597946'),
  asphalt: mat('#9b9d8e'), walk: mat('#ddd5bd'), stone: mat('#e8dec8'), curb: mat('#c4c4a8'),
  line: mat('#f7e9c5'), shade: mat('#8c9b70'),
  wall: mat('#f4e7d3'), wallDark: mat('#d9c7a8'), rust: mat('#ab654b'), pale: mat('#fff0d9'),
  roof: mat('#374d5c'), roofLight: mat('#546b77'), roofDark: mat('#263b48'), metal: mat('#65818a'),
  glass: mat('#42616a', .38), glassLight: mat('#6f9292', .42),
  water: mat('#4e9c9d', .26), waterDeep: mat('#377f8c', .30), waterRim: mat('#75a699'), ripples: mat('#8bb7ac', .54),
  track: mat('#bf6a54'), trackRim: mat('#a65644'), field: mat('#6c995f'), fieldLight: mat('#79a56e'),
  court: mat('#a96050'), courtInner: mat('#669080'), white: mat('#f3eed9'),
  bark: mat('#7b6d48'), trees: ['#4f794a','#618b52','#7d9e58','#9bab6d','#527d64','#699363'].map(k => mat(k)),
  mulch: mat('#bac09a'), wood: mat('#8b6d55'),
  soil: mat('#ad9270'), crops: mat('#72914f'), youngCrops: mat('#a2a469'),
};

const boxGeometry = new THREE.BoxGeometry();
const cone = new THREE.ConeGeometry(1, 1, 8);
const crown = new THREE.IcosahedronGeometry(1, 1);
const cylinder = new THREE.CylinderGeometry(.72, 1, 1, 8);
const planter = new THREE.CylinderGeometry(1, .64, 1, 12);
const transform = new THREE.Object3D();
const mapPoint = ([x, z]) => new THREE.Vector2(x, -z);
const shapeFor = (points) => new THREE.Shape(points.map(mapPoint));
const rect = (x, z, w, d) => [[x-w/2,z-d/2],[x+w/2,z-d/2],[x+w/2,z+d/2],[x-w/2,z+d/2]];

class Batch {
  data = new Map();

  add(geometry, material, casts = false) {
    const key = material.uuid + casts;
    if (!this.data.has(key)) this.data.set(key, { material, casts, geometries: [] });
    this.data.get(key).geometries.push(geometry);
  }

  primitive(source, x, y, z, w, h, d, material, casts = true, rotation = 0) {
    transform.position.set(x,y,z);
    transform.scale.set(w,h,d);
    transform.rotation.set(0,rotation,0);
    transform.updateMatrix();
    this.add(source.clone().applyMatrix4(transform.matrix),material,casts);
  }

  box(x,y,z,w,h,d,material,casts = true,rotation = 0) {
    this.primitive(boxGeometry,x,y,z,w,h,d,material,casts,rotation);
  }

  surface(points, y, material, holes = []) {
    const shape = shapeFor(points);
    for (const hole of holes) shape.holes.push(new THREE.Path(hole.map(mapPoint).reverse()));
    this.add(new THREE.ShapeGeometry(shape).rotateX(-Math.PI/2).translate(0,y,0),material);
  }

  band(points, width, y, material) {
    for (let i = 1; i < points.length; i++) {
      const [x1,z1] = points[i-1], [x2,z2] = points[i];
      const len = Math.hypot(x2-x1,z2-z1);
      if (len < .001) continue;
      const nx = (z2-z1)*width/(2*len), nz = (x1-x2)*width/(2*len);
      this.surface([[x1+nx,z1+nz],[x2+nx,z2+nz],[x2-nx,z2-nz],[x1-nx,z1-nz]],y,material);
    }
  }

  volume(points, y, height, material, bevel = 0, casts = true) {
    const geometry = new THREE.ExtrudeGeometry(shapeFor(points), {
      depth: height, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel,
      bevelSegments: 1, steps: 1,
    }).rotateX(-Math.PI/2).translate(0,y,0);
    this.add(geometry,material,casts);
  }

  finish(name) {
    const group = new THREE.Group();
    group.name = name;
    for (const { material, casts, geometries } of this.data.values()) {
      const flat = geometries.map(geometry => {
        const item = geometry.index ? geometry.toNonIndexed() : geometry;
        item.deleteAttribute('uv');
        return item;
      });
      const combined = mergeGeometries(flat);
      const geometry = mergeVertices(combined, .0001);
      combined.dispose();
      const mesh = new THREE.Mesh(geometry,material);
      mesh.castShadow = casts;
      mesh.receiveShadow = true;
      group.add(mesh);
      for (const item of new Set([...flat,...geometries])) item.dispose();
    }
    return group;
  }
}

function roundedRect(x,z,w,d,r,steps = 12) {
  const corners = [[w/2-r,d/2-r],[-w/2+r,d/2-r],[-w/2+r,-d/2+r],[w/2-r,-d/2+r]];
  return corners.flatMap(([dx,dz],corner) => Array.from({length:steps+1},(_,i) => {
    const a = (corner+i/steps)*Math.PI/2;
    return [x+dx+Math.cos(a)*r,z+dz+Math.sin(a)*r];
  }));
}

function curve(points, count = 28, closed = false) {
  const line = new THREE.CatmullRomCurve3(points.map(([x,z]) => new THREE.Vector3(x,0,z)),closed);
  return line.getPoints(count).map(({x,z}) => [x,z]);
}

function ring(b,x,z,r,w,y,material) {
  const circle = (radius) => Array.from({length:40},(_,i) => {
    const a = i*Math.PI/20;
    return [x+Math.cos(a)*radius,z+Math.sin(a)*radius];
  });
  b.surface(circle(r),y,material,[circle(r-w)]);
}

function randomFrom(seed) {
  return () => {
    seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
    return seed/4294967296;
  };
}

function tree(b,x,z,size,random) {
  const palette = c.trees[Math.floor(random()*c.trees.length)];
  const tall = random() > .78;
  const trunk = size*(tall ? 1.15 : .66);
  b.primitive(cylinder,x,trunk/2,z,size*.13,trunk,size*.13,c.bark);
  b.primitive(crown,x,trunk+size*.39,z,size*(tall ? .62 : 1),size*(tall ? 1.45 : .88),size*.84,palette,true,random()*6);
  if (!tall) b.primitive(crown,x+size*.44,trunk+size*.26,z-size*.14,size*.57,size*.54,size*.60,palette,true);
}

function treeRow(b,a,end,n,random,size = 4) {
  for (let i = 0; i < n; i++) {
    const t = i/(n-1);
    tree(b,a[0]+(end[0]-a[0])*t,a[1]+(end[1]-a[1])*t,size*(.81+random()*.37),random);
  }
}

function grove(b,x,z,w,d,count,random) {
  for (let i = 0; i < count; i++) {
    tree(b,x+(random()-.5)*w,z+(random()-.5)*d,3+random()*4.15,random);
  }
}

function hip(b,x,z,w,d,y,rise) {
  const a = [x-w/2,y,z-d/2], q = [x+w/2,y,z-d/2];
  const s = [x+w/2,y,z+d/2], t = [x-w/2,y,z+d/2];
  const inset = Math.min(w*.28,d*.38);
  const l = [x-w/2+inset,y+rise,z], r = [x+w/2-inset,y+rise,z];
  const face = (vertices,material) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices.flat(),3));
    geometry.computeVertexNormals();
    geometry.setAttribute('uv',new THREE.Float32BufferAttribute(new Float32Array(vertices.length*2),2));
    b.add(geometry,material,true);
  };
  face([a,l,r,a,r,q],c.roofLight);
  face([s,r,l,s,l,t],c.roof);
  face([q,r,s],c.roofDark);
  face([t,l,a],c.roofDark);
}

function block(b,x,z,w,d,h,options = {}) {
  const { stories = Math.max(2,Math.round(h/4.4)), roof = 'parapet', accents = false,
    density = 4.65, wall = c.wall, vertical = false } = options;
  const eave = h+.7;
  b.box(x,.4,z,w+4,.8,d+4,c.curb,false);
  b.box(x,h/2+.63,z,w,h,d,wall);
  b.box(x,1.23,z,w+.24,1.2,d+.24,c.wallDark);
  b.box(x,eave,z,w+1.55,.85,d+1.55,c.roofDark);
  if (roof === 'hip') {
    hip(b,x,z,w+2.3,d+2.3,eave+.34,h*.18);
  } else {
    b.box(x,eave+.48,z,w-.5,.38,d-.5,c.roofLight);
    for (const side of [-1,1]) {
      b.box(x,eave+.89,z+side*(d/2-.23),w+.15,.82,.8,c.roof);
      b.box(x+side*(w/2-.30),eave+.89,z,.8,.82,d,c.roof);
    }
    b.box(x+w*.22,eave+1.03,z-d*.10,w*.17,.9,d*.20,c.metal);
    b.box(x-w*.26,eave+.88,z+d*.16,w*.105,.62,d*.19,c.roofDark);
  }
  for (const side of [-1,1]) {
    for (const direction of ['long','short']) {
      const isLong = direction === 'long';
      const span = isLong ? w : d;
      const count = Math.max(2,Math.round(span/density)-1);
      const gap = span/(count+1);
      const face = isLong ? z+side*(d/2+.09) : x+side*(w/2+.09);
      const opening = (along,y,ww,hh,material) => {
        if (isLong) b.box(x+along,y,face,ww,hh,.27,material,false);
        else b.box(face,y,z+along,.27,hh,ww,material,false);
      };
      for (let i = 0; i < count; i++) {
        const along = (i-(count-1)/2)*gap;
        for (let floor=0; floor<stories; floor++) {
          const rowHeight = (h-1.65)/stories;
          const center = 1.54+(floor+.5)*rowHeight;
          const tint = (i*3+floor*5)%11 < 2 ? c.glassLight : c.glass;
          opening(along,center,gap*(vertical ? .42 : .62),rowHeight*(vertical ? .82 : .54),tint);
          if (accents && isLong && floor === 0) opening(along,center-.34, gap*.11,1.1,c.pale);
        }
        if (vertical && i%3===0) opening(along-gap*.49,h*.51,.40,h*.86,c.pale);
      }
      if (accents && isLong) for (const floor of [1,stories-1]) {
        const y = 1.5+floor*(h-1.65)/stories;
        b.box(x,y,face,span-.8,.30,.45,c.wallDark,false);
      }
    }
  }
}

function steps(b,x,z,w,levels) {
  for (let i=0; i<levels; i++) b.box(x,.27+i*.40,z-i*1.12,w-i*.8,.45,5.7,c.stone);
}

function pool(b,points,color = c.water) {
  b.surface(points,.18,c.waterRim);
  const center = points.reduce(([sx,sz],[x,z])=>[sx+x/points.length,sz+z/points.length],[0,0]);
  const inner = points.map(([x,z])=>[center[0]+(x-center[0])*.945,center[1]+(z-center[1])*.90]);
  b.surface(inner,.22,color);
}

function court(b,x,z,w,d) {
  b.surface(rect(x,z,w+2,d+2),.15,c.court);
  b.surface(rect(x,z,w-4,d-4),.17,c.courtInner);
  const mark = rect(x,z,w-5,d-5);
  b.band([...mark,mark[0]],.30,.23,c.white);
  b.band([[x-w/2+2.5,z],[x+w/2-2.5,z]],.30,.23,c.white);
  ring(b,x,z,2.1,.22,.24,c.white);
  for (const side of [-1,1]) {
    b.band([[x-2.3,z+side*(d/2-2.5)],[x-2.3,z+side*(d/2-7)],[x+2.3,z+side*(d/2-7)],[x+2.3,z+side*(d/2-2.5)]],.24,.23,c.white);
    b.box(x,1.15,z+side*(d/2-1.2),.20,2.25,.19,c.metal);
    b.box(x,2.44,z+side*(d/2-1.25),1.2,.62,.22,c.white);
  }
}

function tennisCourt(b,x,z) {
  b.surface(rect(x,z,22,34),.15,c.court);
  b.surface(rect(x,z,18,30),.17,c.glassLight);
  const boundary = rect(x,z,15,27);
  b.band([...boundary,boundary[0]],.28,.21,c.white);
  for (const dx of [-5.6,5.6]) b.band([[x+dx,z-13.5],[x+dx,z+13.5]],.26,.21,c.white);
  for (const dz of [-8,8]) b.band([[x-5.6,z+dz],[x+5.6,z+dz]],.24,.22,c.white);
  b.band([[x,z-8],[x,z+8]],.24,.22,c.white);
  b.box(x,.57,z,16,.97,.13,c.roofLight,false);
  b.box(x,1.08,z,16,.10,.17,c.white,false);
}

function basketballRow(b,x,z) {
  for (const dx of [-39,-13,13,39]) court(b,x+dx,z,18,24);
}

function courtEnclosure(b,x,z,w,d) {
  const height=2.8;
  for (const sign of [-1,1]) {
    for (const y of [.34,1.51,height]) {
      b.box(x,y,z+sign*d/2,w,.14,.14,c.roofLight,false);
      b.box(x+sign*w/2,y,z-d*.275,.14,.14,d*.45,c.roofLight,false);
      b.box(x+sign*w/2,y,z+d*.275,.14,.14,d*.45,c.roofLight,false);
    }
    for (let i=0;i<=18;i++) {
      b.box(x+w*(i/18-.5),height/2,z+sign*d/2,.18,height,.18,i%3===0?c.roofDark:c.metal,false);
    }
    for (const end of [-1,1]) for (let i=0;i<=5;i++) {
      b.box(x+sign*w/2,height/2,z+end*d*(.05+i*.09),.18,height,.18,i%5===0?c.roofDark:c.metal,false);
    }
  }
}

function stadium(b,x,z) {
  const w = 116, d = 154, r = 49;
  b.volume(roundedRect(x,z,w+5,d+5,r+3),.05,.65,c.trackRim);
  b.surface(roundedRect(x,z,w,d,r),.74,c.track);
  b.surface(roundedRect(x,z,w-26,d-27,r-12),.76,c.field);
  for (let lane=1; lane<=7; lane++) {
    const k=lane*1.63;
    b.surface(roundedRect(x,z,w-k*2,d-k*2,r-k),.79,c.white,
      [roundedRect(x,z,w-k*2-.46,d-k*2-.46,r-k-.23)]);
  }
  for (let stripe=0;stripe<10;stripe+=2) {
    b.surface(rect(x,z-51+stripe*11.1,65,10.95),.805,c.fieldLight);
  }
  const pitch = rect(x,z,65,111);
  b.band([...pitch,pitch[0]],.58,.82,c.white);
  b.band([[x-32.5,z],[x+32.5,z]],.57,.82,c.white);
  ring(b,x,z,8.5,.56,.83,c.white);
  for (const sign of [-1,1]) {
    for (const [half,depth] of [[17.5,14],[8,5]]) {
      b.band([[x-half,z+sign*55.5],[x-half,z+sign*(55.5-depth)],[x+half,z+sign*(55.5-depth)],[x+half,z+sign*55.5]],.46,.83,c.white);
    }
    for (const off of [-3.4,3.4]) b.box(x+off,1.7,z+sign*55.9,.28,2,.30,c.white);
    b.box(x,2.7,z+sign*55.9,7,.27,.27,c.white);
  }
  for (let i=0;i<6;i++) b.box(x-61-i*2,1.1+i*.61,z,2.06,.8+i*1.08,96,c.stone);
  b.box(x-67,8.4,z,16,.86,101,c.roof);
  for (const dz of [-47,-17,17,47]) b.box(x-74,4.5,z+dz,.7,8.4,.7,c.wallDark);
}

function mainHall(b,x,z) {
  block(b,x,z-8,73,49,29,{roof:'hip', stories:5, density:4,vertical:true});
  for(const sign of [-1,1]) {
    block(b,x+sign*43,z+13,28,39,20,{roof:'hip',stories:4,vertical:true,density:4.3});
    b.box(x+sign*24,10,z+17,5,19,18,c.wallDark);
  }
  b.box(x,17,z+17.5,19,17,1.6,c.pale);
  b.box(x,18,z+18.3,13,14,.8,c.glass);
  b.box(x,8,z+24,27,1.4,10,c.wallDark);
  for (const offset of [-11,-5.5,5.5,11]) b.box(x+offset,4.3,z+27,1.15,7.5,1.35,c.pale);
  steps(b,x,z+34,47,6);
  b.surface(rect(x,z+40,47,7),.13,c.rust);
}

function octagonalHall(b,x,z) {
  const outline = [[-45,-15],[-34,-26],[34,-26],[45,-15],[45,15],[34,26],[-34,26],[-45,15]];
  const translated = (scale) => outline.map(([dx,dz])=>[x+dx*scale,z+dz*scale]);
  b.volume(translated(1.075),.09,1,c.stone);
  b.volume(translated(1),1,17,c.wall,0);
  b.volume(translated(1.022),18,1.35,c.roofDark);
  b.volume(translated(.95),19.35,1.8,c.roof);
  b.surface(translated(.78),21.19,c.roofLight);
  b.box(x,20.5,z+1,36,3,20,c.wallDark);
  b.box(x,22.5,z+1,39,1.3,22,c.roof);
  for (let side = 0; side < outline.length; side++) {
    const [ax,az]=outline[side], [bx,bz]=outline[(side+1)%outline.length];
    const length = Math.hypot(bx-ax,bz-az);
    const count = Math.ceil(length/4.8);
    const angle = -Math.atan2(bz-az,bx-ax);
    for (let i=0;i<count;i++) {
      const t = (i+.5)/count;
      const xx = x+ax+(bx-ax)*t+(bz-az)*.21/length;
      const zz = z+az+(bz-az)*t-(bx-ax)*.21/length;
      for (const y of [4.4,9.4,14.15]) b.box(xx,y,zz,length/count*.49,3.35,.37,c.glass,false,angle);
    }
  }
  b.box(x,5.3,z+25.9,25,9.8,1.3,c.wallDark);
  for (const dx of [-8,0,8]) b.box(x+dx,3.65,z+26.7,5,6,.52,c.glass);
  steps(b,x,z+32,34,4);
}

function gate(b,x,z) {
  b.surface(rect(x,z,70,29),.13,c.stone);
  for (const sign of [-1,1]) {
    b.box(x+sign*22,8.2,z,8,15.8,9,c.wall);
    hip(b,x+sign*22,z,9.8,10.8,16.1,2.45);
    b.box(x+sign*22,8,z+4.55,3.7,7.4,.25,c.roofDark);
    b.box(x+sign*46,4.25,z+7,8.5,8,8,c.wall);
    hip(b,x+sign*46,z+7,9.7,9.6,8.45,2.0);
    b.box(x+sign*34,3.3,z+3,18,1.12,2.0,c.wallDark,true,sign*-.33);
    for (let i=0;i<5;i++) b.box(x+sign*(27+i*3.1),1.74,z+.8+i*.97,.86,3.52,.88,c.wall);
  }
  b.box(x,10.5,z,47,3.1,5.7,c.wallDark);
  b.box(x,12.26,z,47.8,.53,6.5,c.roof);
  for (const dx of [-11,0,11]) b.box(x+dx,4.8,z,.95,8.8,3.1,c.pale);
}

function westGate(b,x,z) {
  b.surface(rect(x+5,z,31,35),.08,c.stone);
  for (const side of [-1,1]) {
    b.box(x,4.05,z+side*12.8,9.8,7.8,7.8,c.wall);
    b.box(x,7.99,z+side*12.8,10.8,.52,8.7,c.roofDark);
    hip(b,x,z+side*12.8,11.15,9.1,8.2,1.65);
    b.box(x-5.02,3.05,z+side*12.8,.27,2.38,3.25,c.glass);
    b.box(x+2.6,2.0,z+side*17.4,12.1,3.7,1.05,c.wallDark);
  }
  b.box(x,8.9,z,6.7,1.2,22.8,c.roof);
  b.box(x-3.34,8.65,z,.36,.56,10.2,c.wall);
  b.box(x,1.75,z,.8,3.5,.9,c.wallDark);
}

function farmland(b,x,z) {
  b.surface(rect(x,z,151,50),.11,c.walk);
  b.surface(rect(x,z,147,46),.13,c.soil);
  for (const side of [-1,1]) {
    for (let row=0;row<10;row++) {
      b.box(x+side*36.75,.26,z+(row-4.5)*3.9,65,.22,2.75,
        (row+side)%3===0?c.youngCrops:c.crops,false);
    }
  }
  b.band([[x,z-23],[x,z+23]],4.2,.16,c.walk);
  b.surface(rect(x-56,z-20,16,3.8),.17,c.soil);
}

function northRoad(b,z) {
  b.band(northRoadPoints,24,.078,c.walk);
  b.band(northRoadPoints,18,.092,c.asphalt);
  for (let x=-326;x<310;x+=12) b.surface(rect(x,z,5,.36),.116,c.line);
  for (const side of [-1,1]) b.band([[-337,z+side*7.7],[320,z+side*7.7]],.28,.117,c.line);
}

function connector(b, x, z, toX, toZ, width, y=5.4) {
  const span = Math.hypot(toX-x,toZ-z);
  const angle = -Math.atan2(toZ-z,toX-x);
  const midX = (x+toX)/2, midZ = (z+toZ)/2;
  b.box(midX,y,midZ,span,3.5,width,c.wallDark,true,angle);
  b.box(midX,y+1.86,midZ,span+.5,.42,width+.46,c.roof,true,angle);
  for (const sign of [-1,1]) {
    const nx = (toZ-z)/span*width*.5*sign, nz = (x-toX)/span*width*.5*sign;
    b.box(midX+nx,y+.16,midZ+nz,span*.86,1.66,.28,c.glass,true,angle);
  }
}

function pavilionLink(b,from,center,to,width,depth,height) {
  block(b,center[0],center[1],width,depth,height,{stories:height>7?2:1,roof:'hip',density:4.7});
  for (const endpoint of [from,to]) {
    const dx=endpoint[0]-center[0], dz=endpoint[1]-center[1];
    const edge=Math.min(width*.47/Math.abs(dx),depth*.47/Math.abs(dz));
    connector(b,...endpoint,center[0]+dx*edge,center[1]+dz*edge,5.1);
  }
}

function westTeaching(b,x,z,id) {
  const h = id==='duxing'?15.6:id==='gewu'?22.5:20.8;
  const stories = id==='duxing'?3:4;
  const options = {stories, accents:true, roof:'parapet', vertical:true};
  if (id==='zhiguang') {
    block(b,x-7,z-17,58,15,h,options);
    block(b,x-7,z+13,58,15,h-1.8,options);
    block(b,x+21,z-2,16,31,h-2.5,options);
    pavilionLink(b,[x-22,z+18],[x-25,z+31],[x-20,z+45],10,10,6.2);
  } else if (id==='duxing') {
    block(b,x-20,z-4,17,35,h,options);
    block(b,x-2,z-18,50,15,h-.6,options);
    block(b,x-2,z+13,50,15,h-1.1,options);
    pavilionLink(b,[x+20,z+17],[x+22,z+29],[x+16,z+46],14,12,8.8);
  } else {
    block(b,x-4,z-20,57,17,h,options);
    block(b,x-7,z+18,60,18,h,options);
    block(b,x+21,z-3,17,39,h-1.9,options);
    b.box(x-12,3.5,z+29,15,1,5.5,c.roofLight);
  }
}

function teachingGarden(b,x,z) {
  const [, [bankTurn,bridgeZ]]=eastGardenPoints, walkWidth=7;
  b.surface(roundedRect(x,z,183,23,3.6),.14,c.walk);
  b.band(eastGardenPoints,walkWidth,.18,c.stone);
  for (const turnZ of [bridgeZ,z]) b.surface(rect(bankTurn,turnZ,walkWidth,walkWidth),.18,c.stone);
  for (const side of [-1,1]) {
    const bedZ=z+side*8.25;
    for (const offset of [-77,-58,-20,0,20,40,59,78]) {
      const bedX=x+offset;
      b.surface(roundedRect(bedX,bedZ,14.5,5.1,1.9),.19,c.garden);
      for (const dx of [-4.4,0,4.4]) {
        b.primitive(crown,bedX+dx,.91,bedZ,2.3,1.04,2.1,c.hedge);
      }
    }
    b.primitive(planter,x-26,.9,bedZ,2.5,1.38,2.5,c.rust);
    b.primitive(crown,x-26,1.64,bedZ,2.25,.85,2.25,c.hedge);
    b.primitive(crown,x-26,1.97,bedZ,.85,.59,.85,c.pale);
  }
}

function eastTeaching(b,x,z,id) {
  const west = id==='hongyi'||id==='boxue';
  const north = id==='hongyi'||id==='jinggong';
  const towardCenter = west?1:-1;
  const h = north?20.4:22.5;
  const options = {stories:4, accents:true, roof:'parapet', vertical:true};
  for (const dz of [-17,17]) block(b,x+towardCenter*5,z+dz,59,16,h,options);
  block(b,x-towardCenter*24,z,16,36,h-2.2,options);
  if (id==='hongyi') {
    for (const dz of [-17,17]) connector(b,x+31,z+dz,178,z+dz,5.1,6.2);
  }
  if (id==='boxue') connector(b,x+31,z-17,178,z-17,5.1,6.2);
  if (id==='jinggong') connector(b,x+24,z+22,x+24,11,5.1,6.2);
}

function dormWing(b,{x,z}) {
  block(b,x,z,63,15,22.5,{stories:6,density:4.75,roof:'parapet'});
  block(b,x+21,z+3.7,13,14,21,{stories:6,density:4.25,roof:'parapet'});
  b.box(x-11,3,z+7.75,5.7,5.8,.54,c.wallDark);
  b.box(x-11,1.8,z+8.08,3.65,3.6,.28,c.glass);
  b.surface(rect(x-11,z+9.8,8.5,5.6),.15,c.stone);
}

function dormCommons(b,x,z) {
  b.surface(rect(x,z,16,39),.14,c.walk);
  block(b,x,z,12.5,32,7.9,{stories:2,roof:'parapet',density:4.15});
  b.box(x,.65,z,13.15,1.2,32.4,c.wallDark);
}

function renderPlace(b,p) {
  const { x,z,id } = p;
  if (p.court) return dormWing(b,p);
  switch (id) {
    case 'gate': return gate(b,x,z);
    case 'west-gate': return westGate(b,x,z);
    case 'farmland': return farmland(b,x,z);
    case 'north-road': return northRoad(b,z);
    case 'mingzhi': return mainHall(b,x,z);
    case 'fenghua': return octagonalHall(b,x,z);
    case 'fanghu': {
      b.surface(rect(x,z,85,117),.11,c.stone);
      b.surface(rect(x,z,74,107),.15,c.waterRim);
      b.surface(rect(x,z,67,99),.2,c.waterDeep);
      for (const side of [-1,1]) {
        b.band([[x+side*25,z-45],[x+side*25,z+44]],.35,.22,c.ripples);
        b.surface(rect(x,z+side*52,67,3),.24,c.walk);
      }
      const bridgeZ=z+fanghuBridgeOffset;
      b.box(x,1.72,bridgeZ,92,2.8,10,c.stone);
      b.box(x,2.56,bridgeZ,92,1.2,7.4,c.wood);
      for (const dz of [-4.8,4.8]) {
        b.box(x,3.72,bridgeZ+dz,91,.45,.47,c.roof);
        for (let dx=-43;dx<45;dx+=5.5) b.box(x+dx,3.25,bridgeZ+dz,.42,.98,.40,c.roof);
      }
      for (let i=0;i<7;i++) {
        const height=3.16-i*.43;
        b.box(x+46.44+i*.88,height/2,bridgeZ,.88,height,6.6,c.stone);
      }
      return;
    }
    case 'xingchui':
      pool(b,curve([[102,150],[114,130],[146,122],[178,124],[219,117],[241,129],[252,151],[274,167],[249,180],[208,167],[172,182],[139,173]],44,true));
      return;
    case 'teaching-garden': return teachingGarden(b,x,z);
    case 'field': return stadium(b,x,z);
    case 'gym':
      block(b,x,z-13,92,74,19,{roof:'hip',stories:3,vertical:true,density:6});
      block(b,x-3,z+38,77,48,16,{roof:'hip',stories:3,vertical:true,density:5});
      block(b,x+43,z+7,22,41,11,{roof:'parapet',stories:2});
      for (const dx of [-29,-17,-5,7,19,31]) b.box(x+dx,7,z+62.3,1.1,11.4,1.2,c.pale);
      return;
    case 'chongde':
      block(b,x,z-20,62,25,18,{stories:4});
      block(b,x-5,z+22,53,23,14,{roof:'hip',stories:3});
      block(b,x+30,z+2,15,62,18,{roof:'hip',stories:4});
      b.surface(rect(x,z+2,45,15),.15,c.stone);
      return;
    case 'c1': case 'c2':
      block(b,x,z,85,35,14.5,{stories:3,roof:'hip',density:6});
      block(b,x+(id==='c1' ? 25 : -25),z-6,29,31,16.2,{stories:3,density:5,vertical:true});
      b.surface(rect(x,z+23,70,9),.14,c.stone);
      return;
    case 'zhishan': case 'chongdeyuan': case 'qiuzhen': case 'shangmei':
      for (const wing of dorms.filter(wing=>wing.court===id)) {
        b.surface(rect(wing.x,wing.z+10.2,64,3.85),.13,c.walk);
      }
      for (const pair of dormPairs.filter(pair=>pair.court===id)) {
        dormCommons(b,pair.innerX,pair.z);
      }
      return b.surface(rect(x,z,6,53),.13,c.walk);
    case 'clinic': return block(b,x,z,33,16,8.5,{stories:2,density:5});
    case 'shops':
      block(b,x,z,65,18,10.5,{stories:2,roof:'hip',density:5});
      for (let dx=-28;dx<=28;dx+=8) b.box(x+dx,3.9,z+10,6.8,.55,2.4,c.rust);
      return;
    case 'siqi':
      b.surface(rect(x,z-15,38,139),.15,c.stone);
      for (const sign of [-1,1]) {
        b.surface(rect(x+sign*13,z-15,4,117),.16,c.garden);
        for (let dz=-66;dz<42;dz+=12) b.box(x+sign*13,.59,z+dz,3.1,.91,8,c.hedge);
      }
      for (const dz of [-55,-36,-17,2,21]) b.surface(rect(x,z+dz,12,12),.17,c.walk);
      return;
    case 'training': return block(b,x,z,66,35,12.8,{stories:3,density:5.5,vertical:true});
    case 'zhiguang': case 'duxing': case 'gewu':
      return westTeaching(b,x,z,id);
    case 'hongyi': case 'jinggong': case 'boxue': case 'jiangxin':
      return eastTeaching(b,x,z,id);
    case 'auditorium':
      block(b,x,z,59,28,13.8,{roof:'hip',stories:2,density:6.5,vertical:true});
      block(b,x+25,z+1,18,16,9,{stories:2});
      b.surface(rect(x,z+18,51,7),.13,c.stone);
      return;
    case 'basket':
      for (const dz of [-31,0,31]) court(b,x,z+dz,16,27);
      return;
    case 'basket-north':
      for (const dz of [-14,14]) basketballRow(b,x,z+dz);
      courtEnclosure(b,x,z,106,55);
      return;
    case 'tennis':
      for (const dx of [-13,13]) tennisCourt(b,x+dx,z);
      return;
    case 'basket-south': return basketballRow(b,x,z);
  }
}

function makeGround(b) {
  const boundary = campusBoundary;
  b.volume(boundary,-13.3,3.3,c.base,1.15,false);
  b.volume(boundary,-10,1.8,c.trim,1.15,false);
  b.volume(boundary,-8.2,6.95,c.earth,1.2,false);
  b.surface(boundary,.016,c.turf);
  for (const [x,z,w,d] of [[-237,-246,163,139],[217,-252,176,149],[-233,38,155,336],[164,-24,175,191],[-105,-55,80,196],[148,256,201,95]]) {
    b.surface(roundedRect(x,z,w,d,8),.034,c.turfLight);
  }
  b.surface(roundedRect(175,257,167,74,14),.042,c.meadow);
  for (const {points} of campusRoads) {
    b.band(points,12.8,.06,c.walk);
    b.band(points,9.0,.07,c.asphalt);
  }
  for (const [id,,points] of campusApproaches) {
    if (id==='north-road'||id==='west-gate') continue;
    b.band(points,3.5,.101,c.walk);
  }
  const [[bankX,bridgeZ],[westRampX]]=bridgePoints;
  b.band([[bankX,bridgeZ],[westRampX,bridgeZ]],6.6,.12,c.stone);
  for (let i=0;i<6;i++) {
    const height=(i+1)*.52;
    b.box(westRampX+(i+.5)*.84,height/2,bridgeZ,.84,height,6.6,c.stone);
  }
  for (const z of [-324,-184,-104,198,315]) for (const x of [-329,-167,58,318]) {
    if ((x===58 && z<0) || (x===318 && z===315)) continue;
    for (let i=-3;i<=3;i++) b.surface(rect(x+i*1.06,z,.55,3.9),.097,c.line);
  }
  for (const z of [-207,188,306]) b.band([[-323,z],[-178,z]],2.1,.103,c.walk);
  b.band([[-91,-359],[-91,-349]],4,.105,c.walk);
  b.surface(roundedRect(0,265,76,103,7),.11,c.stone);
  for (const side of [-1,1]) {
    b.surface(rect(side*24,260,6.5,84),.135,c.garden);
    b.surface(rect(side*32,260,3.2,84),.136,c.hedge);
  }
  b.surface(rect(0,259,25,77),.137,c.turfLight);
  b.surface(rect(-3,366,24,20),.11,c.asphalt);
  for (const x of [-7,7]) b.band([[x,356],[x,367]],.40,.14,c.line);
  b.surface(rect(0,173,63,49),.10,c.stone);
  b.surface(rect(0,331,71,22),.11,c.stone);
  for (const [x,z,w,d] of [[-112,179,72,34],[-102,342,84,41],[99,344,104,36],[254,314,55,39],[204,-111,67,19]]) {
    const rng = randomFrom(Math.round(x*z));
    const contour = Array.from({length:12},(_,i) => {
      const a=i*Math.PI/6, k=.78+rng()*.27;
      return [x+Math.cos(a)*w/2*k,z+Math.sin(a)*d/2*k];
    });
    pool(b,curve(contour,37,true));
  }
  for (const coords of [
    [[61,188],[103,189],[140,183],[180,189],[227,183],[274,190],[300,183]],
    [[73,142],[105,124],[150,112],[207,106],[263,119],[299,142],[293,170],[300,183]],
    [[286,223],[277,249],[283,274],[272,302],[248,319]],
    [[-152,189],[-145,168],[-129,157],[-93,155],[-67,167]],
  ]) b.band(curve(coords),2.5,.144,c.walk);
  for (const x of [-132,-111,-91]) court(b,x,-224,14,26);
  for (const x of [176,192,208,224,241,257]) {
    b.band([[x,91],[x,99]],.40,.13,c.line);
  }
  const random = randomFrom(604412);
  for (const [[x,z],end,n,size] of [
    [[-341,-315],[-341,277],40,4.7],[[326,-313],[326,210],34,4.7],
    [[-315,-353],[-150,-353],12,3.5],[[14,-354],[293,-354],26,4.4],
    [[-304,358],[-69,358],17,4.6],[[66,357],[227,353],13,4.5],
    [[-155,-285],[-155,187],32,3.7],[[-47,-94],[-47,93],12,3.7],
    [[47,-94],[47,16],8,3.7],[[47,37],[47,93],4,3.7],
    [[-37,220],[-37,309],9,4],[[37,220],[37,309],9,4],
    [[-315,211],[-179,211],10,3.8],[[74,194],[309,194],16,3.6],
    [[-312,-185],[-179,-185],10,3.65],[[92,-180],[277,-180],13,3.7],
    [[-311,126],[-311,180],4,3.3],
  ]) treeRow(b,[x,z],end,n,random,size);
  for (const [x,z,w,d,n] of [[170,-373,218,18,39],[304,8,15,155,28],[293,264,27,69,21],
    [184,259,151,55,25],[300,327,36,45,17],[-224,346,100,18,19],
    [-139,169,20,29,6],[-89,186,17,9,4],[266,143,24,25,7],[98,165,15,34,8],
    [238,180,18,11,4],[-309,243,20,82,16],[294,-164,31,26,10],
    [116,-222,24,39,11],[-76,-212,26,39,12],[-319,-157,6,33,5]]) grove(b,x,z,w,d,n,random);
  for (const [x,z] of [[-117,217],[-77,287],[74,220],[111,217],[130,290],[-126,-145],[115,92],[224,93]]) {
    b.surface(roundedRect(x,z,17,6,2),.12,c.mulch);
    for (let i=-6;i<=6;i+=3) b.primitive(crown,x+i,1.2,z,2,1.4,2,c.hedge);
  }
  for (const [x,z,len] of [[-151,248,36],[-129,-137,32],[152,95,93],[-294,192,70],[-111,305,34]]) {
    b.surface(rect(x,z,len,9),.095,c.asphalt);
    for (let dx=-len/2+3;dx<len/2;dx+=6) {
      b.surface(rect(x+dx,z,.36,7),.11,c.line);
      if (random()>.48) {
        const material=[c.white,c.roofDark,c.rust,c.glassLight][Math.floor(random()*4)];
        b.box(x+dx+2.35,.69,z,2.25,1.16,4.55,material);
        b.box(x+dx+2.35,1.42,z-.18,1.82,.42,2.45,c.glassLight);
      }
    }
  }
}

export function createCampus() {
  const root = new THREE.Group();
  root.name = '江苏师范大学科文学院 · 潘安湖校区';
  root.userData = { description:'参考潘安湖校区卫星影像、校园导览图与现场手绘。楼间连接的具体层位及建筑尺寸为示意。', orientation:'South gate at positive Z' };
  const ground = new Batch();
  makeGround(ground);
  root.add(ground.finish('校园底座、路网与绿化'));
  const landmarks = new Map();
  for (const place of places) {
    const batch = new Batch();
    renderPlace(batch,place);
    const group = batch.finish(place.name);
    group.userData.placeId = place.id;
    if (place.geo) group.userData.geo = place.geo;
    root.add(group);
    landmarks.set(place.id,group);
  }
  return { root, landmarks };
}
