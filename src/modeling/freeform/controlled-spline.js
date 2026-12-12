import {add,sub,scale,dot,unit,distance,fail} from './exact-input.js';
import {array,edgeOf,need,samples} from './construction.js';

// Piecewise rational cubic interpolation, shared with the draft overlay.
// A node weight belongs to the handles on either side of that node.
export function cubicSpans(points,p){
  const n=points.length,closed=p.closed,count=closed?n:n-1;
  const point=i=>points[(i+n)%n],direction=i=>unit(sub(point(i+1),point(i)));
  const fixed=new Map(),linear=new Set(p.linearSegments??[]);
  const weights=p.weights?.length?p.weights:points.map(()=>1);
  need(weights.length===n&&weights.every(w=>Number.isFinite(w)&&w>=.05&&w<=20),'权重按点逐个填写，允许 0.05 至 20。');
  for(const [i,...v] of p.pointTangents??[]){
    need(Number.isInteger(i)&&i>=0&&i<n&&unit(v)&&!fixed.has(i),'切向点序号从 0 起，不能重复，方向不能为零。');
    fixed.set(i,unit(v));
  }
  for(const i of linear){
    need(Number.isInteger(i)&&i>=0&&i<count,'直线段序号超出范围。');
    const t=direction(i);
    for(const j of [i,(i+1)%n]){
      need(t&&(!fixed.has(j)||dot(fixed.get(j),t)>.99999999),'相邻直线或切向约束冲突。');
      fixed.set(j,t);
    }
  }
  const tangents=points.map((_,i)=>{
    const t=fixed.get(i)??(!closed&&i===0?direction(0):!closed&&i===n-1?direction(i-1):
      unit(add(direction(i-1),direction(i))));
    if(!t)fail('FREEFORM_CURVE','折返处需要明确切向。');
    return t;
  });
  return samples(count,i=>{
    const j=(i+1)%n,a=points[i],b=points[j],l=distance(a,b)/3;
    return {controls:[a,add(a,scale(tangents[i],l)),sub(b,scale(tangents[j],l)),b],weights:[1,weights[i],weights[j],1]};
  });
}
export function controlledEdge(points,p,ctx){
  const {oc,hold}=ctx,spans=cubicSpans(points,p);
  const poles=spans.flatMap((s,i)=>s.controls.slice(i?1:0).map(x=>hold(new oc.gp_Pnt(...x))));
  const weights=spans.flatMap((s,i)=>s.weights.slice(i?1:0));
  const knots=samples(spans.length+1,i=>i),mult=knots.map(i=>i===0||i===spans.length?4:3);
  const raw=hold(new oc.Geom_BSplineCurve(array(oc.NCollection_Array1_gp_Pnt,poles,hold),
    array(oc.NCollection_Array1_double,weights,hold),array(oc.NCollection_Array1_double,knots,hold),
    array(oc.NCollection_Array1_int,mult,hold),3,false,true));
  return edgeOf(raw,ctx);
}
export function combAt({controls,weights},t){
  const u=1-t;
  const sum=b=>b.reduce((n,w,i)=>n+w*weights[i],0);
  const vec=b=>b.reduce((v,w,i)=>add(v,scale(controls[i],w*weights[i])),[0,0,0]);
  const a=[u*u*u,3*u*u*t,3*u*t*t,t*t*t],b=[-3*u*u,3*u*u-6*u*t,6*u*t-3*t*t,3*t*t],c=[6*u,6*t-12*u,6*u-12*t,6*t];
  const w=sum(a),pos=scale(vec(a),1/w),d=scale(sub(vec(b),scale(pos,sum(b))),1/w);
  const dd=scale(sub(sub(vec(c),scale(d,2*sum(b))),scale(pos,sum(c))),1/w),tan=unit(d);
  return {pos,curvature:tan?scale(sub(dd,scale(tan,dot(tan,dd))),1/dot(d,d)):[0,0,0]};
}
