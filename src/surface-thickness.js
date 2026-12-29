// Turn a selected open face into a solid using an actual normal offset.
import { planarFace } from './reference-profile-wires.js';
import { checkOffsetCurvature } from './modeling/offset-curvature.js';
import { dot, scale, sub, tuple, unit } from './modeling/freeform/exact-input.js';

// A planar normal offset must preserve its footprint. Imported trimmed faces can
// pass BRepCheck while their 3D curves and surface trimming disagree. Validate a
// geometric invariant using adaptive integration before committing that result.
export function checkPlanarThickness(face,solid,thickness,cad) {
  if(!planarFace(face,cad))return;
  const oc=cad.getOC(),areaProps=new oc.GProp_GProps(),volumeProps=new oc.GProp_GProps();
  try {
    const areaError=oc.BRepGProp.SurfaceProperties(face.wrapped,areaProps,1e-8,false);
    const volumeError=oc.BRepGProp.VolumePropertiesGK(solid.wrapped,volumeProps,1e-8,true,true,false,false,false);
    const expected=Math.abs(areaProps.Mass()*thickness),actual=Math.abs(volumeProps.Mass());
    if(!Number.isFinite(expected)||!Number.isFinite(actual)||!(expected>0)||
      !Number.isFinite(areaError)||!Number.isFinite(volumeError)||areaError<0||volumeError<0||areaError>1e-6||volumeError>1e-6)
      throw new Error('平面增厚的面积/体积精度检查失败，未提交结果；请检查源面边界');
    // This is an integration consistency allowance, not a shape-healing tolerance.
    if(Math.abs(actual-expected)>Math.max(1e-7,expected*1e-5))
      throw new Error(`平面增厚改变了轮廓或源面边界不一致：面积×厚度应为 ${expected.toFixed(6)} mm³，结果为 ${actual.toFixed(6)} mm³；未提交结果，请先修复源面`);
  } finally {areaProps.delete();volumeProps.delete();}
}

function radialSense(face,sample,outward,hold,surfaceName){
  const normal=unit(hold(face.normalAt(sample)).toTuple());
  const sense=outward&&normal?dot(normal,outward):0;
  if(!(Math.abs(sense)>=1-1e-7))throw new Error(`无法确定完整${surfaceName}的选面法向。`);
  return Math.sign(sense);
}

// A complete sphere has no open boundary to bridge. Joining its periodic
// seam as a side wall creates a degenerate solid. Build the two concentric
// boundaries directly, respecting the orientation of the selected face.
function sphericalWall(face,thickness,cad){
  if(face.geomType!=='SPHERE')return null;
  const {uMin,uMax,vMin,vMax}=face.UVBounds;
  if(Math.abs(uMax-uMin-2*Math.PI)>1e-8||Math.abs(vMax-vMin-Math.PI)>1e-8)return null;
  const owned=[],hold=x=>{owned.push(x);return x;};
  try{
    if(face.wires.map(hold).length!==1)return null;
    const poles=[0,1].map(v=>hold(face.pointOnSurface(.5,v)).toTuple());
    const center=poles[0].map((x,i)=>(x+poles[1][i])/2);
    const radius=Math.hypot(...poles[0].map((x,i)=>x-center[i]));
    const area=4*Math.PI*radius**2;
    if(!(radius>1e-7)||Math.abs(cad.measureArea(face)-area)>1e-8*area)return null;
    const sample=hold(face.pointOnSurface(.25,.5));
    const other=radius+thickness*radialSense(face,sample,unit(sub(sample.toTuple(),center)),hold,'球面');
    if(!(other>1e-7))throw new Error('球面向内增厚须小于原球半径。');
    const outer=Math.max(radius,other),inner=Math.min(radius,other);
    const sphere=r=>hold(cad.makeSphere(r).translate(...center));
    const wall=hold(sphere(outer).cut(sphere(inner)));
    const expected=4*Math.PI*(outer**3-inner**3)/3;
    if(Math.abs(cad.measureVolume(wall)-expected)>Math.max(1e-8,1e-7*expected))
      throw new Error('球面增厚体积与同心球壳不一致。');
    return wall.clone();
  }finally{for(const item of owned.reverse())item.delete();}
}

// A complete torus has two periodic seams and no boundary that needs a wall.
// Use its exact axis and radii to form the material between the two surfaces.
function toroidalWall(face,thickness,cad){
  if(face.geomType!=='TORUS')return null;
  const {uMin,uMax,vMin,vMax}=face.UVBounds;
  if([uMax-uMin,vMax-vMin].some(span=>Math.abs(span-2*Math.PI)>1e-8))return null;
  const oc=cad.getOC(),[hold,release]=cad.localGC();
  try{
    if(face.wires.map(hold).length!==1)return null;
    const surface=hold(new oc.BRepAdaptor_Surface(face.wrapped,true));
    const torus=hold(surface.Torus()),major=torus.MajorRadius(),minor=torus.MinorRadius();
    if(!(minor>1e-7&&major-minor>1e-7))return null;
    const area=4*Math.PI**2*major*minor;
    if(!(Math.abs(cad.measureArea(face)-area)<=area*1e-8))return null;
    const axis=hold(torus.Axis()),center=hold(torus.Location()),direction=hold(axis.Direction());
    const n=tuple(direction),sample=hold(face.pointOnSurface(.25,.25)),position=sub(sample.toTuple(),tuple(center));
    const radial=unit(sub(position,scale(n,dot(position,n))));
    const outward=radial&&unit(sub(position,scale(radial,major)));
    const other=minor+thickness*radialSense(face,sample,outward,hold,'环面');
    if(!(other>1e-7&&major-other>1e-7))
      throw new Error('环面增厚后的管半径必须大于零且小于主半径，请减小厚度。');
    const frame=hold(new oc.gp_Ax2(center,direction));
    const ring=radius=>{
      const builder=hold(new oc.BRepPrimAPI_MakeTorus(frame,major,radius));
      return hold(cad.cast(hold(builder.Shape())));
    };
    const outer=Math.max(minor,other),inner=Math.min(minor,other);
    const wall=hold(ring(outer).cut(ring(inner)));
    const shells=Array.from(cad.iterTopo(wall.wrapped,'shell'),hold);
    const expected=2*Math.PI**2*major*(outer-inner)*(outer+inner);
    if(shells.length!==2||!shells.every(shell=>oc.BRep_Tool.IsClosed(shell))||
        !(Math.abs(cad.measureVolume(wall)-expected)<=Math.max(1e-8,expected*1e-7)))
      throw new Error('环面增厚未形成符合体积预期的两层闭合边界。');
    return wall.clone();
  }finally{release();}
}

export function buildFaceThickness(source,params,cad) {
  const thickness=params.thickness;
  if(typeof thickness!=='number'||!Number.isFinite(thickness)||!thickness)throw new Error('法向厚度必须是非零有限数值');
  const faces=source.faces,dispose=o=>{try{o?.delete();}catch{}};
  let builder,result,checker;
  try {
    if(!Number.isInteger(params.faceId)||!faces[params.faceId])throw new Error('请选择一张有效面');
    const face=faces[params.faceId];
    checkOffsetCurvature(face,thickness,cad);
    result=sphericalWall(face,thickness,cad)??toroidalWall(face,thickness,cad);
    if(!result){
      builder=new (cad.getOC().BRepOffsetAPI_MakeThickSolid)();
      builder.MakeThickSolidBySimple(faces[params.faceId].wrapped,thickness);
      result=cad.cast(builder.Shape());
    }
    if(result instanceof cad.Solid && !cad.getOC().BRepLib.OrientClosedSolid(result.wrapped))throw new Error('增厚结果无法确定封闭实体方向');
    checker=new (cad.getOC().BRepCheck_Analyzer)(result.wrapped,true,false,false);
    const solids=result.solids;
    try{if(!checker.IsValid()||solids.length!==1||Math.abs(cad.measureVolume(result))<1e-8)throw new Error('增厚未生成有效单一实体；请减小厚度或检查自交');}
    finally{solids.forEach(dispose);}
    checkPlanarThickness(faces[params.faceId],result,thickness,cad);
    const complete=result;result=null;return complete;
  }finally{dispose(result);dispose(checker);dispose(builder);faces.forEach(dispose);}
}
