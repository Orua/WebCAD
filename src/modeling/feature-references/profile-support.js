// Match loft rims by planar endpoints and curved supports by their source
// feature and local adjacency. The global topology guard still applies.
import {contractHash} from '../../contracts/operation-schema.js';
import {staleTopology} from './geometry.js';
const tuple=v=>{try{return v.toTuple();}finally{v.delete();}};
const key=p=>p.map(x=>Math.round(x*1e6));
export function loftRimRoles(geometry,shape,connectors=false){
  const edges=shape.edges;
  try{
    const levels=connectors?geometry.faces.filter(f=>f.extreme?.axis===2&&f.wireCount===1).map(f=>f.center[2]).sort((a,b)=>a-b):[];
    return {...geometry,edges:geometry.edges.map(e=>{
      if(e.role||e.adjacentFaceIds?.length!==2)return e;
      const cap=e.adjacentFaceIds.map(i=>geometry.faces[i]).find(f=>f.extreme?.axis===2&&f.wireCount===1);
      const edge=edges[e.id],a=tuple(edge.startPoint),b=tuple(edge.endPoint);
      if(!cap){
        const ends=[a,b].sort((x,y)=>x[2]-y[2]);
        if(levels.length!==2||levels[1]-levels[0]<1e-5||
           !ends.every((p,i)=>Math.abs(p[2]-levels[i])<1e-6))return e;
        return {...e,role:JSON.stringify(['profile-connector',e.type,ends.map(p=>key(p.slice(0,2)))])};
      }
      if(Math.abs(a[2]-cap.center[2])>1e-6||Math.abs(b[2]-cap.center[2])>1e-6)return e;
      const ends=[key(a.slice(0,2)),key(b.slice(0,2))].sort();
      if(ends[0].join()===ends[1].join())return e;
      return {...e,role:JSON.stringify(['loft-rim',cap.role,e.type,ends])};
    })};
  }finally{edges.forEach(edge=>edge.delete());}
}

// An opposite end can acquire steps without changing the four-sided end
// carrying a fillet. For a lug use the fixed endpoint on the hub and the
// outgoing line direction, so even a repeated array has distinct anchors.
export function unionEdgeRoles(geometry,shape){
  const edges=shape.edges;
  try{
    const {faces}=geometry;
    const hubs=faces.filter(f=>f.type==='CYLINDRE');
    const onHub=new Set();
    if(hubs.length)for(const e of geometry.edges){
      if(e.type!=='CIRCLE'||!e.adjacentFaceIds.some(id=>faces[id].type==='CYLINDRE'))continue;
      for(const p of [edges[e.id].startPoint,edges[e.id].endPoint])onHub.add(key(tuple(p)).join());
    }
    return {...geometry,edges:geometry.edges.map(e=>{
      if(e.type!=='LINE'||e.adjacentFaceIds?.length!==2)return e;
      const supports=e.adjacentFaceIds.map(i=>faces[i]);
      if(e.role?.startsWith('full-line:')&&supports.some(f=>f.selectionGuard))
        return {...e,selectionGuard:contractHash(['outer-line',e.role])};
      if(!hubs.length||e.role||!supports.every(f=>f.normal))return e;
      const ends=[tuple(edges[e.id].startPoint),tuple(edges[e.id].endPoint)];
      const fixed=ends.filter(p=>onHub.has(key(p).join()));
      if(fixed.length!==1)return e;
      const start=fixed[0],end=ends.find(p=>p!==start),d=end.map((x,i)=>x-start[i]),length=Math.hypot(...d);
      if(length<1e-6)return e;
      return {...e,role:JSON.stringify(['hub-line',key(start),key(d.map(x=>x/length)),e.supportKinds])};
    })};
  }finally{edges.forEach(edge=>edge.delete());}
}

// Editing one side draft changes both the opening and the inner floor.
// Their signatures and the whole-solid guard change although each support
// plane is fixed. Keep a narrower witness only on this direct source chain.
const draftPrefix='draft-opening:';
function draftSupport({faces,edges},source,history,feature,shape,cad){
  const drill=feature.op==='faceHole',p=feature.params;
  if(!source||source.placement||feature.placement)return;
  if(drill&&(p.followFace||p.through!==true||source.op!=='profileExtrude'||
    source.params.operation!=='join'||source.params.direction!==-1||source.refs.length!==2))return;
  const shell=drill?history.get(source.refs[1]):feature;
  if(shell?.op!=='shell'||shell.placement||shell.params.faceIds?.length!==1)return;
  const draft=history.get(shell.refs[0]);
  if(draft?.op!=='draftByPlane'||draft.placement||draft.params.faceIds?.length!==1)return;
  const stock=history.get(draft.refs[0]);
  if(stock?.op!=='profileExtrude'||stock.placement||stock.params.operation!=='newBody'||
     stock.params.extent!=='toPlane'||stock.params.direction!==1||stock.refs.length!==1)return;
  const profile=history.get(stock.refs[0]);
  if(profile?.op!=='sketchProfile'||profile.placement||profile.params.regions.length!==1||
     profile.params.loops.length!==1)return;
  const {planeNormal:n,planePoint,allowanceMm=0}=stock.params;
  const outward=n.map(x=>Math.sign(n[2])*x/Math.hypot(...n));
  if(!(outward[2]>1e-7&&outward[2]<1-1e-10))return;
  const normal=drill?[0,0,1]:outward;
  const origin=drill?[0,0,shell.params.thickness]:[planePoint[0],planePoint[1],planePoint[2]+allowanceMm];
  const planes=faces.filter(f=>f.normal&&f.normal.every((v,i)=>Math.abs(v-normal[i])<1e-8)&&
    Math.abs(normal.reduce((s,v,i)=>s+v*(f.center[i]-origin[i]),0))<1e-7);
  const [cap]=planes;
  if(planes.length!==1||cap.wireCount!==1||!cap.role||faces.filter(f=>f.role===cap.role).length!==1||
     (!drill&&(!cap.extreme||faces.length!==6||edges.length!==12)))return;
  const borders=edges.filter(e=>e.adjacentFaceIds?.includes(cap.id));
  if(borders.length!==4||borders.some(e=>e.type!=='LINE'||e.adjacentFaceIds.length!==2))return;
  const neighbours=borders.map(e=>faces[e.adjacentFaceIds.find(id=>id!==cap.id)]);
  if(new Set(neighbours).size!==4||neighbours.some(f=>!f?.normal||f.wireCount!==1))return;
  if(drill){
    // The complete cutter footprint must still be inside the trimmed floor.
    const [hold,release]=cad.localGC();
    try{
      const floor=shape.faces.map(hold)[cap.id],point=hold(cad.makeVertex(p.point));
      if(!(cad.measureDistanceBetween(floor,point)<=1e-7)||
        !floor.wires.map(hold).every(w=>cad.measureDistanceBetween(w,point)>p.radius+1e-7))return;
    }finally{release();}
  }
  const {angleDeg,...fixed}=draft.params;
  const selectionGuard=draftPrefix+contractHash([profile.id,profile.params,stock.id,stock.params,
    draft.id,fixed,drill?[shell.id,shell.params.thickness,source.refs[0]]:null,cap.role,cap.orientation]);
  return {...cap,selectionGuard};
}

export function draftOpeningRoles(geometry,source,history,feature,shape,cad){
  const saved=feature.topologyReferences?.bindings?.[0]?.selection;
  const cap=draftSupport(geometry,source,history,feature,shape,cad);
  if(saved?.topologyGuard?.startsWith(draftPrefix)&&saved.topologyGuard!==cap?.selectionGuard)
    throw staleTopology('missing',{sourceFeatureId:feature.refs[0]});
  return cap?{...geometry,faces:geometry.faces.map(f=>f.id===cap.id?cap:f)}:geometry;
}

export function draftPlaneRoles(geometry,source){
  const {faceIds,pullDirection:pull}=source.params;
  if(faceIds?.length!==1||!pull||geometry.faces.length!==6)return geometry;
  const axial=pull.findIndex(v=>Math.abs(v)>.999999);
  if(axial<0||pull.some((v,i)=>i!==axial&&Math.abs(v)>1e-8))return geometry;
  const sloped=geometry.faces.filter(f=>f.normal&&Math.abs(f.normal[axial])>1e-6&&Math.abs(f.normal[axial])<.999999);
  if(sloped.length!==1||!geometry.faces.every(f=>f.normal&&f.wireCount===1))return geometry;
  const face=sloped[0],axis=face.normal.findIndex((x,i)=>i!==axial&&Math.abs(x)>.7);
  if(axis<0||geometry.edges.filter(e=>e.adjacentFaceIds.includes(face.id)&&e.type==='LINE').length!==4)return geometry;
  const role=JSON.stringify(['draft-wall',axis,Math.sign(face.normal[axis]),axial,source.refs[0],faceIds[0]]);
  const selectionGuard=contractHash([role,geometry.faces.filter(f=>f!==face).map(f=>key(f.normal)).sort()]);
  return {...geometry,faces:geometry.faces.map(f=>f===face?{...f,role,selectionGuard}:f)};
}

export function curvedRoles(geometry,source){
  const {faces,edges}=geometry;
  return {...geometry,faces:faces.map(face=>{
    if(face.wireCount!==1)return face;
    if(source?.op==='sphere'&&faces.length===1&&face.type==='SPHERE')
      return {...face,role:'sphere:'+face.orientation};
    if(source?.op==='cone'&&face.type==='CONE'&&faces.filter(f=>f.type==='CONE').length===1)
      return {...face,role:'cone-side:'+face.orientation};
    if(source?.op!=='fillet'||face.type!=='CYLINDRE')return face;
    const borders=edges.filter(e=>e.adjacentFaceIds?.includes(face.id));
    const adjacent=borders.map(e=>faces[e.adjacentFaceIds.find(id=>id!==face.id)]);
    if(borders.length!==4||adjacent.some(f=>!f?.extreme)||new Set(adjacent).size!==4)return face;
    const roles=borders.map((e,i)=>[e.type,adjacent[i].role]).sort();
    return {...face,role:JSON.stringify(['edge-round',face.orientation,roles])};
  })};
}

function curvedAnchor(feature,record){
  if(!['curvedLogo','logo'].includes(feature.op)||feature.placement?.frameSnapshot||
     Object.keys(feature.expressions??{}).some(k=>k==='point'||k.startsWith('point.')))return null;
  const sel=record?.bindings?.[0]?.selection,anchor=sel?.anchors?.[0];
  if(sel?.kind!=='face'||typeof anchor?.role!=='string')return null;
  if(feature.op==='logo'? !anchor.role.startsWith('["draft-wall",') :
    !(/^(sphere:|cone-side:|\["edge-round"|\["cylinder-axis")/.test(anchor.role)))return null;
  return anchor;
}

export function captureCurvePoint(feature,shape,record){
  const anchor=curvedAnchor(feature,record),point=feature.params.point;
  if(!anchor||!Array.isArray(point)||point.length!==3||!point.every(Number.isFinite))return null;
  const faces=shape.faces;
  try{
    const face=faces[anchor.id],{uMin,uMax,vMin,vMax}=face.UVBounds;
    const [u,v]=face.uvCoordinates(point);
    const uv=[(u-uMin)/(uMax-uMin),(v-vMin)/(vMax-vMin)];
    if(!uv.every(t=>Number.isFinite(t)&&t>=-1e-7&&t<=1+1e-7))return null;
    const projected=tuple(face.pointOnSurface(...uv));
    if(Math.hypot(...point.map((x,i)=>x-projected[i]))>.1)return null;
    return {version:1,role:anchor.role,exact:anchor.exact,point:[...point],uv};
  }finally{faces.forEach(face=>face.delete());}
}

export function followCurvePoint(feature,shape,params,bindings){
  const record=feature.topologyReferences,anchor=curvedAnchor(feature,record),support=record?.logoPointSupport;
  if(!anchor||support?.version!==1||support.role!==anchor.role||support.exact!==anchor.exact||
     bindings.length!==1||bindings[0].method!=='unique-role'||!Array.isArray(support.uv)||support.uv.length!==2||
     !support.uv.every(t=>Number.isFinite(t)&&t>=-1e-7&&t<=1+1e-7)||
     !params.point?.every((v,i)=>v===support.point?.[i]))return null;
  const faces=shape.faces;
  try{
    const face=faces[params.faceId];
    if(anchor.role.startsWith('["draft-wall",')&&face.geomType==='PLANE'){
      const axis=JSON.parse(anchor.role)[1],normal=tuple(face.normalAt()),center=tuple(face.center);
      if(!Number.isInteger(axis)||!(Math.abs(normal[axis])>.7))return null;
      const out=[...params.point];
      out[axis]+=normal.reduce((v,x,i)=>v+x*(center[i]-out[i]),0)/normal[axis];
      return out;
    }
    if(anchor.role.startsWith('["cylinder-axis",')&&face.geomType==='CYLINDRE'){
      // Project radially. Normalized V would slide the mark when only
      // cylinder height changes. The machining tool still checks the trim.
      const {uMin,uMax,vMin,vMax}=face.UVBounds,[u,v]=face.uvCoordinates(params.point);
      if(!Number.isFinite(u+v)||v<vMin-1e-7||v>vMax+1e-7)return null;
      return tuple(face.pointOnSurface((u-uMin)/(uMax-uMin),(v-vMin)/(vMax-vMin)));
    }
    const updated=tuple(face.pointOnSurface(...support.uv));
    return updated.every(Number.isFinite)?updated:null;
  }finally{faces.forEach(face=>face.delete());}
}
