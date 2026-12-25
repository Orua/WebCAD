import {cross,dot,norm,scale,tuple,unit} from '../exact-input.js';

// Signed second fundamental form in a physical unit direction. Solve in
// normalized chart axes so rescaling U/V or reversing either axis has no
// effect. Use the oriented BRep normal, never an unsigned curvature.
function acrossCurvature(surface,{uv,normal},tangent,point,vectors,oc) {
  // At a spherical pole cos(pi/2) is tiny but non-zero in floating point.
  // A well-defined geometric normal does not make this UV chart invertible.
  if(surface.GetType()===oc.GeomAbs_SurfaceType.GeomAbs_Sphere&&Math.abs(Math.cos(uv[1]))<=1e-12)
    throw new Error('singular-sphere-pole');
  const direction=unit(cross(normal,tangent));
  if(!direction)throw new Error('undefined-transverse-direction');
  surface.D2(...uv,point,...vectors);
  const [du,dv,duu,dvv,duv]=vectors.map(tuple);
  const su=norm(du), sv=norm(dv);
  if(!(su>0&&sv>0))throw new Error('singular-surface-chart');
  const u=scale(du,1/su), v=scale(dv,1/sv);
  const axis=cross(u,v), area2=dot(axis,axis);
  if(!(area2>1e-20))throw new Error('singular-surface-chart');
  const a=dot(cross(direction,v),axis)/(area2*su);
  const b=dot(cross(u,direction),axis)/(area2*sv);
  const k=a*a*dot(normal,duu)+2*a*b*dot(normal,duv)+b*b*dot(normal,dvv);
  if(!Number.isFinite(k))throw new Error('nonfinite-curvature');
  return k;
}

export function crossSeamReader(reader,supports,oc,hold) {
  const point=hold(new oc.gp_Pnt()), along=hold(new oc.gp_Vec());
  const vectors=Array.from({length:5},()=>hold(new oc.gp_Vec()));
  let surfaces;
  return (t,a,b)=>{
    try {
      surfaces??=supports.map(face=>hold(new oc.BRepAdaptor_Surface(face.wrapped,false)));
      reader.curve.D1(reader.first+t*(reader.last-reader.first),point,along);
      const tangent=unit(tuple(along));
      if(!tangent)throw new Error('singular-edge-tangent');
      const curvatureAPerMm=acrossCurvature(surfaces[0],a,tangent,point,vectors,oc);
      const curvatureBPerMm=acrossCurvature(surfaces[1],b,tangent,point,vectors,oc);
      const curvatureDeltaPerMm=Math.abs(curvatureAPerMm-curvatureBPerMm);
      if(!Number.isFinite(curvatureDeltaPerMm))throw new Error('nonfinite-curvature');
      return {curvatureAPerMm,curvatureBPerMm,curvatureDeltaPerMm};
    } catch(error) {
      if(error instanceof WebAssembly.RuntimeError)throw error;
      // Preserve valid G0/G1 measurements even when D2 is unavailable.
      return {curvatureDeltaPerMm:null,curvatureReason:error?.message||'D2-unavailable'};
    }
  };
}

export const gapScreenMm=1e-5, angularScreenDeg=.3;

export function seamContinuity(rows,count) {
  const requestedSamples=rows.length*count;
  const reasons=new Map();
  function missing(reason,n) {reasons.set(reason,(reasons.get(reason)??0)+n);}
  let validSamples=0, normalSamples=0, worstGap=null, worstAngle=null, worstCurvature=null;
  for(const {edgeId,faceIds,classification,samples,reason} of rows) {
    if(!samples.length)missing(reason||classification,count);
    for(const sample of samples) {
      const {t,pointMm,positionGapMm,angleDeg,curvatureDeltaPerMm}=sample;
      if(!Number.isFinite(angleDeg)||!Number.isFinite(positionGapMm)){
        missing(sample.reason||'D1-unavailable',1);
        continue;
      }
      normalSamples++;
      const at={edgeId,faceIds,classification,t,pointMm,positionGapMm,angleDeg,curvatureDeltaPerMm};
      if(!worstGap||positionGapMm>worstGap.positionGapMm)worstGap=at;
      if(!worstAngle||angleDeg>worstAngle.angleDeg)worstAngle=at;
      if(!Number.isFinite(curvatureDeltaPerMm)){
        missing(sample.curvatureReason||'D2-unavailable',1);
        continue;
      }
      validSamples++;
      if(!worstCurvature||curvatureDeltaPerMm>worstCurvature.curvatureDeltaPerMm)worstCurvature=at;
    }
  }
  // Order by prerequisite, not by comparing values with unrelated units.
  const worst=worstGap?.positionGapMm>gapScreenMm?worstGap:
    worstAngle?.angleDeg>angularScreenDeg?worstAngle:worstCurvature??worstAngle;
  return {basis:'sampled',requestedSamples,normalSamples,validSamples,missingSamples:requestedSamples-validSamples,
    coverage:requestedSamples?validSamples/requestedSamples:0,
    reasons:[...reasons].map(([reason,count])=>({reason,count})),
    maxGapMm:worstGap?.positionGapMm??null,maxAngleDeg:worstAngle?.angleDeg??null,
    maxCurvatureDeltaPerMm:worstCurvature?.curvatureDeltaPerMm??null,
    worstGap,worstAngle,worstCurvature,worst};
}
