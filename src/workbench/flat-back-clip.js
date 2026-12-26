import {scope, tuple, distance} from '../modeling/freeform/exact-input.js';
import {surfaceTrim} from '../surface-repair.js';
import {heightDomainIntegral, measureHeightDomain} from '../modeling/inspection/height-domain-volume.js';
import {rememberIntegratedVolume} from '../modeling/precise-volume.js';
import {parameterWire, precisionFailure, sewLocalSolid} from './local-region.js';

const chartTolerance = 5e-8;
const faceTolerance = 8e-6;
const planeTolerance = 1e-6;
const fail = (message, details) => precisionFailure('WORKBENCH_FLAT_CLIP_INVALID',message,details);

function greville(count, degree, knotCount, knot, multiplicity) {
  const flat = [];
  for (let i=1;i<=knotCount;i++) for (let r=0;r<multiplicity(i);r++) flat.push(knot(i));
  if (flat.length!==count+degree+1) fail('浮雕支撑的节点结构无法验证。');
  return Array.from({length:count},(_,i)=>flat.slice(i+1,i+degree+1).reduce((a,b)=>a+b,0)/degree);
}

function affineChart(face, oc, hold) {
  const surface = hold(new oc.BRepAdaptor_Surface(face.wrapped,false)).BSpline();
  hold(surface);
  const nu = surface.NbUPoles(), nv = surface.NbVPoles();
  if (surface.IsURational() || surface.IsVRational() || surface.IsUPeriodic() || surface.IsVPeriodic() || nu*nv>262144) {
    fail('参数域裁切适用于有界非周期、非有理的直角投影曲面。');
  }
  const u = greville(nu,surface.UDegree(),surface.NbUKnots(),i=>surface.UKnot(i),i=>surface.UMultiplicity(i));
  const v = greville(nv,surface.VDegree(),surface.NbVKnots(),i=>surface.VKnot(i),i=>surface.VMultiplicity(i));
  const a = tuple(hold(surface.Pole(1,1))), b=tuple(hold(surface.Pole(nu,nv)));
  const dx = (b[0]-a[0])/(u.at(-1)-u[0]), dy=(b[1]-a[1])/(v.at(-1)-v[0]);
  if (Math.abs(dx)<1e-9 || Math.abs(dy)<1e-9) fail('浮雕 XY 参数轴退化。');
  const ox=a[0]-dx*u[0],oy=a[1]-dy*v[0];
  let maxResidual = 0;
  for (let i=0;i<nu;i++) for(let j=0;j<nv;j++){
    const point = surface.Pole(i+1,j+1);
    try {maxResidual=Math.max(maxResidual,Math.abs(point.X()-(ox+dx*u[i])),Math.abs(point.Y()-(oy+dy*v[j])));}
    finally {point.delete();}
  }
  if (maxResidual>chartTolerance) fail('来源曲面的 XY 控制网不是可验证的直角仿射投影。',{maxResidual});
  return {surface,uv:(x,y)=>[(x-ox)/dx,(y-oy)/dy],dvdy:1/dy,jacobian:Math.abs(dx*dy),maxResidual,poles:[nu,nv]};
}

function mapBoundary(edge, planar, toUv, oc, hold) {
  const pc=hold(new oc.BRepAdaptor_Curve2d(edge.wrapped,planar.wrapped));
  const original=hold(pc.Curve());
  const first=pc.FirstParameter(),last=pc.LastParameter();
  if (!original || !(last>first)) fail('裁剪后平面边界没有完整参数范围。');
  const trimmed=hold(new oc.Geom2d_TrimmedCurve(original,first,last,true,false));
  const curve=hold(oc.Geom2dConvert.CurveToBSplineCurve(trimmed));
  for(let i=1;i<=curve.NbPoles();i++){
    const pole=curve.Pole(i);
    try{
      const p=toUv(pole.X(),pole.Y()), target=new oc.gp_Pnt2d(...p);
      try{curve.SetPole(i,target);}finally{target.delete();}
    }finally{pole.delete();}
  }
  if(edge.wrapped.Orientation()===oc.TopAbs_Orientation.TopAbs_REVERSED)curve.Reverse();
  return curve;
}

function wallAt(edge, isocurve, chart, axis, z, cad, oc, hold) {
  const p=hold(edge.startPoint).toTuple(), q=hold(edge.endPoint).toTuple();
  const [a,b]=[p,q].map(point=>chart.uv(...point)[1-axis]).sort((x,y)=>x-y);
  if (b-a<=1e-9) return null;
  const maker=hold(new oc.BRepBuilderAPI_MakeEdge(isocurve,a,b));
  if (!maker.IsDone()) fail('截断边不能从原曲面等参线构造。');
  const upper=hold(cad.cast(maker.Edge()));
  const first=hold(upper.startPoint).toTuple(), last=hold(upper.endPoint).toTuple();
  const [c,d]=p[1-axis]<q[1-axis]?[p,q]:[q,p];
  const ordered = Math.abs(first[1-axis]-c[1-axis])<=Math.abs(first[1-axis]-d[1-axis])?[c,d]:[d,c];
  if (Math.abs(first[1-axis]-ordered[0][1-axis])>faceTolerance ||
      Math.abs(last[1-axis]-ordered[1][1-axis])>faceTolerance ||
      Math.min(first[2],last[2])<z-faceTolerance) fail('等参边端点与平背裁线不对应。');
  const sideEdges=[upper];
  if(distance(last,ordered[1])>faceTolerance)sideEdges.push(hold(cad.makeLine(last,ordered[1])));
  sideEdges.push(edge);
  if(distance(first,ordered[0])>faceTolerance)sideEdges.push(hold(cad.makeLine(ordered[0],first)));
  const chord=hold(upper.pointAt(.5)).toTuple();
  if (sideEdges.length===2 && Math.abs(chord[2]-z)<=faceTolerance) return null;
  return hold(cad.makeFace(hold(cad.assembleWire(sideEdges))));
}

export function buildFlatBackClip(cad, stock, params) {
  const oc=cad.getOC(), {hold,close}=scope();
  try{
    const faces=stock.faces.map(hold);
    const walls=[], tops=[], backs=[];
    for (const face of faces) {
      const bounds=hold(face.boundingBox).bounds;
      const span=bounds[1].map((value,i)=>value-bounds[0][i]);
      if (span[0]<=planeTolerance || span[1]<=planeTolerance) walls.push({face,bounds});
      else if (face.geomType==='BSPLINE_SURFACE') tops.push(face);
      else if (face.geomType==='PLANE' && span[2]<=planeTolerance) backs.push(face);
    }
    if (tops.length!==1 || backs.length!==1 || tops.length+backs.length+walls.length!==faces.length ||
        stock.solids.map(hold).length!==1) {
      fail('参数域裁切要求单一实体具有一张样条高度面、一张水平平背和可选的轴向竖直侧壁。');
    }
    const [top]=tops, [back]=backs;
    const chart=affineChart(top,oc,hold);
    const backSurface=hold(oc.BRep_Tool.Surface(back.wrapped));
    const origin=tuple(hold(backSurface.Value(0,0))), xu=tuple(hold(backSurface.Value(1,0))), yv=tuple(hold(backSurface.Value(0,1)));
    if (Math.abs(xu[2]-origin[2])+Math.abs(yv[2]-origin[2])>chartTolerance) fail('裁切要求与世界 XY 平行的平背。');
    const axis=params.axis==='X'?0:1, cut=params.coordinateMm;
    const [lo,hi]=hold(back.boundingBox).bounds.map(value=>[...value]);
    if (cut<=lo[axis]+faceTolerance || cut>=hi[axis]-faceTolerance) fail('裁切坐标须实际穿过平背。');
    const [stockMin,stockMax]=hold(stock.boundingBox).bounds;
    lo[2]=stockMin[2];
    hi[2]=stockMax[2];
    for(let i=0;i<3;i++){lo[i]-=1;hi[i]+=1;}
    if(params.keep==='lower')hi[axis]=cut;
    else lo[axis]=cut;
    const tool=hold(cad.makeBox(lo,hi)), trimmed=hold(surfaceTrim({face:back,tool,mode:'common'},cad));
    const sheets=trimmed.faces.map(hold);
    if (sheets.length!==1) fail('裁切后平背出现多个区域。',{regions:sheets.length});
    const floor=sheets[0];
    const retainedBackingAreaMm2=cad.measureArea(floor), removedBackingAreaMm2=cad.measureArea(back)-retainedBackingAreaMm2;
    if (!(removedBackingAreaMm2>1e-8)) fail('裁切没有移除可测的平背面积。');
    const plane=hold(oc.BRep_Tool.Surface(floor.wrapped));
    const p0=tuple(hold(plane.Value(0,0))),pU=tuple(hold(plane.Value(1,0))),pV=tuple(hold(plane.Value(0,1)));
    const toUv=(u,v)=>chart.uv(...[0,1].map(i=>p0[i]+u*(pU[i]-p0[i])+v*(pV[i]-p0[i])));
    const rings=floor.wires.map(hold), outer=hold(floor.clone().outerWire());
    const order=[rings.find(w=>w.isSame(outer)),...rings.filter(w=>!w.isSame(outer))];
    if (!order[0]) fail('裁切后无法识别平背外环。');
    const boundaryEdges=[], inherited=top.edges.map(hold), support=hold(oc.BRep_Tool.Surface(top.wrapped));
    const signedAreaOrientation=Math.sign((chart.uv(1,0)[0]-chart.uv(0,0)[0])*chart.dvdy);
    let reusedEdgeCount=0;
    const wires=order.map((wire,index)=>{
      const edges=wire.edges.map(hold);
      boundaryEdges.push(...edges);
      const curves=edges.map(edge=>{
        if (inherited.some(original=>original.isSame(edge))) {reusedEdgeCount++;return edge.wrapped;}
        return mapBoundary(edge,floor,toUv,oc,hold);
      });
      const built=parameterWire(curves,support,oc,hold);
      // Floor wires are oriented on an outward -Z plane. On the height
      // carrier the outer loop must be positive in UV and holes negative.
      const area=edges.reduce((sum,edge)=>{
        const curve=hold(new oc.BRepAdaptor_Curve(edge.wrapped)),point=hold(new oc.gp_Pnt());
        const first=curve.FirstParameter(),last=curve.LastParameter();
        const points=Array.from({length:17},(_,i)=>{curve.D0(first+(last-first)*i/16,point);return tuple(point);});
        const signed=points.slice(1).reduce((value,p,i)=>value+points[i][0]*p[1]-p[0]*points[i][1],0);
        return sum+(edge.wrapped.Orientation()===oc.TopAbs_Orientation.TopAbs_REVERSED?-signed:signed);
      },0)*signedAreaOrientation;
      if (Math.abs(area)<1e-10) fail('裁剪后有无法判定方向的参数环。');
      if ((area>0)!==(index===0)) built.Reverse();
      return built;
    });
    const make=hold(new oc.BRepBuilderAPI_MakeFace(support,wires[0],true));
    wires.slice(1).forEach(wire=>make.Add(wire));
    if(!make.IsDone())fail('无法用裁切轮廓重建原支撑曲面的参数区域。');
    const cropped=hold(cad.cast(make.Face()));
    if (!hold(new oc.BRepCheck_Analyzer(cropped.wrapped,true,false,false)).IsValid()) {
      fail('裁切后的高度面参数环未通过有效性检查。',{wireCount:wires.length,reusedEdgeCount});
    }
    const coordinate=chart.uv(...(axis===0?[cut,0]:[0,cut]))[axis];
    const iso=hold(axis===0?chart.surface.UIso(coordinate):chart.surface.VIso(coordinate));
    const retainedWalls=[];
    const keepDirection=params.keep==='upper'?1:-1;
    for (const {face,bounds} of walls) {
      const distances=bounds.map(point=>keepDirection*(point[axis]-cut));
      if (Math.max(...distances)<=planeTolerance) continue;
      if (Math.min(...distances)>=-planeTolerance) retainedWalls.push(face);
      else retainedWalls.push(...hold(surfaceTrim({face,tool,mode:'common'},cad)).faces.map(hold));
    }
    const cutWalls=[];
    for(const edge of boundaryEdges){
      const [min,max]=hold(edge.boundingBox).bounds;
      if(Math.max(Math.abs(min[axis]-cut),Math.abs(max[axis]-cut))>planeTolerance)continue;
      const wall=wallAt(edge,iso,chart,axis,origin[2],cad,oc,hold);
      if(wall)cutWalls.push(wall);
    }
    if(!cutWalls.length)fail('裁切未得到可构造闭合侧壁的等参边。');
    const integral=heightDomainIntegral(chart,origin[2]);
    const originalMass=measureHeightDomain(back.wires.map(hold),integral,chart,oc);
    const retainedMass=measureHeightDomain(rings,integral,chart,oc);
    const removedVolumeMm3=originalMass.volumeMm3-retainedMass.volumeMm3;
    if (!(retainedMass.volumeMm3>1e-9 && removedVolumeMm3>1e-8)) fail('裁切没有留下可核验的正体积变化。',{originalMass,retainedMass});
    const result=sewLocalSolid(cad,[cropped,floor,...retainedWalls,...cutWalls],[],{toleranceMm:faceTolerance},hold);
    rememberIntegratedVolume(result.shape,retainedMass.volumeMm3);
    const bounds=hold(result.shape.boundingBox).bounds,dim=params.keep==='lower'?bounds[1][axis]:bounds[0][axis];
    if(Math.abs(dim-cut)>faceTolerance){
      result.shape.delete();
      fail('裁切新边没有落在指定坐标。',{coordinateMm:dim});
    }
    return {...result,report:{...result.report,method:'original-surface-parameter-domain',axis:params.axis,
      keep:params.keep,coordinateMm:cut,faceCoordinateMm:dim,chartResidualMm:chart.maxResidual,poles:chart.poles,
      baseZMm:origin[2],removedBackingAreaMm2,retainedBackingAreaMm2,wallFaceCount:cutWalls.length,trimWireCount:wires.length,
      reusedEdgeCount,originalMass,retainedMass,removedVolumeMm3}};
  }finally{close();}
}
