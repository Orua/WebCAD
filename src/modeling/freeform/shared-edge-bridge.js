import {makeSurface} from '../../workbench/bspline-solid.js';
import {sewFaces} from '../../surface-repair.js';
import {inspectSeams} from './exact-surface-diagnostics.js';
import {matchTrims} from './continuity/match-trims.js';
import {trimChart} from './continuity/trim-chart.js';
import {distance,fail,scope,tuple} from './exact-input.js';

const closedTol=1e-6;
const along=[0,.125,.25,.375,.5,.625,.75,.875,1];
const lerp=(a,b,t)=>a+(b-a)*t;
const requireGeometry=(condition,message)=>{if(!condition)fail('FREEFORM_BRIDGE',message);};
function point(value) {
  try{return tuple(value);}finally{value.delete();}
}
const boundsOf=(shape,hold)=>hold(shape.boundingBox).bounds;
function faceFromSurface(surface,cad,oc,hold){
  const make=hold(new oc.BRepBuilderAPI_MakeFace(surface,closedTol));
  requireGeometry(make.IsDone(),'不能构建精确的裁界面。');
  return hold(cad.cast(make.Face()));
}
export function chart(face,edge,side,cad,oc,hold,{allowRational=false,allowTrim=false,allowTrimChart=false}={}){
  const adaptor=hold(new oc.BRepAdaptor_Surface(face.wrapped,true));
  requireGeometry(adaptor.GetType()===oc.GeomAbs_SurfaceType.GeomAbs_BSplineSurface,'同边退让需要 B 样条支撑面。');
  const basis=hold(adaptor.BSpline());
  requireGeometry(!basis.IsUPeriodic()&&!basis.IsVPeriodic(),'请选择非周期 B 样条支撑面。');
  requireGeometry(allowRational||!basis.IsURational()&&!basis.IsVRational(),'同边退让只支持非有理 B 样条支撑面。');
  const pcurve=hold(new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped));
  let trail=along.map(t=>{
    const uv=pcurve.Value(lerp(pcurve.FirstParameter(),pcurve.LastParameter(),t));
    try{return [uv.X(),uv.Y()];}finally{uv.delete();}
  });
  const span=i=>Math.max(...trail.map(x=>x[i]))-Math.min(...trail.map(x=>x[i]));
  if(allowTrimChart&&span(0)>1e-8&&span(1)>1e-8)
    return trimChart(face,edge,basis,side,{cad,oc,hold});
  const surface=hold(new oc.Geom_BSplineSurface(basis));
  surface.Segment(adaptor.FirstUParameter(),adaptor.LastUParameter(),adaptor.FirstVParameter(),adaptor.LastVParameter(),1e-9,1e-9);
  const exchange=span(1)<1e-8&&span(0)>1e-8;
  if(exchange){surface.ExchangeUV();trail=trail.map(([u,v])=>[v,u]);}
  requireGeometry(span(0)<1e-8&&span(1)>1e-8,'所选共边不是当前支撑面的等参边。');
  let {U1,U2,V1,V2}=surface.Bounds(0,0,0,0);
  const u=trail[0][0], vlo=Math.min(...trail.map(x=>x[1])),vhi=Math.max(...trail.map(x=>x[1]));
  const minSide=Math.abs(u-U1)<1e-8,maxSide=Math.abs(u-U2)<1e-8;
  requireGeometry((minSide||maxSide)&&Math.abs(vlo-V1)<1e-8&&Math.abs(vhi-V2)<1e-8,
    '共边没有覆盖支撑面的完整边界；当前不能重建该裁剪面。');
  const reverse=(side===0&&minSide)||(side===1&&maxSide);
  if(reverse)surface.UReverse();
  ({U1,U2,V1,V2}=surface.Bounds(0,0,0,0));
  const actualArea=cad.measureArea(face);
  const fullArea=cad.measureArea(faceFromSurface(surface,cad,oc,hold));
  const trimmed=Math.abs(actualArea-fullArea)>Math.max(1e-6,actualArea*1e-6)||face.wires.map(hold).length>1;
  requireGeometry(!trimmed||allowTrim,'支撑面含其他裁剪边或内孔，局部带无法安全裁切。');
  const trim=trimmed?matchTrims(face,edge,side,oc,cad,hold):null;
  return {surface,trim,U1,U2,V1,V2,at:side===0?U2:U1,exchange,reversed:exchange!==reverse,edgeForward:trail[0][1]<trail.at(-1)[1]};
}
function lineLength(surface,u0,u1,v){
  let prev=point(surface.Value(u0,v)), length=0;
  for(let i=1;i<=24;i++){
    const p=point(surface.Value(lerp(u0,u1,i/24),v));
    length+=distance(prev,p);prev=p;
  }
  return length;
}
export function locateSetback(chart,amount,side,minWidthFactor=2.2){
  const {surface,U1,U2,V1,V2,at}=chart, middle=(V1+V2)/2,end=side===0?U1:U2;
  requireGeometry(lineLength(surface,at,end,middle)>amount*minWidthFactor,'退让超出主面的可用带宽。');
  let near=0,far=1;
  for(let i=0;i<32;i++){
    const t=(near+far)/2;
    if(lineLength(surface,at,lerp(at,end,t),middle)<amount)near=t;
    else far=t;
  }
  const cut=lerp(at,end,(near+far)/2);
  const lengths=along.map(t=>lineLength(surface,at,cut,lerp(V1,V2,t)));
  requireGeometry(Math.min(...lengths)>.2*amount&&Math.max(...lengths)<2*amount,'两侧退让沿接界变化过大，无法使用等参裁界。');
  return {cut,nominalMm:amount,minMm:Math.min(...lengths),maxMm:Math.max(...lengths)};
}
function trim(chart,amount,side){
  const {surface,U1,U2,V1,V2}=chart,{cut,...width}=locateSetback(chart,amount,side);
  surface.Segment(side===0?U1:cut,side===0?cut:U2,V1,V2,1e-9,1e-9);
  return width;
}
function normalizeV(surface,oc,hold){
  const last=surface.NbVKnots(),firstV=surface.VKnot(1),scale=surface.VKnot(last)-firstV;
  const knots=hold(new oc.NCollection_Array1_double(1,last));
  for(let i=1;i<=last;i++)knots.SetValue(i,(surface.VKnot(i)-firstV)/scale);
  surface.SetVKnots(knots);
}
export function mergeBasis(left,right,oc,hold){
  normalizeV(left,oc,hold);normalizeV(right,oc,hold);
  const degree=Math.max(left.VDegree(),right.VDegree());
  for(const surface of [left,right])surface.IncreaseDegree(surface.UDegree(),degree);
  const merged=[];
  for(const surface of [left,right])for(let i=2;i<surface.NbVKnots();i++){
    const value=surface.VKnot(i),multi=surface.VMultiplicity(i),same=merged.find(m=>Math.abs(m.value-value)<1e-9);
    if(same)same.multi=Math.max(multi,same.multi);else merged.push({value,multi});
  }
  for(const surface of [left,right])for(const {value,multi} of merged)surface.InsertVKnot(value,multi,1e-9,false);
  requireGeometry(left.NbVPoles()===right.NbVPoles()&&left.NbVKnots()===right.NbVKnots(),'两个支撑面的横向基函数无法统一。');
}
const row=(surface,u)=>Array.from({length:surface.NbVPoles()},(_,j)=>point(surface.Pole(u,j+1)));
const diff=(a,b,alpha)=>a.map((p,i)=>p.map((x,j)=>x+alpha*(x-b[i][j])));
const mean=(a,b)=>a.reduce((sum,p,i)=>sum+distance(p,b[i]),0)/a.length;
function exactBridge(left,right,tension,cad,oc,hold){
  mergeBasis(left,right,oc,hold);
  const a=row(left,left.NbUPoles()), former=row(left,left.NbUPoles()-1);
  const b=row(right,1), latter=row(right,2);
  const spread=mean(a,b);
  requireGeometry(spread>closedTol&&mean(a,former)>closedTol&&mean(b,latter)>closedTol,'裁界跨度或跨边导数不足。');
  const scale=spread*tension/3;
  const poles=[a,diff(a,former,scale/mean(a,former)),diff(b,latter,scale/mean(b,latter)),b];
  const knots=Array.from({length:left.NbVKnots()},(_,i)=>left.VKnot(i+1));
  const mult=knots.map((_,i)=>left.VMultiplicity(i+1));
  const raw=hold(makeSurface(cad,{poles,uDegree:3,vDegree:left.VDegree(),
    uKnotUnique:[0,1],uMult:[4,4],vKnotUnique:knots,vMult:mult}));
  return faceFromSurface(raw,cad,oc,hold);
}
function planarWall(edge,baseZ,cad,oc,hold){
  const c=hold(new oc.BRepAdaptor_Curve(edge.wrapped));
  const type=c.GetType();
  let rim,degree,knots,mult;
  if(type===oc.GeomAbs_CurveType.GeomAbs_Line){
    rim=[point(c.Value(c.FirstParameter())),point(c.Value(c.LastParameter()))];degree=1;knots=[0,1];mult=[2,2];
  }else{
    requireGeometry(type===oc.GeomAbs_CurveType.GeomAbs_BSplineCurve,'外缘包含当前无法原样投到底面的曲线。');
    const raw=hold(c.BSpline()), curve=hold(new oc.Geom_BSplineCurve(raw));
    requireGeometry(!curve.IsRational(),'平背重接暂不支持有理外缘。');
    curve.Segment(c.FirstParameter(),c.LastParameter(),1e-9);
    degree=curve.Degree();
    rim=Array.from({length:curve.NbPoles()},(_,i)=>point(curve.Pole(i+1)));
    knots=Array.from({length:curve.NbKnots()},(_,i)=>curve.Knot(i+1));
    mult=knots.map((_,i)=>curve.Multiplicity(i+1));
  }
  requireGeometry(rim.every(p=>p[2]>baseZ+closedTol),'过渡外缘与平背相交。');
  const foot=rim.map(([x,y])=>[x,y,baseZ]);
  const wall=hold(makeSurface(cad,{poles:[foot,rim],uDegree:1,vDegree:degree,
    uKnotUnique:[0,1],uMult:[2,2],vKnotUnique:knots,vMult:mult}));
  const curve=hold(wall.UIso(0));
  const maker=hold(new oc.BRepBuilderAPI_MakeEdge(curve));
  requireGeometry(maker.IsDone(),'平背边界无法重建。');
  return {face:faceFromSurface(wall,cad,oc,hold),edge:hold(cad.cast(maker.Edge()))};
}
function orderedWire(edges,cad,hold){
  const records=edges.map(edge=>{
    const a=hold(edge.startPoint),b=hold(edge.endPoint);
    return {edge,a:a.toTuple(),b:b.toTuple()};
  });
  const head=records.shift(),ordered=[head.edge];let end=head.b;
  while(records.length){
    const matches=records.filter(item=>Math.min(distance(item.a,end),distance(item.b,end))<closedTol);
    requireGeometry(matches.length===1,'边界无法排序为单一的闭合外环。');
    const item=matches[0];records.splice(records.indexOf(item),1);
    ordered.push(item.edge);
    end=distance(item.a,end)<closedTol?item.b:item.a;
  }
  requireGeometry(distance(end,head.a)<closedTol,'外环端点未闭合。');
  return cad.assembleWire(ordered);
}

export function closePlanarBack(front,baseZ,cad,oc,hold){
  // Exact partial edge matches occur when the seam touches a third top face.
  const sewing=hold(new oc.BRepBuilderAPI_Sewing(closedTol,true,false,true,false));
  front.forEach(face=>sewing.Add(face.wrapped));sewing.Perform();
  requireGeometry(sewing.NbMultipleEdges()===0&&sewing.NbFreeEdges()>2,'主面重接后包含非流形连接或没有有效外廓。');
  const walls=Array.from({length:sewing.NbFreeEdges()},(_,i)=>planarWall(hold(cad.cast(sewing.FreeEdge(i+1))),baseZ,cad,oc,hold));
  const wire=hold(orderedWire(walls.map(item=>item.edge),cad,hold));
  const bottom=hold(cad.makeFace(wire));
  const joined=hold(cad.cast(sewing.SewedShape()));
  return sewFaces({faces:[...joined.faces.map(hold),...walls.map(item=>item.face),bottom],makeSolid:true,tolerance:closedTol},cad);
}

export function buildSharedEdgeBridge(sources,params,cad) {
  const {a,b,sharedTrim}=params, {hold,close}=scope(),oc=cad.getOC();
  try {
    requireGeometry(a.refIndex===b.refIndex&&a.edgeId===b.edgeId&&a.faceId!==b.faceId&&a.continuity==='G1'&&b.continuity==='G1',
      '请选择同一实体共边两侧的不同支撑面，并明确 G1。');
    const source=sources[a.refIndex],faces=source.faces.map(hold),edges=source.edges.map(hold);
    const edge=edges[a.edgeId];
    requireGeometry(edge&&faces[a.faceId]&&faces[b.faceId],'所选共边或面已失效。');
    const supports=faces.map((face,id)=>({face,id})).filter(({face})=>face.edges.map(hold).some(e=>e.wrapped.IsSame(edge.wrapped)));
    requireGeometry(supports.length===2&&supports.some(x=>x.id===a.faceId)&&supports.some(x=>x.id===b.faceId),'指定边必须由恰好两张完整主面共用。');
    const left=chart(faces[a.faceId],edge,0,cad,oc,hold),right=chart(faces[b.faceId],edge,1,cad,oc,hold);
    const p=point(left.surface.Value(left.at,left.V1)),
      q=point(right.surface.Value(right.at,params.pairing==='reverse'?right.V2:right.V1));
    requireGeometry(distance(p,q)<1e-5,'接界方向与指定配对不一致。');
    if(params.pairing==='reverse')right.surface.VReverse();
    const setbacks=[trim(left,sharedTrim.beforeMm,0),trim(right,sharedTrim.afterMm,1)];
    const bridge=exactBridge(left.surface,right.surface,params.tension??.6,cad,oc,hold);
    const replacements=[faceFromSurface(left.surface,cad,oc,hold),faceFromSurface(right.surface,cad,oc,hold)];
    const baseZ=sharedTrim.baseZ??0;
    const backs=faces.filter(face=>face.geomType==='PLANE'&&boundsOf(face,hold).every(p=>Math.abs(p[2]-baseZ)<closedTol));
    requireGeometry(backs.length===1&&backs[0].wires.map(hold).length===1,'同边重接需要原件是一张无孔平背的直壁体。');
    const front=faces.filter(face=>boundsOf(face,hold)[0][2]>baseZ+closedTol);
    requireGeometry([a,b].every(ref=>front.includes(faces[ref.faceId])),'只能退让平背上方两张相邻主面。');
    for(const face of faces.filter(face=>!front.includes(face)&&!backs.includes(face))){
      const support=hold(new oc.BRepAdaptor_Surface(face.wrapped,true));
      const props=hold(new oc.BRepGProp_Face(face.wrapped,false)),p=hold(new oc.gp_Pnt()),n=hold(new oc.gp_Vec());
      for(const u of [.2,.5,.8])for(const v of [.2,.5,.8]){
        props.Normal(lerp(support.FirstUParameter(),support.LastUParameter(),u),lerp(support.FirstVParameter(),support.LastVParameter(),v),p,n);
        requireGeometry(Math.hypot(n.X(),n.Y())>1e-10&&Math.abs(n.Z())<1e-7,'此闭合路径只接受原有直壁；非竖直侧壁不能原样回补。');
      }
    }
    const rest=front.filter(face=>face!==faces[a.faceId]&&face!==faces[b.faceId]);
    const shape=closePlanarBack([...rest,...replacements,bridge],baseZ,cad,oc,hold);
    try{
      const anchors=[left.surface.Value(left.surface.Bounds(0,0,0,0).U2,.5),right.surface.Value(right.surface.Bounds(0,0,0,0).U1,.5)].map(point);
      const edges=shape.edges.map(hold);
      const indices=anchors.map(anchor=>{
        const vertex=hold(cad.makeVertex(anchor));
        const matches=edges.map((edge,id)=>({id,error:cad.measureDistanceBetween(vertex,edge)})).filter(i=>i.error<1e-6);
        requireGeometry(matches.length===1,'接面后无法唯一定位实际接界。');
        return matches[0].id;
      });
      const result=inspectSeams(shape,{edgeIds:indices,samples:83},cad,oc,hold);
      requireGeometry(result.edges.every(e=>e.measurementComplete&&e.worst.angleDeg<=.3&&e.maxGapMm<=Math.min(.002,params.toleranceMm??.002)),
        '实面接界未通过 G1 或间隙验收。');
      shape.freeformReport={kind:'shared-edge-bridge',continuity:'G1',originalEdgeId:a.edgeId,setbacks,
        seamQuality:{...result.continuity,edgeIds:indices},
        retainedFaceCount:rest.length+2,maxAngleDeg:Math.max(...result.edges.map(e=>e.worst.angleDeg)),
        maxGapMm:Math.max(...result.edges.map(e=>e.maxGapMm))};
      return shape;
    }catch(error){shape.delete();throw error;}
  }finally{close();}
}
