import {
  withObjects, wrap, station, bounds, cutterPlane, runBoolean, shapeList,
  descendants, solidParts, oneSolid, validateSolid, onFace, cutBlock,
  verifyFaces, outputFaceIds, seamError, outsideSegment, fitCircle, pcurveUV, xyz, lerp,
} from './segmented-fillet.js';

import {supportReplacement} from './spatial-rolling.js';

const LINEAR_TOLERANCE = 2e-5;
const RADIUS_TOLERANCE = 1e-5;
const SEAM_ANGLE_TOLERANCE = 0.1;
const profileKnots = { taper: [0, .12, .88, 1], smooth: [0, 1 / 3, 2 / 3, 1] };

function fail(code, message, details = {}) {
  throw Object.assign(new Error(message), { code, details });
}

function distance(a, b) {
  return Math.hypot(...a.map((x, axis) => x - b[axis]));
}

// Integrate a quadratic spline over the ramp. The resulting piecewise
// cubics have zero first and second derivatives at the endpoints.
function ramp(t, knots) {
  if (t <= 0 || t >= 1) return Math.max(0, Math.min(1, t));
  return knots.reduce((sum, knot, i) => {
    const divisor = knots.reduce((product, other, j) => j === i ? product : product * (other - knot), 1);
    return sum + Math.max(0, t - knot) ** 3 / divisor;
  }, 0);
}

function createRoundedBlock(block, radius, fraction, knots, cad, oc, own) {
  const fillet = own(new oc.BRepFilletAPI_MakeFillet(block.piece.wrapped, oc.ChFi3d_FilletShape.ChFi3d_Rational));
  fillet.SetParams(1e-6, 1e-6, 1e-6, 1e-7, 1e-7, 1e-5);
  fillet.Add(block.edge.wrapped);
  if (fillet.NbContours() !== 1 || fillet.NbEdges(1) !== 1 ||
      !wrap(fillet.Edge(1, 1), cad, own).isSame(block.edge)) {
    fail('CHAIN_EXPANSION', '隔离区间未形成单条独立的圆角棱。');
  }
  const spineLengthMm = fillet.Length(1);
  if (!(spineLengthMm * Math.min(fraction, 1 - 2 * fraction) > 20 * LINEAR_TOLERANCE)) {
    fail('SEGMENT_TOO_SHORT', '收尾或恒半径主段太短。', { spineLengthMm });
  }

  // OCCT interpolates these points by arc length with zero outer derivatives.
  // The two transition laws and the intervening constant polynomial form one
  // C2 cubic spline, so its breakpoints specify the complete radius law.
  const stations = knots.map(t => [fraction * t, radius * ramp(t, knots)]);
  const samples = [...stations, ...stations.slice().reverse().map(([x, r]) => [1 - x, r])];
  const radii = own(new oc.NCollection_Array1_gp_Pnt2d(1, samples.length));
  samples.forEach(([x, r], i) => radii.SetValue(i + 1, own(new oc.gp_Pnt2d(x, r))));
  fillet.SetRadius(radii, 1, 1);
  fillet.Build();
  if (!fillet.IsDone()) {
    fail('NATIVE_FILLET_FAILED', 'OCCT 无法求解此区间的零端半径圆角。', {
      faultyContours: fillet.NbFaultyContours(),
    });
  }

  const rounded = oneSolid(wrap(fillet.Shape(), cad, own), cad, oc, own, 'FILLET_NOT_SINGLE_SOLID');
  const generated = shapeList(fillet.Generated(block.edge.wrapped), cad, own);
  if (!generated.length || generated.length>16 || generated.some(face=>!(face instanceof cad.Face))) {
    fail('BLEND_FACE_NOT_ISOLATED', '无法追溯分片圆角。', {
      generatedCount: generated.length,
    });
  }
  const blockFaces = block.piece.faces.map(own);
  const mapFace = face => blockFaces.some(item => item.isSame(face)) ? descendants(fillet, face, cad, own) : [face];
  if(generated.length>1)return {...rebuildSplitFaces(block,generated,cad,oc,own),spineLengthMm};
  return {rounded,generated,mapFace,spineLengthMm};
}

function readTerminations(collapsedEdges, face, ends, resultEdges, oc, own) {
  const surface = own(new oc.BRepAdaptor_Surface(face.wrapped, true));
  const endsInFace = collapsedEdges.map(edge => {
    const pcurve = own(new oc.BRepAdaptor_Curve2d(edge.wrapped, face.wrapped));
    const uv = [0, .25, .5, .75, 1].map(t => pcurveUV(pcurve, t, own));
    const points = uv.map(point => xyz(own(surface.Value(...point))));
    const extentMm = Math.max(...points.flatMap(point => points.map(other => distance(point, other))));
    const resultEdgeId = resultEdges.findIndex(item => item.isSame(edge));
    return { uv, points, extentMm, resultEdgeId };
  });
  const first = endsInFace.findIndex(item => distance(item.points[0], ends[0].point) <= LINEAR_TOLERANCE);
  if (first === -1) fail('SHARP_END_NOT_VERIFIED', '圆角起端没有收至指定锐边。');
  const ordered = [endsInFace[first], endsInFace[1 - first]];
  const endpoints = ordered.map((item, index) => {
    const anchorDistanceMm = Math.max(...item.points.map(point => distance(point, ends[index].point)));
    if (Math.max(item.extentMm, anchorDistanceMm) > LINEAR_TOLERANCE || item.resultEdgeId < 0) {
      fail('SHARP_END_NOT_VERIFIED', '圆角端点未在精度内收敛到指定锐边。', {
        endpoint: index, anchorDistanceMm, extentMm: item.extentMm,
      });
    }
    return { ...ends[index], anchorDistanceMm, extentMm: item.extentMm, resultEdgeId: item.resultEdgeId };
  });
  const axes = [0, 1].filter(axis => ordered.every(item => {
    const [, , middle] = item.uv;
    const scale = Math.max(1, Math.abs(middle[axis]));
    return item.uv.every(uv => Math.abs(uv[axis] - middle[axis]) <= scale * 1e-8);
  }));
  if (axes.length !== 1) fail('SECTION_AXIS_UNVERIFIED', '无法从退化边定位圆角的截面方向。');
  const [axis] = axes;
  return { surface, axis, uvEnds: ordered.map(item => item.uv[2][axis]), endpoints };
}

function seamCrossing(pcurve, axis, value) {
  return withObjects(own => {
    let low = 0;
    let high = 1;
    const lowSign = pcurveUV(pcurve, low, own)[axis] - value;
    const highSign = pcurveUV(pcurve, high, own)[axis] - value;
    if (!(lowSign * highSign < 0)) fail('SECTION_OUTSIDE_TRIM', '截面不在圆角的两个实际支承接缝之间。');
    for (let step = 0; step < 38; step++) {
      const middle = (low + high) / 2;
      const sign = pcurveUV(pcurve, middle, own)[axis] - value;
      if (lowSign * sign > 0) low = middle;
      else high = middle;
    }
    return pcurveUV(pcurve, (low + high) / 2, own)[1 - axis];
  });
}

function planeSide(point, end, direction) {
  return direction * end.tangent.reduce((sum, x, axis) => sum + x * (point[axis] - end.point[axis]), 0);
}

function certifySurfaceSpan({ surface, axis, endpoints }, directions, oc) {
  return withObjects(own => {
    if (surface.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_BSplineSurface) {
      fail('SECTION_AXIS_UNVERIFIED', '收尾圆角表面须可按实际 B 样条区间验证。');
    }
    const native = own(surface.BSpline());
    const trimmed = own(new oc.Geom_BSplineSurface(native));
    trimmed.Segment(surface.FirstUParameter(), surface.LastUParameter(),
      surface.FirstVParameter(), surface.LastVParameter());

    // Positive rational basis weights keep the entire surface inside the
    // convex hull of the poles. The UV rectangle is conservative for trims.
    let maxHullRangeOverrunMm = 0;
    for (let i = 1; i <= trimmed.NbUPoles(); i++) {
      for (let j = 1; j <= trimmed.NbVPoles(); j++) {
        if (!(trimmed.Weight(i, j) > 0)) fail('SECTION_AXIS_UNVERIFIED', '不能验证圆角面控制点包络。');
        const point = xyz(own(trimmed.Pole(i, j)));
        endpoints.forEach((end, index) => {
          maxHullRangeOverrunMm = Math.max(maxHullRangeOverrunMm, -planeSide(point, end, directions[index]));
        });
      }
    }
    const [degree, count, multiplicity] = axis === 0
      ? [trimmed.UDegree(), trimmed.NbUKnots(), i => trimmed.UMultiplicity(i)]
      : [trimmed.VDegree(), trimmed.NbVKnots(), i => trimmed.VMultiplicity(i)];
    let longitudinalParametricContinuity = degree;
    for (let i = 2; i < count; i++) {
      longitudinalParametricContinuity = Math.min(longitudinalParametricContinuity, degree - multiplicity(i));
    }
    return { maxHullRangeOverrunMm, longitudinalParametricContinuity };
  });
}

function readSections(face, seamEdges, terminations, segment, oc, own) {
  const { surface, axis, uvEnds, endpoints } = terminations;
  const { fraction, knots, radius, directions } = segment;
  const pcurves = seamEdges.map(edge => own(new oc.BRepAdaptor_Curve2d(edge.wrapped, face.wrapped)));
  const plateau = [0, .1, .25, .5, .75, .9, 1].map(t => lerp(fraction, 1 - fraction, t));
  const rampSamples = [.25, .5, .75, .9];
  const fractions = [...rampSamples.map(t => t * fraction), ...plateau,
    ...rampSamples.slice().reverse().map(t => 1 - t * fraction)];
  const sections = fractions.map((t, i) => {
    const at = lerp(...uvEnds, t);
    const across = pcurves.map(curve => seamCrossing(curve, axis, at));
    const points = Array.from({ length: 17 }, (_, j) => {
      const x = lerp(...across, j / 16);
      return xyz(own(surface.Value(...(axis === 0 ? [at, x] : [x, at]))));
    });
    const metrics = fitCircle(points);
    const main = i >= rampSamples.length && i < rampSamples.length + plateau.length;
    const expectedRadiusMm = main ? radius : radius * ramp(Math.min(t, 1 - t) / fraction, knots);
    const radiusErrorMm = Math.abs(metrics.radiusMm - expectedRadiusMm);
    const maxRangeOverrunMm = Math.max(0, ...points.flatMap(point => endpoints.map((end, index) =>
      -planeSide(point, end, directions[index]))));
    return { fraction: t, main, expectedRadiusMm, ...metrics, radiusErrorMm, maxRangeOverrunMm };
  });
  const maxMainRadiusErrorMm = Math.max(...sections.filter(item => item.main).map(item => item.radiusErrorMm));
  const maxRampRadiusErrorMm = Math.max(...sections.filter(item => !item.main).map(item => item.radiusErrorMm));
  const maxSectionResidualMm = Math.max(...sections.map(item => Math.max(item.circleResidualMm, item.planeResidualMm)));
  const maxRangeOverrunMm = Math.max(...sections.map(item => item.maxRangeOverrunMm));
  if (maxMainRadiusErrorMm > RADIUS_TOLERANCE || maxRampRadiusErrorMm > LINEAR_TOLERANCE ||
      maxSectionResidualMm > RADIUS_TOLERANCE || maxRangeOverrunMm > LINEAR_TOLERANCE) {
    fail('SECTION_NOT_VERIFIED', '实际圆角截面的半径、圆度或区间超差。', {
      maxMainRadiusErrorMm, maxRampRadiusErrorMm, maxSectionResidualMm, maxRangeOverrunMm, sections,
    });
  }
  return { maxMainRadiusErrorMm, maxRampRadiusErrorMm, maxSectionResidualMm, maxRangeOverrunMm, sections };
}

function measureBlend(result, faces, blendFaceId, affectedFaces, segment, cad, oc, own) {
  const resultEdges = result.edges.map(own);
  const blend = faces[blendFaceId];
  const boundary = blend.edges.map(own);
  const finalSupports = affectedFaces.map(item => faces[item.resultFaceId]);
  const seams = finalSupports.map(face => boundary.filter(edge => onFace(face, edge)));
  const collapsed = boundary.filter(edge =>
    oc.BRep_Tool.Degenerated(edge.wrapped) && oc.BRep_Tool.IsClosed(edge.wrapped));
  if (boundary.length !== 4 || collapsed.length !== 2 || seams.some(set => set.length !== 1) ||
      seams[0][0].isSame(seams[1][0]) || seams.flat().some(edge => collapsed.some(end => end.isSame(edge)))) {
    fail('SHARP_END_NOT_VERIFIED', '圆角边界须由两条支承缝和两个退化尖端组成。');
  }

  const seamEdges = seams.flat();
  const measuredSeams = seamEdges.map((edge, i) => ({
    sourceFaceId: affectedFaces[i].faceId, ...seamError(blend, finalSupports[i], edge, oc),
  }));
  if (measuredSeams.some(item => item.maxAngleDeg > SEAM_ANGLE_TOLERANCE ||
      item.maxGapMm > LINEAR_TOLERANCE)) {
    fail('SEAM_NOT_TANGENT', '圆角和支承面接缝超差。', { seams: measuredSeams });
  }
  const resultEdgeIds = boundary.map(edge => resultEdges.findIndex(item => item.isSame(edge)));
  if (resultEdgeIds.includes(-1)) fail('BLEND_HISTORY_LOST', '不能确认圆角在最终实体上的边编号。');

  const terminations = readTerminations(collapsed, blend, segment.ends, resultEdges, oc, own);
  const surfaceSpan = certifySurfaceSpan(terminations, segment.directions, oc);
  if (surfaceSpan.maxHullRangeOverrunMm > LINEAR_TOLERANCE || surfaceSpan.longitudinalParametricContinuity < 1) {
    fail('SURFACE_SPAN_NOT_VERIFIED', '圆角整面超出限定区间或纵向连续性不足。', surfaceSpan);
  }
  const sectionMetrics = readSections(blend, seamEdges, terminations, segment, oc, own);
  const shared = finalSupports[0].edges.map(own).filter(edge => onFace(finalSupports[1], edge));
  const retainedSharpEdge = outsideSegment(segment.curve, ...segment.domain, segment.from, segment.to, shared, cad, oc);
  return { blendFaceId, resultEdgeIds, endpoints: terminations.endpoints, seams: measuredSeams, surfaceSpan, sectionMetrics, retainedSharpEdge };
}

function rebuildSplitFaces(block, generated, cad, oc, own) {
  // Some native fillets mark a nonzero internal section as degenerate.
  // Rebuild the trimmed rectangles from the original support surfaces. No
  // fitted or extended geometry is substituted for the native fillet.
  const replacements=generated.map(face=>{
    const a=own(new oc.BRepAdaptor_Surface(face.wrapped,true));
    if(a.GetType()!==oc.GeomAbs_SurfaceType.GeomAbs_BSplineSurface)
      fail('SECTION_AXIS_UNVERIFIED','无法提取分片实际的样条面域。');
    const surf=own(new oc.Geom_BSplineSurface(own(a.BSpline())));
    surf.Segment(a.FirstUParameter(),a.LastUParameter(),a.FirstVParameter(),a.LastVParameter(),1e-12,1e-12);
    const make=own(new oc.BRepBuilderAPI_MakeFace(surf,1e-7));
    if(!make.IsDone())fail('BLEND_HISTORY_LOST','无法重建内部圆截面。');
    const output=wrap(make.Face(),cad,own);
    output.wrapped.Orientation(face.wrapped.Orientation());
    return output;
  });
  const sewing=own(new oc.BRepBuilderAPI_Sewing(1e-6,true,true,false,false));
  const source=block.piece.faces.map(own);
  const remaining=source.map(face=>{
    if(!onFace(face,block.edge))return face;
    if(face.geomType!=='PLANE')fail('UNSUPPORTED_SUPPORTS','分片收尖暂需平面支承。');
    const point=own(block.edge.startPoint).toTuple(),normal=own(face.normalAt(point)).toTuple();
    const rails=replacements.map(panel=>{
      const matches=panel.edges.map(own).filter(edge=>{
        if(oc.BRep_Tool.Degenerated(edge.wrapped))return false;
        const curve=own(new oc.BRepAdaptor_Curve(edge.wrapped));
        return [0,.25,.5,.75,1].every(t=>{
          const pt=xyz(own(curve.Value(lerp(curve.FirstParameter(),curve.LastParameter(),t))));
          return Math.abs(normal.reduce((sum,n,i)=>sum+n*(pt[i]-point[i]),0))/Math.hypot(...normal)<1e-6;
        });
      });
      if(matches.length!==1)fail('SUPPORT_SEAM_NOT_VERIFIED','每片须能定位唯一支承接触线。',{count:matches.length});
      return matches[0];
    });
    return supportReplacement(face,block.edge,own(oc.BRep_Tool.Surface(face.wrapped)),rails,cad,oc,own);
  });
  for(const f of [...remaining,...replacements])sewing.Add(f.wrapped);
  sewing.Perform();
  if(sewing.NbFreeEdges()||sewing.NbMultipleEdges()||sewing.NbDeletedFaces())
    fail('OPEN_SHELL','重建圆角片后出现未接边或重合边。',{free:sewing.NbFreeEdges(),multiple:sewing.NbMultipleEdges()});
  const shell=wrap(sewing.SewedShape(),cad,own);
  if (!(shell instanceof cad.Shell)||!oc.BRep_Tool.IsClosed(shell.wrapped))fail('OPEN_SHELL','收尾补片未形成封闭壳。');
  const maker=own(new oc.BRepBuilderAPI_MakeSolid(shell.wrapped));
  const solid=wrap(maker.Solid(),cad,own);
  if(!oc.BRepLib.OrientClosedSolid(solid.wrapped))fail('INVALID_SOLID','无法定向收尾实体。');
  const mapped=f=>sewing.IsModified(f.wrapped)?wrap(sewing.Modified(f.wrapped),cad,own):f;
  return {rounded:solid, generated:replacements.map(mapped), mapFace:f=>{const i=source.findIndex(s=>s.isSame(f));return [i<0?f:mapped(remaining[i])];}};
}

// For a straight spine between planes, every circular section is a
// translation and uniform scale of a unit arc. Constant row weights preserve
// the exact rational arc while the axial radius follows a quintic Hermite law.
function profileBlock(block, segment, cad, oc, own){
  const {ends,stations}=segment;
  const supports=block.piece.faces.map(own).filter(f=>onFace(f,block.edge));
  if(block.edge.geomType!=='LINE'||supports.length!==2||supports.some(f=>f.geomType!=='PLANE'))
    fail('UNSUPPORTED_SUPPORTS','多站半径要求一条直边和两张平面支承。');
  const normals=supports.map(f=>{
    const n=own(f.normalAt(ends[0].point)).toTuple();return n.map(x=>x/Math.hypot(...n));
  });
  const cosine=normals[0].reduce((s,n,k)=>s+n*normals[1][k],0);
  if(!(Math.abs(cosine)<.99999))fail('UNSUPPORTED_ANGLE','夹角退化。');
  const offsets=normals.map((n,i)=>n.map((v,k)=>(cosine*v-normals[1-i][k])/(1+cosine)));
  const axial=distance(ends[0].point,ends[1].point);
  const array=(Ctor,values)=>{
    const a=own(new Ctor(1,values.length));values.forEach((x,k)=>a.SetValue(k+1,x));return a;
  };
  const make=(start,end)=>{
    const poles=own(new oc.NCollection_Array2_gp_Pnt(1,3,1,6));
    const weights=own(new oc.NCollection_Array2_double(1,3,1,6));
    for(let j=0;j<=5;j++){
      const t=lerp(start[0],end[0],j/5),r=j<=2?start[1]:end[1];
      const base=ends[0].point.map((v,k)=>lerp(v,ends[1].point[k],t));
      for(let i=0;i<3;i++){
        const p=i===1?base:base.map((v,k)=>v+r*offsets[i/2][k]);
        poles.SetValue(i+1,j+1,own(new oc.gp_Pnt(...p)));
        weights.SetValue(i+1,j+1,i===1?Math.sqrt((1+cosine)/2):1);
      }
    }
    const real=oc.NCollection_Array1_double,int=oc.NCollection_Array1_int;
    const surface=own(new oc.Geom_BSplineSurface(poles,weights,array(real,[0,1]),array(real,[start[0],end[0]]),
      array(int,[3,3]),array(int,[6,6]),2,5,false,false));
    const maker=own(new oc.BRepBuilderAPI_MakeFace(surface,1e-7));
    if(!maker.IsDone())fail('NATIVE_FILLET_FAILED','不能构造指定半径段。');
    return wrap(maker.Face(),cad,own);
  };
  const pairs=stations.slice(1).map((end,i)=>[stations[i],end]);
  // Construct any constant-radius cores before attaching the ramps.
  const panels=pairs.map((p,i)=>({p,i})).sort((a,b)=>Number(a.p[0][1]!==a.p[1][1])-Number(b.p[0][1]!==b.p[1][1]));
  const faces=[];
  for (const {p,i} of panels)faces[i]=make(...p);
  return {...rebuildSplitFaces(block,faces,cad,oc,own),spineLengthMm:axial};
}

function targetRadius(segment,t){
  if(!segment.stations)return segment.radius*ramp(Math.min(t,1-t)/segment.fraction,segment.knots);
  const stations=segment.stations;
  const index=stations.findIndex(([v],i)=>i&&v>=t);
  if(index<1)fail('SECTION_OUTSIDE_TRIM','站点超出区间。');
  const [a,r0]=stations[index-1],[b,r1]=stations[index],s=(t-a)/(b-a);
  return lerp(r0,r1,s**3*(10+s*(-15+6*s)));
}

function measureGroup(result, faces, ids, affectedFaces, segment, cad, oc, own) {
  const edges=result.edges.map(own),support=affectedFaces.map(s=>faces[s.resultFaceId]);
  const resultEdgeIds=new Set(),seams=[],joints=[],tips=[];
  const pieces=ids.map(id=>{
    const face=faces[id],boundary=face.edges.map(own);
    const rails=support.map((s,i)=>{
      const found=boundary.filter(e=>onFace(s,e));
      if(found.length!==1)fail('SUPPORT_SEAM_NOT_VERIFIED','每片须有两条可追溯的纵缝。');
      seams.push({blendFaceId:id,sourceFaceId:affectedFaces[i].faceId,...seamError(face,s,found[0],oc)});
      return found[0];
    });
    const ends=boundary.filter(e=>!rails.some(r=>r.isSame(e)));
    if(ends.length!==2)fail('END_RANGE_NOT_VERIFIED','每片须有两个端截面。');
    const surface=own(new oc.BRepAdaptor_Surface(face.wrapped,true));
    const cuts=ends.map(e=>{
      const line=own(new oc.BRepAdaptor_Curve2d(e.wrapped,face.wrapped));
      const uv=Array.from({length:9},(_,i)=>pcurveUV(line,i/8,own));
      const points=uv.map(pair=>xyz(own(surface.Value(...pair))));
      const axis=[0,1].find(k=>uv.every(v=>Math.abs(v[k]-uv[0][k])<1e-8));
      if(axis===undefined)fail('SECTION_AXIS_UNVERIFIED','圆角分片截面方向不明。');
      return {edge:e,axis,at:uv[0][axis],points,id:edges.findIndex(a=>a.isSame(e))};
    });
    for(const e of boundary)resultEdgeIds.add(edges.findIndex(a=>a.isSame(e)));
    if(resultEdgeIds.has(-1)||cuts[0].axis!==cuts[1].axis)fail('BLEND_HISTORY_LOST','分片边界不完整。');
    return {id,face,surface,cuts,axis:cuts[0].axis,rails};
  });
  for(const part of pieces)for(const cut of part.cuts){
    const neighbor=pieces.filter(other=>other!==part&&other.cuts.some(c=>c.edge.isSame(cut.edge)));
    const extentMm=Math.max(...cut.points.map(p=>distance(p,cut.points[0])));
    if(neighbor.length===1){
      if(extentMm<=LINEAR_TOLERANCE||oc.BRep_Tool.Degenerated(cut.edge.wrapped))
        fail('SHARP_END_NOT_VERIFIED','分片交界缩成了尖点。');
      cut.next=neighbor[0];
      if(part.id<cut.next.id)joints.push({edgeId:cut.id,faceIds:[part.id,cut.next.id],
        ...seamError(part.face,cut.next.face,cut.edge,oc),...fitCircle(cut.points)});
    }else{
      const index=segment.ends.findIndex(end=>cut.points.every(p=>distance(p,end.point)<=LINEAR_TOLERANCE));
      if(neighbor.length||index<0||extentMm>LINEAR_TOLERANCE||tips[index])
        fail('SHARP_END_NOT_VERIFIED','分片组实际外端没有收至指定锐边。');
      tips[index]={part,cut,measurement:{...segment.ends[index],extentMm,resultEdgeId:cut.id,
        anchorDistanceMm:Math.max(...cut.points.map(p=>distance(p,segment.ends[index].point)))}};
    }
  }
  if(!tips[0]||!tips[1]||joints.length!==pieces.length-1||
    [...seams,...joints].some(s=>!(s.maxAngleDeg<=SEAM_ANGLE_TOLERANCE&&s.maxGapMm<=LINEAR_TOLERANCE)))
    fail('SEAM_NOT_TANGENT','分片圆角的端点、内部接缝或支承面不连续。');
  const endpoints=tips.map(t=>t.measurement),ordered=[];
  let {part,cut}=tips[0];
  let total=0;
  while(part){
    if(ordered.some(item=>item.id===part.id))fail('BLEND_HISTORY_LOST','圆角分片出现环路。');
    const opposite=part.cuts.find(c=>c!==cut);
    const span=Math.abs(opposite.at-cut.at);
    if(!(span>1e-10))fail('SECTION_AXIS_UNVERIFIED','零长度圆角片。');
    const surfaceSpan=certifySurfaceSpan({...part,endpoints},segment.directions,oc);
    if(surfaceSpan.maxHullRangeOverrunMm>LINEAR_TOLERANCE||surfaceSpan.longitudinalParametricContinuity<1)
      fail('SURFACE_SPAN_NOT_VERIFIED','分片越界或纵向连续性不足。');
    ordered.push({...part,start:total,end:total+span,uvEnds:[cut.at,opposite.at],surfaceSpan});
    total+=span;
    part=opposite.next;
    if(part)cut=part.cuts.find(c=>c.edge.isSame(opposite.edge));
  }
  if(ordered.length!==ids.length||ordered.at(-1).id!==tips[1].part.id)
    fail('BLEND_HISTORY_LOST','分片未连通两个真实尖端。');
  const sections=[];
  for(const item of ordered){
    const {surface,axis,rails,uvEnds,start,end}=item;
    const pcurves=rails.map(edge=>own(new oc.BRepAdaptor_Curve2d(edge.wrapped,item.face.wrapped)));
    for(let i=1;i<=15;i++){
      const local=i/16,t=lerp(start,end,local)/total,at=lerp(...uvEnds,local);
      const across=pcurves.map(line=>seamCrossing(line,axis,at));
      const points=Array.from({length:17},(_,j)=>{
        const q=lerp(...across,j/16);return xyz(own(surface.Value(...(axis?[q,at]:[at,q]))));
      });
      const fit=fitCircle(points),phase=Math.min(t,1-t)/segment.fraction;
      const expectedRadiusMm=targetRadius(segment,t);
      sections.push({fraction:t,main:segment.stations?true:phase>=1,expectedRadiusMm,...fit,radiusErrorMm:Math.abs(fit.radiusMm-expectedRadiusMm)});
    }
    if(end<total){
      const joint=joints.find(j=>j.faceIds.includes(item.id)&&!('fraction' in j));
      if(!joint)fail('BLEND_HISTORY_LOST','无法确定分片顺序。');
      joint.fraction=end/total;
      const target=targetRadius(segment,joint.fraction);
      joint.expectedRadiusMm=target;
      if(Math.max(Math.abs(joint.radiusMm-target),joint.planeResidualMm,joint.circleResidualMm)>RADIUS_TOLERANCE)
        fail('SECTION_NOT_VERIFIED','内缝半径不符合目标规律。');
    }
  }
  const peak=main=>Math.max(0,...sections.filter(s=>s.main===main).map(s=>s.radiusErrorMm));
  const maxMainRadiusErrorMm=peak(true),maxRampRadiusErrorMm=peak(false);
  const maxSectionResidualMm=Math.max(...sections.map(s=>Math.max(s.circleResidualMm,s.planeResidualMm)));
  if(!(maxMainRadiusErrorMm>=0&&maxMainRadiusErrorMm<=RADIUS_TOLERANCE&&maxRampRadiusErrorMm>=0&&
      maxRampRadiusErrorMm<=LINEAR_TOLERANCE&&maxSectionResidualMm<=RADIUS_TOLERANCE))
    fail('SECTION_NOT_VERIFIED','分片半径或圆度超差。',{maxMainRadiusErrorMm,maxRampRadiusErrorMm,maxSectionResidualMm});
  const shared=support[0].edges.map(own).filter(e=>onFace(support[1],e));
  const retainedSharpEdge=outsideSegment(segment.curve,...segment.domain,segment.from,segment.to,shared,cad,oc);
  joints.sort((a,b)=>a.fraction-b.fraction);
  return {blendFaceIds:ordered.map(c=>c.id),resultEdgeIds:[...resultEdgeIds],seams,joints,endpoints,retainedSharpEdge,
    surfaceSpans:ordered.map(p=>p.surfaceSpan),sectionMetrics:{sections,maxMainRadiusErrorMm,maxRampRadiusErrorMm,maxSectionResidualMm}};
}

function verifiedParams(source, p, cad) {
  if (!(source instanceof cad.Solid)) fail('INVALID_SOURCE', '局部收尾圆角要求单个实心实体。');
  const { edgeIds, radius, segments, endMode, transitionFraction, protectedFaceIds = [] } = p ?? {};
  const interval = segments?.[0], stations=p.radiusStations;
  if(endMode==='profile'&&(!Array.isArray(stations)||stations.length<3||stations.length>12||
    !Array.from(stations).every((v,i)=>Array.isArray(v)&&v.length===2&&v.every(Number.isFinite)&&
      (i===0?v[0]===0&&v[1]===0:v[0]-stations[i-1][0]>=.01-1e-12&&
      (i===stations.length-1?v[0]===1&&v[1]===0:v[1]>=.01)))||
    Math.max(...stations.map(v=>v[1]))!==radius))
    fail('PARAM_SCHEMA_INVALID','请给出 3–12 组位置和半径。首末为 0 0 和 1 0，位置递增至少 0.01，内部半径至少 0.01，最大值等于输入 R。');
  if (!Array.isArray(edgeIds) || edgeIds.length !== 1 || !Number.isInteger(edgeIds[0]) || edgeIds[0] < 0 ||
      !Array.isArray(segments) || segments.length !== 1 ||
      !Number.isFinite(interval?.from) || !Number.isFinite(interval?.to) ||
      !(0 < interval.from && interval.from < interval.to && interval.to < 1) ||
      !Number.isFinite(radius) || !(radius > 0) ||
      (endMode!=='profile'&&(!['taper','smooth'].includes(endMode)||!Number.isFinite(transitionFraction) || !(0 < transitionFraction && transitionFraction < .5))) ||
      !Array.isArray(protectedFaceIds) || Array.from(protectedFaceIds).some(id => !Number.isInteger(id) || id < 0)) {
    fail('PARAM_SCHEMA_INVALID', '需要单条边、一个内部区间、正半径、taper 或 smooth、以及 0–0.5 之间的过渡占比。');
  }
  return { edgeId: edgeIds[0], radius, from: interval.from, to: interval.to, endMode,
    fraction: transitionFraction, protectedIds: [...new Set(protectedFaceIds)] };
}

export function softFillet(source, p, cad, oc) {
  const { edgeId, radius, from, to, endMode, fraction, protectedIds } = verifiedParams(source, p, cad);
  let phase = 'source';
  try {
    return withObjects(own => {
      const sourceFaces = source.faces.map(own);
      const edge = source.edges.map(own)[edgeId];
      if (!edge) fail('EDGE_NOT_FOUND', '指定的源边不存在。');
      if (protectedIds.some(id => !sourceFaces[id])) fail('STALE_REFERENCE', '指定的保护面不存在。');
      if (oc.BRep_Tool.Degenerated(edge.wrapped) || oc.BRep_Tool.IsClosed(edge.wrapped)) {
        fail('DEGENERATE_EDGE', '仅支持具有可用三维曲线的非闭合锐边。');
      }
      const supports = sourceFaces.flatMap((face, i) => onFace(face, edge) ? [i] : []);
      if (supports.length !== 2) fail('SUPPORT_NOT_MANIFOLD', '指定的源边须有两个支承面。');
      if (supports.some(id => protectedIds.includes(id))) fail('PROTECTED_SUPPORT', '圆角会裁剪指定的保护面。');
      const sourceVolumeMm3 = validateSolid(source, cad, oc, 'INVALID_SOURCE');
      const curve = own(new oc.BRepAdaptor_Curve(edge.wrapped));
      const domain = [curve.FirstParameter(), curve.LastParameter()];
      if (!domain.every(Number.isFinite) || !(domain[0] < domain[1])) {
        fail('EDGE_RANGE_UNDEFINED', '无法定位源边的有限参数范围。');
      }
      const ends = [from, to].map(t => station(curve, lerp(...domain, t), oc));
      const middle = xyz(own(curve.Value(lerp(...domain, (from + to) / 2))));
      const knots = profileKnots[endMode];
      const signedMiddle = ends.map(end => planeSide(middle, end, 1));
      if (signedMiddle.some(value => !Number.isFinite(value) || Math.abs(value) <= LINEAR_TOLERANCE)) {
        fail('SEGMENT_NOT_ISOLATED', '无法确定圆角区间在端点切面内的方向。');
      }
      const directions = signedMiddle.map(Math.sign);
      const segment = { from, to, radius, fraction, knots, curve, domain, ends, directions,stations:p.radiusStations };

      phase = 'split';
      const extent = bounds(source).span * 1.01;
      const planes = ends.map(end => cutterPlane(end, extent, oc, cad, own));
      const copy = own(new oc.BRepBuilderAPI_Transform(source.wrapped, own(new oc.gp_Trsf()), true, false));
      const working = wrap(copy.Shape(), cad, own);
      const workingEdge = wrap(copy.ModifiedShape(edge.wrapped), cad, own);
      const workingFaces = sourceFaces.map(face => wrap(copy.ModifiedShape(face.wrapped), cad, own));
      const split = runBoolean(oc.BRepAlgoAPI_Splitter, working, planes, oc, own, 'SPLIT_FAILED');
      const pieces = solidParts(wrap(split.Shape(), cad, own), cad, oc, own);
      if (pieces.length < 2) fail('SEGMENT_NOT_ISOLATED', '端点切面未能隔离选定区间。');
      const block = cutBlock(split, workingEdge, pieces, ...ends, middle, cad, oc, own);
      const pieceVolumes = pieces.map(piece => validateSolid(piece, cad, oc, 'INVALID_SPLIT_BLOCK'));
      const splitVolumeMm3 = pieceVolumes.reduce((sum, value) => sum + value, 0);
      const blockVolumeMm3 = pieceVolumes[pieces.indexOf(block.piece)];

      phase = 'fillet';
      const rounded = segment.stations?profileBlock(block,segment,cad,oc,own):createRoundedBlock(block, radius, fraction, knots, cad, oc, own);
      const roundedVolumeMm3 = validateSolid(rounded.rounded, cad, oc, 'INVALID_FILLET_BLOCK');

      phase = 'rejoin';
      const fuse = runBoolean(oc.BRepAlgoAPI_Fuse, rounded.rounded, pieces.filter(piece => piece !== block.piece),
        oc, own, 'REJOIN_FAILED');
      fuse.SimplifyResult(true, true, 1e-7);
      const result = oneSolid(wrap(fuse.Shape(), cad, own), cad, oc, own, 'RESULT_NOT_SINGLE_SOLID');
      const resultVolumeMm3 = validateSolid(result, cad, oc, 'INVALID_RESULT');
      const removedVolumeMm3 = sourceVolumeMm3 - resultVolumeMm3;
      const localRemovedMm3 = blockVolumeMm3 - roundedVolumeMm3;
      const volumeToleranceMm3 = Math.max(1e-6, sourceVolumeMm3 * 2e-8);
      if (!(removedVolumeMm3 > volumeToleranceMm3) ||
          Math.abs(removedVolumeMm3 - localRemovedMm3) > volumeToleranceMm3 ||
          Math.abs(splitVolumeMm3 - sourceVolumeMm3) > volumeToleranceMm3) {
        fail('MATERIAL_BALANCE_FAILED', '最终实体去料与隔离件的去料不一致。', {
          removedVolumeMm3, localRemovedMm3, volumeToleranceMm3,
        });
      }

      phase = 'verify';
      const finalFaces = result.faces.map(own);
      const faces = verifyFaces(sourceFaces, workingFaces, finalFaces, supports, protectedIds, split, rounded, fuse, cad, oc, own);
      const blendIds = outputFaceIds(finalFaces, rounded.generated.flatMap(f=>descendants(fuse,f,cad,own)));
      if (!blendIds.length || finalFaces.length !== sourceFaces.length + blendIds.length ||
          faces.some(item => blendIds.includes(item.resultFaceId))) {
        fail('EXTRA_REJOIN_FACES', '拼合后仅允许新增圆角面，不能有端盖。', { blendIds });
      }
      const affectedFaces = supports.map(id => faces[id]);
      const measurements = blendIds.length>1 ? measureGroup(result,finalFaces,blendIds,affectedFaces,segment,cad,oc,own)
        : measureBlend(result, finalFaces, blendIds[0], affectedFaces, segment, cad, oc, own);
      const output = result.clone();
      output.detailReport = {
        maxSectionRadiusErrorMm: measurements.sectionMetrics.maxMainRadiusErrorMm,
        radiusBasis: segment.stations?'axial-circular-sections':'constant-middle-with-variable-ends',
        strategy: segment.stations?'analytic-quintic-profile':'isolated-variable-radius-fillet', endTreatment: 'sharp-ends', endMode,
        ...(segment.stations?{radiusStations:segment.stations}:{transitionFraction:fraction}),
        sourceEdgeIds: [edgeId], expandedEdgeIds: [], radiusMm: radius, affectedFaces,
        protectedFaces: protectedIds.map(id => faces[id]),
        verifiedUnchangedFaces: faces.filter(item => !supports.includes(item.faceId)),
        sourceVolumeMm3, resultVolumeMm3, removedVolumeMm3, localRemovedMm3, volumeToleranceMm3,
        segments: [{ from, to, sourceCurveParameters: domain, spineLengthMm: rounded.spineLengthMm, ...measurements }],
      };
      return output;
    });
  } catch (error) {
    throw Object.assign(new Error(error?.code ? error.message : '局部收尾圆角求解或验证失败。', { cause: error }), {
      code: error?.code || 'KERNEL_EXCEPTION',
      details: { phase, edgeId, from, to, endMode, ...error?.details },
    });
  }
}
