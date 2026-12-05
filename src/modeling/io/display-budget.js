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
  heavyDiagonalFraction:1/128,maxTolerance:5,coarsenFactor:4,streamTriangleBatch:60000,adaptivePoles:4096,
  // Trim-boundary display: refine only cells that cross a trim loop so stair-step
  // jaggies stay under the petal acceptance chord without global remesh.
  trimBoundaryChordMm:0.015,trimBoundaryMaxDepth:5,trimEdgeSamplesMin:64,trimEdgeSamplesPerSpan:4});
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

function segmentCrossesCell(p,q,u0,u1,v0,v1){
  // Liang–Barsky style reject; treat endpoints inside as crossing for mask purposes.
  const inside=(u,v)=>u>=u0&&u<=u1&&v>=v0&&v<=v1;
  if(inside(p[0],p[1])||inside(q[0],q[1]))return true;
  const dx=q[0]-p[0],dy=q[1]-p[1];
  let t0=0,t1=1;
  const clip=(pVal,qVal,d)=>{
    if(Math.abs(d)<1e-18)return pVal>=0;
    const r=pVal/d;
    if(d<0){if(r>t1)return false;if(r>t0)t0=r;}
    else{if(r<t0)return false;if(r<t1)t1=r;}
    return true;
  };
  return clip(u0-p[0],p[0]-u1,dx)&&clip(v0-p[1],p[1]-v1,dy)&&t0<t1;
}

function pointInTrim(u,v,segments){
  let crossings=0;
  for(const [p,q] of segments){
    if((p[1]>v)!==(q[1]>v)){
      const x=p[0]+(v-p[1])*(q[0]-p[0])/(q[1]-p[1]||1e-18);
      if(x>=u)continue;
      crossings++;
    }
  }
  return crossings%2===1;
}

function cellWorldChord(point,u0,u1,v0,v1){
  const a=point(u0,v0),b=point(u1,v0),c=point(u0,v1),d=point(u1,v1);
  return Math.max(
    Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2]),
    Math.hypot(c[0]-a[0],c[1]-a[1],c[2]-a[2]),
    Math.hypot(d[0]-b[0],d[1]-b[1],d[2]-b[2]),
    Math.hypot(d[0]-c[0],d[1]-c[1],d[2]-c[2]),
  );
}

// Dense spline display: sample the exact surface across its knot domain. For
// trimmed faces, scan-convert their real parameter-space edge curves (including
// holes) instead of reverting to the old nearly flat coarse mesh.
// Cells that cross a trim boundary are refined locally so display edges follow
// the shared discretized loops; exact BRep is unchanged.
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
    const first=curve.FirstParameter(),last=curve.LastParameter();
    const samples=Math.max(DISPLAY_BUDGET.trimEdgeSamplesMin, Math.ceil(Math.max(nu,nv)*DISPLAY_BUDGET.trimEdgeSamplesPerSpan/16));
    let previous;
    for(let i=0;i<=samples;i++){const p=curve.Value(first+(last-first)*i/samples),q=[p.X(),p.Y()];dispose(p);if(previous)segments.push([previous,q]);previous=q;}
   }finally{dispose(curve);}}}catch{return null;}
   if(!segments.length)return null;
  }
  const knots=(count,get,lo,hi)=>{const out=[lo];for(let k=1;k<count;k++){const x=get(k),y=get(k+1);if(x<lo||y>hi)continue;out.push((x+y)/2,y);}return out;};
  let us=knots(s.NbUKnots(),k=>s.UKnot(k),u0,u1),vs=knots(s.NbVKnots(),k=>s.VKnot(k),v0,v1);
  if(us.length*vs.length>300000){
   const scale=Math.sqrt(300000/(us.length*vs.length));
   const reduce=(axis,n)=>Array.from({length:n},(_,i)=>axis[Math.round(i*(axis.length-1)/(n-1))]);
   us=reduce(us,Math.max(2,Math.floor(us.length*scale)));vs=reduce(vs,Math.max(2,Math.floor(vs.length*scale)));
  }
  let capacity=us.length*vs.length+4096;
  let vertices=new Float64Array(capacity*3),normals=new Float64Array(capacity*3),vertexCount=0;
  const ensure=(need)=>{
    if(vertexCount+need<=capacity)return;
    capacity=Math.max(capacity*2,vertexCount+need);
    const nv=new Float64Array(capacity*3),nn=new Float64Array(capacity*3);
    nv.set(vertices.subarray(0,vertexCount*3));nn.set(normals.subarray(0,vertexCount*3));
    vertices=nv;normals=nn;
  };
  const addVertex=(xyz)=>{ensure(1);const k=vertexCount++;vertices.set(xyz,k*3);return k;};
  const vertCache=new Map();
  const vertAt=(u,v)=>{
    const key=`${Math.round(u*1e9)},${Math.round(v*1e9)}`;
    let id=vertCache.get(key);
    if(id==null){id=addVertex(point(u,v));vertCache.set(key,id);} 
    return id;
  };
  const gridIndex=new Int32Array(us.length*vs.length);
  for(let j=0;j<vs.length;j++)for(let i=0;i<us.length;i++){
    const id=vertAt(us[i],vs[j]);
    gridIndex[j*us.length+i]=id;
  }
  const triangles=[];
  const triangle=(ia,ib,ic)=>{
    let a=ia,b=ib,c=ic;
    if(face.orientation==='backward')[b,c]=[c,b];
    triangles.push(a,b,c);
    const p=a*3,q=b*3,r=c*3,x=vertices[q]-vertices[p],y=vertices[q+1]-vertices[p+1],z=vertices[q+2]-vertices[p+2],X=vertices[r]-vertices[p],Y=vertices[r+1]-vertices[p+1],Z=vertices[r+2]-vertices[p+2],n=[y*Z-z*Y,z*X-x*Z,x*Y-y*X];
    for(const k of [p,q,r])for(let d=0;d<3;d++)normals[k+d]+=n[d];
  };
  const emitQuad=(i00,i10,i01,i11)=>{triangle(i00,i10,i11);triangle(i00,i11,i01);};

  // Mark coarse cells that the discretized trim polylines cross (shared edge samples).
  const boundaryCells=new Uint8Array(Math.max(0,(us.length-1)*(vs.length-1)));
  const locateU=(u)=>{let lo=0,hi=us.length-2;while(lo<hi){const mid=(lo+hi+1)>>1;if(us[mid]<=u)lo=mid;else hi=mid-1;}return Math.max(0,Math.min(us.length-2,lo));};
  const locateV=(v)=>{let lo=0,hi=vs.length-2;while(lo<hi){const mid=(lo+hi+1)>>1;if(vs[mid]<=v)lo=mid;else hi=mid-1;}return Math.max(0,Math.min(vs.length-2,lo));};
  const markCell=(i,j)=>{if(i>=0&&j>=0&&i<us.length-1&&j<vs.length-1)boundaryCells[j*(us.length-1)+i]=1;};
  for(const [p,q] of segments){
    const steps=Math.max(1,Math.ceil(Math.hypot(q[0]-p[0],q[1]-p[1])*Math.max(us.length,vs.length)*2));
    for(let s=0;s<=steps;s++){
      const t=s/steps,u=p[0]+(q[0]-p[0])*t,v=p[1]+(q[1]-p[1])*t;
      markCell(locateU(u),locateV(v));
    }
  }

  const pointInTrim=(u,v)=>{
    let crossings=0;
    for(const [p,q] of segments){
      if((p[1]>v)!==(q[1]>v)){
        const x=p[0]+(v-p[1])*(q[0]-p[0])/(q[1]-p[1]||1e-18);
        if(x<u)crossings++;
      }
    }
    return crossings%2===1;
  };
  const cellChord=(ua,ub,va,vb)=>{
    const A=point(ua,va),B=point(ub,va),C=point(ua,vb),D=point(ub,vb);
    return Math.max(Math.hypot(B[0]-A[0],B[1]-A[1],B[2]-A[2]),Math.hypot(C[0]-A[0],C[1]-A[1],C[2]-A[2]),Math.hypot(D[0]-B[0],D[1]-B[1],D[2]-B[2]),Math.hypot(D[0]-C[0],D[1]-C[1],D[2]-C[2]));
  };
  const sideHits=(a,b)=>{
    const hits=[];
    const ax=a[0],ay=a[1],bx=b[0],by=b[1];
    for(const [p,q] of segments){
      const den=(ax-bx)*(p[1]-q[1])-(ay-by)*(p[0]-q[0]);
      if(Math.abs(den)<1e-18)continue;
      const t=((ax-p[0])*(p[1]-q[1])-(ay-p[1])*(p[0]-q[0]))/den;
      const u=((ax-p[0])*(ay-by)-(ay-p[1])*(ax-bx))/den;
      if(t<=1e-8||t>=1-1e-8||u<0||u>1)continue;
      hits.push({t,u:ax+t*(bx-ax),v:ay+t*(by-ay)});
    }
    hits.sort((x,y)=>x.t-y.t);
    return hits;
  };
  const emitClippedLeaf=(ua,ub,va,vb)=>{
    // Walk the cell perimeter; keep inside corners and trim intersections so the
    // display polygon follows the shared discretized loops without false holes.
    const ring=[[ua,va],[ub,va],[ub,vb],[ua,vb]];
    const poly=[];
    for(let i=0;i<4;i++){
      const a=ring[i],b=ring[(i+1)%4];
      if(pointInTrim(a[0],a[1]))poly.push(a);
      for(const h of sideHits(a,b))poly.push([h.u,h.v]);
    }
    const key=p=>`${Math.round(p[0]*1e8)},${Math.round(p[1]*1e8)}`;
    const uniq=[]; const seen=new Set();
    for(const p of poly){const k=key(p);if(seen.has(k))continue;seen.add(k);uniq.push(p);}
    if(uniq.length<3)return;
    const ids=uniq.map(([u,v])=>vertAt(u,v));
    // Polygon is already perimeter-ordered; fan triangulate.
    for(let i=1;i<ids.length-1;i++)triangle(ids[0],ids[i],ids[i+1]);
  };
  const emitRefined=(ua,ub,va,vb,depth)=>{
    const corners=[[ua,va],[ub,va],[ua,vb],[ub,vb]];
    const flags=corners.map(([u,v])=>pointInTrim(u,v));
    const allIn=flags.every(Boolean), allOut=!flags.some(Boolean);
    if(allOut)return;
    if(allIn){
      emitQuad(vertAt(ua,va),vertAt(ub,va),vertAt(ua,vb),vertAt(ub,vb));
      return;
    }
    if(depth>=DISPLAY_BUDGET.trimBoundaryMaxDepth||cellChord(ua,ub,va,vb)<=DISPLAY_BUDGET.trimBoundaryChordMm){
      emitClippedLeaf(ua,ub,va,vb);
      return;
    }
    const midU=(ua+ub)/2,midV=(va+vb)/2;
    emitRefined(ua,midU,va,midV,depth+1);
    emitRefined(midU,ub,va,midV,depth+1);
    emitRefined(ua,midU,midV,vb,depth+1);
    emitRefined(midU,ub,midV,vb,depth+1);
  };
  for(let j=0;j<vs.length-1;j++){
   // Fast scanline for interior classification (same as before).
   const vMid=(vs[j]+vs[j+1])/2;
   const crossings=rectangle?[]:segments.flatMap(([p,q])=>(p[1]>vMid)!==(q[1]>vMid)?[p[0]+(vMid-p[1])*(q[0]-p[0])/(q[1]-p[1]||1e-18)]:[]).sort((a,b)=>a-b);
   let cross=0;
   for(let i=0;i<us.length-1;i++){
    if(rectangle){
      const k00=gridIndex[j*us.length+i],k10=gridIndex[j*us.length+i+1],k01=gridIndex[(j+1)*us.length+i],k11=gridIndex[(j+1)*us.length+i+1];
      emitQuad(k00,k10,k01,k11);
      continue;
    }
    const uMid=(us[i]+us[i+1])/2;
    while(cross<crossings.length&&crossings[cross]<uMid)cross++;
    const centerInside=cross%2===1;
    let onBoundary=boundaryCells[j*(us.length-1)+i];
    if(!onBoundary && centerInside){
      const ua=us[i],ub=us[i+1],va=vs[j],vb=vs[j+1];
      if(!pointInTrim(ua,va)||!pointInTrim(ub,va)||!pointInTrim(ua,vb)||!pointInTrim(ub,vb))onBoundary=1;
    }
    if(!onBoundary){
      if(!centerInside)continue;
      const k00=gridIndex[j*us.length+i],k10=gridIndex[j*us.length+i+1],k01=gridIndex[(j+1)*us.length+i],k11=gridIndex[(j+1)*us.length+i+1];
      emitQuad(k00,k10,k01,k11);
      continue;
    }
    emitRefined(us[i],us[i+1],vs[j],vs[j+1],0);
   }
  }
  for(let k=0;k<vertexCount*3;k+=3){const length=Math.hypot(normals[k],normals[k+1],normals[k+2])||1;for(let d=0;d<3;d++)normals[k+d]/=length;}
  return {vertices:vertices.subarray(0,vertexCount*3),normals:normals.subarray(0,vertexCount*3),triangles};
 }finally{edges.forEach(dispose);dispose(s);dispose(a);}
}


function meshFaceSafely(face,settings,oc){
  // Trimmed dense splines: prefer OCCT's trim-aware BRepMesh so display edges
  // follow the same discretized wires as adjacent faces. The knot-grid path is
  // kept for untrimmed rectangular patches and as a memory fallback.
  const trimmed=(()=>{const wires=face.wires;try{return wires.length>1||(wires.length===1&&face.edges.length!==4);}finally{wires.forEach(dispose);}})();
  if(trimmed){
    try{
      const tight={tolerance:Math.min(settings.tolerance,DISPLAY_BUDGET.trimBoundaryChordMm),angularTolerance:Math.min(settings.angularTolerance,0.15)};
      const mesh=face.mesh(tight);
      if(mesh?.triangles?.length)return mesh;
    }catch(error){if(isWasmMemoryError(error)){/* fall through to knot-grid */}}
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
