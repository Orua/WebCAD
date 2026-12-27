// Match loft rims by planar endpoints and curved supports by their source
// feature and local adjacency. The global topology guard still applies.
import {contractHash} from '../../contracts/operation-schema.js';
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
