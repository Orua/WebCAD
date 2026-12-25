import {connectorJet} from './surface-bridge.js';
import {bridgeSeamQuality} from './continuity/bridge-seams.js';
import {interpolateStations} from '../../uniform-surface-grid.js';
import {makeSurface} from '../../workbench/bspline-solid.js';
import {faceOf,need,samples} from './construction.js';
import {add,cross,curveReader,distance,dot,lerp,norm,scale,sub,tuple,unit} from './exact-input.js';

export function quintic(a,b,A,B,k=1){
  function end(p,j,sign){
    const v=scale(j.d,sign*k);
    return [p,add(p,scale(v,.2)),add(add(p,scale(v,.4)),scale(j.dd,k*k*.05))];
  }
  return [...end(a,A,1),...end(b,B,-1).reverse()];
}
function bezier(row,t){
  while(row.length>1)row=row.slice(1).map((v,i)=>lerp(row[i],v,t));
  return row[0];
}
function score(row,method){
  const steps=row.slice(1).map((p,i)=>sub(p,row[i]));
  if(method==='regular'){
    const lengths=steps.map(norm);
    return Math.max(...lengths)-Math.min(...lengths);
  }
  const d=steps.map(v=>scale(v,5)),dd=d.slice(1).map((v,i)=>scale(sub(v,d[i]),4));
  const curvature=samples(17,i=>{
    const v=bezier(d,i/16),a=bezier(dd,i/16);
    return norm(cross(v,a))/Math.max(1e-12,norm(v)**3);
  });
  return curvature.slice(1).reduce((sum,k,i)=>sum+Math.abs(k-curvature[i]),0);
}
function law(values,t){
  need(values.every(v=>v>=.1&&v<=2),'各站张力须在 0.1–2 之间。');
  if(values.length===1)return values[0];
  const x=t*(values.length-1),i=Math.min(values.length-2,Math.floor(x)),a=x-i;
  return values[i]+(values[i+1]-values[i])*a*a*(3-2*a);
}
export function variableBridge(p,ctx){
  const {hold,oc,cad}=ctx;
  function rail(er,fr,order){
    const edge=ctx.edge(er),face=ctx.face(fr);
    need(er.refIndex===fr.refIndex&&face.edges.map(hold).some(e=>e.wrapped.IsSame(edge.wrapped)),'边必须属于同侧支撑面。');
    const reader=curveReader(edge,oc,hold);
    need(distance(reader.at(0),reader.at(1))>1e-6,'变张力过渡需要两条开放边。');
    return {face,edge,continuity:order,reader,source:{...er,faceId:fr.faceId}};
  }
  const first=rail(p.edgeA,p.faceA,p.orderA),second=rail(p.edgeB,p.faceB,p.orderB);
  function station(t){
    const s=p.reverse?1-t:t,a=first.reader.at(t),b=second.reader.at(s),d=sub(b,a);
    need(norm(d)>1e-6,'两条边在接入处相交或间距过小。');
    const A=connectorJet(first,t,d,law(p.tensionsA,t),oc,hold);
    const B=connectorJet(second,s,d,law(p.tensionsB,t),oc,hold);
    return {a,b,A,B};
  }
  const data=samples(33,i=>station(i/32));
  const row=({a,b,A,B},k)=>quintic(a,b,A,B,k);
  const scores=(p.optimize==='manual'?[1]:[1,.8,1.2]).map(k=>({k,score:data.reduce((v,j)=>v+score(row(j,k),p.optimize),0)}));
  const factor=scores.sort((a,b)=>a.score-b.score)[0].k;
  const net=interpolateStations(data.map(j=>row(j,factor).flat()));
  const poles=net.values.map(r=>samples(6,i=>r.slice(3*i,3*i+3)));
  const surface=hold(makeSurface(cad,{poles,uDegree:net.degree,uKnotUnique:net.knots,uMult:net.multiplicities,
    vDegree:5,vKnotUnique:[0,1],vMult:[6,6]}));
  const pos=hold(new oc.gp_Pnt()),[du,dv,duu,dvv,duv]=samples(5,()=>hold(new oc.gp_Vec()));
  let maxGapMm=0,maxAngleDeg=0,curvatureErrorPerMm=0;
  for(let i=0;i<=128;i++){
    const t=i/128,{a,b,A,B}=station(t);
    for(const [end,j,point,side] of [[0,A,a,first],[1,B,b,second]]){
      surface.D2(t,end,pos,du,dv,duu,dvv,duv);
      const normal=unit(cross(tuple(du),tuple(dv)));
      need(normal&&dot(tuple(dv),j.d)>0,'过渡面在接缝处折返或退化。');
      maxGapMm=Math.max(maxGapMm,distance(tuple(pos),point));
      if(j.n)maxAngleDeg=Math.max(maxAngleDeg,Math.acos(Math.min(1,Math.abs(dot(normal,j.n))))*180/Math.PI);
      if(side.continuity==='G2'){
        const k=dot(tuple(dvv),j.n)/dv.SquareMagnitude(),want=dot(j.dd,j.n)/dot(j.d,j.d);
        curvatureErrorPerMm=Math.max(curvatureErrorPerMm,Math.abs(k-want));
      }
    }
  }
  need(maxGapMm<=p.toleranceMm&&maxAngleDeg<=.1&&curvatureErrorPerMm<=.001,'接缝超差，请核对两边方向、张力与支撑面。','FREEFORM_TOLERANCE');
  const face=faceOf(surface,ctx);
  const seamQuality=bridgeSeamQuality(face,[first,second],129,
    {gapMm:p.toleranceMm,angleDeg:.1,curvatureDeltaPerMm:.001},ctx);
  return {shapes:[face],report:{maxGapMm,maxAngleDeg,curvatureErrorPerMm,factor,scores,seamQuality,samplesPerSeam:129,areaMm2:cad.measureArea(face)}};
}
