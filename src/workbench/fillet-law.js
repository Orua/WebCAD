import {scope, curveReader, distance, dot, sub, tuple, unit} from '../modeling/freeform/exact-input.js';
import {measureBlendSectionRadius} from '../modeling/rounding/section-metrics.js';
import {checkLocalSeams, precisionFailure} from './local-region.js';

const fail = (message, details) => precisionFailure('WORKBENCH_FILLET_LAW_FAILED', message, details);
const pickError = message => precisionFailure('WORKBENCH_FILLET_LAW_SELECTION', message);
const stationsForReport = [.05,.15,.25,.5,.75,.85,.95];

function radiusAt(a,b,s){
  const t=(s-a.s)/(b.s-a.s);
  const weight=t*t*t*(10+t*(-15+6*t));
  return a.radiusMm+(b.radiusMm-a.radiusMm)*weight;
}

function interpolationPoints(stations){
  const points=[stations[0]];
  for(let i=1;i<stations.length;i++){
    const a=stations[i-1],b=stations[i];
    // OCCT interpolates these samples. Subdivide both the ramps and the flat intervals.
    for(let j=1;j<16;j++){
      const s=a.s+(b.s-a.s)*j/16;
      points.push({s,radiusMm:radiusAt(a,b,s)});
    }
    points.push(b);
  }
  return points;
}

function matchingEdge(edges, item, tolerance) {
  const matches = edges.filter(({start,end}) =>
    distance(start,item.fromMm)<=tolerance && distance(end,item.toMm)<=tolerance ||
    distance(end,item.fromMm)<=tolerance && distance(start,item.toMm)<=tolerance);
  if (matches.length !== 1) pickError('当前几何中的两端锚点须唯一匹配同一条边。');
  if (distance(matches[0].start,matches[0].end)<=tolerance) pickError('闭合边没有唯一的半径规律起点和方向。');
  return matches[0];
}

function contactsFromHistory(builder, edge, outputFaces, oc, hold) {
  const raw = hold(builder.Generated(edge.wrapped));
  const copy = hold(new oc.NCollection_List_TopoDS_Shape(raw));
  const indices = new Set();
  while (copy.Extent()) {
    const shape = hold(copy.First());
    const i = outputFaces.findIndex(face=>face.wrapped.IsSame(shape));
    if (i>=0) indices.add(i);
    copy.RemoveFirst();
  }
  return [...indices];
}

function circleSections(result, item, faceIds, cad, oc, hold) {
  const reader = curveReader(item.edge,oc,hold);
  const reverse = distance(reader.at(0),item.fromMm)>distance(reader.at(1),item.fromMm);
  const points = Array.from({length:129},(_,i)=>reader.at(reverse?1-i/128:i/128));
  const run=[0];
  for(let i=1;i<points.length;i++)run.push(run.at(-1)+distance(points[i],points[i-1]));
  const at = t => reader.at(reverse?1-t:t);
  const samples = new Set(stationsForReport);
  item.stations.slice(1).forEach((b,i)=>{
    const a=item.stations[i];
    samples.add((a.s+b.s)/2);
    if(a.radiusMm===b.radiusMm){
      samples.add((3*a.s+b.s)/4);
      samples.add((a.s+3*b.s)/4);
    }
  });
  return [...samples].sort((a,b)=>a-b).map(s=>{
    const bIndex=item.stations.findIndex(row=>row.s>=s);
    const expectedRadiusMm=radiusAt(item.stations[bIndex-1],item.stations[bIndex],s);
    const target = run.at(-1)*s;
    const index = run.findIndex(length=>length>=target);
    const t = (index-1+(target-run[index-1])/(run[index]-run[index-1]))/128;
    const origin = at(t), a=at(Math.max(0,t-1e-5)),b=at(Math.min(1,t+1e-5));
    const tangent = unit(b.map((value,i)=>value-a[i]));
    if (!tangent) return {s,status:'degenerate'};
    const q = tangent[0]<-.999999?[0,0,1,0]:[0,-tangent[2],tangent[1],1+tangent[0]];
    const l = Math.hypot(...q);
    const frame = {origin,quaternion:q.map(value=>value/l)};
    const metrics = [];
    for (const faceId of faceIds) {
      try { metrics.push(measureBlendSectionRadius(result,{plane:'YZ',offset:0,frame,faceId,curveNear:origin},cad)); }
      catch { /* Some terminating sections have multiple pieces and no unique circle. */ }
    }
    if (metrics.length!==1) return {s,status:'unresolved'};
    const measured=metrics[0];
    return {s,status:'measured',...measured,expectedRadiusMm,radiusErrorMm:Math.abs(measured.radiusMm-expectedRadiusMm)};
  });
}

export function buildFilletLaw(cad, stock, params) {
  const oc = cad.getOC(), {hold,close} = scope();
  try {
    if (stock.solids.map(hold).length !== 1) fail('变半径操作要求一个精确实体。');
    const tolerance = params.pickToleranceMm ?? 1e-4;
    const edges = stock.edges.map(edge=>{
      hold(edge);
      const a = hold(edge.startPoint), b = hold(edge.endPoint);
      return {edge,start:a.toTuple(),end:b.toTuple()};
    });
    const chosen = params.edges.map(item=>({...matchingEdge(edges,item,tolerance),...item}));
    if (new Set(chosen.map(item=>item.edge)).size !== chosen.length) pickError('每条来源边仅可指定一个半径规律。');
    const fillet = hold(new oc.BRepFilletAPI_MakeFillet(stock.wrapped,oc.ChFi3d_FilletShape.ChFi3d_Rational));
    fillet.SetParams(.005,1e-6,1e-6,4e-6,1e-6,1e-4);
    for (const [index,item] of chosen.entries()) {
      const {stations, edge, fromMm, toMm} = item;
      if (stations[0].s !== 0 || stations.at(-1).s !== 1 || stations.some(({s},i)=>i && s-stations[i-1].s<.0001)) {
        fail('半径站点必须覆盖 0 和 1，相邻站点至少间隔 0.0001。',{edge:index});
      }
      if (fillet.Contour(edge.wrapped)) pickError('同一自动形成的接合链含多个所选边，无法应用独立半径规律。');
      fillet.Add(edge.wrapped);
      const contour = fillet.Contour(edge.wrapped);
      if (!contour || fillet.NbEdges(contour)!==1) {
        fail('内核会把倒圆传播到指定独立边以外。',{edge:index,propagatedEdges:contour?fillet.NbEdges(contour):0});
      }
      const vertex = hold(fillet.FirstVertex(contour)), p = tuple(hold(oc.BRep_Tool.Pnt(vertex)));
      const reverse = distance(p,toMm)<distance(p,fromMm);
      const samples = reverse ? [...stations].reverse().map(row=>({...row,s:1-row.s})) : stations;
      const points = interpolationPoints(samples);
      const law = hold(new oc.NCollection_Array1_gp_Pnt2d(1,points.length));
      points.forEach(({s,radiusMm},i)=>law.SetValue(i+1,hold(new oc.gp_Pnt2d(s,radiusMm))));
      fillet.SetRadius(law,contour,1);
    }
    fillet.Build(hold(new oc.Message_ProgressRange()));
    if (!fillet.IsDone()) {
      const stripeStatus = Array.from({length:fillet.NbFaultyContours()},(_,i)=>fillet.StripeStatus(fillet.FaultyContour(i+1))?.value??null);
      fail('内核未完成当前半径规律。',{stripeStatus});
    }
    const result = hold(cad.cast(fillet.Shape()));
    const exact = hold(new oc.BRepCheck_Analyzer(result.wrapped,true,false,true));
    if (!exact.IsValid() || result.solids.map(hold).length !== 1) fail('变半径结果未通过严格边面有效性检查。');
    const faces = result.faces.map(hold);
    const patchIds = chosen.map(item=>contactsFromHistory(fillet,item.edge,faces,oc,hold));
    if (patchIds.some(ids=>!ids.length)) fail('无法在结果中回读全部选边生成的过渡面。');
    const stopPlanes=chosen.flatMap(item=>{
      const reader=curveReader(item.edge,oc,hold);
      const forward=distance(reader.at(0),item.fromMm)<distance(reader.at(1),item.fromMm);
      return [0,1].map(side=>{
        const normal=unit(sub(reader.at(side===0?.0001:1),reader.at(side===0?0:.9999)));
        return {point:reader.at(side),normal,radiusMm:item.stations[(side===0)===forward?0:item.stations.length-1].radiusMm};
      });
    });
    const termination=edge=>{
      const samples=[.05,.5,.95].map(t=>hold(edge.pointAt(t)).toTuple());
      return stopPlanes.some(plane=>plane.normal && samples.every(p=>{
        const d=sub(p,plane.point);
        return Math.abs(dot(d,plane.normal))<=1e-5 && Math.hypot(...d)<=3*plane.radiusMm;
      }));
    };
    const contacts = checkLocalSeams(cad,faces,[...new Set(patchIds.flat())],{toleranceMm:1e-5,maxNormalAngleDeg:.1,termination},hold);
    const radiusToleranceMm=params.radiusToleranceMm??.001;
    const edgeReports=chosen.map((item,i)=>{
      const sections=circleSections(result,item,patchIds[i],cad,oc,hold);
      const outlier=sections.find(section=>section.status!=='measured' || !Number.isFinite(section.radiusErrorMm) || section.radiusErrorMm>radiusToleranceMm ||
        section.sectionFitResidualMm>Math.min(radiusToleranceMm,1e-4) || section.planeResidualMm>1e-5);
      if(outlier)fail('过渡法截面的实际半径未满足指定规律或无法可靠测量。',{edge:i,radiusToleranceMm,...outlier});
      return {fromMm:item.fromMm,toMm:item.toMm,stations:item.stations,generatedFaceCount:patchIds[i].length,sections};
    });
    const report = {strictValid:true,...contacts,radiusToleranceMm,
      maxRadiusErrorMm:Math.max(...edgeReports.flatMap(edge=>edge.sections.map(row=>row.radiusErrorMm))),edges:edgeReports};
    return {shape:result.clone(),report};
  } finally { close(); }
}
