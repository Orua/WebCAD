import {offsetSplineControls} from './precision-fit.js';
import {tuple,sub,distance} from '../modeling/freeform/exact-input.js';

function requireFit(condition,message,details){
  if(!condition)throw Object.assign(new Error(message),{code:'WORKBENCH_PATCH_INVALID',details});
}

// Fit the opposite constant-V rims of one rectangular patch. Both use
// the original aperture, in its original parameterization. Do not edit
// shared surfaces, copy the patch before inserting knots or moving poles.
export function matchPatchRims(cad,face,support,trims,options,hold){
  const oc=cad.getOC(),{vMinEdge,vMaxEdge,maxPoleShiftMm}=options;
  requireFit(trims.length===4 && [vMinEdge,vMaxEdge].every(i=>Number.isInteger(i)&&i>=0&&i<4)&&
    Math.abs(vMinEdge-vMaxEdge)===2 && Number.isFinite(maxPoleShiftMm)&&maxPoleShiftMm>0&&maxPoleShiftMm<=.00005,
    '需要四段开口、两条相对的边和有效的控制点位移上限。');
  requireFit(face.geomType==='BSPLINE_SURFACE'&&hold(face.wrapped.Location()).IsIdentity()&&face.edges.map(hold).length===4,
    '补片须为未变换的矩形样条面。');
  const source=hold(new oc.BRepAdaptor_Surface(face.wrapped,true));
  const copy=hold(new oc.BRepBuilderAPI_Transform(face.wrapped,hold(new oc.gp_Trsf()),true,false));
  const cloned=hold(cad.cast(copy.Shape()));
  const b=hold(hold(new oc.BRepAdaptor_Surface(cloned.wrapped,true)).BSpline());
  const lo=source.FirstUParameter(),hi=source.LastUParameter(),nv=b.NbVPoles();
  const low=source.FirstVParameter(),high=source.LastVParameter();
  requireFit(!b.IsURational()&&!b.IsVRational()&&!b.IsUPeriodic()&&!b.IsVPeriodic()&&
    b.UDegree()>=3&&b.VDegree()>=3&&nv>=7&&lo===b.UKnot(1)&&hi===b.UKnot(b.NbUKnots())&&
    low===b.VKnot(1)&&high===b.VKnot(b.NbVKnots())&&
    b.UMultiplicity(1)===b.UDegree()+1&&b.UMultiplicity(b.NbUKnots())===b.UDegree()+1&&
    b.VMultiplicity(1)===b.VDegree()+1&&b.VMultiplicity(b.NbVKnots())===b.VDegree()+1,
    '补片须为非有理、非周期、两向至少三次且两端夹持的完整样条面。');
  const vKnots=hold(b.VKnotSequence());
  const protectedV=[vKnots.Value(b.VDegree()+4),vKnots.Value(nv-2)];
  requireFit(protectedV[1]>protectedV[0],'补片两侧带宽没有留下独立的中段。');
  const ks=Array.from({length:b.NbUKnots()},(_,i)=>b.UKnot(i+1));
  const projected=b.NbUPoles()+4*(ks.length-1)+13*Math.min(ks.length-1,2);
  requireFit(projected<=480&&projected*nv<=32768,'补片局部插结超过控制网预算。',{projected,nv});
  // End spans lack neighbours on one side and need finer resolution.
  for(let i=1;i<ks.length;i++){
    const count=i===1||i===ks.length-1?18:5;
    for(let j=1;j<count;j++)b.InsertUKnot(ks[i-1]+(ks[i]-ks[i-1])*j/count,1,1e-13,false);
  }
  const q=hold(new oc.gp_Pnt()),p=hold(new oc.gp_Pnt()),uv=hold(new oc.gp_Pnt2d());
  const rims=[];
  for(const [v,edgeIndex,row,step] of [[low,vMinEdge,1,1],[high,vMaxEdge,nv,-1]]){
    const trim=trims[edgeIndex],axis=hold(b.VIso(v));
    const target=t=>{
      trim.D0(trim.FirstParameter()+(trim.LastParameter()-trim.FirstParameter())*t,uv);
      support.D0(uv.X(),uv.Y(),q);
      return tuple(q);
    };
    const exact=u=>{source.D0(u,v,p);return tuple(p);};
    const errors=[0,1].map(i=>Math.max(distance(target(i),exact(lo)),distance(target(1-i),exact(hi))));
    requireFit(errors.filter(x=>x<=1e-7).length===1,'无法按端点唯一匹配补片和开口。',{edgeIndex,errors});
    const reversed=errors[1]<errors[0];
    const goal=u=>target(reversed?(hi-u)/(hi-lo):(u-lo)/(hi-lo));
    const controls=offsetSplineControls(axis,u=>sub(goal(u),exact(u)),()=>[0,0,0]);
    requireFit(controls&&controls.length===b.NbUPoles(),'无法在补片原参数域中求解位移。',{edgeIndex});
    const bound=Math.max(...controls.map(d=>Math.hypot(...d)));
    requireFit(bound<=maxPoleShiftMm,'接补所需位移超过上限。',{edgeIndex,requiredMm:bound,maxPoleShiftMm});
    // Equal shifts preserve the first two derivatives across each rim.
    // Fix both end columns so the remaining two edges stay unchanged.
    for(let i=2;i<b.NbUPoles();i++)for(let j=0;j<3;j++){
      const index=row+j*step,pt=b.Pole(i,index);
      try{pt.SetCoord(...tuple(pt).map((x,k)=>x+controls[i-1][k]));b.SetPole(i,index,pt);}
      finally{pt.delete();}
    }
    let beforeGapMm=0,afterGapMm=0,worstU=lo;
    for(let k=0;k<=8192;k++){
      const u=lo+(hi-lo)*k/8192,reference=goal(u);
      beforeGapMm=Math.max(beforeGapMm,distance(exact(u),reference));
      b.D0(u,v,p);
      const gap=distance(tuple(p),reference);
      requireFit(Number.isFinite(gap),'补片偏差无法量测。',{edgeIndex,u});
      if(gap>afterGapMm){afterGapMm=gap;worstU=u;}
    }
    requireFit(afterGapMm<=1e-7,'贴合后的补片边界仍超差。',{edgeIndex,beforeGapMm,afterGapMm,worstU});
    rims.push({edgeIndex,v,reversed,beforeGapMm,afterGapMm,worstU,poleBoundMm:bound,samples:8193});
  }
  const maker=hold(new oc.BRepBuilderAPI_MakeFace(b,1e-7));
  requireFit(maker.IsDone(),'无法从修正后的控制网创建补片。');
  const patch=hold(cad.cast(maker.Face()));
  patch.wrapped.Orientation(face.wrapped.Orientation());
  return {patch,report:{protectedV,rims,maxPoleShiftMm,refinedUPoles:b.NbUPoles()}};
}
