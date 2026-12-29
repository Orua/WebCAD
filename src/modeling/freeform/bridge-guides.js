import {need,samples} from './construction.js';
import {add,lerp,scale,sub,tuple} from './exact-input.js';

export function readMidGuides(rows=[]){
  need(Array.isArray(rows)&&rows.length<=8,'midGuides 内点定位须为最多 8 行的数组。');
  const guides=[];
  for(const [i,row] of rows.entries()){
    need(Array.isArray(row)&&row.length===4&&[...row].every(Number.isFinite),
      `midGuides 第 ${i+1} 行须填 [t,x,y,z] 四个有限数，坐标单位为 mm。`);
    const [t,...targetMm]=row;
    need(t>0&&t<1&&(!i||t>guides[i-1].t),
      `midGuides 第 ${i+1} 行的 t 须在 0 与 1 之间且严格递增。`);
    guides.push({t,targetMm});
  }
  return guides;
}

// Natural cubic through the vector displacements. Eliminate the tridiagonal
// system for the second derivatives with zero curvature at the outer knots.
function cubicCorrection(t,delta){
  const n=t.length-1,h=samples(n,i=>t[i+1]-t[i]);
  need(h.every(x=>x>64*Number.EPSILON),'midGuides 站位过近，无法稳定区分。','FREEFORM_TOLERANCE');
  const slope=h.map((width,i)=>scale(sub(delta[i+1],delta[i]),1/width));
  const upper=[0],second=samples(n+1,()=>[0,0,0]);
  for(let i=1;i<n;i++){
    const pivot=2*(h[i-1]+h[i])-h[i-1]*upper[i-1];
    upper[i]=h[i]/pivot;
    const rhs=scale(sub(slope[i],slope[i-1]),6);
    second[i]=scale(sub(rhs,scale(second[i-1],h[i-1])),1/pivot);
  }
  for(let i=n-1;i>0;i--)second[i]=sub(second[i],scale(second[i+1],upper[i]));

  // Polar form of the cubic on the span containing the middle argument.
  // At a simple knot either adjacent cubic gives the same blossom. This
  // embeds the correction in the refined rail basis without resampling.
  return (x,y,z)=>{
    const i=Math.max(0,t.findIndex(k=>k>=y)-1);
    const a=(x-t[i])/h[i],b=(y-t[i])/h[i],c=(z-t[i])/h[i],mean=(a+b+c)/3;
    const left=scale(second[i],(1-a)*(1-b)*(1-c)-(1-mean));
    const right=scale(second[i+1],a*b*c-mean);
    return add(lerp(delta[i],delta[i+1],mean),scale(add(left,right),h[i]*h[i]/6));
  };
}

export function applyMidGuides(surface,guides,{oc,hold}){
  const point=hold(new oc.gp_Pnt());
  function midpoint(t){
    surface.D0(t,.5,point);
    return tuple(point);
  }
  const ends=[midpoint(0),midpoint(1)],stations=[0,...guides.map(g=>g.t),1];
  const shifts=guides.map(({t,targetMm})=>sub(targetMm,midpoint(t)));
  const correction=cubicCorrection(stations,[[0,0,0],...shifts,[0,0,0]]);
  if(surface.VDegree()<6)surface.IncreaseDegree(surface.UDegree(),6);
  for(const {t} of guides)surface.InsertUKnot(t,1,0,false);
  const knots=[];
  for(let i=1;i<=surface.NbUKnots();i++)
    for(let j=0;j<surface.UMultiplicity(i);j++)knots.push(surface.UKnot(i));
  // B^6_3(.5) = 20/64. Its first two derivatives and value vanish at
  // both rails. Skip the clamped outer rows to keep both end sections.
  for(let i=2;i<surface.NbUPoles();i++){
    const shift=correction(knots[i],knots[i+1],knots[i+2]);
    const xyz=add(tuple(hold(surface.Pole(i,4))),scale(shift,64/20));
    need(xyz.every(Number.isFinite),'midGuides 产生无效控制点。','FREEFORM_TOLERANCE');
    point.SetCoord(...xyz);
    surface.SetPole(i,4,point);
  }
  return ends;
}

export function bridgeCheckStations(guides){
  const checks=new Set(samples(129,i=>i/128));
  const stops=[0,...guides.map(g=>g.t),1];
  for(let i=1;i<stops.length;i++){
    const a=stops[i-1],b=stops[i];
    for(let j=0;j<8;j++)checks.add(a+(b-a)*j/8);
  }
  return [...checks].sort((a,b)=>a-b);
}
