
import {tuple,distance,sub,dot,add,scale,unit,norm} from '../modeling/freeform/exact-input.js';
import {checkLocalSeams,makeParameterSpline,precisionFailure} from './local-region.js';

const fail=(message,details)=>precisionFailure('WORKBENCH_WINDOW_TOPOLOGY_FAILED',message,details);

function sideAudit(edge,adjacent,t,oc,hold){
  const context=hold(new oc.IntTools_Context());
  const xyz=hold(new oc.gp_Pnt()),du=hold(new oc.gp_Vec()),dv=hold(new oc.gp_Vec());
  const curve=hold(new oc.BRepAdaptor_Curve(edge.wrapped));
  curve.D1(curve.FirstParameter()+t*(curve.LastParameter()-curve.FirstParameter()),xyz,du);
  const tangent=unit(tuple(du));
  const uv=hold(new oc.gp_Pnt2d()),d=hold(new oc.gp_Vec2d());
  const sides=adjacent.map(face=>{
    const line=hold(new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped));
    const surface=hold(new oc.BRepAdaptor_Surface(face.wrapped,false));
    line.D1(line.FirstParameter()+t*(line.LastParameter()-line.FirstParameter()),uv,d);
    const q=[uv.X(),uv.Y()],crossUv=[-d.Y(),d.X()];
    surface.D1(...q,xyz,du,dv);
    const contact=tuple(xyz),transverse=add(scale(tuple(du),crossUv[0]),scale(tuple(dv),crossUv[1]));
    const step=2e-4/norm(transverse);
    const positions=[-1,1].map(sign=>{
      const vector=add(q,scale(crossUv,step*sign));
      const at=hold(new oc.gp_Pnt2d(...vector)),state=context.StatePointFace(face.wrapped,at);
      surface.D0(...vector,xyz);
      const diff=sub(tuple(xyz),contact);
      return {sign,state:state.value,inside:state===oc.TopAbs_State.TopAbs_IN,dir:unit(sub(diff,scale(tangent,dot(diff,tangent))))};
    });
    const inside=positions.filter(x=>x.inside);
    return {positions,interior:inside.length===1?inside[0].dir:null};
  });
  return {sides,transverseDot:sides.every(s=>s.interior)?dot(sides[0].interior,sides[1].interior):null};
}

export function assembleWindowTopology({rails,bands,corners,retained,guide,origin,toleranceMm,maxNormalAngleDeg,cad,oc,hold}){
  const count=rails.length, builder=hold(new oc.BRep_Builder()),reshape=hold(new oc.BRepTools_ReShape());
  const {TopAbs_FORWARD:forward,TopAbs_REVERSED:backward}=oc.TopAbs_Orientation;
  const orient=(edge,direction)=>hold(edge.Oriented(direction));
  const fwd=e=>orient(e,forward), rev=e=>orient(e,backward);
  const pcurve=(u,v)=>makeParameterSpline({poles:[u,v],axis:{knots:[0,1],multiplicities:[2,2],degree:1}},oc,hold);
  const face=surface=>{
    const result=hold(new oc.TopoDS_Face());
    builder.MakeFace(result,surface,1e-7);
    return result;
  };
  const getPoint=v=>tuple(hold(oc.BRep_Tool.Pnt(v)));
  const getVertex=p=>hold(new oc.BRepBuilderAPI_MakeVertex(hold(new oc.gp_Pnt(...p)))).Vertex();
  const curvePoint=(curve,t)=>tuple(hold(curve.Value(t)));
  const hardTolerance=toleranceMm*.8;
  function makeEdge(curve,v0,v1,tag){
    const e=hold(new oc.BRepBuilderAPI_MakeEdge(curve,v0,v1,0,1));
    if(!e.IsDone())
      fail('公共边端点无法在当前顶点容差内使用。',{
        ...tag,error:e.Error()?.value,startGapMm:distance(curvePoint(curve,0),getPoint(v0)),endGapMm:distance(curvePoint(curve,1),getPoint(v1)),
      });
    const edge=hold(e.Edge());
    if(oc.BRep_Tool.Tolerance(edge)>hardTolerance)fail('公共边初始公差超过新接缝限制。',tag);
    return edge;
  }
  const bind=(edge,uv,face)=>{
    builder.UpdateEdge(edge,uv,face,hardTolerance);
    builder.Range(edge,face,0,1);
    builder.SameRange(edge,true);
    builder.SameParameter(edge,true);
  };
  function wire(face,ordered){
    const loop=hold(new oc.TopoDS_Wire());
    builder.MakeWire(loop);
    for(const e of ordered)builder.Add(loop,e);
    if(!oc.BRep_Tool.IsClosed(loop))fail('公共边组成的参数环未闭合。');
    loop.Closed(true);
    builder.Add(face,loop);
  }
  const vertices=rails.map(({edge,retained,p0})=>{
    const arrow=fwd(edge.wrapped),native=hold(new oc.BRepAdaptor_Curve(edge.wrapped));
    const head=curvePoint(native,native.FirstParameter());
    const ends=[...cad.iterTopo(arrow,'vertex')].map(v=>hold(oc.TopoDS.Vertex(v)));
    if(ends.length!==2||ends[0].IsSame(ends[1]))fail('实件裁线没有两个独立的顶点。');
    ends.sort((a,b)=>distance(getPoint(a),head)-distance(getPoint(b),head));
    const [a,b]=ends;
    const goesForward=distance(getPoint(a),p0.point)<=distance(getPoint(b),p0.point);
    const onStock=retained.edges.map(hold).find(item=>item.isSame(edge));
    if(!onStock)fail('保留面已失去本次裁切边的拓扑身份。');
    const reversePatch=(onStock.wrapped.Orientation()===forward)===goesForward;
    return {arrow,goesForward,start:goesForward?a:b,end:goesForward?b:a,reversePatch};
  });
  if(vertices.some((value,i)=>!value.end.IsSame(vertices[(i+1)%count].start)))fail('实际开口相邻段没有使用同一真实顶点。');
  if(vertices.some(v=>v.reversePatch!==vertices[0].reversePatch))fail('开口裁线的保留面方向没有形成一致的外向环。');
  const guideVertices=corners.map(v=>hold(getVertex(tuple(hold(guide.Value(...v.innerUv))))));
  const core=face(guide),ribbons=bands.map(band=>face(band.surface));
  const connectors=bands.map(({surface},i)=>makeEdge(hold(surface.UIso(0)),vertices[i].start,guideVertices[i],{segment:i,kind:'connector'}));
  const inner=[],outerEdges=[];
  for(const [i,{surface,supportCurve}] of bands.entries()){
    const j=(i+1)%count,outer=makeEdge(hold(surface.VIso(0)),vertices[i].start,vertices[i].end,{segment:i,kind:'stock'});
    const mid=makeEdge(hold(surface.VIso(1)),guideVertices[i],guideVertices[j],{segment:i,kind:'guide'});
    bind(outer,makeParameterSpline(supportCurve,oc,hold),rails[i].retained.wrapped);
    bind(outer,pcurve([0,0],[1,0]),ribbons[i]);
    bind(mid,pcurve([0,1],[1,1]),ribbons[i]);
    bind(mid,pcurve(corners[i].innerUv,corners[j].innerUv),core);
    bind(connectors[i],pcurve([0,0],[0,1]),ribbons[i]);
    bind(connectors[j],pcurve([1,0],[1,1]),ribbons[i]);
    reshape.Replace(vertices[i].arrow,vertices[i].goesForward?fwd(outer):rev(outer));
    wire(ribbons[i],[fwd(outer),fwd(connectors[j]),rev(mid),rev(connectors[i])]);
    inner.push(fwd(mid));outerEdges.push(fwd(outer));
  }
  wire(core,inner);
  const changed=retained.map(src=>{
    const patched=hold(reshape.Apply(src.wrapped));
    const replacement=hold(oc.TopoDS.Face(patched));
    replacement.Orientation(src.wrapped.Orientation());
    return replacement;
  });
  const patchSurfaces=[...ribbons,core];
  if(vertices[0].reversePatch)patchSurfaces.forEach(f=>f.Reverse());
  const shell=hold(new oc.TopoDS_Shell());
  builder.MakeShell(shell);
  [...changed,...patchSurfaces].forEach(f=>builder.Add(shell,f));
  if(!oc.BRep_Tool.IsClosed(shell))fail('公共边构造后的壳仍有自由边或方向不一致。');
  shell.Closed(true);
  const solidMaker=hold(new oc.BRepBuilderAPI_MakeSolid(shell)),solid=hold(cad.cast(hold(solidMaker.Solid())));
  if(!oc.BRepLib.OrientClosedSolid(solid.wrapped))fail('公共边实体无法确定外向。');
  const faces=solid.faces.map(hold);
  const patchIds=faces.flatMap((f,i)=>patchSurfaces.some(p=>p.IsSame(f.wrapped))?[i]:[]);
  const classify=exact=>{
    const status=hold(new oc.BRepCheck_Analyzer(solid.wrapped,true,false,exact));
    const failures=status.IsValid()?[]:faces.flatMap((f,i)=>status.IsValid(f.wrapped)?[]:[i]);
    return {valid:status.IsValid(),retainedFaces:failures.filter(i=>!patchIds.includes(i)),patchFaces:failures.filter(i=>patchIds.includes(i))};
  };
  const standard=classify(false),strict=classify(true);
  const originalStrict=origin.strictFailures;
  const retainedStrict=strict.retainedFaces.map(faceIndex=>{
    const at=changed.findIndex(f=>f.IsSame(faces[faceIndex].wrapped));
    const inputFaceIndex=origin.byFace.get(retained[at]);
    return {faceIndex,inputFaceIndex,wasStrictInvalid:originalStrict.includes(inputFaceIndex)};
  });
  const report={closedTopology:true,faceCount:faces.length,patchFaceCount:patchIds.length,standard,strict,
    originalStrict,retainedStrict,sharedBoundaryEdgeCount:3*count};
  if(!standard.valid)fail('由共用裁线得到的实体普通检查未通过。',report);
  try{
    const describeEdge=(edge,faceIndices)=>{
      for(const [kind,edges] of [['stock',outerEdges],['guide',inner],['connector',connectors]]){
        const segment=edges.findIndex(e=>e.IsSame(edge.wrapped));
        if(segment>=0)return {kind,segment,faceIndices,sourceCreaseAngleDeg:kind==='connector'?corners[segment].supportAngleDeg:undefined};
      }
      return {kind:'untracked',faceIndices};
    };
    Object.assign(report,checkLocalSeams(cad,faces,patchIds,{toleranceMm,maxNormalAngleDeg,checkSpaceCurve:true,describeEdge},hold));
  }catch(error){
    const edgeAudits=[];
    for(const row of error.details?.edges??[]){
      if(row.classification.kind!=='stock'||row.maxNormalAngleDeg<100)continue;
      const raw=outerEdges[row.classification.segment],edge=hold(cad.cast(hold(oc.TopoDS.Edge(raw))));
      try{edgeAudits.push({...row.classification,at:row.at,
        ...sideAudit(edge,row.classification.faceIndices.map(i=>faces[i]),row.at,oc,hold)});}
      catch(cause){edgeAudits.push({...row.classification,error:cause.message??String(cause)});}
    }
    fail(error.message,{...report,...error.details,edgeAudits});
  }
  if(!strict.valid)fail('由共用裁线得到的实体严格检查未通过。',report);
  return {shape:solid.clone(),report};
}
