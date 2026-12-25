import {curveReader,fail,maxDistance,validShape} from '../exact-input.js';

import {pullbackHole} from './trim-hole-pcurve.js';

const need=(ok,message)=>{if(!ok)fail('FREEFORM_BRIDGE',message);};

function trimSpline(edge,face,oc,hold) {
  const path=hold(new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped));
  const part=hold(new oc.Geom2d_TrimmedCurve(hold(path.Curve()),path.FirstParameter(),path.LastParameter(),true,false));
  const raw=hold(oc.Geom2dConvert.CurveToBSplineCurve(part,oc.Convert_ParameterisationType.Convert_QuasiAngular));
  const spline=hold(new oc.Geom2d_BSplineCurve(raw));
  if(spline.IsPeriodic())spline.SetNotPeriodic();
  need(spline.NbPoles()<=512,'孔圈参数曲线过于复杂。');
  return spline;
}

// A reference only supplies the chosen edge. A modified face must retain
// its rectangular outer loop. Verify every outer pcurve against a UV side.
export function matchTrims(face,edge,side,oc,cad,hold) {
  const outer=hold(cad.cast(oc.BRepTools.OuterWire(face.wrapped)));
  const edges=outer.edges.map(hold),holes=face.wires.map(hold).filter(wire=>!wire.isSame(outer));
  need(edges.some(e=>e.isSame(edge)),'匹配边必须位于外环。');
  if(side===1)return {holes};
  need(edges.length===4&&holes.length<=16,'修改面的外环须为四条完整等参边，内孔最多 16 个。');
  const {UMin,UMax,VMin,VMax}=oc.BRepTools.UVBounds(face.wrapped);
  const sides=[[0,UMin],[0,UMax],[1,VMin],[1,VMax]],seen=new Set();
  for(const e of edges){
    const spline=trimSpline(e,face,oc,hold);
    const points=Array.from({length:spline.NbPoles()},(_,i)=>{
      const p=hold(spline.Pole(i+1));return [p.X(),p.Y()];
    });
    const index=sides.findIndex(([axis,value])=>points.every(p=>Math.abs(p[axis]-value)<=1e-8));
    need(index>=0&&!seen.has(index),'修改面的裁剪外环须保留完整矩形参数域。');
    seen.add(index);
  }
  return {holes,face};
}

function transferHoleEdge(edge,chart,protectedU,{oc,hold,cad}) {
  const spline=chart.trim.region?pullbackHole(edge,chart,protectedU,{oc,hold}):trimSpline(edge,chart.trim.face,oc,hold);
  const {U1,U2,V1,V2,exchange,reversed,surface}=chart;
  // An affine chart change preserves rational weights. Positive weights and
  // the convex hull of all poles keep the complete hole outside both bands.
  if(!chart.trim.region)for(let j=1;j<=spline.NbPoles();j++){
    const p=hold(spline.Pole(j));
    let [u,v]=exchange?[p.Y(),p.X()]:[p.X(),p.Y()];
    if(reversed!==exchange)u=U1+U2-u;
    v=(v-V1)/(V2-V1);
    need(spline.Weight(j)>0&&u>protectedU[0]+1e-9&&u<protectedU.at(-1)-1e-9&&v>0&&v<1,
      '孔圈的控制范围与匹配带或外边界相交，请缩小影响宽度。');
    spline.SetPole(j,hold(new oc.gp_Pnt2d(u,v)));
  }
  const build=hold(new oc.BRepBuilderAPI_MakeEdge(spline,surface,spline.FirstParameter(),spline.LastParameter()));
  need(build.IsDone(),'无法转移孔圈参数边。');
  const out=hold(cad.cast(build.Edge()));
  need(oc.BRepLib.BuildCurve3d(out.wrapped,1e-9,oc.GeomAbs_Shape.GeomAbs_C1,14,512),'无法重建孔圈三维边。');
  const drift=(a,b)=>{
    const reader=curveReader(a,oc,hold);
    const n=chart.trim.region?64:16;
    return maxDistance(Array.from({length:n+1},(_,i)=>reader.at(i/n)),b,cad);
  };
  const error=Math.max(drift(out,edge),drift(edge,out));
  need(error<=1e-6,'孔圈三维位置变化超过允许范围。');
  return {out,error};
}

export function restoreMatchHoles(chart,protectedU,ctx) {
  const {oc,cad,hold}=ctx;
  const build=hold(new oc.BRepBuilderAPI_MakeFace(chart.surface,1e-7));
  let maxHoleDriftMm=0,holeEdgeCount=0;
  const loops=[];
  for(const hole of chart.trim.holes){
    const edges=hole.edges.map(hold);
    holeEdgeCount+=edges.length;
    need(holeEdgeCount<=64,'孔圈边数超过匹配容量。');
    const mapped=edges.map(e=>transferHoleEdge(e,chart,protectedU,ctx));
    const drift=Math.max(...mapped.map(row=>row.error));
    maxHoleDriftMm=Math.max(maxHoleDriftMm,drift);
    loops.push({edgeCount:edges.length,maxDriftMm:drift,samplesPerDirection:chart.trim.region?65:17});
    const loop=hold(cad.assembleWire(mapped.map(row=>row.out)));
    need(oc.BRep_Tool.IsClosed(loop.wrapped),'转移后的内环未闭合。');
    // Orient the inner loop as the reverse of a positive disk on this chart.
    const disk=hold(new oc.BRepBuilderAPI_MakeFace(chart.surface,loop.wrapped,true));
    need(disk.IsDone(),'无法确定孔圈方向。');
    const outline=hold(oc.BRepTools.OuterWire(hold(disk.Face())));
    build.Add(hold(cad.cast(outline.Reversed())).wrapped);
  }
  need(build.IsDone(),'无法恢复修改面的内环。');
  const face=hold(cad.cast(build.Face()));
  need(validShape(face,oc)&&face.wires.map(hold).length===1+chart.trim.holes.length&&cad.measureArea(face)>1e-8,
    '修改面未完整保留有效的裁剪孔圈。');
  return {face,holeEdgeCount,maxHoleDriftMm,loops};
}
