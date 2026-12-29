import {distance,tuple,curveReader,add,scale,sub} from './exact-input.js';
import {array,samples,faceOf,uniqueEdges,need} from './construction.js';
import {intersection} from './network-surface.js';
import {integratedArea} from '../surface-area.js';
import {checkNetwork} from './gordon-checks.js';
import {surfaceRegularity} from './surface-regularity.js';

// Each interval is trimmed in its own original parameter space. A cyclic
// family uses the first transverse guide as the seam and wraps exactly once.
function spans(reader,params,closed,tol){
  let t=params.slice(),width=reader.last-reader.first;
  const near=(a,b)=>distance(reader.atParameter(a),reader.atParameter(b))<=tol;
  need(near(reader.first,reader.last)===closed,'边的开放或闭合状态与所选方向不一致。');
  if(closed){
    need(t.length>=3&&reader.curve.IsPeriodic(),'周期方向需要周期边和至少三条横向导线。');
    const deltas=t.map((a,i)=>(t[(i+1)%t.length]-a+width)%width);
    const turns=Math.round(deltas.reduce((a,b)=>a+b,0)/width);
    need(turns===1||turns===t.length-1,'周期交点未按绕行方向排列。');
    t=[t[0]];
    for(const step of deltas)t.push(t.at(-1)+(turns===1?step:step-width));
  }else{
    const reverse=t.at(-1)<t[0];
    need(near(t[0],reverse?reader.last:reader.first)&&near(t.at(-1),reverse?reader.first:reader.last),'最外导线必须到达边的两个端点。');
  }
  const sign=Math.sign(t.at(-1)-t[0]);
  return t.slice(1).map((b,i)=>{
    const a=t[i];need((b-a)*sign>1e-10,'交点错序或重复。请依次选择两组边。');
    return [a,b,Math.abs(b-a)/width];
  });
}
// Change parameters by x = r*t / (1-t+r*t). For a degree-d B-spline
// each homogeneous pole gains the product of the d local denominator
// factors. This leaves the locus intact and makes both end weights one,
// even for a trimmed rational spline with unequal endpoint weights.
function normalizeEnds(c,ctx){
  const n=c.NbPoles(),d=c.Degree(),first=c.Weight(1),last=c.Weight(n);
  const positive=x=>Number.isFinite(x)&&x>0;
  const message='无法安全统一交点权重，请检查有理边的权重及节点间距。';
  need(positive(first)&&positive(last)&&c.Multiplicity(1)===d+1&&c.Multiplicity(c.NbKnots())===d+1,message);
  if(first===last)return;
  const r=(first/last)**(1/d),factors=[];
  need(positive(r),message);
  const knots=samples(c.NbKnots(),i=>{
    const x=c.Knot(i+1),den=x+(1-x)*r;
    factors.push(...Array(c.Multiplicity(i+1)).fill(r/den));
    return x/den;
  });
  need(knots.every((x,i)=>Number.isFinite(x)&&(!i||x-knots[i-1]>1e-12)),message);
  const weights=samples(n,i=>{
    let w=c.Weight(i+1)/first;
    for(let j=1;j<=d;j++)w*=factors[i+j];
    return w;
  });
  need(weights.every(positive)&&Math.abs(weights.at(-1)-1)<1e-12,message);
  weights[n-1]=1;
  c.SetKnots(array(ctx.oc.NCollection_Array1_double,knots,ctx.hold));
  weights.forEach((w,i)=>c.SetWeight(i+1,w));
}
function section(reader,[a,b],ctx,homogeneous){
  const {oc,hold}=ctx,d=oc.BRep_Tool.Curve(reader.edge.wrapped);
  try{
    const trim=hold(new oc.Geom_TrimmedCurve(d.returnValue,Math.min(a,b),Math.max(a,b),true,false));
    const spline=hold(oc.GeomConvert.CurveToBSplineCurve(trim,oc.Convert_ParameterisationType.Convert_QuasiAngular));
    if(spline.IsPeriodic())spline.SetNotPeriodic();
    if(b<a)spline.Reverse();
    const start=spline.FirstParameter(),end=spline.LastParameter();
    spline.Segment(start,end,1e-12);
    spline.SetKnots(array(oc.NCollection_Array1_double,samples(spline.NbKnots(),i=>(spline.Knot(i+1)-start)/(end-start)),hold));
    need(spline.NbPoles()<=256,'单段控制点过多。');
    if(homogeneous)normalizeEnds(spline,ctx);
    return spline;
  }finally{d[Symbol.dispose]();}
}

// Interpolate a cubic Hermite cardinal basis into a degree-d knot vector.
// Blossom coefficients are the symmetric products of the d local knots.
function cardinal(index,local,n,closed){
  const d=local.length;
  let sum=0,pairs=0,triples=0;
  for(const x of local){triples+=pairs*x;pairs+=sum*x;sum+=x;}
  const t=sum/d,t2=2*pairs/(d*(d-1)),t3=6*triples/(d*(d-1)*(d-2));
  const a=Array(n).fill(0);
  const at=i=>closed?(i+n)%n:Math.max(0,Math.min(n-1,i));
  a[at(index)]+=1-3*t2+2*t3;a[at(index+1)]+=3*t2-2*t3;
  function slope(k,m){
    const h=!closed&&(k===0||k===n-1)?m:m*.5;
    a[at(k+1)]+=h;a[at(k-1)]-=h;
  }
  slope(index,t-2*t2+t3);slope(index+1,t3-t2);
  return a;
}

function family(readers,ranges,closed,ctx,homogeneous,weightAdvice){
  const parts=ranges[0].map((_,k)=>readers.map((r,i)=>section(r,ranges[i][k],ctx,homogeneous)));
  const degree=Math.max(3,...parts.flat().map(c=>c.Degree()));
  const knots=[0],mult=[degree+1],stations=[0],net=[],weights=[],basis=[];
  const n=parts.length+(closed?0:1);
  parts.forEach((curves,k)=>{
    const start=stations.at(-1),width=ranges.reduce((v,row)=>v+row[k][2],0)/ranges.length;
    stations.push(start+width);
    const interior=[];
    for(const c of curves){
      c.IncreaseDegree(degree);
      for(let m=2;m<c.NbKnots();m++){
        const t=c.Knot(m),count=c.Multiplicity(m),entry=interior.find(x=>Math.abs(t-x.t)<1e-10);
        if(entry)entry.count=Math.max(entry.count,count);else interior.push({t,count});
      }
    }
    interior.sort((a,b)=>a.t-b.t);
    for(const c of curves)for(const {t,count} of interior)c.InsertKnot(t,count,1e-10,false);
    const base=curves[0],full=[];
    for(let i=1;i<=base.NbKnots();i++){
      full.push(...Array(base.Multiplicity(i)).fill(base.Knot(i)));
      if(i>1){knots.push(start+width*base.Knot(i));mult.push(base.Multiplicity(i));}
    }
    if(k<parts.length-1)mult[mult.length-1]=degree;
    if(homogeneous){
      need(curves.every(c=>c.NbPoles()===base.NbPoles()&&c.NbKnots()===base.NbKnots()&&
        Math.abs(c.Weight(c.NbPoles())/c.Weight(1)-1)<1e-12&&
        samples(c.NbKnots(),i=>i+1).every(i=>c.Multiplicity(i)===base.Multiplicity(i)&&Math.abs(c.Knot(i)-base.Knot(i))<=1e-12)),
        '交点权重或样条节点无法安全统一。');
    }else{
      need(curves.every(c=>c.NbPoles()===base.NbPoles()&&Math.abs(c.Weight(1)-c.Weight(c.NbPoles()))<1e-7),
        `分段权重不兼容。${weightAdvice}`);
    }
    for(let i=k?2:1;i<=base.NbPoles();i++){
      if(!homogeneous){
        const w=base.Weight(i)/base.Weight(1);
        need(curves.every(c=>Math.abs(c.Weight(i)/c.Weight(1)-w)<1e-7),`同组有理边权重不同。${weightAdvice}`);
        weights.push(w);
      }
      net.push(curves.map(c=>{
        const p=tuple(ctx.hold(c.Pole(i)));
        if(!homogeneous)return p;
        const w=c.Weight(i)/c.Weight(1);
        need(Number.isFinite(w)&&w>0,'有理边的控制权重必须有限且为正。');
        return [...scale(p,w),w];
      }));
      basis.push(cardinal(k,full.slice(i,i+degree),n,closed));
    }
  });
  return {degree,knots,mult,net,weights,basis,stations};
}
const linear=(points,weights)=>points.reduce((sum,p,i)=>add(sum,scale(p,weights[i])),Array(points[0].length).fill(0));

export function tensorFace(u,v,point,ctx,homogeneous=false){
  const {oc,hold}=ctx,nu=homogeneous?u.net.length:u.weights.length,nv=homogeneous?v.net.length:v.weights.length;
  need(nu*nv<=40000,'控制网超过 40000 点，请减少输入段数。');
  const poles=hold(new oc.NCollection_Array2_gp_Pnt(1,nu,1,nv)),weights=hold(new oc.NCollection_Array2_double(1,nu,1,nv));
  let minWeight=Infinity,maxWeight=0;
  for(let i=0;i<nu;i++)for(let j=0;j<nv;j++){
    const p=point(i,j),w=homogeneous?p[3]:u.weights[i]*v.weights[j];
    need(Number.isFinite(w)&&w>0,`控制点 (${i}, ${j}) 组合后的权重必须有限且为正。`);
    const xyz=homogeneous?p.slice(0,3).map(x=>x/w):p;
    need(xyz.every(Number.isFinite),'控制点坐标超出有限范围。');
    poles.SetValue(i+1,j+1,hold(new oc.gp_Pnt(...xyz)));
    weights.SetValue(i+1,j+1,w);
    minWeight=Math.min(minWeight,w);maxWeight=Math.max(maxWeight,w);
  }
  const knots=a=>array(oc.NCollection_Array1_double,a.knots,hold),mult=a=>array(oc.NCollection_Array1_int,a.mult,hold);
  const surface=hold(new oc.Geom_BSplineSurface(poles,weights,knots(u),knots(v),mult(u),mult(v),u.degree,v.degree,false,false));
  return {surface,face:faceOf(surface,ctx),minWeight,maxWeight};
}

export function gordonSurface(p,ctx){
  const {oc,hold,cad}=ctx,tol=p.toleranceMm,{weightMode='compatible',closedU=false,closedV=false}=p;
  const homogeneous=weightMode==='homogeneous';
  need(homogeneous||weightMode==='compatible','weightMode 须为 compatible 或 homogeneous。');
  need(!homogeneous||(!closedU&&!closedV),'异权模式仅支持两组开放边，请关闭 U、V 闭合选项。');
  need([p.uEdges,p.vEdges].every(a=>Array.isArray(a)&&a.length>=2&&a.length<=8),'每组需按顺序选择 2–8 条边。');
  const read=ref=>{const edge=ctx.edge(ref);return {...curveReader(edge,oc,hold),edge};};
  const us=p.uEdges.map(read),vs=p.vEdges.map(read);
  uniqueEdges([...us,...vs].map(r=>r.edge));
  const hits=us.map(u=>vs.map(v=>intersection(u,v,oc,Math.min(tol,1e-6))));
  const uRanges=us.map((r,i)=>spans(r,hits[i].map(c=>c.onA),closedU,tol));
  const vRanges=vs.map((r,i)=>spans(r,hits.map(row=>row[i].onB),closedV,tol));
  const weightAdvice=closedU||closedV?'请调整分段或使用自适应网格。':
    '可将有理权重设为「异权（双开放）」(weightMode: homogeneous)，用精确曲线重试。';
  const U=family(us,uRanges,closedU,ctx,homogeneous,weightAdvice),V=family(vs,vRanges,closedV,ctx,homogeneous,weightAdvice);
  // Both lofts contain the crossing lattice. Subtract it once in the
  // same space, then project the finished homogeneous control net.
  const lattice=hits.map(row=>row.map(c=>homogeneous?[...c.point,1]:c.point));
  const correction=U.basis.map(b=>lattice.map(row=>linear(row,b)));
  const {face,surface,minWeight,maxWeight}=tensorFace(U,V,(i,j)=>
    sub(add(linear(U.net[i],V.basis[j]),linear(V.net[j],U.basis[i])),linear(correction[i],V.basis[j])),ctx,homogeneous);
  need((!closedU||surface.IsUClosed())&&(!closedV||surface.IsVClosed()),'闭合接缝复核未通过。');
  const checks=checkNetwork(face,us,vs,U.stations,V.stations,homogeneous,ctx);
  need(checks.maxDeviationMm<=tol,'生成面偏离导线。','FREEFORM_TOLERANCE');
  // Adjacent sampled normals can agree around a tiny reversed interior.
  // Certify the actual tensor surface, including any rational weights.
  if(!closedU&&!closedV)checks.regularity=surfaceRegularity(surface,ctx,'FREEFORM_NETWORK');
  return {shapes:[face],report:{weightMode,grid:[U.net.length,V.net.length],degrees:[U.degree,V.degree],minWeight,maxWeight,
    closedU:surface.IsUClosed(),closedV:surface.IsVClosed(),areaMm2:integratedArea(face,oc,true),areaMethod:'adaptive',...checks}};
}
