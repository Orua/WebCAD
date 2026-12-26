import {matchPatchRims} from './match-patch-rims.js';
import {alignEdgePcurve} from './repair-pcurve.js';
import {scope, dot, unit, distance, tuple} from '../modeling/freeform/exact-input.js';

export function precisionFailure(code, message, details) {
  throw Object.assign(new Error(message), {code, details});
}

const fail = (message, details) => precisionFailure('WORKBENCH_PATCH_INVALID', message, details);
const topologyTolerance = 1e-7;
const stations = [.02, .08, .17, .28, .39, .5, .61, .72, .83, .92, .98];

function array1(Type, values, hold) {
  const result = hold(new Type(1, values.length));
  values.forEach((value, index) => result.SetValue(index + 1, value));
  return result;
}

function knotVectors(axis, count, oc, hold) {
  const {knots, multiplicities, degree, periodic = false} = axis;
  const sum = multiplicities.reduce((a, b) => a + b, 0);
  const poles = periodic ? sum - multiplicities[0] : sum - degree - 1;
  if (knots.length !== multiplicities.length || knots.some((k, i) => i && k <= knots[i-1]) ||
      multiplicities.some((m, i) => m > (!periodic && (i === 0 || i === knots.length-1) ? degree+1 : degree)) ||
      periodic && multiplicities[0] !== multiplicities.at(-1) || poles !== count || count < 2) {
    fail('样条控制点、阶数和节点重数不匹配。');
  }
  return [array1(oc.NCollection_Array1_double, knots, hold), array1(oc.NCollection_Array1_int, multiplicities, hold)];
}

export function makeParameterSpline(spec, oc, hold) {
  const {poles, axis, weights} = spec;
  if (weights && weights.length !== poles.length) fail('UV 曲线权重数与控制点数不同。');
  const [knots, mults] = knotVectors(axis, poles.length, oc, hold);
  const values = hold(new oc.NCollection_Array1_gp_Pnt2d(1, poles.length));
  poles.forEach(([u,v], index) => {
    const point = new oc.gp_Pnt2d(u,v);
    try { values.SetValue(index+1, point); } finally { point.delete(); }
  });
  const tail = [knots, mults, axis.degree, axis.periodic === true];
  const curve = hold(weights ? new oc.Geom2d_BSplineCurve(values, array1(oc.NCollection_Array1_double, weights, hold), ...tail) :
    new oc.Geom2d_BSplineCurve(values, ...tail));
  if (spec.reversed) curve.Reverse();
  return curve;
}

function splineSurface(spec, oc, hold) {
  const {poles, u, v, weights} = spec;
  const nu = poles.length, nv = poles[0].length;
  if (nu*nv > 32768 || poles.some(row => row.length !== nv) ||
      weights && (weights.length !== nu || weights.some(row => row.length !== nv))) fail('曲面控制网须为有界矩形。');
  const [uk,um] = knotVectors(u,nu,oc,hold), [vk,vm] = knotVectors(v,nv,oc,hold);
  const points = hold(new oc.NCollection_Array2_gp_Pnt(1,nu,1,nv));
  const w = weights && hold(new oc.NCollection_Array2_double(1,nu,1,nv));
  for (let i=0;i<nu;i++) for (let j=0;j<nv;j++) {
    const point = new oc.gp_Pnt(...poles[i][j]);
    try { points.SetValue(i+1,j+1,point); } finally { point.delete(); }
    if (w) w.SetValue(i+1,j+1,weights[i][j]);
  }
  return hold(new oc.Geom_BSplineSurface(points, ...(w ? [w] : []), uk,vk,um,vm,u.degree,v.degree,!!u.periodic,!!v.periodic));
}

function requireShape(shape, oc, hold, message, exact = false) {
  if (shape.isNull || !hold(new oc.BRepCheck_Analyzer(shape.wrapped,true,false,exact)).IsValid()) fail(message);
}

export function buildSplineFace(cad, spec) {
  const oc = cad.getOC(), {hold,close} = scope();
  try {
    const surface = splineSurface(spec,oc,hold);
    const maker = hold(new oc.BRepBuilderAPI_MakeFace(surface, topologyTolerance));
    if (!maker.IsDone()) fail('工作台样条面构造失败。');
    const face = hold(cad.cast(maker.Face()));
    requireShape(face,oc,hold,'工作台样条面无效。');
    return face.clone();
  } finally { close(); }
}

export function buildSphericalPatch(cad, spec) {
  const oc = cad.getOC(), {hold,close} = scope();
  try {
    const {center,axis,xDirection,radius,latitudeMinDeg,latitudeMaxDeg} = spec;
    const normal = unit(axis), x = unit(xDirection);
    if (!normal || !x || Math.abs(dot(normal,x)) > 1e-8 || latitudeMinDeg >= latitudeMaxDeg) fail('球面轴系或纬度范围无效。');
    const frame = hold(new oc.gp_Ax3(hold(new oc.gp_Pnt(...center)),hold(new oc.gp_Dir(...normal)),hold(new oc.gp_Dir(...x))));
    const surface = hold(new oc.Geom_SphericalSurface(frame,radius));
    const maker = hold(new oc.BRepBuilderAPI_MakeFace(surface,0,2*Math.PI,latitudeMinDeg*Math.PI/180,
      latitudeMaxDeg*Math.PI/180,topologyTolerance));
    if (!maker.IsDone()) fail('球面构造失败。');
    const face = hold(cad.cast(maker.Face()));
    requireShape(face,oc,hold,'球面片无效。');
    return face.clone();
  } finally { close(); }
}

export function parameterWire(curves, surface, oc, hold) {
  const builder = hold(new oc.BRepBuilderAPI_MakeWire());
  for (const curve of curves) {
    if (curve instanceof oc.TopoDS_Edge) builder.Add(curve);
    else {
      const edge = hold(new oc.BRepBuilderAPI_MakeEdge(curve, surface));
      if (!edge.IsDone()) fail('无法在当前曲面上构造裁剪曲线。');
      builder.Add(hold(edge.Edge()));
    }
    if (!builder.IsDone()) fail('当前曲面上的裁剪环不连续。');
  }
  const wire = hold(builder.Wire());
  if (!wire.Closed() || !oc.BRepLib.BuildCurves3d(wire,1e-8,oc.GeomAbs_Shape.GeomAbs_C2,14,200)) {
    fail('裁剪环不能闭合或无法生成三维边。');
  }
  return wire;
}

function surfaceSample(edge, face, t, oc) {
  const {hold:keep,close} = scope();
  try {
    const reader = keep(new oc.BRepAdaptor_Curve2d(edge.wrapped, face.wrapped));
    const uv = keep(reader.Value(reader.FirstParameter()+t*(reader.LastParameter()-reader.FirstParameter())));
    const props = keep(new oc.BRepGProp_Face(face.wrapped,false));
    const p = keep(new oc.gp_Pnt()), n = keep(new oc.gp_Vec());
    props.Normal(uv.X(),uv.Y(),p,n);
    return {point:tuple(p),normal:unit(tuple(n))};
  } finally { close(); }
}

export function checkLocalSeams(cad, resultFaces, patchFaces, limits, hold) {
  const oc = cad.getOC();
  const records = [];
  const allEdges = resultFaces.map(face=>face.edges.map(hold));
  const done = [];
  for (const faceIndex of patchFaces) for (const edge of allEdges[faceIndex]) {
    if (done.some(e=>edge.isSame(e)) || oc.BRep_Tool.Degenerated(edge.wrapped)) continue;
    done.push(edge);
    const incident = resultFaces.flatMap((_,i)=>allEdges[i].some(other=>edge.isSame(other))?[i]:[]);
    if (incident.length === 1 && oc.BRep_Tool.IsClosed(edge.wrapped,resultFaces[faceIndex].wrapped)) continue;
    if (incident.length !== 2) fail('过渡面有未匹配的边或非流形交线。');
    const classification=limits.describeEdge?.(edge,incident);
    const row = {maxGapMm:0,maxNormalAngleDeg:0,termination:limits.termination?.(edge)===true,...(classification?{classification}: {})};
    const curve=limits.checkSpaceCurve?hold(new oc.BRepAdaptor_Curve(edge.wrapped)):null;
    const position=curve&&hold(new oc.gp_Pnt());
    for (const t of stations) {
      const [a,b] = incident.map(i=>surfaceSample(edge,resultFaces[i],t,oc));
      if (!a.normal || !b.normal) fail('过渡接缝存在无定义法向。');
      row.maxGapMm = Math.max(row.maxGapMm,distance(a.point,b.point));
      if(curve){
        const first=curve.FirstParameter(),parameter=first+t*(curve.LastParameter()-first);
        curve.D0(parameter,position);
        const point=tuple(position);
        row.maxGapMm=Math.max(row.maxGapMm,distance(point,a.point),distance(point,b.point));
      }
      const angle=Math.acos(Math.max(-1,Math.min(1,dot(a.normal,b.normal))))*180/Math.PI;
      if(row.classification&&angle>row.maxNormalAngleDeg){row.at=t;row.pointMm=a.point;}
      row.maxNormalAngleDeg=Math.max(row.maxNormalAngleDeg,angle);
    }
    records.push(row);
  }
  if (!records.length) fail('无法识别新过渡面的连接边。');
  const maxGapMm = Math.max(...records.map(row=>row.maxGapMm));
  const contacts=records.filter(row=>!row.termination);
  if(!contacts.length)fail('找不到两侧主面需要相切的接缝。');
  const maxNormalAngleDeg = Math.max(...contacts.map(row=>row.maxNormalAngleDeg));
  const report = {contactEdgeCount:contacts.length,terminalEdgeCount:records.length-contacts.length,contactStationCount:stations.length,maxGapMm,maxNormalAngleDeg,
    ...(limits.describeEdge?{edges:records}:{})};
  if (maxGapMm > limits.toleranceMm || maxNormalAngleDeg > limits.maxNormalAngleDeg) fail('实际接界超过间隙或法向限制。',report);
  return report;
}

function repairRetainedRimPcurves(cad, faces, patchIds, affectedIds, toleranceMm, hold) {
  const oc=cad.getOC(), boundary=patchIds.flatMap(i=>faces[i].edges.map(hold));
  const repairs=[];
  for(const faceId of affectedIds){
    const face=faces[faceId];
    for(const edge of face.edges.map(hold)){
      if(!boundary.some(candidate=>candidate.isSame(edge)))continue;
      const edgeToleranceMm=oc.BRep_Tool.Tolerance(edge.wrapped);
      try{
        const repaired=alignEdgePcurve(edge,face,Math.min(toleranceMm,edgeToleranceMm),cad,hold);
        if(repaired)repairs.push({...repaired,faceId,edgeToleranceMm});
      }catch(error){
        if(error instanceof WebAssembly.RuntimeError)throw error;
        fail('保留面的开口裁线不能在原边公差内同步。',{faceId,edgeToleranceMm,cause:error.message,causeDetails:error.details});
      }
      if(oc.BRep_Tool.Tolerance(edge.wrapped)>edgeToleranceMm+1e-13)
        fail('保留面的开口裁线同步提高了原边公差。',{faceId,edgeToleranceMm});
    }
  }
  return repairs;
}

export function sewLocalSolid(cad, faces, patchFaces, options, hold) {
  const oc = cad.getOC();
  const sewing = hold(new oc.BRepBuilderAPI_Sewing(options.toleranceMm,true,true,true,false));
  faces.forEach(face=>sewing.Add(face.wrapped));
  sewing.Perform();
  if (sewing.NbFreeEdges() || sewing.NbMultipleEdges() || sewing.NbDeletedFaces()) {
    fail('缝合出现自由边、非流形边或删面。',{freeEdges:sewing.NbFreeEdges(),multipleEdges:sewing.NbMultipleEdges(),deletedFaces:sewing.NbDeletedFaces()});
  }
  const sewed = hold(cad.cast(sewing.SewedShape()));
  const shells = [...cad.iterTopo(sewed.wrapped,'shell')].map(shell=>hold(cad.cast(shell)));
  if (shells.length !== 1) fail('缝合后须恰好有一个闭合壳。');
  const maker = hold(new oc.BRepBuilderAPI_MakeSolid(shells[0].wrapped));
  if (!maker.IsDone()) fail('接补结果不能构成一个实体。');
  const solid = hold(cad.cast(maker.Solid()));
  if (!oc.BRepLib.OrientClosedSolid(solid.wrapped)) fail('不能确定接补实体的外向。');
  const standard=hold(new oc.BRepCheck_Analyzer(solid.wrapped,true,false,false));
  const finalFaces = solid.faces.map(hold);
  if (finalFaces.length !== faces.length) fail('接补的面数与预期不符。');
  const patchIds = patchFaces.map(face=>{
    const raw = sewing.IsModified(face.wrapped) ? hold(sewing.Modified(face.wrapped)) : face.wrapped;
    return finalFaces.findIndex(f=>f.wrapped.IsSame(raw));
  });
  if (patchIds.some(i=>i<0)) fail('无法在结果中回读接补面。');
  const classify=analyzer=>{
    if(analyzer.IsValid())return null;
    const bad=finalFaces.flatMap((face,i)=>analyzer.IsValid(face.wrapped)?[]:[i]);
    return {retainedFaces:bad.filter(i=>!patchIds.includes(i)),patchFaces:bad.filter(i=>patchIds.includes(i))};
  };
  const standardIssues=classify(standard);
  let strictIssues,retainedPcurveRepairs=[];
  if(options.strict){
    const inspect=()=>classify(hold(new oc.BRepCheck_Analyzer(solid.wrapped,true,false,true)));
    strictIssues=inspect();
    if(!standardIssues&&options.repairRetainedRims&&strictIssues?.retainedFaces.length){
      // These shared edges were made for the current aperture. Keep their
      // 3D curves and tolerances and synchronize only the retained face uses.
      retainedPcurveRepairs=repairRetainedRimPcurves(cad,finalFaces,patchIds,strictIssues.retainedFaces,options.toleranceMm,hold);
      if(retainedPcurveRepairs.length)strictIssues=inspect();
    }
  }
  if(standardIssues)fail('接补后的实体无效。',{closedTopology:oc.BRep_Tool.IsClosed(shells[0].wrapped),faceCount:finalFaces.length,patchFaceCount:patchIds.length,standardIssues,strictIssues});
  let seamReport={};
  try{
    if(options.maxNormalAngleDeg!==undefined&&patchIds.length)seamReport=checkLocalSeams(cad,finalFaces,patchIds,options,hold);
  }catch(error){
    if(strictIssues)error.details={...error.details,strictIssues};
    throw error;
  }
  if(strictIssues)fail('接补后的实体未通过严格边面检查。',{strictIssues,...seamReport});
  return {shape:solid.clone(),report:{faceCount:finalFaces.length,patchFaceCount:patchIds.length,
    toleranceMm:options.toleranceMm,...seamReport,...(retainedPcurveRepairs.length?{retainedPcurveRepairs}:{})}};
}

export function replaceFaceRegion(cad, [stock,...patches], params) {
  const oc = cad.getOC(), {hold,close} = scope();
  try {
    if (patches.some(face=>!(face instanceof cad.Face))) fail('接补输入须为独立精确曲面。');
    const {uv,pointMm} = params.support;
    const toleranceMm = params.toleranceMm ?? 8e-6;
    const faces = stock.faces.map(hold), anchor = hold(cad.makeVertex(pointMm));
    const matching = faces.filter(face=>{
      const b = hold(face.boundingBox).bounds;
      if (b[0].some((v,i)=>pointMm[i]<v-toleranceMm || pointMm[i]>b[1][i]+toleranceMm)) return false;
      const {UMin,UMax,VMin,VMax} = oc.BRepTools.UVBounds(face.wrapped);
      if (uv[0]<UMin || uv[0]>UMax || uv[1]<VMin || uv[1]>VMax) return false;
      const surface = hold(oc.BRep_Tool.Surface(face.wrapped)), p=hold(surface.Value(...uv));
      return distance(tuple(p),pointMm)<=toleranceMm && hold(new cad.DistanceQuery(face)).distanceTo(anchor)<=toleranceMm;
    });
    if (matching.length !== 1) fail('当前几何中无法唯一定位 UV 开口的支撑面。',{matchCount:matching.length});
    const source = matching[0], surface = hold(oc.BRep_Tool.Surface(source.wrapped));
    const trims=params.aperture.map(spec=>makeParameterSpline(spec,oc,hold));
    const boundary=parameterWire(trims,surface,oc,hold);
    let rimMatch;
    if(params.matchRims!==undefined){
      if(patches.length!==1)fail('边缘贴合需要一张独立的矩形补片。');
      const fitted=matchPatchRims(cad,patches[0],surface,trims,params.matchRims,hold);
      patches=[fitted.patch];
      rimMatch=fitted.report;
    }
    const maker = hold(new oc.BRepBuilderAPI_MakeFace(source.wrapped));
    maker.Add(boundary);
    if (!maker.IsDone()) fail('支撑曲面开口构造未完成。');
    const opened = hold(cad.cast(maker.Face()));
    requireShape(opened,oc,hold,'开口后支撑曲面无效，请核对 UV 范围和方向。');
    const apertureAreaMm2 = cad.measureArea(source)-cad.measureArea(opened);
    if (!(apertureAreaMm2>1e-8)) fail('开口没有在原支撑面上减少实际面积。');
    const welded = sewLocalSolid(cad,[...faces.map(face=>face===source?opened:face),...patches],patches,
      {toleranceMm,maxNormalAngleDeg:params.maxNormalAngleDeg??.1,
        strict:!!rimMatch,checkSpaceCurve:!!rimMatch,repairRetainedRims:rimMatch?.rims.some(rim=>rim.poleBoundMm>0)},hold);
    return {...welded,report:{...welded.report,apertureAreaMm2,...(rimMatch?{rimMatch,strictValid:true}:{})}};
  } finally { close(); }
}
