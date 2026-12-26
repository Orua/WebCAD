import {scope,tuple,fail} from './exact-input.js';

function inspectUse(edge,face,count,oc){
  const {hold,close}=scope();
  try{
    const toleranceMm=oc.BRep_Tool.Tolerance(edge);
    if(oc.BRep_Tool.Degenerated(edge))return {status:'degenerate',toleranceMm};
    if(!oc.BRep_Tool.SameParameter(edge))return {status:'different-parameters',toleranceMm};
    const curve=hold(new oc.BRepAdaptor_Curve(edge));
    const trim=hold(new oc.BRepAdaptor_Curve2d(edge,face.wrapped));
    const a=curve.FirstParameter(),b=curve.LastParameter();
    if(!(Number.isFinite(a)&&Number.isFinite(b)&&b>a)||
      a<trim.FirstParameter()-1e-10||b>trim.LastParameter()+1e-10)
      return {status:'different-ranges',toleranceMm};
    const uv=hold(new oc.gp_Pnt2d()),p=hold(new oc.gp_Pnt()),q=hold(new oc.gp_Pnt());
    const surface=hold(new oc.BRepAdaptor_Surface(face.wrapped,false));
    let worst=null;
    for(let i=0;i<count;i++){
      const t=i===count-1?b:a+(b-a)*i/(count-1);
      curve.D0(t,p);trim.D0(t,uv);surface.D0(uv.X(),uv.Y(),q);
      const gapMm=p.Distance(q);
      if(!Number.isFinite(gapMm))return {status:'nonfinite',toleranceMm};
      if(!worst||gapMm>worst.gapMm)worst={gapMm,parameter:t,pointMm:tuple(p),onSurfaceMm:tuple(q)};
    }
    return {...worst,toleranceMm,status:worst.gapMm>toleranceMm?'over':'within-samples'};
  }catch(error){
    if(error instanceof WebAssembly.RuntimeError||error instanceof RangeError)throw error;
    return {status:'unavailable'};
  }finally{close();}
}

// Native validity and sampled witnesses are independent. A failing face
// can have no sampled overrun. A positive native result never clears an
// observed overrun either. Traverse oriented uses to keep both seam trims.
export function auditEdgeSupports(shape,input,oc,hold){
  const count=input.samples??1201;
  if(!Number.isInteger(count)||count<33||count>4097)fail('PARAM_SCHEMA_INVALID','每条边需 33–4097 个位置。');
  const faces=shape.faces.map(hold),edges=shape.edges.map(hold);
  if(!faces.length)fail('FREEFORM_REFERENCE','严格边面检查需要至少一张精确面。');
  const selected=input.edgeId;
  if(selected!==undefined&&(!Number.isInteger(selected)||!edges[selected]))
    fail('FREEFORM_REFERENCE','边编号无效，请重新查询。');
  const check=hold(new oc.BRepCheck_Analyzer(shape.wrapped,true,false,true));
  const strictValid=check.IsValid();
  const failedFaceIds=faces.flatMap((f,i)=>check.IsValid(f.wrapped)?[]:[i]);
  const failed=new Set(failedFaceIds);
  const uses=[],overruns=[],unresolved=[],samples=[];
  let omittedUses=0;
  const remaining=new Set(failed);
  const buckets=new Map(),key=e=>oc.ReplicadShapeHasher.HashCode(e,2147483647);
  for(const [id,edge] of edges.entries()){
    const list=buckets.get(key(edge.wrapped))??[];
    list.push(id);buckets.set(key(edge.wrapped),list);
  }
  const cap=Math.min(512,Math.floor(500000/count));
  for(const [faceId,face] of faces.entries()){
    if(selected===undefined&&!failed.has(faceId))continue;
    const explorer=new oc.TopExp_Explorer(face.wrapped,oc.TopAbs_ShapeEnum.TopAbs_EDGE);
    try{
      for(;explorer.More();explorer.Next()){
        const current=explorer.Current(),edge=oc.TopoDS.Edge(current);
        try{
          if(selected!==undefined&&!edge.IsSame(edges[selected].wrapped))continue;
          const edgeId=selected??buckets.get(key(edge))?.find(i=>edge.IsSame(edges[i].wrapped))
            ??edges.findIndex(e=>edge.IsSame(e.wrapped));
          if(uses.length>=cap){omittedUses++;continue;}
          const probe=inspectUse(edge,face,count,oc);
          const row={faceId,edgeId,...probe};
          uses.push(row);
          if(row.status==='over'){
            remaining.delete(faceId);
            overruns.push(row);
            samples.push({pointMm:row.pointMm,edgeId,faceId,heatColor:'#dc361e'});
          }else if(row.status!=='within-samples')unresolved.push(row);
        }finally{edge.delete();current.delete();}
      }
    }finally{explorer.delete();}
  }
  overruns.sort((a,b)=>(b.gapMm-b.toleranceMm)-(a.gapMm-a.toleranceMm));
  return {strictValid,failedFaceIds,failedWithoutWitness:remaining.size,unlocatedFaceIds:[...remaining],samplesPerUse:count,
    checkedUses:uses.length,omittedUses,overruns,unresolved,samples,
    ...(selected!==undefined?{edgeId:selected,uses}:{}),
    scope:selected===undefined?'strict-failing-faces':'selected-edge',
    note:'严格检查针对整个对象。采样只定位边面偏差，未发现超差点不能代替严格检查。'};
}
