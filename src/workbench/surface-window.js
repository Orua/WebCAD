import {scope, dot, sub, distance, tuple} from '../modeling/freeform/exact-input.js';
import {releaseNativeBoolean} from '../modeling/io/native-boolean-lifetime.js';
import {makeParameterSpline, parameterWire, precisionFailure, sewLocalSolid} from './local-region.js';

const fail = (message,details) => precisionFailure('WORKBENCH_WINDOW_INVALID',message,details);

function matchCarrier(cad, faces, support, tolerance, hold) {
  const oc = cad.getOC(), vertex = hold(cad.makeVertex(support.pointMm));
  const matches = faces.filter(face=>{
    const b=hold(face.boundingBox).bounds, p=support.pointMm;
    if (b[0].some((v,i)=>p[i]<v-tolerance || p[i]>b[1][i]+tolerance)) return false;
    const {UMin,UMax,VMin,VMax}=oc.BRepTools.UVBounds(face.wrapped),[u,v]=support.uv;
    if(u<UMin || u>UMax || v<VMin || v>VMax)return false;
    const surface=hold(oc.BRep_Tool.Surface(face.wrapped));
    return distance(tuple(hold(surface.Value(u,v))),p)<=tolerance &&
      hold(new cad.DistanceQuery(face)).distanceTo(vertex)<=tolerance;
  });
  if(matches.length!==1)fail('刀具上的支撑见证点无法唯一匹配实际面。',{matchCount:matches.length});
  return matches[0];
}

function readFaces(builder, source, final, oc, hold) {
  const modified = hold(builder.Modified(source.wrapped));
  const copy = hold(new oc.NCollection_List_TopoDS_Shape(modified));
  const matches = new Set(final.filter(face=>face.isSame(source)));
  while(copy.Extent()){
    const raw=hold(copy.First());
    const face=final.find(candidate=>candidate.wrapped.IsSame(raw));
    if(face)matches.add(face);
    copy.RemoveFirst();
  }
  return matches;
}

function apertureEdges(faces, labels, hold) {
  const allEdges = faces.map(face=>face.edges.map(hold)), entries = [];
  faces.forEach((face,index)=>{
    if(!labels.has(face))return;
    for(const edge of allEdges[index]){
      const supports=faces.filter((_,i)=>allEdges[i].some(e=>e.isSame(edge)));
      if(supports.length!==2)fail('开窗切口的裁线出现非流形边。');
      if(supports.every(item=>labels.has(item)))continue;
      entries.push({edge,carrier:face,retained:supports.find(item=>!labels.has(item)),map:labels.get(face)});
    }
  });
  if(entries.length<2)fail('当前刀具未留下可追溯的闭合开窗边界。');
  return entries;
}

function patchCurve(entry,surface,bounds,params,oc,hold) {
  const {edge,carrier,map}=entry,reader=hold(new oc.BRepAdaptor_Curve2d(edge.wrapped,carrier.wrapped));
  const raw=hold(new oc.BRepAdaptor_Curve(edge.wrapped));
  const a=raw.FirstParameter(),b=raw.LastParameter(),u0=reader.FirstParameter(),u1=reader.LastParameter();
  const uv=hold(new oc.gp_Pnt2d()), p=hold(new oc.gp_Pnt()), q=hold(new oc.gp_Pnt());
  const du=hold(new oc.gp_Vec()),dv=hold(new oc.gp_Vec());
  const low=[bounds.UMin,bounds.VMin],high=[bounds.UMax,bounds.VMax];
  const rawUv=t=>{
    reader.D0(u0+(u1-u0)*t,uv);
    return map.map(([x,y,k])=>x*uv.X()+y*uv.Y()+k);
  };
  let initialGap=0,resolvedGap=0,witness=null;
  const samples = Array.from({length:65},(_,i)=>{
    const t=i/64;
    raw.D0(a+(b-a)*t,q);
    const point=tuple(q);
    const u=rawUv(t).map((value,j)=>Math.min(high[j],Math.max(low[j],value)));
    surface.D0(...u,p);
    initialGap=Math.max(initialGap,distance(tuple(p),point));
    for(let step=0;step<10;step++){
      surface.D1(...u,p,du,dv);
      const residual=sub(point,tuple(p));
      if(Math.hypot(...residual)<=params.toleranceMm/8)break;
      const A=tuple(du),B=tuple(dv),aa=dot(A,A),ab=dot(A,B),bb=dot(B,B),det=aa*bb-ab*ab;
      if(Math.abs(det)<=1e-18)break;
      const r=dot(A,residual),s=dot(B,residual),delta=[(r*bb-s*ab)/det,(s*aa-r*ab)/det];
      for(let j=0;j<2;j++)u[j]=Math.min(high[j],Math.max(low[j],u[j]+delta[j]));
    }
    surface.D0(...u,p);
    const gap=distance(tuple(p),point);
    if(gap>resolvedGap){
      resolvedGap=gap;
      witness={parameter:t,pointMm:point,projectionAtBoundary:u.some((v,i)=>Math.min(v-low[i],high[i]-v)<=1e-10)};
    }
    return u;
  });
  if(resolvedGap>params.toleranceMm)fail('新曲面与实际裁线之间有无法由参数对齐消除的距离。',{
    ...witness,initialGapMm:initialGap,resolvedGapMm:resolvedGap,toleranceMm:params.toleranceMm,
  });
  const tangent=samples.map((_,i)=>{
    const j=Math.max(0,i-1),k=Math.min(64,i+1);
    return samples[k].map((value,d)=>(value-samples[j][d])/(k-j));
  });
  const poles=[samples[0]];
  for(let i=0;i<64;i++){
    poles.push(samples[i].map((value,d)=>value+tangent[i][d]/3),
      samples[i+1].map((value,d)=>value-tangent[i+1][d]/3),samples[i+1]);
  }
  const curve=makeParameterSpline({poles,axis:{
    knots:Array.from({length:65},(_,i)=>i/64),multiplicities:Array.from({length:65},(_,i)=>i===0||i===64?4:3),degree:3,
  }},oc,hold);
  for(let i=0;i<=256;i++){
    const t=i/256;
    curve.D0(t,uv);
    surface.D0(uv.X(),uv.Y(),p);
    raw.D0(a+(b-a)*t,q);
    const gap=p.Distance(q);
    if(gap>resolvedGap){resolvedGap=gap;witness={parameter:t,pointMm:tuple(q)};}
  }
  if(resolvedGap>params.toleranceMm)fail('重建 UV 裁线超过允许误差。',{...witness,initialGapMm:initialGap,resolvedGapMm:resolvedGap,toleranceMm:params.toleranceMm});
  raw.D0(a,p);raw.D0(b,q);
  return {curve,start:tuple(p),end:tuple(q),initialGap,resolvedGap};
}

function boundaryOrder(segments,tolerance){
  const rest=[...segments],order=[rest.shift()];
  while(rest.length){
    const previous=order.at(-1);
    const match=rest.findIndex(item=>distance(previous.end,item.start)<=tolerance || distance(previous.end,item.end)<=tolerance);
    if(match<0)fail('裁线含多个断开的环或未闭合。');
    const [next]=rest.splice(match,1);
    if(distance(previous.end,next.start)>tolerance){next.curve.Reverse();[next.start,next.end]=[next.end,next.start];}
    order.push(next);
  }
  if(distance(order[0].start,order.at(-1).end)>tolerance)fail('开窗曲面裁线不能闭合。');
  return order;
}

export function withCutWindow(cad,[stock,cutter],params,build){
  const oc=cad.getOC(),{hold,close}=scope();
  let builder;
  try{
    if(stock.solids.map(hold).length!==1 || cutter.solids.map(hold).length!==1){
      fail('保形开窗需要原实体和单一裁切实体。');
    }
    const toleranceMm=params.toleranceMm??8e-6;
    const toolFaces=cutter.faces.map(hold);
    const mapped=params.carriers.map(spec=>({original:matchCarrier(cad,toolFaces,spec.support,toleranceMm,hold),map:spec.toPatchUv}));
    if(new Set(mapped.map(item=>item.original)).size!==mapped.length)fail('一个刀具面只能提供一种参数映射。');
    const args=hold(new oc.NCollection_List_TopoDS_Shape()),tools=hold(new oc.NCollection_List_TopoDS_Shape());
    args.Append(stock.wrapped);tools.Append(cutter.wrapped);
    builder=new oc.BRepAlgoAPI_Cut();
    builder.SetArguments(args);builder.SetTools(tools);builder.SetNonDestructive(true);
    builder.Build(hold(new oc.Message_ProgressRange()));
    if (!builder.IsDone() || builder.HasErrors()) fail('工作台开窗切除未完成。');
    const cut=hold(cad.cast(builder.Shape()));
    if(cut.solids.map(hold).length!==1)fail('局部开窗切除导致多个实体。');
    const cutFaces=cut.faces.map(hold),labels=new Map();
    for(const item of mapped)for(const face of readFaces(builder,item.original,cutFaces,oc,hold))labels.set(face,item.map);
    for(const face of toolFaces.filter(face=>!mapped.some(item=>item.original===face))){
      if(readFaces(builder,face,cutFaces,oc,hold).size)fail('参与开窗的刀具面缺少明确的参数映射。');
    }
    const aperture=apertureEdges(cutFaces,labels,hold);
    const retained=cutFaces.filter(face=>!labels.has(face));
    const findOrigins=()=>{
      const source=stock.faces.map(hold),byFace=new Map();
      const status=hold(new oc.BRepCheck_Analyzer(stock.wrapped,true,false,true));
      const strictFailures=source.flatMap((face,i)=>status.IsValid(face.wrapped)?[]:[i]);
      source.forEach((face,i)=>readFaces(builder,face,retained,oc,hold).forEach(item=>byFace.set(item,i)));
      return {byFace,strictFailures};
    };
    return build({aperture,retained,labels,findOrigins,oc,hold,toleranceMm});
  }finally{try{releaseNativeBoolean(builder);}finally{close();}}
}


export function replaceCutWindow(cad,[stock,cutter,patch],params){
  if(!(patch instanceof cad.Face))fail('保形开窗需要一张独立接补曲面。');
  return withCutWindow(cad,[stock,cutter],params,({aperture,retained,labels,oc,hold,toleranceMm})=>{
    const surface=hold(oc.BRep_Tool.Surface(patch.wrapped)),bounds=oc.BRepTools.UVBounds(patch.wrapped);
    const selected=[],failures=[];
    for(const [segment,edge] of aperture.entries()){
      try{selected.push(patchCurve(edge,surface,bounds,{toleranceMm},oc,hold));}
      catch(error){
        if(error.code!=='WORKBENCH_WINDOW_INVALID'||!Number.isFinite(error.details?.resolvedGapMm))throw error;
        failures.push({segment,message:error.message,...error.details});
      }
    }
    if(failures.length){
      failures.sort((a,b)=>b.resolvedGapMm-a.resolvedGapMm);
      const {message,...worst}=failures[0];
      fail(message,{...worst,segmentCount:aperture.length,failedSegmentCount:failures.length,segments:failures.slice(0,12)});
    }
    const ordered=boundaryOrder(selected,toleranceMm),wire=parameterWire(ordered.map(item=>item.curve),surface,oc,hold);
    const maker=hold(new oc.BRepBuilderAPI_MakeFace(surface,wire,true));
    if(!maker.IsDone())fail('接补曲面不能按当前裁线闭合。');
    const trimmed=hold(cad.cast(maker.Face()));
    const result=sewLocalSolid(cad,[...retained,trimmed],[trimmed],
      {toleranceMm,maxNormalAngleDeg:params.maxNormalAngleDeg??.1,strict:true},hold);
    return {...result,report:{...result.report,strictValid:true,cutCarrierCount:labels.size,
      maxInitialMapGapMm:Math.max(...selected.map(item=>item.initialGap)),maxProjectedMapGapMm:Math.max(...selected.map(item=>item.resolvedGap))}};
  });
}
