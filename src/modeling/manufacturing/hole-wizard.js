import {rotateVector,worldPoint} from '../../work-frame.js';
import {cutDrill} from '../face-origins.js';

const dispose=value=>{try{value?.delete?.();}catch{}};
const valid=(value,label)=>{if(!Number.isFinite(value)||value<=0)throw new Error(`${label}必须大于零`);return value;};
const dot=(a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0);
const pointOnRay=(origin,axis,t)=>origin.map((v,i)=>v+axis[i]*t);
const axisByName={X:[1,0,0],Y:[0,1,0],Z:[0,0,1]};
const radial=axis=>{const seed=Math.abs(axis[0])<0.9?[1,0,0]:[0,1,0],cross=[axis[1]*seed[2]-axis[2]*seed[1],axis[2]*seed[0]-axis[0]*seed[2],axis[0]*seed[1]-axis[1]*seed[0]],m=Math.hypot(...cross);return cross.map(v=>v/m);};
function materialDepths(shape,cad,start,axis){
  const box=shape.boundingBox;let line,common;
  try{
    // The last center-line exit can be short of the far lip. Project the
    // entire stock bounds onto the signed world-space tool axis instead.
    const [min,max]=box.bounds;
    const far=axis.map((v,i)=>(v<0?min[i]:max[i])-start[i]);
    const throughDepth=dot(far,axis);
    if(!(throughDepth>0))throw new Error('孔中心未从选定位置进入连续材料');
    line=cad.makeLine(start,pointOnRay(start,axis,throughDepth+1));
    common=shape.intersect(line);
    const edges=common.edges;
    try{
      for(const edge of edges){
        const a=edge.startPoint,b=edge.endPoint;
        try{
          const ta=dot(a.toTuple().map((v,i)=>v-start[i]),axis),tb=dot(b.toTuple().map((v,i)=>v-start[i]),axis);
          const firstDepth=Math.max(ta,tb);
          if(Math.abs(Math.min(ta,tb))<1e-5&&firstDepth>1e-5)return {firstDepth,throughDepth};
        }finally{dispose(a);dispose(b);}
      }
    }finally{edges.forEach(dispose);}
    throw new Error('孔中心未从选定位置进入连续材料');
  }finally{[box,line,common].forEach(dispose);}
}
// A center ray does not see the low side of a sloped exit or a nearby
// cavity. Test the complete finite cutter against the trimmed stock faces.
// The entry surface may touch the shank, but never the bottom or the tip
// (a curved entry and exit can be part of the same face).
function requireBlindWall(shape,tool,tip,cad,start,axis,depth,label){
  const [hold,release]=cad.localGC();
  try{
    const floor=tip||tool.faces.map(hold).find(face=>face.geomType==='PLANE'&&
      dot(hold(face.center).toTuple().map((v,i)=>v-start[i]),axis)>depth/2);
    if(!floor)throw new Error('无法核对孔底形状');
    const envelope=hold(new cad.DistanceQuery(tool)),entry=hold(new cad.DistanceQuery(hold(cad.makeVertex(start))));
    const bottom=hold(new cad.DistanceQuery(floor));
    for(const face of shape.faces.map(hold)){
      if(envelope.distanceTo(face)>1e-5)continue;
      if(entry.distanceTo(face)<=1e-7&&bottom.distanceTo(face)>1e-5)continue;
      throw new Error(label+'到达或穿过局部材料边界，请缩短孔深或减小直径');
    }
  }finally{release();}
}
function frustum(cad,point,axis,largeRadius,smallRadius,depth){const r=radial(axis),at=(radius,z)=>pointOnRay(pointOnRay(point,axis,z),r,radius),points=[point,at(largeRadius,0),at(smallRadius,depth)];if(smallRadius>0)points.push(pointOnRay(point,axis,depth));const face=cad.makePolygon(points);try{return cad.revolution(face,point,axis,360);}finally{dispose(face);}}
export function buildHoleWizard(shape,p,cad,frame){
  const kind=p.kind||'plain';if(!['plain','counterbore','countersink'].includes(kind))throw new Error('未知孔型');
  const diameter=valid(p.diameterMm,'小孔直径'),axisName=p.axis||'Z',direction=p.direction??1;
  if(!axisByName[axisName]||![1,-1].includes(direction))throw new Error('孔轴或钻孔方向无效');
  if(![p.x,p.y,p.z].every(Number.isFinite))throw new Error('钻孔起点必须为有限世界/基准坐标');
  const localAxis=axisByName[axisName].map(v=>v*direction),axis=frame?rotateVector(frame.quaternion,localAxis):localAxis,start=frame?worldPoint(frame,[p.x,p.y,p.z]):[p.x,p.y,p.z];
  const material=materialDepths(shape,cad,start,axis),interval=material.firstDepth,through=p.through===true,depth=through?material.throughDepth+1:valid(p.depthMm,'孔深');
  const drillPoint=p.drillPoint||'flat',depthReference=p.depthReference||'cylindricalLength';
  if(!['flat','angled'].includes(drillPoint)||!['cylindricalLength','tipDepth'].includes(depthReference))throw new Error('钻尖或孔深基准无效');
  if(through&&drillPoint==='angled')throw new Error('贯穿孔不支持盲孔钻尖');
  let tipLength=0;
  if(drillPoint==='angled'){const angle=valid(p.drillPointAngleDeg??118,'钻尖包含角');if(angle>=179)throw new Error('钻尖包含角须小于 179°');tipLength=diameter/(2*Math.tan(angle*Math.PI/360));}
  const cylinderDepth=depth-(depthReference==='tipDepth'?tipLength:0),totalDepth=cylinderDepth+tipLength;
  if(cylinderDepth<=1e-7)throw new Error('孔深必须大于钻尖高度，保留正的圆柱段');
  if(!through&&totalDepth>=interval-1e-5)throw new Error('盲孔深度（含钻尖）到达或穿过材料边界；请缩短孔深或明确选贯穿');
  const largeDiameter=kind==='plain'?null:valid(p.recessDiameterMm,'大孔直径');
  if(largeDiameter!==null&&largeDiameter<=diameter)throw new Error('沉孔/沉头大直径必须大于小孔直径');
  let recessDepth=0;
  if(kind==='counterbore')recessDepth=valid(p.recessDepthMm,'沉孔深度');
  if(kind==='countersink'){const angle=valid(p.includedAngleDeg,'锥体包含角');if(angle>=179)throw new Error('锥体包含角须小于 179°');recessDepth=(largeDiameter-diameter)/(2*Math.tan(angle*Math.PI/360));}
  if(recessDepth&&recessDepth>=Math.min(cylinderDepth,interval)-1e-5)throw new Error('沉孔/沉头深度超过小孔圆柱段深度或局部材料厚度');
  let small,tip,cutter,large,first,result;
  try{
    small=cad.makeCylinder(diameter/2,cylinderDepth,start,axis);
    if(tipLength){tip=frustum(cad,pointOnRay(start,axis,cylinderDepth),axis,diameter/2,0,tipLength);cutter=small.fuse(tip);}
    if(!through)requireBlindWall(shape,cutter||small,tip,cad,start,axis,cylinderDepth,'盲孔深度（含钻尖）');
    first=cutDrill(shape,cutter||small);
    const before=Math.abs(cad.measureVolume(shape)),afterSmall=first.isNull?0:Math.abs(cad.measureVolume(first));
    if(before-afterSmall<=Math.max(1e-8,before*1e-12))throw Object.assign(new Error('小孔未切入材料'),{code:'NO_MATERIAL_REMOVED'});
    if(kind==='plain'){result=first;first=null;return result;}
    large=kind==='counterbore'?cad.makeCylinder(largeDiameter/2,recessDepth,start,axis):frustum(cad,start,axis,largeDiameter/2,diameter/2,recessDepth);
    requireBlindWall(shape,large,null,cad,start,axis,recessDepth,'沉孔/沉头');
    result=cutDrill(first,large);const after=result.isNull?0:Math.abs(cad.measureVolume(result));
    if(afterSmall-after<=Math.max(1e-8,before*1e-12))throw Object.assign(new Error('沉孔/沉头没有去除额外材料'),{code:'NO_MATERIAL_REMOVED'});
    return result;
  }catch(error){dispose(result);throw error;}finally{[small,tip,cutter,large,first].forEach(dispose);}
}
