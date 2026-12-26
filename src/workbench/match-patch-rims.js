import {offsetSplineControls} from './precision-fit.js';
import {tuple,sub,distance} from '../modeling/freeform/exact-input.js';

function requireFit(condition,message,details){
  if(!condition)throw Object.assign(new Error(message),{code:'WORKBENCH_PATCH_INVALID',details});
}

function rimProjector(oc,trim,support,edgeIndex,hold){
  const from=trim.FirstParameter(),to=trim.LastParameter();
  const maker=hold(new oc.BRepBuilderAPI_MakeEdge(trim,support,from,to));
  requireFit(maker.IsDone(),'无法构造开口的三维边界。',{edgeIndex});
  const edge=hold(maker.Edge());
  requireFit(oc.BRepLib.BuildCurve3d(edge,1e-9,oc.GeomAbs_Shape.GeomAbs_C1,14,512),
    '无法精确测量开口边界。',{edgeIndex});
  const curve=hold(new oc.BRepAdaptor_Curve(edge));
  const projector=hold(new oc.GeomAPI_ProjectPointOnCurve());
  const data=oc.BRep_Tool.Curve(edge);
  try{projector.Init(data.returnValue,from,to);}finally{data[Symbol.dispose]();}
  const uv=hold(new oc.gp_Pnt2d()),onSurface=hold(new oc.gp_Pnt()),onCurve=hold(new oc.gp_Pnt());
  const target=t=>{
    trim.D0(t,uv);
    support.D0(uv.X(),uv.Y(),onSurface);
    return tuple(onSurface);
  };
  return {from,to,target,project(point,u){
    projector.Perform(point);
    const count=projector.NbPoints();
    requireFit(count>0,'无法把补片边界唯一投影到开口。',{edgeIndex,u});
    const t=projector.LowerDistanceParameter(),projectedGap=projector.LowerDistance();
    requireFit(Number.isFinite(t)&&t>=from&&t<=to,'投影落在开口边界范围之外。',{edgeIndex,u});
    for(let i=1;i<=count;i++){
      requireFit(Math.abs(projector.Parameter(i)-t)<=(to-from)*1e-8||
        projector.Distance(i)>projectedGap+1e-9,'开口边界存在多个等距投影。',{edgeIndex,u});
    }
    const reference=target(t);
    curve.D0(t,onCurve);
    requireFit(distance(reference,tuple(onCurve))<=1e-8,'开口的三维边界与原裁线未对齐。',{edgeIndex,u});
    return {t,reference};
  }};
}

// Fit the opposite constant-V rims of one rectangular patch. Both use
// the original aperture and geometric projection in world coordinates.
// Copy the patch before inserting knots or moving poles.
export function matchPatchRims(cad,face,support,trims,options,hold){
  const oc=cad.getOC(),{vMinEdge,vMaxEdge,maxPoleShiftMm}=options;
  requireFit(trims.length===4 && [vMinEdge,vMaxEdge].every(i=>Number.isInteger(i)&&i>=0&&i<4)&&
    Math.abs(vMinEdge-vMaxEdge)===2 && Number.isFinite(maxPoleShiftMm)&&maxPoleShiftMm>0&&maxPoleShiftMm<=.00005,
    '需要四段开口、两条相对的边和有效的控制点位移上限。');
  requireFit(face.geomType==='BSPLINE_SURFACE'&&hold(face.wrapped.Location()).IsIdentity()&&face.edges.map(hold).length===4,
    '补片须为未变换的矩形样条面。');
  const source=hold(new oc.BRepAdaptor_Surface(face.wrapped,true));
  const basis=hold(source.BSpline());
  const lo=source.FirstUParameter(),hi=source.LastUParameter(),nv=basis.NbVPoles();
  const low=source.FirstVParameter(),high=source.LastVParameter();
  requireFit(!basis.IsURational()&&!basis.IsVRational()&&!basis.IsUPeriodic()&&!basis.IsVPeriodic()&&
    basis.UDegree()>=3&&basis.VDegree()>=3&&nv>=7&&lo===basis.UKnot(1)&&hi===basis.UKnot(basis.NbUKnots())&&
    low===basis.VKnot(1)&&high===basis.VKnot(basis.NbVKnots())&&
    basis.UMultiplicity(1)===basis.UDegree()+1&&basis.UMultiplicity(basis.NbUKnots())===basis.UDegree()+1&&
    basis.VMultiplicity(1)===basis.VDegree()+1&&basis.VMultiplicity(basis.NbVKnots())===basis.VDegree()+1,
    '补片须为非有理、非周期、两向至少三次且两端夹持的完整样条面。');
  const vKnots=hold(basis.VKnotSequence());
  const protectedV=[vKnots.Value(basis.VDegree()+4),vKnots.Value(nv-2)];
  requireFit(protectedV[1]>protectedV[0],'补片两侧带宽没有留下独立的中段。');
  const gapLimit=1e-7, intervals=8192;
  const p=hold(new oc.gp_Pnt());
  const matches=[[low,vMinEdge,1,1],[high,vMaxEdge,nv,-1]].map(([v,edgeIndex,row,step])=>{
    const {from,to,target,project}=rimProjector(oc,trims[edgeIndex],support,edgeIndex,hold);
    const exact=u=>{source.D0(u,v,p);return tuple(p);};
    const errors=[[from,to],[to,from]].map(([a,b])=>Math.max(distance(target(a),exact(lo)),distance(target(b),exact(hi))));
    requireFit(errors.filter(x=>x<=1e-7).length===1,'无法按端点唯一匹配补片和开口。',{edgeIndex,errors});
    const reversed=errors[1]<errors[0];
    const start=reversed?to:from,end=reversed?from:to;
    const sample=u=>{
      const original=exact(u);
      if(u===lo||u===hi){
        const t=u===lo?start:end;
        return {original,t,reference:target(t)};
      }
      return {original,...project(p,u)};
    };
    let beforeGapMm=0,worstU=lo,lastFraction=0;
    const stations=Array.from({length:intervals+1},(_,k)=>{
      const u=k===intervals?hi:lo+(hi-lo)*k/intervals;
      const {original,reference,t}=sample(u),fraction=(t-start)/(end-start);
      requireFit(fraction>=lastFraction-1e-10,'补片边界沿开口投影时出现折返。',{edgeIndex,u});
      lastFraction=fraction;
      const gap=distance(original,reference);
      requireFit(Number.isFinite(gap),'补片偏差无法量测。',{edgeIndex,u});
      if(gap>beforeGapMm){beforeGapMm=gap;worstU=u;}
      return {u,reference};
    });
    const report={edgeIndex,v,reversed,beforeGapMm,afterGapMm:beforeGapMm,worstU,poleBoundMm:0,samples:stations.length};
    return {row,step,sample,stations,report};
  });
  const report={protectedV,rims:matches.map(match=>match.report),maxPoleShiftMm,refinedUPoles:basis.NbUPoles()};
  // An already matching patch retains its exact representation. Inserting
  // knots for a zero displacement can still change sewing's pcurve fit.
  if(matches.every(match=>match.report.beforeGapMm<=gapLimit))return {patch:face,report};

  const ks=Array.from({length:basis.NbUKnots()},(_,i)=>basis.UKnot(i+1));
  const projected=basis.NbUPoles()+4*(ks.length-1)+13*Math.min(ks.length-1,2);
  requireFit(projected<=480&&projected*nv<=32768,'补片局部插结超过控制网预算。',{projected,nv});
  const b=hold(new oc.Geom_BSplineSurface(basis));
  // End spans lack neighbours on one side and need finer resolution.
  for(let i=1;i<ks.length;i++){
    const count=i===1||i===ks.length-1?18:5;
    for(let j=1;j<count;j++)b.InsertUKnot(ks[i-1]+(ks[i]-ks[i-1])*j/count,1,1e-13,false);
  }
  for(const {row,step,sample,report:rim} of matches){
    if(rim.beforeGapMm<=gapLimit)continue;
    const {v,edgeIndex}=rim,axis=hold(b.VIso(v));
    const controls=offsetSplineControls(axis,u=>{
      const {reference,original}=sample(u);
      return sub(reference,original);
    },()=>[0,0,0]);
    requireFit(controls&&controls.length===b.NbUPoles(),'无法在补片原参数域中求解位移。',{edgeIndex});
    const bound=Math.max(...controls.map(d=>Math.hypot(...d)));
    requireFit(bound<=maxPoleShiftMm,'接补所需位移超过上限。',{edgeIndex,requiredMm:bound,maxPoleShiftMm});
    rim.poleBoundMm=bound;
    // Equal shifts preserve the first two derivatives across each rim.
    // Fix both end columns so the remaining two edges stay unchanged.
    for(let i=2;i<b.NbUPoles();i++)for(let j=0;j<3;j++){
      const index=row+j*step,pt=b.Pole(i,index);
      try{pt.SetCoord(...tuple(pt).map((x,k)=>x+controls[i-1][k]));b.SetPole(i,index,pt);}
      finally{pt.delete();}
    }
  }
  for(const {stations,report:rim} of matches){
    const {v,edgeIndex,beforeGapMm}=rim;
    let afterGapMm=0,worstU=lo;
    for(const {u,reference} of stations){
      b.D0(u,v,p);
      const gap=distance(tuple(p),reference);
      requireFit(Number.isFinite(gap),'补片偏差无法量测。',{edgeIndex,u});
      if(gap>afterGapMm){afterGapMm=gap;worstU=u;}
    }
    requireFit(afterGapMm<=gapLimit,'贴合后的补片边界仍超差。',{edgeIndex,beforeGapMm,afterGapMm,worstU});
    Object.assign(rim,{afterGapMm,worstU});
  }
  const maker=hold(new oc.BRepBuilderAPI_MakeFace(b,1e-7));
  requireFit(maker.IsDone(),'无法从修正后的控制网创建补片。');
  const patch=hold(cad.cast(maker.Face()));
  patch.wrapped.Orientation(face.wrapped.Orientation());
  return {patch,report:{...report,refinedUPoles:b.NbUPoles()}};
}
