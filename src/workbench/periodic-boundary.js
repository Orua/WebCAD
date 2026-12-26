import {scope,tuple,sub} from '../modeling/freeform/exact-input.js';
import {edgeSupportSampler} from './repair-pcurve.js';
import {basisAt} from './precision-fit.js';
import {precisionFailure} from './local-region.js';

function requireFit(ok,message,details) {
  if(!ok)precisionFailure('WORKBENCH_PCURVE_REPAIR_FAILED',message,details);
}

// Greville collocation on a periodic basis. The extended knot sequence
// includes the wrapped support on both ends, while the poles occur once.
function periodicOffsets(surface,displacement,hold){
  const p=surface.VDegree(),n=surface.NbVPoles(),seq=hold(surface.VKnotSequence());
  const knots=Array.from({length:seq.Length()},(_,i)=>seq.Value(1+i));
  requireFit(n<=512&&p>=3&&knots.length===n+2*p+1,'周期控制网超出当前支持范围');
  const begin=knots[p],period=knots[n+p]-begin;
  const rhs=[];
  const rows=Array.from({length:n},(_,i)=>{
    let t=knots.slice(i+1,i+p+1).reduce((a,b)=>a+b,0)/p;
    if(t<begin)t+=period;
    if(t>=begin+period)t-=period;
    const {first,w}=basisAt(knots,p,n+p,t);
    const row=new Float64Array(n);
    w.forEach((weight,j)=>{row[(first+j)%n]+=weight;});
    rhs.push(displacement(t));
    return row;
  });
  for(let i=0;i<n;i++){
    let pivot=i;
    for(let j=i+1;j<n;j++)if(Math.abs(rows[j][i])>Math.abs(rows[pivot][i]))pivot=j;
    requireFit(Math.abs(rows[pivot][i])>1e-12,'周期边拟合矩阵退化');
    [rows[i],rows[pivot]]=[rows[pivot],rows[i]];
    [rhs[i],rhs[pivot]]=[rhs[pivot],rhs[i]];
    for(let j=i+1;j<n;j++){
      const factor=rows[j][i]/rows[i][i];
      if(!factor)continue;
      for(let k=i+1;k<n;k++)rows[j][k]-=factor*rows[i][k];
      for(let k=0;k<3;k++)rhs[j][k]-=factor*rhs[i][k];
    }
  }
  for(let i=n-1;i>=0;i--){
    for(let j=i+1;j<n;j++)if(rows[i][j])for(let k=0;k<3;k++)rhs[i][k]-=rows[i][j]*rhs[j][k];
    for(let k=0;k<3;k++)rhs[i][k]/=rows[i][i];
  }
  return rhs;
}

function fitStrip(b,reader,u,width,maxShiftMm,oc,hold) {
  const {from,to}=reader;
  const trajectory=hold(reader.curve.BSpline());
  const span=trajectory.NbKnots()-1;
  requireFit(span>0&&span<=80,'空间边结点过多');
  for(let i=1;i<=span;i++){
    const lo=trajectory.Knot(i),hi=trajectory.Knot(i+1);
    for(let j=0;j<6;j++){
      const t=lo+(hi-lo)*j/6;
      if(t>from&&t<to)b.InsertVKnot(t,1,1e-12,false);
    }
  }
  for(const k of [-1,-.5,.5,1])b.InsertUKnot(u+k*width,b.UDegree()-2,1e-12,false);
  const seq=hold(b.UKnotSequence());
  const residual=t=>{
    const p=b.Value(u,t);
    try{return sub(reader.point(t).point,tuple(p));}finally{p.delete();}
  };
  const anchor=residual(from);
  const moves=periodicOffsets(b,t=>sub(residual(t),anchor),hold);
  const maxPoleShiftMm=Math.max(...moves.map(v=>Math.hypot(...v)));
  requireFit(maxPoleShiftMm<=maxShiftMm,'局部修正超过允许的控制点位移',{maxPoleShiftMm,maxShiftMm});
  // Non-rational partition of unity bounds position change everywhere
  // by the largest pole displacement. No basis outside the strip moves.
  const rows=[];
  for(let i=1;i<=b.NbUPoles();i++){
    const left=seq.Value(i),right=seq.Value(i+b.UDegree()+1);
    if(left<u-width||right>u+width||left>=u||right<=u)continue;
    rows.push(i);
    for(let j=1;j<=b.NbVPoles();j++){
      const pt=b.Pole(i,j);
      try{pt.SetCoord(...tuple(pt).map((x,k)=>x+moves[j-1][k]));b.SetPole(i,j,pt);}finally{pt.delete();}
    }
  }
  requireFit(rows.length>0,'选定范围不能容纳局部修正');
  return {maxPoleShiftMm,rowCount:rows.length,vCount:b.NbVPoles()};
}
function chooseBoundary(face,surface,oc,hold){
  const found=[];
  for(const edge of face.edges.map(hold)){
    if(edge.geomType!=='BSPLINE_CURVE'||oc.BRep_Tool.Degenerated(edge.wrapped))continue;
    const reader=edgeSupportSampler(edge,face,oc,hold);
    const {curve,line,from,to}=reader;
    if(!curve.IsPeriodic()||Math.abs(to-from-surface.VPeriod())>1e-10||
       Math.abs(line.FirstParameter()-from)>1e-10||Math.abs(line.LastParameter()-to)>1e-10)continue;
    const u=reader.point(from).uv[0],tolerance=oc.BRep_Tool.Tolerance(edge.wrapped);
    let peak=0,worst,eligible=true;
    for(let i=0;i<=1200;i++){
      const t=from+(to-from)*i/1200,row=reader.point(t);
      if(Math.abs(row.uv[0]-u)>1e-10||Math.abs(row.uv[1]-t)>1e-10){eligible=false;break;}
      if(row.actualGap>peak){peak=row.actualGap;worst=row.point;}
    }
    if(eligible&&peak>tolerance)found.push({reader,edge,u,tolerance,peak,worst});
  }
  requireFit(found.length===1,'未找到唯一超差的等 U 周期边',{candidates:found.length});
  return found[0];
}

// Re-read a private B-Rep snapshot so even a native in-place pole edit
// cannot touch shared source geometry, undo data or an upstream instance.
export function matchPeriodicBoundary(cad,source,{halfWidthU,maxShiftMm,expectedEdges}){
  const oc=cad.getOC(),{hold,close}=scope();
  try{
    requireFit(Number.isFinite(maxShiftMm)&&maxShiftMm>0&&maxShiftMm<=1e-5&&
      Number.isFinite(halfWidthU)&&halfWidthU>0&&Number.isInteger(expectedEdges)&&expectedEdges>=1&&expectedEdges<=8,
      '请指定带宽、控制点位移上限和预期边数');
    const shape=hold(cad.deserializeShape(source.serialize()));
    requireFit(shape.solids.map(hold).length===1,'局部修正只接受一个闭合实体');
    const faces=shape.faces.map(hold),edges=shape.edges.map(hold);
    const check=hold(new oc.BRepCheck_Analyzer(shape.wrapped,true,false,true));
    const failed=faces.flatMap((face,i)=>check.IsValid(face.wrapped)?[]:[i]);
    requireFit(failed.length===expectedEdges,'严格检查的失败面数量与预期不符',{expectedEdges,failed});
    const repairs=[];
    for(const faceId of failed){
      const face=faces[faceId],b=hold(oc.BRep_Tool.Surface(face.wrapped));
      requireFit(face.geomType==='BSPLINE_SURFACE'&&hold(face.wrapped.Location()).IsIdentity()&&
        !b.IsURational()&&!b.IsVRational()&&!b.IsUPeriodic()&&b.IsVPeriodic()&&b.UDegree()>=5&&
        b.NbUPoles()<=256&&b.NbVPoles()<=128,'要求无定位变换、非有理、仅 V 周期的样条支撑面',{faceId});
      const {reader,edge,u,tolerance,peak,worst}=chooseBoundary(face,b,oc,hold);
      const edgeId=edges.findIndex(other=>other.isSame(edge));
      requireFit(u-halfWidthU>b.UKnot(1)&&u+halfWidthU<b.UKnot(b.NbUKnots()),'指定带宽越过原面参数边界',{faceId,u});
      const changes=fitStrip(b,reader,u,halfWidthU,maxShiftMm,oc,hold);
      const probe=edgeSupportSampler(edge,face,oc,hold);
      let after=0;
      for(let i=0;i<=4800;i++)after=Math.max(after,probe.point(probe.from+(probe.to-probe.from)*i/4800).actualGap);
      requireFit(after<=tolerance&&oc.BRep_Tool.Tolerance(edge.wrapped)===tolerance,
        '局部支撑面未达到原边公差',{faceId,edgeId,before:peak,after,tolerance});
      repairs.push({faceId,edgeId,uRange:[u-halfWidthU,u+halfWidthU],...changes,
        beforeGapMm:peak,afterGapMm:after,edgeToleranceMm:tolerance,atMm:worst});
    }
    const strict=hold(new oc.BRepCheck_Analyzer(shape.wrapped,true,false,true));
    requireFit(strict.IsValid(),'修正后的实体严格检查未通过',{failed,repairs});
    return {shape:shape.clone(),report:{strictValid:true,repairs,
      maxPoleShiftMm:Math.max(...repairs.map(x=>x.maxPoleShiftMm)),
      maxGapMm:Math.max(...repairs.map(x=>x.afterGapMm))}};
  }finally{close();}
}
