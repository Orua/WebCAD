import {analyticCurveGeometry,containsAnalyticPoint,profileIntersections} from './profile-editing.js';

const tolerance=1e-6;
const distance=(p,q)=>Math.hypot(...p.map((x,i)=>x-q[i]));
const endpoints=e=>[e.startMm,e.endMm];

// Distances are in millimetres on the finite segment, independent of the world origin.
function axis(a,b){
  const length=distance(a,b);
  if(length<=tolerance)return null;
  const unit=a.map((x,i)=>(b[i]-x)/length);
  const at=t=>a.map((x,i)=>x+t*unit[i]);
  const project=p=>p.reduce((s,x,i)=>s+(x-a[i])*unit[i],0);
  return {length,at,project};
}
export function lineOverlap(a,b,c,d){
  const u=axis(a,b);
  if(!u)return null;
  const x=u.project(c),y=u.project(d);
  if(distance(c,u.at(x))>1e-8||distance(d,u.at(y))>1e-8)return null;
  const lo=Math.max(0,Math.min(x,y)),hi=Math.min(u.length,Math.max(x,y));
  return hi-lo>tolerance?{position:u.at((lo+hi)/2),overlapMm:hi-lo}:null;
}
function interiorPoint(line,other){
  const u=axis(...endpoints(line));
  if(!u)return;
  return endpoints(other).find(p=>{
    const t=u.project(p);
    return t>tolerance&&t<u.length-tolerance&&distance(p,u.at(t))<=1e-8;
  });
}
function sharedArc(a,b){
  const x=analyticCurveGeometry(a),y=analyticCurveGeometry(b);
  if(distance(x.center,y.center)>1e-8||Math.abs(x.radius-y.radius)>1e-8)return;
  for(const [first,second] of [[a,b],[b,a]]){
    if(first.type==='circle')continue;
    for(const point of [first.midMm,...endpoints(first)]){
      if(second.type==='circle'||endpoints(second).every(p=>distance(p,point)>tolerance)&&containsAnalyticPoint(second,point))return point;
    }
  }
}

// Only compare members of a closed ring. Independent open paths can meet intentionally.
export function ringContacts(loop,byId,report){
  if(!Array.isArray(loop?.edges))return;
  const members=loop.edges.map(ref=>byId.get(ref.entityId));
  if(members.some(e=>!e||e.construction||e.type==='circle'||!endpoints(e).every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite))))return;
  for(let i=0;i<members.length;i++)for(let j=i+1;j<members.length;j++){
    const a=members[i],b=members[j],ids=[a.id,b.id];
    const adjacent=j===i+1||i===0&&j===members.length-1;
    if(a.type==='line'&&b.type==='line'){
      const overlap=lineOverlap(...endpoints(a),...endpoints(b));
      if(overlap){
        if(!endpoints(a).every(p=>endpoints(b).some(q=>distance(p,q)<=tolerance)))
          report('lineOverlap','共线区间重叠',ids,overlap.position,{overlapMm:overlap.overlapMm});
        continue;
      }
      const touch=interiorPoint(a,b)||interiorPoint(b,a);
      if(touch){report('tJunction','端点落在另一条线段内部',ids,touch);continue;}
    }else if(a.type==='arc3'&&b.type==='arc3'){
      try{
        const point=sharedArc(a,b);
        if(point){report('arcOverlap','同圆弧区间重叠',ids,point);continue;}
      }catch{continue;} // Degenerate arcs already have a dedicated diagnostic.
    }
    if(adjacent)continue;
    const point=endpoints(a).find(p=>endpoints(b).some(q=>distance(p,q)<=tolerance));
    if(point)report('endpointTouch','非相邻图元共享端点',ids,point);
  }
}

// For mixed line/arc loops, choose a ray between vertex directions so that no
// crossing is counted twice. Tangencies do not change the inside/outside parity.
export function insideMixedRing(point,entities){
  const angles=entities.flatMap(e=>endpoints(e).map(p=>Math.atan2(p[1]-point[1],p[0]-point[0]))).sort((a,b)=>a-b);
  let gap=0,angle=0;
  for(const [i,start] of angles.entries()){
    const span=(angles[i+1]??angles[0]+2*Math.PI)-start;
    if(span>gap){angle=start+span/2;gap=span;}
  }
  const direction=[Math.cos(angle),Math.sin(angle)];
  const ray={type:'line',id:'@ray',startMm:point,endMm:point.map((v,i)=>v+direction[i])};
  let count=0;
  for(const e of entities){
    const hits=profileIntersections(ray,e);
    for(const {point:p} of hits){
      if((p[0]-point[0])*direction[0]+(p[1]-point[1])*direction[1]<=0)continue;
      if(e.type==='arc3'){
        const {center}=analyticCurveGeometry(e);
        if(Math.abs((p[0]-center[0])*direction[0]+(p[1]-center[1])*direction[1])<1e-7)continue;
      }
      count++;
    }
  }
  return count%2===1;
}
