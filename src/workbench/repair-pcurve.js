import {scope,add,scale,tuple,distance,dot,sub,norm,lerp} from '../modeling/freeform/exact-input.js';
import {fitCubicSpans,offsetSplineControls} from './precision-fit.js';
import {makeParameterSpline,precisionFailure} from './local-region.js';

const fail=(message,details)=>precisionFailure('WORKBENCH_PCURVE_REPAIR_FAILED',message,details);

function frame(s,u,p,vectors){
  s.D2(...u,p,...vectors);
  return [tuple(p),...vectors.map(tuple)];
}

// The optimum stays in the same local chart. Differentiate the closest-point
// equations to form a pcurve with the original three-dimensional edge parameter.
export function projectAlongEdge(surface,guess,point,tangent,p,vectors){
  const u=[...guess];
  let [position,...d]=frame(surface,u,p,vectors);
  let residual=sub(position,point);
  const solve=rhs=>{
    const [A,B,aa,bb,ab]=d;
    const x=dot(A,A)+dot(residual,aa),y=dot(B,B)+dot(residual,bb),z=dot(A,B)+dot(residual,ab);
    const den=x*y-z*z;
    if(!Number.isFinite(den)||!(den>1e-18*Math.max(1,x*y)))return null;
    return [(y*rhs[0]-z*rhs[1])/den,(x*rhs[1]-z*rhs[0])/den];
  };
  for(let i=0;i<14&&norm(residual)>1e-12;i++){
    const [A,B]=d, step=solve([-dot(A,residual),-dot(B,residual)]);
    if(!step||norm(step)<1e-14)break;
    let accepted=false;
    for(const f of [1,.5,.25,.125]){
      const next=u.map((v,j)=>v+step[j]*f),[q,...derivatives]=frame(surface,next,p,vectors),r=sub(q,point);
      if(norm(r)<norm(residual)){
        u.splice(0,2,...next);d=derivatives;residual=r;position=q;accepted=true;
        break;
      }
    }
    if(!accepted)break;
  }
  const [A,B]=d;
  return {uv:u,gap:norm(residual),dUv:solve([dot(A,tangent),dot(B,tangent)]),du:A,dv:B,point:position};
}

export function edgeSupportSampler(edge,face,oc,hold){
  const curve=hold(new oc.BRepAdaptor_Curve(edge.wrapped));
  const line=hold(new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped));
  const surface=hold(new oc.BRepAdaptor_Surface(face.wrapped,false));
  const p=hold(new oc.gp_Pnt()),q=hold(new oc.gp_Pnt()),uv=hold(new oc.gp_Pnt2d());
  const velocities=Array.from({length:5},()=>hold(new oc.gp_Vec()));
  const from=curve.FirstParameter(),to=curve.LastParameter(),a=line.FirstParameter(),b=line.LastParameter();
  const base=t=>{
    curve.D1(t,p,velocities[0]);
    line.D0(a+(b-a)*(t-from)/(to-from),uv);
    return {point:tuple(p),tangent:tuple(velocities[0]),uv:[uv.X(),uv.Y()]};
  };
  const gap=(t,u)=>{
    curve.D0(t,p);
    surface.D0(...u,q);
    return p.Distance(q);
  };
  const point=t=>{
    const old=base(t);
    return {...old,actualGap:gap(t,old.uv)};
  };
  const solve=t=>{
    const row=base(t);
    return {...projectAlongEdge(surface,row.uv,row.point,row.tangent,q,velocities),edgePoint:row.point,edgeTangent:row.tangent};
  };
  return {from,to,curve,line,point,solve,gap};
}

function intervalKnots(reader,oc,hold){
  const knots=[];
  for(const edge of [reader.curve,reader.line]){
    if(edge.GetType()!==oc.GeomAbs_CurveType.GeomAbs_BSplineCurve)continue;
    const bs=hold(edge.BSpline()),lo=edge.FirstParameter(),span=edge.LastParameter()-lo;
    for(let i=1;i<=bs.NbKnots();i++){
      const t=(bs.Knot(i)-lo)/span;
      if(t>1e-10&&t<1-1e-10)knots.push(reader.from+(reader.to-reader.from)*t);
    }
  }
  const ordered=[reader.from,...knots.sort((a,b)=>a-b),reader.to];
  return ordered.filter((t,i)=>i===0||t-ordered[i-1]>(reader.to-reader.from)*1e-9);
}

function shiftPcurveBasis(reader,points,sample,limit,oc,hold){
  if(reader.line.GetType()!==oc.GeomAbs_CurveType.GeomAbs_BSplineCurve ||
      Math.abs(reader.line.FirstParameter()-reader.from)>1e-11||Math.abs(reader.line.LastParameter()-reader.to)>1e-11)return;
  const basis=hold(reader.line.BSpline());
  if(basis.IsPeriodic()||basis.NbPoles()>410)return;
  const candidate=hold(new oc.Geom2d_BSplineCurve(basis));
  const [first,last]=[candidate.FirstParameter(),candidate.LastParameter()];
  if(reader.from<first-1e-11||reader.to>last+1e-11)return;
  if(reader.from>first+1e-12||reader.to<last-1e-12)candidate.Segment(reader.from,reader.to,1e-12);
  const existing=Array.from({length:candidate.NbKnots()},(_,i)=>candidate.Knot(i+1));
  const planned=Array.from({length:47},(_,i)=>reader.from+(reader.to-reader.from)*(i+1)/48)
    .filter(t=>existing.every(x=>Math.abs(x-t)>1e-9));
  if(planned.length){
    const K=hold(new oc.NCollection_Array1_double(1,planned.length)),M=hold(new oc.NCollection_Array1_int(1,planned.length));
    planned.forEach((t,i)=>{K.SetValue(i+1,t);M.SetValue(i+1,1);});
    candidate.InsertKnots(K,M,1e-12,false);
  }
  const adjusted=offsetSplineControls(candidate,t=>sub(sample(t).uv,reader.point(t).uv),i=>{
    const uv=candidate.Pole(i);
    try{return [uv.X(),uv.Y()];}finally{uv.delete();}
  });
  if(!adjusted)return;
  for(const [i,data] of adjusted.entries()){
    const uv=new oc.gp_Pnt2d(...data);
    try{candidate.SetPole(i+1,uv);}finally{uv.delete();}
  }
  const point=hold(new oc.gp_Pnt2d());
  const knots=Array.from({length:candidate.NbKnots()},(_,i)=>candidate.Knot(i+1));
  const grid=knots.slice(1).flatMap((b,i)=>[0,.21,.47,.73].map(f=>knots[i]+(b-knots[i])*f));
  let peak=0;
  for (const t of [...grid,...points]){
    candidate.D0(t,point);
    peak=Math.max(peak,reader.gap(t,[point.X(),point.Y()]));
    if(peak>limit)return;
  }
  return {curve:candidate,afterGapMm:peak,spanCount:knots.length-1};
}

export function alignEdgePcurve(edge,face,maxGapMm,cad,hold,{force=false,extraKnots=[],fitFactor=1}={}){
  const oc=cad.getOC();
  if(oc.BRep_Tool.Degenerated(edge.wrapped)||oc.BRep_Tool.IsClosed(edge.wrapped,face.wrapped))return;
  const reader=edgeSupportSampler(edge,face,oc,hold);
  const breaks=intervalKnots(reader,oc,hold);
  if(breaks.length>1536)fail('边与面上的结点过多，无法在局部预算内核查。',{breakCount:breaks.length});
  const knots=[...new Set([...breaks,...extraKnots,...Array.from({length:65},(_,i)=>reader.from+(reader.to-reader.from)*i/64)])].sort((a,b)=>a-b);
  const points=knots.slice(1).flatMap((b,i)=>[0,.25,.5,.75].map(f=>knots[i]+(b-knots[i])*f));
  points.push(reader.to);
  const beforeGapMm=Math.max(...points.map(t=>reader.point(t).actualGap));
  if(!force&&beforeGapMm<=maxGapMm*.96)return;
  const memo=new Map();
  const sample=t=>{
    if(!memo.has(t)){
      const value=reader.solve(t);
      if(value.gap>maxGapMm||!value.dUv)fail('当前三维边在原支撑面上无法达到保留公差。',{
        parameter:t,allowedGapMm:maxGapMm,projectedGapMm:value.gap,pointMm:value.edgePoint});
      memo.set(t,value);
    }
    return memo.get(t);
  };
  let shifted;
  try{if(!extraKnots.length)shifted=shiftPcurveBasis(reader,points,sample,maxGapMm,oc,hold);}
  catch(error){
    if(error instanceof WebAssembly.Exception){
      const [kind,message]=oc.getExceptionMessage(error);
      fail('面上原生样条局部重建返回内核错误。',{kind,nativeReason:message});
    }
    throw error;
  }
  let curve,afterGapMm,spanCount;
  if(shifted){({curve,afterGapMm,spanCount}=shifted);}
  else {
    const initialBreaks=breaks.length<=65?breaks.slice(1,-1):[];
    const failedKnots=[];
    const at=hold(new oc.gp_Pnt2d());
    for(let attempt=0;attempt<2;attempt++){
      const knots=[...new Set([...initialBreaks,...failedKnots,...extraKnots])].sort((a,b)=>a-b);
      const fit=fitCubicSpans({from:reader.from,to:reader.to,evaluate:t=>sample(t).uv,derivative:t=>sample(t).dUv,
        error:(t,uv)=>reader.gap(t,uv),tolerance:maxGapMm*fitFactor,maxSpans:384,knots});
      if(fit.failure)fail('在给定预算内无法重建同参曲线。',{...fit.failure,beforeGapMm,allowedGapMm:maxGapMm});
      curve=makeParameterSpline(fit,oc,hold);
      afterGapMm=0;
      for(const t of points){
        curve.D0(t,at);
        const gap=reader.gap(t,[at.X(),at.Y()]);
        afterGapMm=Math.max(afterGapMm,gap);
        if(gap>maxGapMm&&failedKnots.length<64&&t>reader.from+1e-12&&t<reader.to-1e-12)failedKnots.push(t);
      }
      spanCount=fit.axis.knots.length-1;
      if(afterGapMm<=maxGapMm)break;
    }
    if(afterGapMm>maxGapMm)fail('按实测超差点分段后的裁线复核未通过。',{beforeGapMm,afterGapMm,allowedGapMm:maxGapMm});
  }
  const edit=hold(new oc.BRep_Builder());
  edit.UpdateEdge(edge.wrapped,curve,face.wrapped,oc.BRep_Tool.Tolerance(edge.wrapped));
  edit.Range(edge.wrapped,face.wrapped,reader.from,reader.to);
  edit.SameRange(edge.wrapped,true);
  edit.SameParameter(edge.wrapped,true);
  return {beforeGapMm,afterGapMm,spanCount};
}

function recenterEdge(edge,owners,tolerance,cad,hold,maxEdgeShiftMm){
  const oc=cad.getOC();
  if(owners.length!==2||owners.some(face=>oc.BRep_Tool.IsClosed(edge.wrapped,face.wrapped))) {
    fail('当前边的纠偏需要两个独立的支撑面。',{supportCount:owners.length});
  }
  const before=owners.map(face=>edgeSupportSampler(edge,face,oc,hold));
  const {from,to}=before[0],width=to-from,memo=new Map();
  const point=t=>{
    if(memo.has(t))return memo.get(t);
    const [a,b]=before.map(side=>side.solve(t)),original=a.edgePoint;
    const fraction=Math.min(1,64*Math.min(t-from,to-t)/width);
    const weight=fraction*fraction*(3-2*fraction);
    const adjusted=lerp(original,lerp(a.point,b.point,.5),weight);
    if(distance(adjusted,original)>tolerance*.9)fail('精确边的最小校正会超过原轮廓公差。',{parameter:t,allowedMm:tolerance});
    memo.set(t,adjusted);
    return adjusted;
  };
  if(before[0].curve.GetType()!==oc.GeomAbs_CurveType.GeomAbs_BSplineCurve){
    fail('局部公共边校正要求来源拥有精确的样条空间边。');
  }
  const basis=hold(before[0].curve.BSpline()), curve=hold(new oc.Geom_BSplineCurve(basis));
  curve.Segment(from,to,1e-13);
  const knots=Array.from({length:31},(_,i)=>from+(i+1)*width/32);
  for(const t of knots)curve.InsertKnot(t,1,1e-12,false);
  const controls=offsetSplineControls(curve,t=>sub(point(t),before[0].point(t).point),index=>{
    const p=curve.Pole(index);
    try{return tuple(p);}finally{p.delete();}
  });
  if(!controls)fail('公共边原生样条基的局部位移拟合不可用。',{allowedMm:tolerance});
  // Insertion preserves the curve. The maximum movement of its poles
  // bounds the displacement with fixed positive weights.
  let poleBoundMm=0;
  for(const [i,xyz] of controls.entries()){
    const original=curve.Pole(i+1);
    try{poleBoundMm=Math.max(poleBoundMm,distance(tuple(original),xyz));}finally{original.delete();}
  }
  if(!(poleBoundMm<=Math.min(maxEdgeShiftMm,tolerance)))
    fail('公共边位移上界超出限值。',{poleBoundMm,maxEdgeShiftMm,tolerance});
  for(const [i,xyz] of controls.entries()){
    const handle=new oc.gp_Pnt(...xyz);
    try{curve.SetPole(i+1,handle);}finally{handle.delete();}
  }
  const native=hold(new oc.gp_Pnt());
  let maxMovementMm=0;
  for(let i=1;i<curve.NbKnots();i++){
    for(const fraction of [0,.17,.39,.61,.83,1]){
      const t=curve.Knot(i)+fraction*(curve.Knot(i+1)-curve.Knot(i));
      curve.D0(t,native);
      maxMovementMm=Math.max(maxMovementMm,distance(tuple(native),before[0].point(t).point));
    }
  }
  if(maxMovementMm>tolerance)fail('核验后的公共空间边超出原轮廓公差。',{maxMovementMm,allowedMm:tolerance});
  const edit=hold(new oc.BRep_Builder());
  edit.UpdateEdge(edge.wrapped,curve,tolerance);
  if(oc.BRep_Tool.Tolerance(edge.wrapped)>tolerance+1e-13)fail('公共空间边校正提高了原边公差。');
  const uses=owners.map(face=>alignEdgePcurve(edge,face,tolerance,cad,hold,{force:true}));
  return {uses,maxMovementMm,poleBoundMm};
}

export function repairCurveParameters(cad,source,{recenter=false,maxEdgeShiftMm=recenter?1e-5:0}={}){
  if(!(Number.isFinite(maxEdgeShiftMm)&&maxEdgeShiftMm>=0&&maxEdgeShiftMm<=1e-5))
    fail('空间边位移上限须在 0 至 0.00001 mm 范围内。');
  recenter=maxEdgeShiftMm>0;
  const oc=cad.getOC(),{hold,close}=scope();
  try{
    if(source.solids.map(hold).length!==1)fail('同参修正需要单一精确实体。');
    const flags=hold(new oc.BRepCheck_Analyzer(source.wrapped,true,false,true));
    if(flags.IsValid())return {shape:source.clone(),report:{strictValid:true,correctedFaceUses:0,strictFailuresBefore:0,adjustedEdgeCount:0,maxEdgeMovementMm:0,maxPoleShiftMm:0,refinedUses:0,edges:[]}};
    const transform=hold(new oc.BRepBuilderAPI_Transform(source.wrapped,hold(new oc.gp_Trsf()),true,false));
    const result=hold(cad.cast(hold(transform.Shape())));
    // Boolean results can retain a compound wrapper. Keep it intact so
    // ModifiedShape still maps every face and no loose geometry is dropped.
    if(!(result instanceof cad.Solid)){
      const solids=result.solids.map(hold);
      const count=(s,kind)=>Array.from(cad.iterTopo(s.wrapped,kind),hold).length;
      if(!(result instanceof cad.Compound)||solids.length!==1||
          ['face','edge','vertex'].some(k=>count(result,k)!==count(solids[0],k)))
        fail('曲线同参修复要求来源是单一精确实体。');
    }
    const original=source.faces.map(hold), faces=original.map(face=>{
      const copy=hold(cad.cast(hold(transform.ModifiedShape(face.wrapped))));
      copy.wrapped.Orientation(face.wrapped.Orientation());
      return copy;
    });
    const bad=original.flatMap((face,index)=>flags.IsValid(face.wrapped)?[]:[index]);
    const reports=[],adjusted=[];
    const byFace=faces.map(f=>f.edges.map(hold));
    for(const index of bad){
      const face=faces[index];
      for(const edge of byFace[index]){
        if(adjusted.some(row=>row.edge.isSame(edge)))continue;
        const tolerance=oc.BRep_Tool.Tolerance(edge.wrapped);
        try{
          const report=alignEdgePcurve(edge,face,tolerance,cad,hold);
          if(report)reports.push({...report,faceIndex:index});
        }catch(error){
          if(!recenter||!(error.details?.projectedGapMm>tolerance)) {
            fail('修复原实体时，无法在原边公差内重建面上裁线。',{faceIndex:index,...error.details,message:error.message??String(error)});
          }
          const owners=faces.filter((_,i)=>byFace[i].some(other=>other.isSame(edge)));
          try{
            const correction=recenterEdge(edge,owners,tolerance,cad,hold,maxEdgeShiftMm);
            adjusted.push({edge,maxMovementMm:correction.maxMovementMm,poleBoundMm:correction.poleBoundMm});
            reports.push(...correction.uses.filter(Boolean).map(report=>({...report,faceIndex:index})));
          }catch(cause){
            fail('公共空间边校正未满足原公差。',{faceIndex:index,...cause.details,message:cause.message??String(cause)});
          }
        }
        if(oc.BRep_Tool.Tolerance(edge.wrapped)>tolerance+1e-13)fail('同参修复未保持原边公差。',{faceIndex:index});
      }
    }
    let exact=hold(new oc.BRepCheck_Analyzer(result.wrapped,true,false,true));
    let refinedUses=0;
    if(!exact.IsValid()){
      const strictFailuresAfter=faces.flatMap((f,i)=>exact.IsValid(f.wrapped)?[]:[i]);
      const suspects=strictFailuresAfter.flatMap(i=>byFace[i].flatMap(edge=>{
        if(oc.BRep_Tool.Degenerated(edge.wrapped)||oc.BRep_Tool.IsClosed(edge.wrapped,faces[i].wrapped))return [];
        const tol=oc.BRep_Tool.Tolerance(edge.wrapped);
        let status=null;
        try{
          const r=hold(exact.Result(edge.wrapped));
          if(r.IsStatusOnShape(faces[i].wrapped)){
            const list=hold(r.StatusOnShape(faces[i].wrapped));
            status=list.Extent()?list.First()?.value:null;
          }
        }catch{}
        const {hold:keep,close:dispose}=scope();
        try{
          const reader=edgeSupportSampler(edge,faces[i],oc,keep), breaks=intervalKnots(reader,oc,keep);
          const stamps=breaks.slice(1).flatMap((v,k)=>Array.from({length:16},(_,j)=>breaks[k]+(v-breaks[k])*j/16));
          stamps.push(reader.to);
          const peak=stamps.map(t=>({t,...reader.point(t)})).reduce((a,b)=>a.actualGap>b.actualGap?a:b);
          return [{faceIndex:i,edge,pair:faces.flatMap((_,j)=>byFace[j].some(e=>e.isSame(edge))?[j]:[]),status,toleranceMm:tol,
            exactCandidateGapMm:peak.actualGap,peakParameter:peak.t,atMm:peak.point}];
        }catch(error){return [{faceIndex:i,status,error:error.message??String(error)}];}
        finally{dispose();}
      }));
      for(const {edge,faceIndex,toleranceMm,exactCandidateGapMm} of suspects){
        if(!edge||!(exactCandidateGapMm>=toleranceMm*.995))continue;
        const reader=edgeSupportSampler(edge,faces[faceIndex],oc,hold);
        const knots=intervalKnots(reader,oc,hold);
        const match=fitTrimOnKnotSpans(reader,knots,toleranceMm,oc,hold);
        const edit=hold(new oc.BRep_Builder());
        edit.UpdateEdge(edge.wrapped,match.curve,faces[faceIndex].wrapped,toleranceMm);
        edit.Range(edge.wrapped,faces[faceIndex].wrapped,reader.from,reader.to);
        edit.SameRange(edge.wrapped,true);
        edit.SameParameter(edge.wrapped,true);
        if(oc.BRep_Tool.Tolerance(edge.wrapped)>toleranceMm+1e-13)fail('逐段修正未保持原边公差。',{faceIndex});
        reports.push({faceIndex,beforeGapMm:exactCandidateGapMm,afterGapMm:match.afterGapMm,spanCount:match.spanCount});
        refinedUses++;
      }
      exact=hold(new oc.BRepCheck_Analyzer(result.wrapped,true,false,true));
      if(!exact.IsValid())fail('按实测超差位置再次拟合后仍有严格边面检查未通过。',{
        strictFailuresBefore:bad,strictFailuresAfter:faces.flatMap((face,i)=>exact.IsValid(face.wrapped)?[]:[i]),
        correctedFaceUses:reports.length,refinedUses,adjustedEdgeCount:adjusted.length,
        maxEdgeMovementMm:Math.max(0,...adjusted.map(row=>row.maxMovementMm)),suspects:suspects.map(({edge,...values})=>values)});
    }
    for(const edge of source.edges.map(hold)){
      const mapped=hold(cad.cast(hold(transform.ModifiedShape(edge.wrapped))));
      if(oc.BRep_Tool.Tolerance(mapped.wrapped)>oc.BRep_Tool.Tolerance(edge.wrapped)+1e-13)
        fail('存在高于原边公差的修正结果。');
    }
    return {shape:result.clone(),report:{strictValid:true,correctedFaceUses:reports.length,strictFailuresBefore:bad.length,refinedUses,
      maxPoleShiftMm:Math.max(0,...adjusted.map(row=>row.poleBoundMm)),
      adjustedEdgeCount:adjusted.length,maxEdgeMovementMm:Math.max(0,...adjusted.map(row=>row.maxMovementMm)),
      maxBeforeGapMm:Math.max(0,...reports.map(r=>r.beforeGapMm)),maxAfterGapMm:Math.max(0,...reports.map(r=>r.afterGapMm)),edges:reports}};
  }finally{close();}
}

// Partition at BOTH the spatial and trim knots. A smooth UV error can
// grow very differently along the two surface tangents. Use the metric
// of this face to constrain both position and first-order drift.
function fitTrimOnKnotSpans(reader,breaks,limit,oc,hold){
  const memo=new Map();
  const sample=t=>{
    if(!memo.has(t))memo.set(t,reader.solve(t));
    const value=memo.get(t);
    if(!(value.gap<limit)||!value.dUv)fail('空间边无法投影到原边公差内',{parameter:t,projectedGapMm:value.gap,allowedGapMm:limit});
    return value;
  };
  const at=hold(new oc.gp_Pnt2d());
  const unique=breaks.filter((t,i)=>!i||t-breaks[i-1]>(reader.to-reader.from)*1e-12);
  const split=unique.slice(1,-1);
  // The derivative mismatch is a subdivision indicator. Verify native
  // curves separately and require a strict check after fitting.
  const fit=fitCubicSpans({from:reader.from,to:reader.to,knots:split,maxSpans:1536,
    evaluate:t=>sample(t).uv,derivative:t=>sample(t).dUv,
    error:(t,uv,derivative,width)=>{
      const hit=sample(t);
      const d=sub(derivative,hit.dUv);
      const drift=norm(add(scale(hit.du,d[0]),scale(hit.dv,d[1])));
      return (reader.gap(t,uv)+drift*width/8)/limit;
    },tolerance:1,checks:[.0625,.1875,.3125,.4375,.5625,.6875,.8125,.9375]});
  if(fit.failure)fail('双曲线结点分段未收敛',{...fit.failure,allowedGapMm:limit});
  const curve=makeParameterSpline(fit,oc,hold);
  let peak=0,parameter=null;
  for(let i=1;i<fit.axis.knots.length;i++){
    const l=fit.axis.knots[i-1],h=fit.axis.knots[i];
    for(let j=0;j<=16;j++){
      const t=l+(h-l)*j/16;
      curve.D0(t,at);
      const gap=reader.gap(t,[at.X(),at.Y()]);
      if(gap>peak){peak=gap;parameter=t;}
    }
  }
  if(peak>limit)fail('实体裁线逐段复核超差',{parameter,afterGapMm:peak,allowedGapMm:limit});
  return {curve,afterGapMm:peak,spanCount:fit.axis.knots.length-1};
}
