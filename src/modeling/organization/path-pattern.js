import {contractError,validateSchema} from '../../contracts/operation-schema.js';
import {pathPatternSchema} from './path-pattern-contract.js';

const JOIN_MM=1e-6;
const TURN_RAD=0.001*Math.PI/180;
const add=(a,b,s=1)=>a.map((x,i)=>x+s*b[i]);
const delta=(a,b)=>add(a,b,-1);
const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0);
const cross=([a,b,c],[x,y,z])=>[b*z-c*y,c*x-a*z,a*y-b*x];
const norm=v=>Math.hypot(...v);
const divide=(v,d)=>v.map(x=>x/d);
const identity=v=>[...v];
const invalid=(path,message)=>contractError('PARAM_RANGE_INVALID','params.'+path,message);
function unit(v,path){
  // Scale first so any finite nonzero input normal has a usable direction.
  const scale=Math.max(...v.map(Math.abs));
  if(!Number.isFinite(scale)||!scale)invalid(path,'方向必须为非零有限向量。');
  const u=divide(v,scale);
  return divide(u,norm(u));
}

function span({type,points},i){
  const path='segments.'+i+'.points',a=points[0],b=points.at(-1);
  const chord=delta(b,a),length=norm(chord);
  if(!Number.isFinite(length)||length<=1e-9)invalid(path,'路径段的首尾必须不同且距离有限。');
  const u=divide(chord,length);
  if(type==='line')return {a,b,length,start:u,end:u,at:s=>({p:add(a,u,s),t:u})};

  // The turn between the two ordered chords is half the swept angle.
  // This also selects the major arc, without subtracting distant circle centers.
  const v=unit(delta(points[1],a),path),w=unit(delta(b,points[1]),path);
  const n=cross(v,w),sinHalf=norm(n);
  if(sinHalf<=1e-12)invalid(path,'三点圆弧不能共线或退化。');
  const half=Math.atan2(sinHalf,dot(v,w)),radius=length/(2*sinHalf);
  const side=cross(divide(n,sinHalf),u);
  const direction=angle=>u.map((x,j)=>x*Math.cos(angle)+side[j]*Math.sin(angle));
  return {a,b,length:2*half*radius,start:direction(-half),end:direction(half),at:s=>{
    const angle=s/radius;
    return {p:add(a,direction(angle/2-half),2*radius*Math.sin(angle/2)),t:direction(angle-half)};
  }};
}

function checkJoin(prev,next,tangent,path){
  if(norm(delta(prev.b,next.a))>JOIN_MM)invalid(path,'路径段未相接，接头偏差不能超过 0.000001 mm。');
  if(tangent&&Math.atan2(norm(cross(prev.end,next.start)),dot(prev.end,next.start))>TURN_RAD)
    invalid(path,'跟随切向要求接头切向偏角不超过 0.001°。');
}

// Keep distances in the modeling frame. Placement acts once on the finished
// points and rotation axis. Signed angles are invariant under rigid placement.
export function pathPatternPlan(params,point=identity,vector=identity){
  validateSchema(pathPatternSchema,params);
  const {segments,count,closed=false,orientation='fixed',outputMode='compound'}=params;
  const tangent=orientation==='tangent',normal=tangent?unit(params.planeNormal,'planeNormal'):null;
  const spans=segments.map(span),first=spans[0],last=spans.at(-1);
  let totalLengthMm=0;
  for(const [i,row] of spans.entries()){
    if(i)checkJoin(spans[i-1],row,tangent,'segments.'+i);
    if(tangent)segments[i].points.forEach((p,j)=>{
      if(!(Math.abs(dot(delta(p,first.a),normal))<=JOIN_MM))
        invalid('segments.'+i+'.points.'+j,'该点偏离路径平面超过 0.000001 mm。');
    });
    row.offset=totalLengthMm;
    totalLengthMm+=row.length;
    if(!Number.isFinite(totalLengthMm)||totalLengthMm===row.offset)invalid('segments.'+i,'无法计算有限且递增的路径长度。');
  }
  if(closed)checkJoin(last,first,tangent,'closed');
  else if(norm(delta(first.a,last.b))<=JOIN_MM)invalid('closed','开路首尾必须分离，首尾相接请设置 closed=true。');
  const pitchMm=totalLengthMm/(closed?count:count-1);
  let current=0;
  const stations=Array.from({length:count},(_,index)=>{
    const distanceMm=!closed&&index===count-1?totalLengthMm:index*pitchMm;
    while(current+1<spans.length&&spans[current+1].offset<=distanceMm)current++;
    const row=spans[current];
    const {p,t}=distanceMm===totalLengthMm?{p:last.b,t:last.end}:row.at(distanceMm-row.offset);
    const pointMm=point(p);
    const angleDeg=!tangent||!index?0:Math.atan2(dot(normal,cross(first.start,t)),dot(first.start,t))*180/Math.PI;
    if(![...pointMm,angleDeg].every(Number.isFinite))invalid('segments.'+current,'无法计算有限的阵列站点。');
    return {index,distanceMm,pointMm,angleDeg};
  });
  return {axis:normal&&unit(vector(normal),'planeNormal'),
    report:{totalLengthMm,pitchMm,count,orientation,outputMode,coordinateSpace:'world',stations}};
}
