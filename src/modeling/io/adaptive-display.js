import * as cad from 'replicad';
import {EXACT_DISPLAY,minimumRefinementTolerance,refinementAngularTolerance} from '../../viewport/exact-display-policy.js';
const dispose=v=>{try{v?.delete?.();}catch{}};
export function isPlanarPolygon(face){
  if(face.geomType!=='PLANE')return false;
  const edges=face.edges;try{return edges.every(edge=>edge.geomType==='LINE');}finally{edges.forEach(dispose);}
}
// Distance alone leaves small circular seams visibly polygonal. Compare
// each half-chord to the other and spend the bounded budget on the
// largest remaining normalized error, independent of edge orientation.
export function displayEdges(edges,tolerance,oc,angularTolerance=.15,report={}){
  const maxSegments=128;
  Object.assign(report,{toleranceMm:tolerance,angularToleranceRad:angularTolerance,maxSegments,
    segmentCount:0,limitedCount:0,limitedEdgeIds:[],maxMidpointErrorMm:0,maxHalfTurnRad:0});
  const cosine=Math.cos(angularTolerance/2);
  return edges.map((edge,edgeId)=>{
    if(oc.BRep_Tool.Degenerated(edge.wrapped))return {edgeId,positions:[]};
    const curve=new oc.BRepAdaptor_Curve(edge.wrapped);
    let point;
    try{
      const first=curve.FirstParameter(),last=curve.LastParameter();
      point=new oc.gp_Pnt();
      const at=t=>{
        curve.D0(t===1?last:first+(last-first)*t,point);
        return [point.X(),point.Y(),point.Z()];
      };
      if(curve.GetType()===oc.GeomAbs_CurveType.GeomAbs_Line){
        report.segmentCount++;
        return {edgeId,positions:[...at(0),...at(1)]};
      }
      const interval=(a,b,p,q,depth)=>{
        const mid=(a+b)/2,m=at(mid);
        const x=m[0]-p[0],y=m[1]-p[1],z=m[2]-p[2];
        const u=q[0]-m[0],v=q[1]-m[1],w=q[2]-m[2];
        const error=Math.hypot(x-u,y-v,z-w)/2;
        const length=Math.hypot(x,y,z)*Math.hypot(u,v,w);
        const dot=length>1e-24?Math.min(1,Math.max(-1,(x*u+y*v+z*w)/length)):1;
        const score=Math.max((error/tolerance)**2,(1-dot)/(1-cosine));
        return {a,b,p,q,depth,mid,m,error,dot,score};
      };
      const spans=[];
      let start=at(0);
      for(let i=1;i<=8;i++){
        const end=at(i/8);
        spans.push(interval((i-1)/8,i/8,start,end,0));
        start=end;
      }
      while(spans.length<maxSegments){
        let worst=-1;
        for(let i=0;i<spans.length;i++){
          if(spans[i].depth<7&&spans[i].score>(worst<0?1:spans[worst].score))worst=i;
        }
        if(worst<0)break;
        const {a,b,p,q,mid,m,depth}=spans[worst];
        spans.splice(worst,1,interval(a,mid,p,m,depth+1),interval(mid,b,m,q,depth+1));
      }
      const positions=[];
      let limited=false;
      for(const span of spans){
        positions.push(...span.p,...span.q);
        report.maxMidpointErrorMm=Math.max(report.maxMidpointErrorMm,span.error);
        report.maxHalfTurnRad=Math.max(report.maxHalfTurnRad,Math.acos(span.dot));
        if(span.score>1)limited=true;
      }
      if(limited){
        report.limitedCount++;
        if(report.limitedEdgeIds.length<32)report.limitedEdgeIds.push(edgeId);
      }
      report.segmentCount+=spans.length;
      return {edgeId,positions};
    }finally{dispose(point);dispose(curve);}
  });
}
// Sample the exact edge curve directly at the same linear and angular
// deflections as the normal wire extractor. This avoids remeshing faces
// solely to build edge lines. Edge IDs still refer to the original BRep.
export function preciseDisplayEdges(edges,{tolerance,angularTolerance},oc){
  return edges.map((edge,edgeId)=>{
    if(oc.BRep_Tool.Degenerated(edge.wrapped))return {edgeId,positions:[]};
    const curve=new oc.BRepAdaptor_Curve(edge.wrapped);
    let sampler;
    try{
      if(!curve.Is3DCurve())throw new Error('No exact 3D edge curve');
      sampler=new oc.GCPnts_TangentialDeflection();
      sampler.Initialize(curve,angularTolerance,tolerance,2,1e-9,1e-7);
      const count=sampler.NbPoints();
      if(count<2||count>100000)throw new Error('Invalid edge display sample count');
      const positions=[];
      let previous;
      for(let i=1;i<=count;i++){
        const point=sampler.Value(i);
        try{
          const xyz=[point.X(),point.Y(),point.Z()];
          if(!xyz.every(Number.isFinite))throw new Error('Invalid edge display point');
          if(previous)positions.push(...previous,...xyz);
          previous=xyz;
        }finally{dispose(point);}
      }
      return {edgeId,positions};
    }finally{dispose(sampler);dispose(curve);}
  });
}
export function displayMetadata(shape,faces,edges,oc){
  // AddOptimal(false) solves extrema on every spline and can dominate import.
  // Cached triangulation + deflection gives a conservative display box instead.
  const box=new cad.BoundingBox(),solids=shape.solids,shells=Array.from(cad.iterTopo(shape.wrapped,'shell'));
  oc.BRepBndLib.Add(shape.wrapped,box.wrapped,true);
  try{const [min,max]=box.bounds;return {faceCount:faces.length,edgeCount:edges.length,bounds:{min,max},
    solidCount:solids.length,shellCount:shells.length,volume:null,area:null,snapPoints:[],
    metricsDeferred:true,boundsSource:'conservative-display-box',measurementStatus:'on-demand-exact-brep'};
  }finally{[box,...solids,...shells].forEach(dispose);}
}
export function refineExactDisplay(engine,{bodyId,renderVersion,faceIds,tolerance}){
  const cached=engine.renderCache.get(bodyId)?.body,shape=engine.shapes.get(bodyId);
  if(!shape||!cached?.adaptiveDisplay||cached.renderVersion!==renderVersion)
    throw Object.assign(new Error('Display source changed'),{code:'STALE_DISPLAY'});
  const quality=cached.adaptiveDisplay.requestedQuality;
  if(!Array.isArray(faceIds)||faceIds.length>EXACT_DISPLAY.maxFacesPerRequest||!faceIds.length||
    !Number.isFinite(tolerance)||tolerance<minimumRefinementTolerance(quality)||tolerance>EXACT_DISPLAY.initialTolerance)
    throw new Error('Invalid display refinement request');
  const faces=shape.faces;
  try{return {bodyId,renderVersion,tolerance,patches:faceIds.map(faceId=>{
    if(!Number.isInteger(faceId)||!faces[faceId])throw new Error('Invalid display face');
    // Heavy spline faces stay at their budgeted import tolerance; finer BRepMesh
    // passes on them are what exhausted the wasm heap.
    if(cached.adaptiveDisplay.heavyFaceIds?.includes(faceId))return {faceId,limited:true};
    try{
      const mesh=faces[faceId].mesh({tolerance,angularTolerance:refinementAngularTolerance(quality,tolerance)});
      if(mesh.triangles.length/3>250000)return {faceId,limited:true};
      return {faceId,positions:new Float32Array(mesh.vertices),normals:new Float32Array(mesh.normals),indices:new Uint32Array(mesh.triangles)};
    }finally{engine.oc.BRepTools.Clean(faces[faceId].wrapped,false);}
  })};}finally{faces.forEach(dispose);}
}
