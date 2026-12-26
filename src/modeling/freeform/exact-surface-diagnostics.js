import {cross,curveReader,distance,dot,fail,lerp,norm,scale,scope,sub,tuple,unit} from './exact-input.js';
import {projectPointToFace} from '../../surface-projection.js';
import {topologyDetails} from '../rounding/topology.js';
import {measureKernelEdgeFaceNormal} from '../rounding/kernel-normal.js';
import {angularScreenDeg,crossSeamReader,seamContinuity} from './continuity/cross-seam.js';
import {sideAudit} from './seam-side.js';
import {seamDiagnostics} from './quality/seam-diagnostics.js';

const deg = 180 / Math.PI;
const angle = (a, b) => Math.atan2(norm(cross(a,b)),dot(a,b))*deg;
const point3 = p => Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
const range = (count, lo, hi) => Number.isInteger(count)&&count>=lo&&count<=hi;
function ids(input, length, max, label) {
  if (!Array.isArray(input)||input.length<1||input.length>max||
      input.some(id=>!Number.isInteger(id)||id<0||id>=length)||new Set(input).size!==input.length)
    fail('FREEFORM_REFERENCE',label+'必须是互不重复的当前拓扑编号。');
  return input;
}

function stations(points, count) {
  const offsets=[0];
  for(let i=1;i<points.length;i++)offsets.push(offsets.at(-1)+distance(points[i-1],points[i]));
  if(offsets.at(-1)<1e-9)fail('PARAM_SCHEMA_INVALID','测线路径长度必须大于零。');
  let segment=0;
  return Array.from({length:count},(_,i)=>{
    const distanceMm=offsets.at(-1)*i/(count-1);
    while(segment<offsets.length-2&&offsets[segment+1]<=distanceMm)segment++;
    const step=offsets[segment+1]-offsets[segment];
    return {distanceMm,seed:lerp(points[segment],points[segment+1],step?(distanceMm-offsets[segment])/step:0)};
  });
}

function projectedStation(surface,face,seed,plane,cad,oc,previous) {
  const {hold,close}=scope();
  try{
    const p=hold(new oc.gp_Pnt()),du=hold(new oc.gp_Vec()),dv=hold(new oc.gp_Vec());
    const u0=surface.FirstUParameter(),u1=surface.LastUParameter();
    const v0=surface.FirstVParameter(),v1=surface.LastVParameter();
    const nearest=previous??projectPointToFace(face,cad,seed,hold).uv;
    let [u,v]=nearest??[(u0+u1)/2,(v0+v1)/2];
    const props=hold(new oc.BRepGProp_Face(face.wrapped,false)), oriented=hold(new oc.gp_Vec());
    for(let k=0;k<20;k++){
      surface.D1(u,v,p,du,dv);
      const position=tuple(p), delta=sub(position,seed);
      const x=dot(delta,plane[0]), y=dot(delta,plane[1]);
      if(Math.hypot(x,y)<=1e-6){
        const vertex=hold(cad.makeVertex(position));
        if(cad.measureDistanceBetween(vertex,face)>1e-5)return null;
        props.Normal(u,v,p,oriented);
        const normal=unit(tuple(oriented));
        return normal?{pointMm:position,normal,uv:[u,v],residualMm:Math.hypot(x,y)}:null;
      }
      const A=dot(tuple(du),plane[0]), B=dot(tuple(dv),plane[0]);
      const C=dot(tuple(du),plane[1]), D=dot(tuple(dv),plane[1]);
      const determinant=A*D-B*C;
      if(Math.abs(determinant)<=1e-12)return null;
      u=Math.min(u1,Math.max(u0,u-(D*x-B*y)/determinant));
      v=Math.min(v1,Math.max(v0,v-(A*y-C*x)/determinant));
    }
    return null;
  }finally{close();}
}

export function inspectPathNormals(shape,input,cad,oc,hold) {
  const {pathMm, samples:count=181}=input;
  const direction=point3(input.direction??[0,0,1])&&unit(input.direction??[0,0,1]);
  if(!direction||!Array.isArray(pathMm)||pathMm.length<2||pathMm.length>64||
      !pathMm.every(point3)||!range(count,8,241))
    fail('PARAM_SCHEMA_INVALID','输入 2–64 个世界坐标点、有效投影方向和 8–241 个采样点。');
  const faces=shape.faces.map(hold), wanted=ids(input.faceIds,faces.length,4,'测线支撑面');
  const surfaces=wanted.map(i=>[i,hold(new oc.BRepAdaptor_Surface(faces[i].wrapped,true))]);
  const side=unit(cross(direction,Math.abs(direction[2])<.8?[0,0,1]:[0,1,0]));
  const plane=[side,cross(direction,side)], previous=new Map();
  const rows=stations(pathMm,count).map(({seed,distanceMm})=>{
    const options=surfaces.flatMap(([faceId,surface])=>{
      try{
        const prior=previous.get(faceId);
        const candidate=projectedStation(surface,faces[faceId],seed,plane,cad,oc,prior)||
          (prior&&projectedStation(surface,faces[faceId],seed,plane,cad,oc));
        if(!candidate)return [];
        previous.set(faceId,candidate.uv);
        return [{...candidate,faceId,depth:Math.abs(dot(sub(candidate.pointMm,seed),direction))}];
      }catch(error){if(error instanceof WebAssembly.RuntimeError)throw error;return [];}
    }).sort((a,b)=>a.depth-b.depth);
    const [first,second]=options;
    if(!first||second&&second.depth-first.depth<1e-5&&angle(first.normal,second.normal)>.3)
      return {distanceMm,pointMm:seed,status:first?'ambiguous':'unresolved'};
    const {depth,...selected}=first;
    return {distanceMm,status:'sampled',...selected};
  });
  const steps=[];
  for(let i=1;i<rows.length;i++){
    const a=rows[i-1], b=rows[i];
    if(!a.normal||!b.normal)continue;
    const step=sub(b.pointMm,a.pointMm), lengthMm=norm(step);
    if(lengthMm<=1e-9)continue;
    const angleDeg=angle(a.normal,b.normal);
    const signedDeg=Math.atan2(dot(scale(step,1/lengthMm),cross(a.normal,b.normal)),dot(a.normal,b.normal))*deg;
    steps.push({index:i,faceId:b.faceId,pointMm:b.pointMm,angleDeg,signedDeg,angleDegPerMm:angleDeg/lengthMm});
  }
  const ordered=steps.map(x=>x.angleDeg).sort((a,b)=>a-b);
  const unresolved=rows.filter(x=>x.status!=='sampled').length;
  return {samples:rows,steps,requestedSamples:count,unresolved,
    worst:steps.reduce((a,b)=>!a||b.angleDeg>a.angleDeg?b:a,null),
    p95AngleDeg:ordered.length?ordered[Math.floor(.95*(ordered.length-1))]:null,
    measurementComplete:unresolved===0};
}

function edgeStations(reader, count) {
  const res=Math.max(128,count*4), offsets=[0];
  let prev=reader.at(0);
  for(let i=1;i<=res;i++){
    const p=reader.at(i/res);offsets.push(offsets.at(-1)+distance(prev,p));prev=p;
  }
  const lengthMm=offsets.at(-1);
  let index=0;
  return Array.from({length:count},(_,i)=>{
    const target=lengthMm*i/(count-1);
    while(index<res-1&&offsets[index+1]<=target)index++;
    const length=offsets[index+1]-offsets[index];
    return {distanceMm:target,t:Math.min(1,Math.max(0,(index+(length?(target-offsets[index])/length:0))/res))};
  });
}

export function inspectSeams(shape,input,cad,oc,hold) {
  const count=input.samples??83;
  if(input.sideAt!==undefined&&!(Number.isFinite(input.sideAt)&&input.sideAt>0&&input.sideAt<1))
    fail('PARAM_SCHEMA_INVALID','面内方向复查位置须在 0 和 1 之间，不含端点。');
  if(!range(count,8,121))fail('PARAM_SCHEMA_INVALID','接缝每条边采样数须为 8–121 点。');
  const faces=shape.faces.map(hold), edges=shape.edges.map(hold);
  const selected=ids(input.edgeIds??[input.edgeId],edges.length,12,'接缝');
  const front=input.faceIds===undefined?null:new Set(ids(input.faceIds,faces.length,32,'指定正面'));
  if(input.intentionalEdgeIds!==undefined&&!Array.isArray(input.intentionalEdgeIds))fail('PARAM_SCHEMA_INVALID','设计棱须为当前边号数组。');
  const design=new Set(input.intentionalEdgeIds??[]);
  const roles=new Map();
  const declared=input.faceRoles??[];
  if(!Array.isArray(declared)||declared.length>32)fail('PARAM_SCHEMA_INVALID','面用途最多标注 32 张当前面。');
  for(const row of declared){
    if(!row||!Number.isInteger(row.faceId)||!faces[row.faceId]||roles.has(row.faceId)||!['front','side','back','detail'].includes(row.role))
      fail('PARAM_SCHEMA_INVALID','面用途包含重复、失效或未知标注。');
    roles.set(row.faceId,row.role);
  }
  if([...design].some(i=>!selected.includes(i)))fail('PARAM_SCHEMA_INVALID','设计棱须包含于本次选边。');
  const topology=topologyDetails(shape,{connectivityOnly:true});
  const rows=selected.map(id=>{
    const edge=edges[id], faceIds=topology[id].adjacentFaceIds;
    const row={edgeId:id,faceIds};
    if(oc.BRep_Tool.Degenerated(edge.wrapped))return {...row,classification:'degenerate',measurementComplete:false,samples:[]};
    const seam=faceIds.length===1&&oc.BRep_Tool.IsClosed(edge.wrapped,faces[faceIds[0]].wrapped);
    if(!seam&&faceIds.length!==2)return {...row,classification:faceIds.length>2?'nonManifold':'openBoundary',measurementComplete:false,samples:[]};
    let reader,stations;
    try{
      reader=curveReader(edge,oc,hold);
      stations=edgeStations(reader,count);
      if(!Number.isFinite(stations.at(-1).distanceMm)||stations.at(-1).distanceMm<=0)
        throw new Error('invalid-edge-length');
    }catch(error){
      if(error instanceof WebAssembly.RuntimeError)throw error;
      return {...row,classification:'unresolved',measurementComplete:false,samples:[],reason:error?.message||'edge-unavailable'};
    }
    const alternate=seam?hold(cad.cast(edge.wrapped.Reversed())):edge;
    const supports=[faces[faceIds[0]],faces[faceIds.at(-1)]];
    const curvature=crossSeamReader(reader,supports,oc,hold);
    const sampleAt=({t,distanceMm})=>{
      let pointMm=null;
      try{
        const point=reader.at(t);
        if(!point3(point))throw new Error('nonfinite-edge-point');
        pointMm=point;
        const a=measureKernelEdgeFaceNormal(edge,supports[0],t,oc);
        const b=measureKernelEdgeFaceNormal(alternate,supports[1],t,oc);
        const gapMm=Math.max(a.gapMm,b.gapMm);
        return {t,distanceMm,pointMm,angleDeg:angle(a.normal,b.normal),gapMm,normalA:a.normal,normalB:b.normal,
          positionGapMm:Math.max(gapMm,distance(a.point,b.point)),...curvature(t,a,b)};
      }catch(error){
        if(error instanceof WebAssembly.RuntimeError)throw error;
        return {t,distanceMm,pointMm,status:'unresolved',reason:error?.message||'D1-unavailable'};
      }
    };
    const samples=stations.map(sampleAt);
    const measured=samples.filter(s=>Number.isFinite(s.angleDeg));
    const worst=measured.reduce((a,b)=>!a||b.angleDeg>a.angleDeg?b:a,null);
    // Endpoints may lie on other trims. Keep the interior observation
    // separate from the edge-wide maximum, which includes both endpoints.
    let sideCheck;
    if(!seam){
      const interior=measured.filter(s=>s.t>0&&s.t<1);
      const station=input.sideAt!==undefined?sampleAt({t:input.sideAt,distanceMm:null}):interior.reduce((a,b)=>!a||b.angleDeg>a.angleDeg?b:a,null);
      sideCheck={relation:'unresolved',reason:'no-interior-station'};
      if(station){
        const {t,pointMm,angleDeg,distanceMm}=station;
        const witness={t,pointMm,angleDeg,distanceMm,basis:input.sideAt!==undefined?'parameter':'worst-interior'};
        const local=scope();
        try{
          if(!Number.isFinite(angleDeg))throw Error(station.reason||'unresolved-station');
          if(!oc.BRep_Tool.SameParameter(edge.wrapped))throw Error('different-parameters');
          if(station.gapMm>oc.BRep_Tool.Tolerance(edge.wrapped)+1e-9)throw Error('edge-out-of-tolerance');
          const {relation,transverseDot,stepMm,sides}=sideAudit(edge,supports,t,oc,local.hold);
          sideCheck={...witness,relation,transverseDot,stepMm,inward:sides.map(s=>s.interior),
            ...(relation==='unresolved'?{reason:'ambiguous-trim-side'}:{})};
        }catch(error){
          if(error instanceof WebAssembly.RuntimeError)throw error;
          sideCheck={...witness,relation:'unresolved',reason:error?.message||'side-probe-failed'};
        }finally{local.close();}
      }
    }
    const faceRoles=faceIds.map(f=>roles.get(f));
    const classification=design.has(id)?'designEdge':seam?'periodicSeam':
      faceRoles.includes('back')?'backBoundary':faceRoles.includes('side')?'sideBoundary':
      faceRoles.includes('detail')?'detailBoundary':front?
      (faceIds.every(f=>front.has(f))?'selectedFrontJoin':'outsideSelectedFront'):'unspecifiedJoin';
    return {...row,classification,samples,worst,...(sideCheck?{sideCheck}:{}),measurementComplete:measured.length===samples.length,
      maxGapMm:measured.length?Math.max(...measured.map(s=>s.gapMm)):null};
  });
  for(const row of rows)row.continuity=seamContinuity([row],count);
  const diagnostics=seamDiagnostics(rows);
  return {edges:rows,continuity:seamContinuity(rows,count),diagnostics,
    samples:rows.flatMap(row=>row.samples.map(sample=>({...sample,edgeId:row.edgeId,classification:row.classification}))),
    sampleBasis:'actual-pcurve-D1',curvatureBasis:'actual-pcurve-D2-cross-seam',angularScreenDeg,
    reviewEdges:rows.filter(row=>['selectedFrontJoin','unspecifiedJoin'].includes(row.classification)&&
    (!row.measurementComplete||row.worst?.angleDeg>angularScreenDeg)).map(row=>row.edgeId)};
}
