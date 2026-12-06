// Display-only tessellation budget for imported / heavy exact BReps.
// Face count alone misses single huge B-spline faces (e.g. a 628x503-pole relief
// in 6 faces), which made BRepMesh exhaust the 32-bit wasm heap at .08 mm.
// Already-adaptive shapes that are not yet heavy (totalPoles>=4096, single face
// below 20000) used to inherit fine=0.025 / ultra=0.008 on remesh and could
// crash the renderer; those requests stay at the budgeted standard tolerance.
import {RENDER_QUALITIES} from '../../render-quality.js';
import {measureArea} from 'replicad';
const dispose=v=>{try{v?.delete?.();}catch{}};
export const DISPLAY_BUDGET=Object.freeze({heavyFacePoles:20000,heavyShapePoles:60000,heavySourceBytes:8*1024*1024,
  // Display chord targets as a fraction of the bounding-box diagonal.
  heavyDiagonalFraction:1/128,maxTolerance:5,coarsenFactor:4,streamTriangleBatch:60000,adaptivePoles:4096});
const emptyFaceMesh=()=>({vertices:new Float32Array(),normals:new Float32Array(),triangles:new Uint32Array()});
// The knot-grid preview masks whole cells at a trim. On a moderately dense
// spline this can erase real material around a hole. Mesh the bounded solid
// together so OCCT uses the same trim discretization on adjacent faces.
export function canMeshTrimmedBodyTogether(complexity,faces){
  if(complexity.heavy||faces.length>=200)return false;
  // Extra small faces from local blends can push the body past the single-face
  // limit. Keep a lone dense face stitched to them within the shape budget.
  if(complexity.totalPoles>=DISPLAY_BUDGET.heavyFacePoles&&complexity.largeFaces.size!==1)return false;
  for(const i of complexity.largeFaces){
    const wires=faces[i].wires;
    try{if(wires.length>1)return true;}finally{wires.forEach(dispose);}
  }
  return false;
}
const PRESERVED_DISPLAY_CODES=new Set(['DISPLAY_REFINEMENT_FAILED','RESOURCE_LIMIT','PARAM_SCHEMA_INVALID','STALE_DISPLAY','STALE_REFERENCE','CAPABILITY_UNAVAILABLE','KERNEL_CRASHED','KERNEL_TIMEOUT']);
export function isWasmMemoryError(error){
  const message=String(error?.message||error||''),name=String(error?.name||'');
  return name==='RuntimeError'||/memory access out of bounds|out of memory|Cannot enlarge memory|Cannot grow WebAssembly memory|Aborted\(|wasm memory|heap out of memory/i.test(message);
}
export function displayRefinementError(error){
  if(error&&PRESERVED_DISPLAY_CODES.has(error.code))return error;
  return Object.assign(new Error(error?.message||String(error||'显示网格细化失败')),{code:'DISPLAY_REFINEMENT_FAILED',cause:error});
}
function splinePoles(face,oc){
  if(!['BSPLINE_SURFACE','BEZIER_SURFACE'].includes(face.geomType))return 0;
  let adaptor,surface;
  try{adaptor=new oc.BRepAdaptor_Surface(face.wrapped,false);surface=face.geomType==='BSPLINE_SURFACE'?adaptor.BSpline():adaptor.Bezier();return surface.NbUPoles()*surface.NbVPoles();}
  catch{return 0;}finally{[surface,adaptor].forEach(dispose);}
}
// Returns per-face pole counts, heavy faces and the initial display tolerance.
export function displayComplexity(shape,faces,oc,{sourceBytes=0,coarsen=1,faceThreshold=200,requested}={}){
  const poles=faces.map(face=>splinePoles(face,oc)),totalPoles=poles.reduce((a,b)=>a+b,0);
  const heavyFaces=new Set(poles.flatMap((n,i)=>n>=DISPLAY_BUDGET.heavyFacePoles?[i]:[]));
  const largeFaces=new Set(poles.flatMap((n,i)=>n>=DISPLAY_BUDGET.adaptivePoles?[i]:[]));
  const heavy=heavyFaces.size>0||totalPoles>=DISPLAY_BUDGET.heavyShapePoles||sourceBytes>=DISPLAY_BUDGET.heavySourceBytes||coarsen>1;
  // Dense relief faces need streamed faces and direct edge polylines; meshEdges would tessellate the same surface again.
  const adaptive=heavy||totalPoles>=DISPLAY_BUDGET.adaptivePoles||faces.length>=faceThreshold||largeFaces.size>0;
  // fine/ultra on already-adaptive, not-yet-heavy splines is unsafe: remesh must
  // not go finer than the budgeted standard display tolerance.
  const standard=RENDER_QUALITIES.standard;
  const unsafeRequestedTolerance=!!(adaptive&&!heavy&&requested&&requested.tolerance<standard.tolerance);
  let diagonal=0;
  if(heavy){const box=shape.boundingBox;try{const [a,b]=box.bounds;diagonal=Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2]);}finally{dispose(box);}}
  const base=heavy?Math.max(requested.tolerance,diagonal*DISPLAY_BUDGET.heavyDiagonalFraction)
    :unsafeRequestedTolerance?standard.tolerance
    :requested.tolerance;
  const tolerance=Math.min(DISPLAY_BUDGET.maxTolerance,base*coarsen);
  const angularTolerance=heavy?Math.max(.5,requested.angularTolerance)
    :unsafeRequestedTolerance?Math.max(standard.angularTolerance,requested.angularTolerance)
    :requested.angularTolerance;
  return {adaptive,heavy,heavyFaces,largeFaces,poles,totalPoles,diagonal,tolerance,angularTolerance,unsafeRequestedTolerance};
}
// Mesh face by face so progress and partial geometry can be streamed while only
// one face's triangulation grows at a time. Returns the same shape as
// replicad's shape.mesh() (faceGroups keyed by face hashCode, index-unit ranges).
const concat=(parts,key,Type,offsetKey)=>{const out=new Type(parts.reduce((n,m)=>n+m[key].length,0));let k=0,base=0;
  for(const m of parts){if(offsetKey){for(let i=0;i<m[key].length;i++)out[k+i]=m[key][i]+base;base+=m[offsetKey].length/3;}else out.set(m[key],k);k+=m[key].length;}return out;};

// Dense spline display: sample the exact surface across its knot domain. For
// trimmed faces, scan-convert their real parameter-space edge curves (including
// holes) instead of reverting to the old nearly flat coarse mesh.
export function meshDenseRectangle(face,oc,options={}){
 if(!oc||face.geomType!=='BSPLINE_SURFACE')return null;
 const edges=face.edges;let a,s;
 try{
  a=new oc.BRepAdaptor_Surface(face.wrapped,false);s=a.BSpline();
  const nu=s.NbUPoles(),nv=s.NbVPoles();if(!options.fallback&&nu*nv<DISPLAY_BUDGET.adaptivePoles)return null;
  const u0=a.FirstUParameter(),u1=a.LastUParameter(),v0=a.FirstVParameter(),v1=a.LastVParameter();
  const point=(u,v)=>{const p=a.Value(u,v);try{return [p.X(),p.Y(),p.Z()];}finally{dispose(p);}};
  const ends=edges.flatMap(e=>{const p=e.startPoint,q=e.endPoint;try{return [p.toTuple(),q.toTuple()];}finally{dispose(p);dispose(q);}});
  const rectangle=edges.length===4&&edges.every(e=>e.geomType==='LINE')&&![[u0,v0],[u1,v0],[u0,v1],[u1,v1]].some(([u,v])=>{const p=point(u,v);return !ends.some(q=>Math.hypot(...p.map((x,k)=>x-q[k]))<1e-6);});
  const segments=[];
  if(!rectangle){
   if(!oc.BRepAdaptor_Curve2d)return null;
   try{for(const edge of edges){const curve=new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped);try{
    const first=curve.FirstParameter(),last=curve.LastParameter();let previous;
    for(let i=0;i<=64;i++){const p=curve.Value(first+(last-first)*i/64),q=[p.X(),p.Y()];dispose(p);if(previous)segments.push([previous,q]);previous=q;}
   }finally{dispose(curve);}}}catch{return null;}
   if(!segments.length)return null;
  }
  const knots=(count,get,lo,hi)=>{const out=[lo];for(let k=1;k<count;k++){const x=get(k),y=get(k+1);if(x<lo||y>hi)continue;out.push((x+y)/2,y);}return out;};
  let us=knots(s.NbUKnots(),k=>s.UKnot(k),u0,u1),vs=knots(s.NbVKnots(),k=>s.VKnot(k),v0,v1);
  // A 513-pole relief exceeds the old sampling cap and used to fall back to
  // a handful of coarse triangles permanently. Keep a bounded grid spanning
  // the complete exact surface instead; this changes display only.
  if(us.length*vs.length>300000){
   const scale=Math.sqrt(300000/(us.length*vs.length));
   const reduce=(axis,n)=>Array.from({length:n},(_,i)=>axis[Math.round(i*(axis.length-1)/(n-1))]);
   us=reduce(us,Math.max(2,Math.floor(us.length*scale)));vs=reduce(vs,Math.max(2,Math.floor(vs.length*scale)));
  }
  const vertices=new Float64Array(us.length*vs.length*3),normals=new Float64Array(vertices.length),triangles=[];
  for(let j=0;j<vs.length;j++)for(let i=0;i<us.length;i++)vertices.set(point(us[i],vs[j]),3*(j*us.length+i));
  const triangle=(a,b,c)=>{if(face.orientation==='backward')[b,c]=[c,b];triangles.push(a,b,c);const p=a*3,q=b*3,r=c*3,x=vertices[q]-vertices[p],y=vertices[q+1]-vertices[p+1],z=vertices[q+2]-vertices[p+2],X=vertices[r]-vertices[p],Y=vertices[r+1]-vertices[p+1],Z=vertices[r+2]-vertices[p+2],n=[y*Z-z*Y,z*X-x*Z,x*Y-y*X];for(const k of [p,q,r])for(let d=0;d<3;d++)normals[k+d]+=n[d];};
  for(let j=0;j<vs.length-1;j++){
   const v=(vs[j]+vs[j+1])/2,crossings=rectangle?[]:segments.flatMap(([p,q])=>(p[1]>v)!==(q[1]>v)?[p[0]+(v-p[1])*(q[0]-p[0])/(q[1]-p[1])]:[]).sort((a,b)=>a-b);let cross=0;
   for(let i=0;i<us.length-1;i++){
    if(!rectangle){const u=(us[i]+us[i+1])/2;while(cross<crossings.length&&crossings[cross]<u)cross++;if(cross%2===0)continue;}
    const k=j*us.length+i;triangle(k,k+1,k+us.length+1);triangle(k,k+us.length+1,k+us.length);
   }
  }
  for(let k=0;k<normals.length;k+=3){const length=Math.hypot(normals[k],normals[k+1],normals[k+2])||1;for(let d=0;d<3;d++)normals[k+d]/=length;}
  return {vertices,normals,triangles};
 }finally{edges.forEach(dispose);dispose(s);dispose(a);}
}


function meshFaceSafely(face,settings,oc){
  // Use the exact trim wires for medium-density splines. Very large control
  // nets retain the existing bounded grid to protect the WASM heap.
  const poles=oc?splinePoles(face,oc):0;
  if(poles>=DISPLAY_BUDGET.adaptivePoles&&poles<=DISPLAY_BUDGET.heavyShapePoles){
    let wires=[],edges=[];
    try{
      wires=face.wires;
      edges=face.edges;
      if(wires.length>1||edges.length!==4||edges.some(edge=>edge.geomType!=='LINE')){
        const mesh=face.mesh({tolerance:Math.min(settings.tolerance,0.015),
          angularTolerance:Math.min(settings.angularTolerance??0.15,0.15)});
        if(mesh?.triangles?.length)return mesh;
      }
    }catch(error){
      if(isWasmMemoryError(error))throw displayRefinementError(error);
    }finally{
      [...wires,...edges].forEach(dispose);
    }
  }
  try{
    const dense=meshDenseRectangle(face,oc);
    if(dense?.triangles?.length)return dense;
  }catch(error){if(isWasmMemoryError(error))throw displayRefinementError(error);}
  try{
    const mesh=face.mesh(settings);
    if(mesh?.triangles?.length)return mesh;
  }catch(error){if(isWasmMemoryError(error))throw displayRefinementError(error);}
  try{
    const fallback=meshDenseRectangle(face,oc,{fallback:true});
    if(fallback?.triangles?.length)return fallback;
  }catch(error){if(isWasmMemoryError(error))throw displayRefinementError(error);}
  return emptyFaceMesh();
}

// Two curved sides can discretize to the same chord and leave a narrow face
// with zero triangles. Retry only missing faces with a smaller chord/angle.
export function recoverMissingFaces(mesh,faces,settings){
  const covered=new Set(mesh.faceGroups.filter(group=>group.count>0).map(group=>group.faceId));
  const patches=[];
  for(const face of faces){
    const faceId=face.hashCode;
    if(covered.has(faceId))continue;
    try{
      const area=measureArea(face);
      if(!(area>0))continue;
      const tolerance=Math.min(settings.tolerance/4,Math.max(1e-5,Math.sqrt(area)/300));
      const patch=face.mesh({tolerance,angularTolerance:Math.min(.12,settings.angularTolerance)});
      if(patch.triangles.length)patches.push({faceId,patch});
    }catch(error){if(isWasmMemoryError(error))throw displayRefinementError(error);}
  }
  if(!patches.length)return mesh;
  const recovered=new Set(patches.map(({faceId})=>faceId));
  const faceGroups=mesh.faceGroups.filter(group=>!recovered.has(group.faceId));
  let start=mesh.triangles.length;
  for(const {faceId,patch} of patches){
    faceGroups.push({faceId,start,count:patch.triangles.length,recovered:true});
    start+=patch.triangles.length;
  }
  const parts=[mesh,...patches.map(({patch})=>patch)];
  return {vertices:concat(parts,'vertices',Float64Array),normals:concat(parts,'normals',Float64Array),
    triangles:concat(parts,'triangles',Uint32Array,'vertices'),faceGroups};
}

export function meshFacesProgressively(faces,settings,onBatch,oc){
  const parts=[],faceGroups=[];let batchStart=0,batchTriangles=0,indexCount=0;
  faces.forEach((face,i)=>{
    const m=meshFaceSafely(face,settings,oc),count=m.triangles.length;
    parts.push(m);faceGroups.push({start:indexCount,count,faceId:face.hashCode});indexCount+=count;batchTriangles+=count/3;
    if(onBatch&&(batchTriangles>=DISPLAY_BUDGET.streamTriangleBatch||i===faces.length-1)){
      const batch=parts.slice(batchStart);batchStart=parts.length;batchTriangles=0;
      onBatch({completed:i+1,total:faces.length,triangles:indexCount/3,positions:concat(batch,'vertices',Float32Array),normals:concat(batch,'normals',Float32Array),indices:concat(batch,'triangles',Uint32Array,'vertices')});
    }
  });
  return {vertices:concat(parts,'vertices',Float32Array),normals:concat(parts,'normals',Float32Array),triangles:concat(parts,'triangles',Uint32Array,'vertices'),faceGroups};
}
