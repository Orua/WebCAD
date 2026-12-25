import {add,cross,distance,dot,fail,norm,readShape,scale,scope,sub,tuple,unit} from '../exact-input.js';
import {chart,locateSetback,mergeBasis} from '../shared-edge-bridge.js';
import {faceOf,samples} from '../construction.js';
import {restoreMatchHoles} from './match-trims.js';
import {oppositeTrimChart,verifyOppositeLaw} from './trim-chart.js';

const need=(ok,message)=>{if(!ok)fail('FREEFORM_BRIDGE',message);};
function pole(surface,i,j){
  const point=surface.Pole(i,j);
  try{return tuple(point);}finally{point.delete();}
}

// Elevation, refinement and Hermite matching are linear operations on
// [w*x,w*y,w*z,w]. Never differentiate unweighted NURBS control points.
function homogeneous(surface,i,j) {
  const weight=surface.Weight(i,j);
  need(Number.isFinite(weight)&&weight>0,'匹配面的有理权重无效。');
  return [...scale(pole(surface,i,j),weight),weight];
}

function euclidean(point) {
  return scale(point.slice(0,3),1/point[3]);
}

function knots(surface) {
  const values=[];
  for(let i=1;i<=surface.NbUKnots();i++)
    for(let j=0;j<surface.UMultiplicity(i);j++)values.push(surface.UKnot(i));
  return values;
}

// Endpoint derivatives of each V control coefficient, in ascending U.
// Both charts run from the inside of A, across the join, into B.
function endJets(surface,end) {
  const p=surface.UDegree(),k=knots(surface),n=surface.NbUPoles();
  const start=end?n:1,step=end?-1:1;
  const h=end?k[n]-k[n-1]:k[p+1]-k[p];
  const span=end?k[n]-k[n-2]:k[p+2]-k[p];
  need(p>=2&&h>1e-10&&span>1e-10,'边界附近的结点间距不足。');
  return samples(surface.NbVPoles(),j=>{
    const a=homogeneous(surface,start,j+1),b=homogeneous(surface,start+step,j+1),c=homogeneous(surface,start+2*step,j+1);
    const d=scale(sub(b,a),step*p/h),next=scale(sub(c,b),step*p/span);
    return {point:a,d,dd:scale(sub(next,d),step*(p-1)/h)};
  });
}

// Polynomial blossom of compact Hermite functions H0,H1,H2. The first
// three jets vanish at the setback. Its multiplicity p-2 preserves C2 there.
// e[j] is the mean of all j-fold products of the first m knot arguments.
function hermiteWeights(index,k,p,cut,width) {
  const e=[1,0,0,0,0,0];
  for(let m=1;m<=p;m++){
    const x=Math.max(0,(k[index+m]-cut)/width);
    for(let j=Math.min(m,5);j>0;j--)e[j]=(1-j/m)*e[j]+j/m*x*e[j-1];
  }
  return [10*e[3]-15*e[4]+6*e[5],width*(-4*e[3]+7*e[4]-3*e[5]),width*width*.5*(e[3]-2*e[4]+e[5])];
}

function adjust(surface,target,cut,order,strength,oc,hold) {
  const p=Math.max(5,surface.UDegree());
  surface.IncreaseDegree(p,surface.VDegree());
  target.IncreaseDegree(Math.max(2,target.UDegree()),target.VDegree());
  surface.InsertUKnot(cut,p-2,1e-10,false);
  const k=knots(surface),width=k.at(-1)-cut,n=surface.NbUPoles();
  need(width>1e-9&&n*surface.NbVPoles()<=50000,'匹配区域过窄或控制网超出容量。');
  const a=endJets(surface,true),b=endJets(target,false);
  // Use spatial velocities for the reparameterization, independent of
  // arbitrary global scales on the two nets of projective weights.
  const speed=rows=>rows.reduce((sum,{point,d})=>
    sum+norm(sub(d.slice(0,3),scale(euclidean(point),d[3])))/point[3],0);
  const mass=rows=>rows.reduce((sum,row)=>sum+row.point[3],0);
  const factor=mass(a)/mass(b);
  const ratio=speed(a)/speed(b);
  need(Number.isFinite(ratio)&&ratio>0,'支撑面横向导数退化。');
  const jets=a.map((row,j)=>[sub(scale(b[j].point,factor),row.point),sub(scale(b[j].d,factor*ratio),row.d),
    sub(scale(b[j].dd,factor*ratio*ratio),row.dd)]);
  const point=hold(new oc.gp_Pnt());
  let maxControlShiftMm=0;
  for(let i=0;i<n;i++){
    const weights=hermiteWeights(i,k,p,cut,width);
    if(weights.every(w=>w===0))continue;
    for(let j=0;j<jets.length;j++){
      let delta=[0,0,0,0];
      for(let r=0;r<=order;r++)delta=add(delta,scale(jets[j][r],strength*weights[r]));
      need(delta.every(Number.isFinite),'匹配修正量无效。');
      const original=homogeneous(surface,i+1,j+1),shifted=add(original,delta);
      need(Number.isFinite(shifted[3])&&shifted[3]>1e-12,'匹配导致控制点权重无效，请检查参考边与影响宽度。');
      const xyz=euclidean(shifted);
      need(xyz.every(Number.isFinite),'匹配产生无效控制点。');
      maxControlShiftMm=Math.max(maxControlShiftMm,distance(xyz,euclidean(original)));
      point.SetCoord(...xyz);
      if(shifted[3]!==original[3])surface.SetPole(i+1,j+1,point,shifted[3]);
      else surface.SetPole(i+1,j+1,point);
    }
  }
  return maxControlShiftMm;
}

function measure(before,after,target,{end,sign,cut,targetU,protectedU},oc,hold) {
  const p=hold(new oc.gp_Pnt()),vectors=samples(5,()=>hold(new oc.gp_Vec()));
  function jet(surface,u,v,orientation=1) {
    surface.D2(u,v,p,...vectors);
    const [du,dv,duu,dvv,duv]=vectors.map(tuple);
    const normal=unit(scale(cross(du,dv),orientation));
    need(normal&&dot(dv,dv)>0,'匹配接缝含无法确定法向的奇点。');
    // Remove the along-edge component before evaluating normal curvature.
    const a=-dot(du,dv)/dot(dv,dv),across=add(du,scale(dv,a));
    const k=(dot(normal,duu)+2*a*dot(normal,duv)+a*a*dot(normal,dvv))/dot(across,across);
    need(Number.isFinite(k),'匹配接缝的横向曲率无法求解。');
    return {point:tuple(p),normal,k};
  }
  const stats=()=>({basis:'sampled',validSamples:0,maxGapMm:0,maxAngleDeg:0,maxCurvatureDeltaPerMm:0});
  const original=stats(),result=stats();
  function update(record,a,b){
    record.validSamples++;
    record.maxGapMm=Math.max(record.maxGapMm,distance(a.point,b.point));
    const angle=Math.atan2(norm(cross(a.normal,b.normal)),dot(a.normal,b.normal))*180/Math.PI;
    record.maxAngleDeg=Math.max(record.maxAngleDeg,angle);
    record.maxCurvatureDeltaPerMm=Math.max(record.maxCurvatureDeltaPerMm,Math.abs(a.k-b.k));
  }
  let protectedDriftMm=0,minOrientationRatio=Infinity;
  for(let i=0;i<=40;i++){
    const v=i/40,reference=jet(target,targetU,v);
    update(original,jet(before,end,v,sign),reference);
    update(result,jet(after,end,v,sign),reference);
    for(const u of protectedU){
      before.D0(u,v,p);const position=tuple(p);
      after.D0(u,v,p);
      protectedDriftMm=Math.max(protectedDriftMm,distance(position,tuple(p)));
    }
    const jacobian=(surface,u)=>{
      surface.D1(u,v,p,vectors[0],vectors[1]);
      return cross(tuple(vectors[0]),tuple(vectors[1]));
    };
    for(let j=0;j<=16;j++){
      const u=cut+(end-cut)*j/16,a=jacobian(before,u),b=jacobian(after,u);
      minOrientationRatio=Math.min(minOrientationRatio,dot(a,b)/dot(a,a));
    }
  }
  return {before:original,after:result,protectedDriftMm,minOrientationRatio};
}

// Bound the elevated net and V knot union before native allocation.
function alignBasis(A,B,oc,hold){
  const degree=Math.max(A.VDegree(),B.VDegree());
  const count=(s,axis,d)=>s['Nb'+axis+'Poles']()+(d-s[axis+'Degree']())*(s['Nb'+axis+'Knots']()-1);
  const columns=count(A,'V',degree)+count(B,'V',degree)-degree-1;
  const rows=Math.max(count(A,'U',Math.max(5,A.UDegree()))+Math.max(3,A.UDegree()-2),
    count(B,'U',Math.max(2,B.UDegree())));
  need(rows*columns<=50000,'统一曲面基函数后控制网超出匹配容量。');
  mergeBasis(A,B,oc,hold);
}

function aggregate(boundaries,key){
  const records=boundaries.map(row=>row[key]);
  const max=field=>Math.max(...records.map(row=>row[field]));
  return {basis:'sampled',validSamples:records.reduce((sum,row)=>sum+row.validSamples,0),
    maxGapMm:max('maxGapMm'),maxAngleDeg:max('maxAngleDeg'),maxCurvatureDeltaPerMm:max('maxCurvatureDeltaPerMm')};
}

export function matchSurface(sources,params,cad) {
  const {a,b,match,pairing,toleranceMm=.01}=params;
  const order=['G0','G1','G2'].indexOf(a.continuity);
  need(match&&!params.sharedTrim&&params.tension===undefined&&order>=0&&a.continuity===b.continuity&&
    a.refIndex!==b.refIndex&&['direct','reverse'].includes(pairing),'匹配须选择两张独立面、相同接续级别，不使用退让或过渡张力。');
  const {strength,influenceMm,opposite}=match;
  if(opposite!==undefined)need(opposite?.target&&opposite.edgeId!==a.edgeId&&
    ![a.refIndex,b.refIndex].includes(opposite.target.refIndex)&&opposite.target.continuity===a.continuity&&
    ['direct','reverse'].includes(opposite.pairing),'对边须选取第三张独立参考面，且两侧的接续级别须一致。');
  need(Number.isFinite(strength)&&strength>=.01&&strength<=1&&Number.isFinite(influenceMm)&&influenceMm>=.05&&influenceMm<=60,
    '匹配强度须为 0.01–1，作用宽度须为 0.05–60 mm。');
  const {hold,close}=scope(),oc=cad.getOC(),cache=new Map();
  try{
    function readChart(ref,side,allowTrimChart){
      const face=readShape(sources,ref,'faces',hold,cache),edge=readShape(sources,ref,'edges',hold,cache);
      // fittedSurface deliberately wraps its single face in a compound.
      const source=sources[ref.refIndex],boundaries=face.edges.map(hold);
      need(source.faces.map(hold).length===1&&!source.solids.map(hold).length&&
        source.edges.map(hold).length===boundaries.length&&boundaries.some(e=>e.isSame(edge)),
        '请选择独立 B 样条面的完整外环边。');
      const data=chart(face,edge,side,cad,oc,hold,{allowRational:true,allowTrim:true,allowTrimChart});
      const s=data.surface;
      need(s.NbVPoles()<=512&&s.NbUPoles()<=512&&s.UDegree()<=12&&s.VDegree()<=12,
        '单边匹配控制网或次数超出容量。');
      return {...data,flip:(face.orientation==='backward')!==data.reversed};
    }
    function pair(source,reference,direction,primary){
      const src=primary?.trim?.region?
        oppositeTrimChart(primary,readShape(sources,source,'edges',hold,cache),{cad,oc,hold}):readChart(source,0,!primary);
      const dst=readChart(reference,1,!opposite||Boolean(src.trim?.region));
      if((src.edgeForward!==dst.edgeForward)!==(direction==='reverse'))dst.surface.VReverse();
      if(primary?.trim?.region)src.chartReport=verifyOppositeLaw(src,dst,hold);
      const {cut,...influence}=locateSetback(src,influenceMm,0,1);
      return {src,dst,source,reference,pairing:direction,cut,influence};
    }
    const first=pair(a,b,pairing),left=first.src,A=left.surface;
    const pairs=[first];
    let protectedU=[left.U1,first.cut];
    if(opposite){
      const other=pair({...a,edgeId:opposite.edgeId},opposite.target,opposite.pairing,left);
      need(other.src.exchange===left.exchange&&other.src.reversed!==left.reversed,
        '第二条匹配边须与第一条边相对，不能共用端点。');
      const secondCut=left.U1+left.U2-other.cut;
      need(secondCut+1e-9<first.cut,'两侧匹配带重叠，请减小影响宽度。');
      protectedU=[secondCut,(secondCut+first.cut)/2,first.cut];
      pairs.push(other);
    }
    // Reverse only a detached working surface. The two compact correction
    // bands do not meet. Both are checked on the final face, in its own UV.
    alignBasis(A,first.dst.surface,oc,hold);
    const before=hold(new oc.Geom_BSplineSurface(A));
    first.shift=adjust(A,first.dst.surface,first.cut,order,strength,oc,hold);
    if(opposite){
      const other=pairs[1];
      A.UReverse();
      alignBasis(A,other.dst.surface,oc,hold);
      other.shift=adjust(A,other.dst.surface,other.cut,order,strength,oc,hold);
      A.UReverse();
    }
    const holes=left.trim?.holes.length?restoreMatchHoles(left,protectedU,{cad,oc,hold}):null;
    const built=holes?.face??faceOf(A,{cad,oc,hold});
    const face=left.flip?hold(cad.cast(built.wrapped.Reversed())):built;
    const finalSurface=hold(new oc.BRepAdaptor_Surface(face.wrapped,true));
    const boundaries=pairs.map(({source,reference,pairing,dst,cut,influence,shift},index)=>{
      const measured=measure(before,finalSurface,dst.surface,{end:index?left.U1:left.U2,sign:index?-1:1,
        cut:index?protectedU[0]:cut,targetU:dst.U1,protectedU},oc,hold);
      const {after,protectedDriftMm,minOrientationRatio}=measured;
      const reached=after.maxGapMm<=toleranceMm&&(order<1||after.maxAngleDeg<=.1)&&
        (order<2||after.maxCurvatureDeltaPerMm<=.001)&&protectedDriftMm<=1e-6&&minOrientationRatio>.04;
      return {source,reference,pairing,influence,maxControlShiftMm:shift,reached,...measured};
    });
    const reached=boundaries.every(row=>row.reached);
    const report={kind:'surface-match',continuity:a.continuity,strength,rational:A.IsURational()||A.IsVRational(),
      trim:{sourceChart:left.chartReport??null,referenceChart:first.dst.chartReport??null,
        oppositeChart:pairs[1]?.src.chartReport??null,
        loops:holes?.loops??[],referenceHoleCount:first.dst.trim?.holes.length??0,
        sourceHoleCount:left.trim?.holes.length??0,maxHoleDriftMm:holes?.maxHoleDriftMm??null,
        holeEdgeCount:holes?.holeEdgeCount??0,trimmedReferenceCount:pairs.filter(p=>p.dst.trim).length},
      ...boundaries[0],reached,boundaries,before:aggregate(boundaries,'before'),after:aggregate(boundaries,'after'),
      maxControlShiftMm:Math.max(...boundaries.map(row=>row.maxControlShiftMm)),
      minOrientationRatio:Math.min(...boundaries.map(row=>row.minOrientationRatio))};
    if(!reached)
      throw Object.assign(new Error('匹配未通过接缝、保护边或翻折检查，保留原面。'),{code:'FREEFORM_TOLERANCE',report});
    const output=face.clone();
    output.freeformReport=report;
    return output;
  }finally{close();}
}
