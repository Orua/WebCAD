import {sewFaces} from '../../surface-repair.js';
import {buildSurfaceFill} from '../manufacturing/surface-fill.js';
import {fail,scope} from './exact-input.js';
import {sampleSlopeSection,shapeVerticalRange,verticalHits} from './slope-sections.js';

const PATCH_TOLERANCE_MM=.01;
const STEP_ENDPOINT_TOLERANCE_MM=1e-5;

function guidesOnSource(face, edgeDistance, clearance, cad, hold) {
  const oc=cad.getOC(), support=hold(new oc.BRepAdaptor_Surface(face.wrapped,true));
  const faceDistance=hold(new cad.DistanceQuery(face)), point=hold(new oc.gp_Pnt());
  const [u0,u1,v0,v1]=[support.FirstUParameter(),support.LastUParameter(),support.FirstVParameter(),support.LastVParameter()];
  const guides=[];
  for(let i=1;i<=5;i++)for(let j=1;j<=5;j++){
    support.D0(u0+(u1-u0)*i/6,v0+(v1-v0)*j/6,point);
    const xyz=[point.X(),point.Y(),point.Z()], vertex=cad.makeVertex(xyz);
    try {
      // The rectangular parameter range also contains points outside a trimmed face.
      if(faceDistance.distanceTo(vertex)<1e-6&&edgeDistance.distanceTo(vertex)>clearance)guides.push(xyz);
    } finally {vertex.delete();}
  }
  return guides;
}

function measureProtectedHoles(source,result,centers,radius,cad) {
  if(!centers.length)return [];
  const before=shapeVerticalRange(source), after=shapeVerticalRange(result);
  const offsets=[[0,0]];
  if(radius>0)for(let j=0;j<8;j++){
    const t=j*Math.PI/4;
    offsets.push([radius*Math.cos(t),radius*Math.sin(t)]);
  }
  return centers.map((centerMm,index)=>{
    const probes=offsets.map(([dx,dy])=>{
      const x=centerMm[0]+dx,y=centerMm[1]+dy;
      const throughBefore=verticalHits(source,cad,x,y,before).length===0;
      const throughAfter=verticalHits(result,cad,x,y,after).length===0;
      return {xyMm:[x,y],throughBefore,throughAfter};
    });
    if(!probes[0].throughBefore||probes.some(p=>p.throughBefore!==p.throughAfter)){
      fail('SLOPE_HOLE_CHANGED',`保留孔区 ${index+1} 未能保持原有贯通状态，请核对孔中心和范围。`);
    }
    return {centerMm,radiusMm:radius,through:true,probes};
  });
}

export function replaceSlopeInSolid(source, seam, previousNormalJump, params, cad) {
  const {hold,close}=scope();
  let replaced;
  try {
    const solids=source.solids.map(hold);
    const faces=source.faces.map(hold), edges=source.edges.map(hold);
    if(solids.length!==1||solids[0].faces.map(hold).length!==faces.length) {
      fail('SLOPE_CONTINUE_FAILED','实体模式需要一个完整的闭合实体。');
    }
    const ids=seam.adjacentFaceIds, removed=ids.map(id=>faces[id]);
    const retained=faces.filter((_,i)=>!ids.includes(i));
    if(ids.length!==2||!removed.every(Boolean)||!retained.length||!edges[seam.edgeId]){
      fail('FREEFORM_REFERENCE','请在闭合实体上选择两个相连曲面共有的接缝。');
    }
    if(params.neighborAnchorMm){
      const target=hold(cad.makeVertex(params.neighborAnchorMm));
      if(!removed.some(face=>hold(new cad.DistanceQuery(face)).distanceTo(target)<=(params.maxAnchorDistanceMm??.35))){
        fail('FREEFORM_REFERENCE','邻瓣锚点应落在该接缝相连的曲面上。');
      }
    }
    const rings=removed.map(face=>face.edges.map(hold));
    const boundary=edges.flatMap((edge,edgeId)=>rings.filter(ring=>ring.some(other=>other.wrapped.IsSame(edge.wrapped))).length===1?
      [{refIndex:0,edgeId,kind:'G0'}]:[]);
    if(boundary.length<3||boundary.length>24){
      fail('FREEFORM_REFERENCE','接缝两侧需形成一个有限的替换边界，请缩小修补范围。');
    }
    const lengthMm=params.sectionLengthMm??2, clearance=Math.max(.05,lengthMm/2);
    const distance=hold(new cad.DistanceQuery(edges[seam.edgeId]));
    const guides=removed.map(face=>guidesOnSource(face,distance,clearance,cad,hold));
    if(guides.some(points=>points.length<2)){
      fail('SLOPE_CONTINUE_FAILED','相连曲面上可保留的导向点不足，请缩短截面长度。');
    }
    const patch=hold(buildSurfaceFill([source],{boundary:{kind:'edges',edges:boundary},
      points:guides.flat(),toleranceMm:PATCH_TOLERANCE_MM,output:{kind:'surface'}},cad,
    {endpointTolerance:STEP_ENDPOINT_TOLERANCE_MM}));

    const origin=params.descentOriginMm??seam.pointMm, dir=params.descentDirectionMm;
    const span=Math.hypot(dir[0],dir[1]);
    const cross=[-dir[1]/span,dir[0]/span,0], offset=Math.min(lengthMm/8,.15);
    const sections=[0,-offset,offset].map(d=>sampleSlopeSection(patch,cad,{
      originMm:origin.map((x,i)=>x+cross[i]*d),directionMm:dir,lengthMm
    }));
    if(sections[0].monotoneDescent!==true||sections.some(row=>row.ascentSteps>0)){
      fail('SLOPE_CONTINUE_FAILED','生成曲面无法通过下降截面检查，请调整下降方向或截面长度。');
    }
    replaced=sewFaces({faces:[...retained,patch],tolerance:PATCH_TOLERANCE_MM,makeSolid:true},cad);
    const rebuiltFaces=replaced.faces.map(hold);
    if(rebuiltFaces.length!==retained.length+1){
      fail('SLOPE_CONTINUE_FAILED','缝合改变了续面区域以外的拓扑。');
    }
    const reservedHoles=measureProtectedHoles(source,replaced,params.reservedHoleCentersMm??[],params.reservedHoleRadiusMm??0,cad);
    replaced.freeformReport={method:'boundary-constrained-descent-sew',output:'solid',solidCount:1,closed:true,
      seam,removedFaceIds:ids,retainedFaceCount:retained.length,previousNormalJumpDeg:previousNormalJump,
      section:sections[0],sections,reservedHoles,boundary:patch.surfaceFillReport};
    const output=replaced;
    replaced=null;
    return output;
  } catch(error) {
    if(error?.code||error instanceof WebAssembly.RuntimeError)throw error;
    fail('SLOPE_CONTINUE_FAILED',`续面未能缝回原实体：${error?.message||error}`);
  } finally {replaced?.delete();close();}
}
