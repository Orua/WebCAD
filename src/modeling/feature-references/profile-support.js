// Match loft rims by planar endpoints and curved supports by their source
// feature and local adjacency. The global topology guard still applies.
const tuple=v=>{try{return v.toTuple();}finally{v.delete();}};
const key=p=>p.map(x=>Math.round(x*1e6));
export function loftRimRoles(geometry,shape){
  const edges=shape.edges;
  try{
    return {...geometry,edges:geometry.edges.map(e=>{
      if(e.role||e.adjacentFaceIds?.length!==2)return e;
      const cap=e.adjacentFaceIds.map(i=>geometry.faces[i]).find(f=>f.extreme?.axis===2&&f.wireCount===1);
      if(!cap)return e;
      const edge=edges[e.id],a=tuple(edge.startPoint),b=tuple(edge.endPoint);
      if(Math.abs(a[2]-cap.center[2])>1e-6||Math.abs(b[2]-cap.center[2])>1e-6)return e;
      const ends=[key(a.slice(0,2)),key(b.slice(0,2))].sort();
      if(ends[0].join()===ends[1].join())return e;
      return {...e,role:JSON.stringify(['loft-rim',cap.role,e.type,ends])};
    })};
  }finally{edges.forEach(edge=>edge.delete());}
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
  if(feature.op!=='curvedLogo'||feature.placement?.frameSnapshot||
     Object.keys(feature.expressions??{}).some(k=>k==='point'||k.startsWith('point.')))return null;
  const sel=record?.bindings?.[0]?.selection,anchor=sel?.anchors?.[0];
  if(sel?.kind!=='face'||!anchor?.role||!(/^(sphere:|cone-side:|\["edge-round")/.test(anchor.role)))return null;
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
    const updated=tuple(faces[params.faceId].pointOnSurface(...support.uv));
    return updated.every(Number.isFinite)?updated:null;
  }finally{faces.forEach(face=>face.delete());}
}
