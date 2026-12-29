import {add,distance,dot,scale,splineEdge,sub,tuple,unit,curveReader} from './exact-input.js';
import {array,faceOf,need,samples} from './construction.js';
import {clipped,extractIsoCurve,mappedEdge,targetSurface} from './face-curves.js';
import {makeSurface} from '../../workbench/bspline-solid.js';
import {mergeBasis} from './shared-edge-bridge.js';
import {integratedArea} from '../surface-area.js';
import {ownNativeBoolean,releaseNativeBoolean} from '../io/native-boolean-lifetime.js';

function sameArea(expected,actual){
  const error=Math.abs(expected-actual);
  need(error<=Math.max(1e-5,expected*1e-5),'面积变化超限，可能有孔、缺边或重叠。','FREEFORM_TOLERANCE');
  return error;
}
function verifySplitCuts(cutters,faces,splitter,{oc,hold}){
  const faceEdges=faces.map(face=>face.edges.map(hold));
  const internal=[];
  for(const [i,edges] of faceEdges.entries()){
    for(const edge of edges){
      if(internal.some(other=>other.isSame(edge)))continue;
      if(faceEdges.slice(i+1).some(other=>other.some(candidate=>candidate.isSame(edge))))internal.push(edge);
    }
  }
  const claimed=new Set();
  for(const cut of cutters){
    const matches=new Set(internal.filter(edge=>edge.isSame(cut)));
    const history=hold(splitter.Modified(cut.wrapped));
    const copy=hold(new oc.NCollection_List_TopoDS_Shape(history));
    while(copy.Extent()){
      const raw=hold(copy.First());
      const match=internal.find(edge=>edge.wrapped.IsSame(raw));
      if(match)matches.add(match);
      copy.RemoveFirst();
    }
    const length=[...matches].reduce((sum,edge)=>sum+edge.length,0);
    need(matches.size&&![...matches].some(edge=>claimed.has(edge))&&Math.abs(length-cut.length)<=Math.max(1e-6,cut.length*1e-7),
      '至少一段等参切线未形成独立完整的分界。请拉开切线间距或避开裁剪边界。','FREEFORM_TOLERANCE');
    for(const edge of matches)claimed.add(edge);
  }
}
function splitAlongEdges(face,cutters,ctx){
  const {hold,oc,cad}=ctx;
  const splitter=ownNativeBoolean(new oc.BRepAlgoAPI_Splitter(),hold);
  const args=hold(new oc.NCollection_List_TopoDS_Shape()),tools=hold(new oc.NCollection_List_TopoDS_Shape());
  args.Append(face.wrapped);
  for(const edge of cutters)tools.Append(edge.wrapped);
  splitter.SetArguments(args);splitter.SetTools(tools);splitter.Build();
  need(splitter.IsDone(),'无法沿这些等参线切开目标面。');
  const result=hold(cad.cast(splitter.Shape())),shapes=result.faces.map(hold);
  need(shapes.length>1,'切线未将目标面分开。');
  verifySplitCuts(cutters,shapes,splitter,ctx);
  return {result,shapes};
}

function transferTrim(face,surface,ctx){
  const {hold,oc,cad}=ctx;
  const forward=oc.TopAbs_Orientation.TopAbs_FORWARD;
  const outer=hold(oc.BRepTools.OuterWire(face.wrapped));
  const wires=face.wires.map(hold);
  const mapWire=wire=>{
    const builder=hold(new oc.BRepBuilderAPI_MakeWire());
    for(const edge of wire.edges.map(hold)){
      const source=hold(oc.TopoDS.Edge(hold(edge.wrapped.Oriented(forward))));
      const pc=hold(new oc.BRepAdaptor_Curve2d(source,face.wrapped));
      const make=hold(new oc.BRepBuilderAPI_MakeEdge(hold(pc.Curve()),surface,pc.FirstParameter(),pc.LastParameter()));
      need(make.IsDone(),'无法在原有参数域构造裁剪边。','FREEFORM_PROJECTION');
      const mapped=hold(make.Edge());
      need(oc.BRepLib.BuildCurve3d(mapped,1e-8,oc.GeomAbs_Shape.GeomAbs_C2,14,512),
        '无法重建裁剪边的三维曲线。','FREEFORM_PROJECTION');
      if(edge.wrapped.Orientation()!==forward)mapped.Reverse();
      builder.Add(mapped);
      need(builder.IsDone(),'裁剪环无法闭合。','FREEFORM_PROJECTION');
    }
    return hold(builder.Wire());
  };
  const boundary=wires.find(wire=>wire.wrapped.IsSame(outer));
  need(boundary,'无法识别曲面的外部裁剪环。','FREEFORM_PROJECTION');
  const maker=hold(new oc.BRepBuilderAPI_MakeFace(surface,mapWire(boundary),true));
  for(const wire of wires.filter(wire=>wire!==boundary))maker.Add(mapWire(wire));
  need(maker.IsDone(),'无法在原有参数域重建裁剪面。','FREEFORM_PROJECTION');
  return hold(cad.cast(maker.Face()));
}

// A fitted boundary's 3D edge can sit within the source tolerance but away
// from its pcurve. Split the pcurve domain and lift the result to the same
// carrier so the boundary and the new isocurves agree at every junction.
function splitSplineTrim(p,face,surface,ctx){
  const {hold,oc,cad}=ctx;
  const plane=hold(new oc.BRepBuilderAPI_MakeFace(hold(new oc.gp_Pln())));
  const chart=hold(oc.BRep_Tool.Surface(hold(plane.Face())));
  const forward=oc.TopAbs_Orientation.TopAbs_FORWARD;
  const planar=transferTrim(hold(cad.cast(hold(face.wrapped.Oriented(forward)))),chart,ctx);
  const iso=hold(extractIsoCurve([planar],{...p,target:{refIndex:0,faceId:0}},cad));
  const cutters=iso.edges.map(hold);
  const {shapes:parts}=splitAlongEdges(planar,cutters,ctx);
  const sewing=hold(new oc.BRepBuilderAPI_Sewing(1e-7,true,true,true,false));
  for(const part of parts){
    const lifted=transferTrim(part,surface,ctx);
    if(face.wrapped.Orientation()!==forward)lifted.wrapped.Reverse();
    sewing.Add(lifted.wrapped);
  }
  sewing.Perform();
  const sewn=hold(cad.cast(sewing.SewedShape()));
  const shapes=sewn.faces.map(hold);
  need(shapes.length===parts.length&&sewing.NbContigousEdges()>=cutters.length&&
    sewing.NbMultipleEdges()===0&&sewing.NbDeletedFaces()===0,
    '重建的原曲面裁剪区域未保留全部子面。','FREEFORM_TOLERANCE');
  const areaOf=shape=>{
    const props=hold(new oc.GProp_GProps());
    const error=oc.BRepGProp.SurfaceProperties(shape.wrapped,props,1e-8,false);
    need(Number.isFinite(error)&&error<=1e-6,'无法核验分面前后的面积。','FREEFORM_TOLERANCE');
    return props.Mass();
  };
  const areaMm2=shapes.reduce((sum,shape)=>sum+areaOf(shape),0);
  return {shapes,report:{faceCount:shapes.length,areaMm2,areaErrorMm2:sameArea(areaOf(face),areaMm2)}};
}

function splitSurface(p,ctx){
  const {sources,hold,oc,cad}=ctx,face=ctx.face(p.target);
  if(face.geomType==='BSPLINE_SURFACE'){
    const surface=hold(oc.BRep_Tool.Surface(face.wrapped));
    if(!surface.IsUClosed()&&!surface.IsVClosed())return splitSplineTrim(p,face,surface,ctx);
  }
  const iso=hold(extractIsoCurve(sources,p,cad));
  const {result,shapes}=splitAlongEdges(face,iso.edges.map(hold),ctx);
  const areaMm2=cad.measureArea(result);
  return {shapes,report:{faceCount:shapes.length,areaMm2,areaErrorMm2:sameArea(cad.measureArea(face),areaMm2)}};
}
function rectangle(face,{hold,oc,cad}){
  // UV bounds enclose the trims. An inner wire can be much smaller than
  // the integration error of the enclosing surface and is still a hole.
  need(face.wires.map(hold).length===1,'完整参数区域必须只有一条外环，不能包含孔或内环。','FREEFORM_TOLERANCE');
  const {UMin:a,UMax:b,VMin:c,VMax:d}=oc.BRepTools.UVBounds(face.wrapped);
  // A single wire can run into a very narrow notch. Its pcurves must
  // stay on the perimeter, even when an outer side consists of many edges.
  // A periodic seam may occur only once in the unique 3D edge list.
  const adaptor=hold(new oc.BRepAdaptor_Surface(face.wrapped,true));
  const onSide=(lo,hi,start,end,eps)=>[start,end].some(t=>Math.max(Math.abs(lo-t),Math.abs(hi-t))<=eps);
  const du=adaptor.UResolution(1e-7),dv=adaptor.VResolution(1e-7);
  for(const edge of face.edges.map(hold)){
    const {UMin:u0,UMax:u1,VMin:v0,VMax:v1}=oc.BRepTools.UVBounds(face.wrapped,edge.wrapped,0,0,0,0);
    need(onSide(u0,u1,a,b,du)||onSide(v0,v1,c,d,dv),
      '曲面外边界存在缺口或非矩形修剪，不能按完整参数矩形重建。','FREEFORM_TOLERANCE');
  }
  const surface=hold(oc.BRep_Tool.Surface(face.wrapped));
  const make=hold(new oc.BRepBuilderAPI_MakeFace(surface,a,b,c,d,1e-7));
  need(make.IsDone(),'无法建立完整的参数区域。');
  const area=integratedArea(face,oc,true);
  sameArea(area,integratedArea(hold(cad.cast(make.Face())),oc,true));
  const at=(u,v)=>tuple(hold(surface.Value(u,v)));
  return {a,b,c,d,at,area,type:adaptor.GetType()};
}
function chart(face,ctx){
  const {hold,oc,cad}=ctx,{a,b,c,d,at,type}=rectangle(face,ctx);
  if(type===oc.GeomAbs_SurfaceType.GeomAbs_Plane){
    return hold(makeSurface(cad,{poles:[[at(a,c),at(a,d)],[at(b,c),at(b,d)]],uDegree:1,vDegree:1,uKnots:[a,a,b,b],vKnots:[c,c,d,d]}));
  }
  need(type===oc.GeomAbs_SurfaceType.GeomAbs_BSplineSurface,'请选择完整的非有理样条面或矩形平面。');
  const raw=hold(new oc.BRepAdaptor_Surface(face.wrapped,true)),surface=hold(new oc.Geom_BSplineSurface(hold(raw.BSpline())));
  need(!surface.IsURational()&&!surface.IsVRational()&&!surface.IsUPeriodic()&&!surface.IsVPeriodic(),'合面暂不支持有理或周期支撑面。');
  surface.Segment(a,b,c,d,1e-10,1e-10);
  return surface;
}
function sides(surface,hold){
  const {U1,U2,V1,V2}=surface.Bounds(0,0,0,0);
  const pt=(u,v)=>tuple(hold(surface.Value(u,v)));
  return samples(4,k=>samples(9,i=>k<2?pt(k?U2:U1,V1+(V2-V1)*i/8):pt(U1+(U2-U1)*i/8,k===2?V1:V2)));
}
// Orient each chart so the common boundary is the last/first row, unify
// its transverse basis, then concatenate pole rows without fitting samples.
function joinPair(left,right,ctx){
  const {hold,oc,cad}=ctx,choices=[],ls=sides(left,hold),rs=sides(right,hold);
  ls.forEach((a,i)=>rs.forEach((b,j)=>{
    for(const reverse of [false,true]){
      const gap=Math.max(...a.map((p,k)=>distance(p,b[reverse?8-k:k])));
      if(gap<=1e-6)choices.push({i,j,reverse,gap});
    }
  }));
  need(choices.length===1,'两面应只共享一条完整且参数匹配的边。');
  const {i,j,reverse,gap}=choices[0];
  if(i>=2)left.ExchangeUV();if(j>=2)right.ExchangeUV();
  if(i%2===0)left.UReverse();if(j%2)right.UReverse();if(reverse)right.VReverse();
  mergeBasis(left,right,oc,hold);
  const degree=Math.max(left.UDegree(),right.UDegree());
  for(const s of [left,right])s.IncreaseDegree(degree,s.VDegree());
  const n=left.NbUPoles(),nv=left.NbVPoles(),nu=n+right.NbUPoles()-1;
  need(nu*nv<=50000,'合面控制网过大，请减少面数。');
  const pole=(s,i,j)=>tuple(hold(s.Pole(i,j)));
  for(let k=1;k<=nv;k++)need(distance(pole(left,n,k),pole(right,1,k))<=1e-6,'接缝控制网不匹配。');
  const poles=samples(nu,i=>samples(nv,j=>i<n?pole(left,i+1,j+1):pole(right,i-n+2,j+1)));
  const uKnotUnique=samples(left.NbUKnots(),k=>left.UKnot(k+1));
  const uMult=uKnotUnique.map((_,k)=>left.UMultiplicity(k+1));
  const seam=uMult.length,shift=uKnotUnique.at(-1)-right.UKnot(1);
  uMult[seam-1]=degree;
  for(let k=2;k<=right.NbUKnots();k++){uKnotUnique.push(right.UKnot(k)+shift);uMult.push(right.UMultiplicity(k));}
  const surface=hold(makeSurface(cad,{poles,uDegree:degree,vDegree:left.VDegree(),uKnotUnique,uMult,
    vKnotUnique:samples(left.NbVKnots(),k=>left.VKnot(k+1)),vMult:samples(left.NbVKnots(),k=>left.VMultiplicity(k+1))}));
  // Remove only redundant knots. A designed crease keeps its original shape.
  let remaining=degree;
  while(remaining>0&&surface.RemoveUKnot(seam,remaining-1,1e-9))remaining--;
  return {surface,gap,remaining};
}
// Equal total area does not prove that adjacent charts have disjoint
// interiors. Original boundary edges may coincide. A new face/face section
// inside the trims or a two-dimensional common makes the union invalid.
function checkChartOverlap(left,right,{oc,cad}){
  const common=new oc.BRepAlgoAPI_Common(left.wrapped,right.wrapped);
  let result;
  try{
    need(common.IsDone(),'无法确认合面区域没有重叠。','FREEFORM_TOLERANCE');
    const intersections=common.SectionEdges();
    try{
      need(intersections.IsEmpty(),'曲面在边界以外产生内部交线，不能合成自交面。','FREEFORM_TOLERANCE');
    }finally{intersections.delete();}
    result=common.Shape();
    for(const shared of cad.iterTopo(result,'face')){
      shared.delete();
      need(false,'两片曲面内部有重叠，不能沿共边折回并重复覆盖。','FREEFORM_TOLERANCE');
    }
  }finally{result?.delete();releaseNativeBoolean(common);}
}
function joinSurfaces(p,ctx){
  const faces=p.faces.map(ctx.face),{oc}=ctx,joins=[];
  let surface=chart(faces[0],ctx);
  for(let i=1;i<faces.length;i++){
    const next=joinPair(surface,chart(faces[i],ctx),ctx);
    for(let j=0;j<i;j++)checkChartOverlap(faces[j],faces[i],ctx);
    surface=next.surface;joins.push({gapMm:next.gap,knotMultiplicity:next.remaining});
  }
  // Integrate across the actual knot intervals. A fixed quadrature over
  // a joined spline can straddle both retained creases and bias its area.
  const result=faceOf(surface,ctx),areaMm2=integratedArea(result,oc,true);
  const error=sameArea(faces.reduce((a,b)=>a+integratedArea(b,oc,true),0),areaMm2);
  return {shapes:[result],report:{faceCount:1,joins,maxGapMm:Math.max(...joins.map(j=>j.gapMm)),areaMm2,areaErrorMm2:error}};
}
function curveOnSurface(p,ctx){
  const {hold,oc,cad}=ctx;
  const {face,surface,u,v}=targetSurface(ctx.sources,p.target,cad,hold,new Map());
  const data=p.uvPoints.map(([x,y])=>[x,y,0]);
  if(p.closed){
    const distinct=[];
    for(const [x,y] of data){
      const point=tuple(hold(surface.Value(u(x),v(y))));
      if(!distinct.some(other=>distance(other,point)<=1e-7))distinct.push(point);
      if(distinct.length===3)break;
    }
    need(distinct.length===3,'闭合面上曲线至少需要三个不同的点。');
    const origin=data[0];
    const farthest=data.reduce((far,point)=>distance(point,origin)>distance(far,origin)?point:far,origin);
    const [dx,dy]=sub(farthest,origin);
    const areaTolerance=Math.hypot(dx,dy)*1e-12;
    need(data.some(([x,y])=>Math.abs(dx*(y-origin[1])-dy*(x-origin[0]))>areaTolerance),
      '闭合面上曲线需要不共线的 UV 参数点。');
  }
  if(p.shortestU){
    need(!p.closed&&face.geomType==='CYLINDRE'&&Math.abs(u(1)-u(0)-2*Math.PI)<1e-8,
      '短向跨缝仅适用于完整一周圆柱面上的开放线。');
    let shift=0;
    for(let i=1;i<data.length;i++){
      const du=p.uvPoints[i][0]-p.uvPoints[i-1][0];
      if(Math.abs(du)>.5)shift-=Math.sign(du);
      data[i][0]+=shift;
      need(distance(data[i],data[i-1])>1e-10,'短向跨缝后相邻点重合，整圈请使用原参数模式。');
    }
  }
  const line=splineEdge(data,{closed:p.closed},cad,hold);
  const {result,error}=mappedEdge(line,([x,y])=>[u(x),v(y)],surface,cad,hold);
  const parts=clipped(result,face,cad,hold);
  need(Math.abs(parts.reduce((n,e)=>n+e.length,0)-result.length)<1e-5,'面上线超出实际边界或穿过孔。');
  return {shapes:[result],report:{lengthMm:result.length,maxDeviationMm:error,pointCount:data.length}};
}
function waterlines(p,ctx){
  const {oc,hold,cad}=ctx,face=ctx.face(p.target),normal=unit(p.direction),shapes=[],levels=[];
  need(normal&&new Set(p.offsetsMm).size===p.offsetsMm.length,'方向须非零，截面位置不能重复。');
  let maxDeviationMm=0;
  for(const mm of p.offsetsMm){
    const origin=add(p.origin,scale(normal,mm));
    const plane=hold(new oc.gp_Pln(hold(new oc.gp_Pnt(...origin)),hold(new oc.gp_Dir(...normal))));
    const section=ownNativeBoolean(new oc.BRepAlgoAPI_Section(face.wrapped,plane,false),hold);
    section.Approximation(true);section.Build();
    need(section.IsDone(),'平面与所选面无法求交。');
    const edges=hold(cad.cast(section.Shape())).edges.map(hold);
    levels.push({offsetMm:mm,count:edges.length});
    for(const edge of edges){
      const r=curveReader(edge,oc,hold);
      for(let i=0;i<=32;i++)maxDeviationMm=Math.max(maxDeviationMm,Math.abs(dot(normal,sub(r.at(i/32),origin))));
      shapes.push(edge);
    }
  }
  need(shapes.length&&maxDeviationMm<=1e-4,'没有有效的等高线或截面偏差过大。');
  return {shapes,report:{levels,maxDeviationMm,edgeCount:shapes.length,lengthMm:shapes.reduce((n,e)=>n+e.length,0)}};
}
function flattenFace(p,ctx){
  const {oc,cad,hold}=ctx,{a,b,c,d,at,area,type}=rectangle(ctx.face(p.target),ctx);
  const T=oc.GeomAbs_SurfaceType;
  need([T.GeomAbs_Cylinder,T.GeomAbs_Cone].includes(type),'展开仅支持完整的圆柱面或圆锥面。');
  const radius=v=>distance(at(a,v),at(a+Math.PI,v))/2;
  const [r,R]=[radius(c),radius(d)].sort((x,y)=>x-y),slant=distance(at(a,c),at(a,d));
  const angle=b-a;
  let result;
  if(type===T.GeomAbs_Cylinder){
    result=hold(cad.makePolygon([[0,0,0],[R*angle,0,0],[R*angle,slant,0],[0,slant,0]]));
  }else{
    const sin=(R-r)/slant,sweep=angle*sin;
    need(sin>1e-6&&sweep<2*Math.PI-1e-7,'圆锥展开角退化。');
    const pos=(rad,k)=>[rad/sin*Math.cos(k*sweep),rad/sin*Math.sin(k*sweep),0];
    const arcs=[cad.makeThreePointArc(pos(R,0),pos(R,.5),pos(R,1)),cad.makeLine(pos(R,1),pos(r,1))];
    if(r>1e-7)arcs.push(cad.makeThreePointArc(pos(r,1),pos(r,.5),pos(r,0)));
    arcs.push(cad.makeLine(pos(r,0),pos(R,0)));
    result=hold(cad.makeFace(hold(cad.assembleWire(arcs))));
  }
  const areaMm2=cad.measureArea(result);
  return {shapes:[result],report:{areaMm2,areaErrorMm2:sameArea(area,areaMm2),slantMm:slant,arcLengthsMm:[r*angle,R*angle]}};
}
export const surfaceOps={splitSurface,joinSurfaces,curveOnSurface,waterlines,flattenFace};
