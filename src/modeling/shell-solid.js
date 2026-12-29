import {circularStock} from './circular-stock.js';
import {buildOffsetSolid} from './manufacturing/direct-modeling-tools.js';
import {inspectReferenceGeometry} from './feature-references/geometry.js';
import {buildEdgeBlend} from '../edge-blend.js';
const dispose=value=>{try{value?.delete?.();}catch{}};
function invalid(message){throw Object.assign(new Error(message),{code:'GEOMETRY_INVALID',recoveryAction:'CORRECT_PARAMETERS'});}
function preciseVolume(shape,oc){
  const properties=new oc.GProp_GProps();
  try{
    const error=oc.BRepGProp.VolumePropertiesGK(shape.wrapped,properties,1e-9,true,true,false,false,false);
    const volume=Math.abs(properties.Mass());
    if(!Number.isFinite(error)||error<0||!Number.isFinite(volume))invalid('抽壳体积自适应积分失败');
    return volume;
  }finally{dispose(properties);}
}

// With one axial cap open, the retained cap offsets by one thickness.
// OCCT can still return a topologically valid through-wall when it consumes
// the remaining cavity height. Use the two cap planes in the part's frame.
function requireCircularShellFloor(shape,params){
  const thickness=Number(params?.thickness);
  if(!Number.isFinite(thickness)||thickness<=0||!Array.isArray(params.faceIds))return;
  const openings=new Set(params.faceIds),id=params.faceIds[0];
  if(openings.size!==1||!Number.isInteger(id))return;
  const held=[],hold=value=>{held.push(value);return value;};
  try{
    const faces=shape.faces.map(hold),opening=faces[id];
    if(faces.length!==3||opening?.geomType!=='PLANE')return;
    const caps=faces.filter(face=>face.geomType==='PLANE');
    if(caps.length!==2||!faces.some(face=>['CYLINDRE','CONE'].includes(face.geomType)))return;
    const bottom=caps.find(face=>face!==opening);
    const n=hold(opening.normalAt()).toTuple(),b=hold(bottom.normalAt()).toTuple();
    if(Math.hypot(...n.map((v,i)=>v+b[i]))>1e-8)return;
    const rim=hold(opening.center).toTuple(),floor=hold(bottom.center).toTuple();
    const delta=rim.map((v,i)=>v-floor[i]),height=delta.reduce((sum,v,i)=>sum+v*n[i],0);
    if(height<=0||Math.hypot(...delta.map((v,i)=>v-height*n[i]))>1e-6)return;
    if(thickness>=height-1e-7)
      invalid(`向内抽壳的壁厚必须小于开口到保留底面的距离（${Number(height.toFixed(7))} mm）。`);
  }finally{held.reverse().forEach(dispose);}
}

export function buildShell(shape,params,oc,cad,finish,profileLoft=false){
  const stock=Array.isArray(params?.faceIds)&&circularStock(shape,params.faceIds,'cap',cad);
  if(stock){
    try{
      const normalized={...params,faceIds:stock.faceIds};
      requireCircularShellFloor(stock.shape,normalized);
      return shellOnSupport(stock.shape,normalized,oc,cad);
    }finally{dispose(stock.shape);}
  }
  requireCircularShellFloor(shape,params);
  try{return shellOnSupport(shape,params,oc,cad);}
  catch(error){
    if(params?.faceIds?.length!==1||!Number.isFinite(params.thickness)||!params.thickness||
        error instanceof WebAssembly.RuntimeError||error instanceof RangeError)throw error;
    if(params.thickness<0){
      const faces=shape.faces;
      try{
        if(faces.length&&faces.every(face=>face.geomType==='PLANE'))
          return shellOnSupport(shape,params,oc,cad,true);
      }finally{faces.forEach(dispose);}
    }
    const fallback=(finish&&shellBeforeFinish(shape,params,finish,oc,cad))??roundedShell(shape,params,oc,cad,profileLoft);
    if(!fallback){
      if(error.message?.includes('shape has not type'))invalid('抽壳未生成有效实体，原件已保留。请检查壁厚、开口与相邻圆角。');
      throw error;
    }
    return fallback;
  }
}

// On a loft with a small exterior round, offsetting the round itself can
// collapse it. The opening and the round may commute only if they are
// disjoint and the same amount of material is removed by the round.
function shellBeforeFinish(shape,params,{stock,blend},oc,cad){
  if(!(params.thickness>blend.radius&&blend.radius>0)||blend.edgeIds?.length!==1||
     blend.blendLaw||blend.selector||blend.faceIds||blend.allEdges||!stock?.wrapped)return null;
  const held=[],hold=x=>{held.push(x);return x;};
  try{
    const original=hold(cad.deserializeShape(stock.serialize()));
    const base=inspectReferenceGeometry(original,cad);
    const opening=inspectReferenceGeometry(shape,cad).faces[params.faceIds[0]];
    const same=base.faces.filter(f=>f.exact===opening?.exact);
    if(same.length!==1||!opening?.extreme)return null;
    const edge=base.edges[blend.edgeIds[0]];
    if(!edge?.exact||edge.adjacentFaceIds.includes(same[0].id)||
       !edge.adjacentFaceIds.some(i=>base.faces[i].extreme?.key===opening.extreme.key&&
         base.faces[i].extreme.side!==opening.extreme.side))return null;
    const removed=preciseVolume(original,oc)-preciseVolume(shape,oc);
    if(!(removed>0))return null;
    const wall=hold(shellOnSupport(original,{...params,faceIds:[same[0].id]},oc,cad));
    const match=inspectReferenceGeometry(wall,cad).edges.filter(e=>e.exact===edge.exact);
    if(match.length!==1)return null;
    const result=hold(buildEdgeBlend(wall,'fillet',{...blend,edgeIds:[match[0].id]}));
    const loss=preciseVolume(wall,oc)-preciseVolume(result,oc);
    if(!(loss>0)||Math.abs(loss-removed)>Math.max(1e-5,removed*1e-5)||
       result.solids.map(hold).length!==1||!hold(new oc.BRepCheck_Analyzer(result.wrapped,true,false,false)).IsValid())return null;
    return result.clone();
  }finally{held.reverse().forEach(dispose);}
}

// When the wall reaches the radius of a convex edge the internal round
// disappears. Prove the sharp inner box using all six supporting planes,
// the quarter-cylinder axis and the removed volume, never the AABB alone.
function insetRoundedBox(faces,shape,t,oc,cad,hold) {
  if(t<=0||![7,26].includes(faces.length))return null;
  const planes=faces.filter(f=>f.geomType==='PLANE');
  const rounds=faces.filter(f=>f.geomType==='CYLINDRE');
  const full=faces.length===26;
  if(planes.length!==6||rounds.length!==(full?12:1)||
     (full&&faces.filter(f=>f.geomType==='SPHERE').length!==8))return null;
  const lo=[],hi=[];
  for(const f of planes){
    const n=hold(f.normalAt()).toTuple(), i=n.findIndex(x=>Math.abs(x)>1-1e-12);
    if(i<0||f.wires.map(hold).length!==1)return null;
    (n[i]>0?hi:lo)[i]=hold(f.center).toTuple()[i];
  }
  const spans=[0,1,2].map(i=>hi[i]-lo[i]);
  if(!spans.every(x=>x>2*t))return null;
  let radius,along;
  const seen=new Set();
  for(const round of rounds){
    const cylinder=hold(hold(new oc.BRepAdaptor_Surface(round.wrapped,true)).Cylinder());
    radius??=cylinder.Radius();
    const axis=hold(cylinder.Axis()), dir=hold(axis.Direction()), origin=hold(axis.Location());
    along=[dir.X(),dir.Y(),dir.Z()].findIndex(v=>Math.abs(v)>1-1e-12);
    if(along<0||radius>t+1e-8||Math.abs(radius-cylinder.Radius())>1e-7)return null;
    const key=[along];
    for(const [i,value] of [origin.X(),origin.Y(),origin.Z()].entries()){
      if(i===along)continue;
      if(Math.abs(value-lo[i]-radius)<1e-6)key.push(0);
      else if(Math.abs(hi[i]-value-radius)<1e-6)key.push(1);
      else return null;
    }
    seen.add(key.join(':'));
  }
  if(seen.size!==rounds.length)return null;
  const [x,y,z]=spans.map(d=>d-2*radius);
  const expected=full?x*y*z+2*radius*(x*y+y*z+z*x)+Math.PI*radius**2*(x+y+z)+4*Math.PI*radius**3/3:
    spans[0]*spans[1]*spans[2]-(1-Math.PI/4)*radius**2*spans[along];
  if(Math.abs(preciseVolume(shape,oc)-expected)>1e-7*expected)return null;
  return cad.makeBox(lo.map(v=>v+t),hi.map(v=>v-t));
}

// A circular end round consumes a quarter disk in the axial section.
// Integrate its revolved area to exclude tapered, hollow or stepped stock.
function insetRoundedCylinder(faces,shape,t,oc,cad,hold){
  const caps=faces.filter(f=>f.geomType==='PLANE'),wall=faces.filter(f=>f.geomType==='CYLINDRE');
  const rounds=faces.filter(f=>f.geomType==='TORUS').length;
  if(t<=0||caps.length!==2||wall.length!==1||!rounds||faces.length!==3+rounds)return null;
  const radius=hold(hold(new oc.BRepAdaptor_Surface(wall[0].wrapped,true)).Cylinder()).Radius();
  const [a,b]=caps.map(f=>hold(f.center).toTuple());
  const direction=hold(caps[1].normalAt()).toTuple();
  const h=Math.hypot(...a.map((v,i)=>v-b[i]));
  if(h<=2*t||radius<=t||a.some((v,i)=>Math.abs(b[i]-v-direction[i]*h)>1e-7))return null;
  let expected=Math.PI*radius**2*h, count=0;
  for(const face of caps){
    if(face.wires.map(hold).length!==1||face.edges.map(hold).some(e=>e.geomType!=='CIRCLE'))return null;
    const end=Math.sqrt(cad.measureArea(face)/Math.PI),r=radius-end;
    if(Math.abs(r)<1e-7)continue;
    if(r<0||r>t+1e-8)return null;
    count++;
    expected-=Math.PI*(radius**2*r-end**2*r-end*Math.PI*r*r/2-2*r**3/3);
  }
  if(count!==rounds||Math.abs(preciseVolume(shape,oc)-expected)>1e-7*expected)return null;
  return cad.makeCylinder(radius-t,h-2*t,a.map((v,i)=>v+t*direction[i]),direction);
}

// OCCT may return the untouched solid for a tangent opening. Offset the
// complete closed boundary, then extend just the selected offset cap through
// its parallel support. Validate the exact cavity and rim volume separately.
function roundedShell(shape,{faceIds,thickness:t},oc,cad,profileLoft){
  const held=[],hold=x=>{held.push(x);return x;};
  try{
    const faces=shape.faces.map(hold),opener=faces[faceIds[0]];
    const loft=t>0&&(faces.length===7||profileLoft&&faces.length===8)&&
      faces.filter(f=>f.geomType==='BSPLINE_SURFACE').length===faces.length-2&&
      faces.filter(f=>f.geomType==='PLANE').length===2;
    if(!Number.isInteger(faceIds[0])||opener?.geomType!=='PLANE'||opener.wires.map(hold).length!==1||
        !(loft||faces.some(f=>['CYLINDRE','TORUS'].includes(f.geomType))))return null;
    const solids=shape.solids.map(hold);
    if(solids.length!==1||solids[0].faces.map(hold).length!==faces.length)return null;
    const n=hold(opener.normalAt()).toTuple(), dot=p=>p.reduce((s,v,i)=>s+v*n[i],0);
    const axis=n.findIndex(v=>Math.abs(v)>1-1e-12);
    if(axis<0)return null;
    const plane=dot(hold(opener.center).toTuple());
    const bounds=hold(shape.boundingBox).bounds;
    if(Math.abs(bounds[n[axis]>0?1:0][axis]*Math.sign(n[axis])-plane)>1e-5)return null;
    let offset;
    if(loft){
      // Ruled sides and their blend can all be stored as splines. An arc
      // join retains tangencies at the interior opening of this closed core.
      const copy=hold(cad.deserializeShape(solids[0].serialize()));
      const builder=hold(new oc.BRepOffsetAPI_MakeOffsetShape());
      builder.PerformByJoin(copy.wrapped,-t,1e-7,oc.BRepOffset_Mode.BRepOffset_Skin,false,false,oc.GeomAbs_JoinType.GeomAbs_Arc,false);
      if(!builder.IsDone())return null;
      offset=hold(cad.cast(builder.Shape()));
      const cores=offset.solids.map(hold);
      if(cores.length!==1||cores[0].faces.map(hold).length!==offset.faces.map(hold).length||
        !hold(new oc.BRepCheck_Analyzer(offset.wrapped,true,false,false)).IsValid())return null;
    }else{
      offset=hold(insetRoundedBox(faces,shape,t,oc,cad,hold)??
        insetRoundedCylinder(faces,shape,t,oc,cad,hold)??
        buildOffsetSolid(shape,{distanceMm:-t,join:t>0?'intersection':'round'},oc,cad));
    }
    const [inner,outer]=t>0?[offset,shape]:[shape,offset];
    const caps=inner.faces.map(hold).filter(f=>f.geomType==='PLANE'&&dot(hold(f.normalAt()).toTuple())>1-1e-10&&
      Math.abs(dot(hold(f.center).toTuple())-plane+Math.max(t,0))<1e-6);
    if(caps.length!==1||caps[0].wires.map(hold).length!==1)return null;
    const prism=hold(cad.basicFaceExtrusion(caps[0],hold(new cad.Vector(n.map(x=>x*(Math.abs(t)+1))))));
    const tool=hold(hold(inner.fuse(prism)).simplify());
    const result=hold(outer.cut(tool));
    const expected=preciseVolume(outer,oc)-preciseVolume(inner,oc)-cad.measureArea(caps[0])*Math.abs(t);
    const volume=preciseVolume(result,oc);
    if(!(expected>1e-9)||Math.abs(volume-expected)>Math.max(1e-6,expected*1e-6)||
        result.solids.map(hold).length!==1||!hold(new oc.BRepCheck_Analyzer(result.wrapped,true,false,false)).IsValid())return null;
    return result.clone();
  }finally{held.reverse().forEach(dispose);}
}
// Arc joins can intersect at re-entrant corners. Offset the same planes
// with intersecting joins, then apply the very same shell validation.
function intersectingWall(shape,opening,thickness,oc,cad){
  const solids=shape.solids,removed=new oc.NCollection_List_TopoDS_Shape();
  const builder=new oc.BRepOffsetAPI_MakeThickSolid();
  try{
    if(solids.length!==1||!opening)invalid('向外抽壳需要单实体和有效开口。');
    removed.Append(opening.wrapped);
    builder.MakeThickSolidByJoin(solids[0].wrapped,removed,-thickness,1e-7,
      oc.BRepOffset_Mode.BRepOffset_Skin,false,false,oc.GeomAbs_JoinType.GeomAbs_Intersection,false);
    if(!builder.IsDone())invalid('相交偏移面未能形成有效外壳。');
    return cad.cast(builder.Shape());
  }finally{dispose(builder);dispose(removed);solids.forEach(dispose);}
}
function shellOnSupport(shape,params,oc,cad,intersect=false){
  const thickness=Number(params?.thickness);
  if(!Number.isFinite(thickness))invalid('thickness 必须是有限数值');
  if(!thickness)invalid('抽壳厚度不能为 0');
  const before=preciseVolume(shape,oc),box=shape.boundingBox;
  let sourceExtents;
  try{
    const [lo,hi]=box.bounds;
    sourceExtents=[0,1,2].map(index=>hi[index]-lo[index]);
    if(!sourceExtents.every(value=>Number.isFinite(value)&&value>1e-9))invalid('抽壳无法读取实体包围盒');
  }finally{dispose(box);}
  // An open face removes the opposite wall along that direction. A thin plate
  // can therefore retain a bottom thicker than half its height. Validate the
  // actual offset result instead of inferring cavity collapse from its AABB.
  const faces=shape.faces;
  if(!Array.isArray(params.faceIds)||params.faceIds.some(id=>!Number.isInteger(id)||id<0||id>=faces.length)){faces.forEach(dispose);invalid('请选择有效的面');}
  const selected=new Set(params.faceIds),keep=[];
  faces.forEach((face,index)=>selected.has(index)?keep.push(face):dispose(face));
  const finder=intersect?null:new cad.FaceFinder().inList(keep);
  let result;
  try{result=intersect?intersectingWall(shape,keep[0],thickness,oc,cad):shape.shell({thickness,filter:finder});}
  finally{dispose(finder);keep.forEach(dispose);}
  let check,solids=[];
  try{
    check=new oc.BRepCheck_Analyzer(result.wrapped,true,false,false);solids=result.solids;
    const volume=preciseVolume(result,oc),resultBox=result.boundingBox;
    let grew=false;
    try{const [lo,hi]=resultBox.bounds;grew=[0,1,2].some(index=>hi[index]-lo[index]>sourceExtents[index]+1e-6);}
    finally{dispose(resultBox);}
    const valid=check.IsValid()&&solids.length===1&&volume>1e-9;
    const epsilon=Math.max(1e-8,before*1e-9);
    // Outward shelling hollows the original solid, so material volume can fall while the bounds grow.
    const inward=thickness>0&&volume<before-epsilon,outward=thickness<0&&(volume>before+epsilon||grew);
    if(!valid||!(inward||outward))invalid(thickness>0?'向内抽壳未生成有效单实体，或壁厚没有减少体积。请减小正厚度。':'向外抽壳未生成有效单实体，或外形没有变大。');
    const accepted=result;result=null;return accepted;
  }finally{dispose(check);solids.forEach(dispose);dispose(result);}
}
