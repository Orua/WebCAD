import {distance,tuple,curveReader,maxDistance,add,scale,sub} from './exact-input.js';
import {array,samples,faceOf,uniqueEdges,need} from './construction.js';
import {intersection} from './network-surface.js';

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
function section(reader,[a,b],ctx){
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

function family(readers,parameters,closed,ctx,tol){
  const ranges=readers.map((r,i)=>spans(r,parameters[i],closed,tol));
  const parts=ranges[0].map((_,k)=>readers.map((r,i)=>section(r,ranges[i][k],ctx)));
  const degree=Math.max(3,...parts.flat().map(c=>c.Degree()));
  const knots=[0],mult=[degree+1],stations=[0],net=[],weights=[],basis=[];
  const n=parameters[0].length;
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
    need(curves.every(c=>c.NbPoles()===base.NbPoles()&&Math.abs(c.Weight(1)-c.Weight(c.NbPoles()))<1e-7),'分段权重不兼容，请改用自适应网格。');
    for(let i=k?2:1;i<=base.NbPoles();i++){
      const w=base.Weight(i)/base.Weight(1);
      need(curves.every(c=>Math.abs(c.Weight(i)/c.Weight(1)-w)<1e-7),'同组有理边权重不同，请调整分段或使用自适应网格。');
      weights.push(w);net.push(curves.map(c=>tuple(ctx.hold(c.Pole(i)))));
      basis.push(cardinal(k,full.slice(i,i+degree),n,closed));
    }
  });
  return {degree,knots,mult,net,weights,basis,stations};
}
const linear=(points,weights)=>points.reduce((sum,p,i)=>add(sum,scale(p,weights[i])),[0,0,0]);

export function tensorFace(u,v,point,ctx){
  const {oc,hold}=ctx,nu=u.weights.length,nv=v.weights.length;
  need(nu*nv<=40000,'控制网超过 40000 点，请减少输入段数。');
  const poles=hold(new oc.NCollection_Array2_gp_Pnt(1,nu,1,nv)),weights=hold(new oc.NCollection_Array2_double(1,nu,1,nv));
  for(let i=0;i<nu;i++)for(let j=0;j<nv;j++){
    poles.SetValue(i+1,j+1,hold(new oc.gp_Pnt(...point(i,j))));
    weights.SetValue(i+1,j+1,u.weights[i]*v.weights[j]);
  }
  const knots=a=>array(oc.NCollection_Array1_double,a.knots,hold),mult=a=>array(oc.NCollection_Array1_int,a.mult,hold);
  const surface=hold(new oc.Geom_BSplineSurface(poles,weights,knots(u),knots(v),mult(u),mult(v),u.degree,v.degree,false,false));
  return {surface,face:faceOf(surface,ctx)};
}

export function gordonSurface(p,ctx){
  const {oc,hold,cad}=ctx,tol=p.toleranceMm;
  const read=ref=>{const edge=ctx.edge(ref);return {...curveReader(edge,oc,hold),edge};};
  const us=p.uEdges.map(read),vs=p.vEdges.map(read);
  uniqueEdges([...us,...vs].map(r=>r.edge));
  const hits=us.map(u=>vs.map(v=>intersection(u,v,oc,Math.min(tol,1e-6))));
  const U=family(us,hits.map(row=>row.map(c=>c.onA)),p.closedU,ctx,tol);
  const V=family(vs,vs.map((_,i)=>hits.map(row=>row[i].onB)),p.closedV,ctx,tol);
  const correction=U.basis.map(b=>hits.map(row=>linear(row.map(c=>c.point),b)));
  const {face,surface}=tensorFace(U,V,(i,j)=>sub(add(linear(U.net[i],V.basis[j]),linear(V.net[j],U.basis[i])),
    linear(correction[i],V.basis[j])),ctx);
  need((!p.closedU||surface.IsUClosed())&&(!p.closedV||surface.IsVClosed()),'闭合接缝复核未通过。');
  function check(rows,stations,isU){
    return Math.max(...rows.map((r,i)=>maxDistance(samples(65,k=>{
      const a=k/64,b=stations[i];return tuple(hold(surface.Value(isU?a:b,isU?b:a)));
    }),r.edge,cad)));
  }
  const uDeviationMm=check(us,V.stations,true),vDeviationMm=check(vs,U.stations,false);
  const maxDeviationMm=Math.max(uDeviationMm,vDeviationMm);
  need(maxDeviationMm<=tol,'生成面偏离导线。','FREEFORM_TOLERANCE');
  return {shapes:[face],report:{uDeviationMm,vDeviationMm,maxDeviationMm,grid:[U.net.length,V.net.length],
    degrees:[U.degree,V.degree],closedU:surface.IsUClosed(),closedV:surface.IsVClosed(),samplesPerCurve:65,areaMm2:cad.measureArea(face)}};
}
