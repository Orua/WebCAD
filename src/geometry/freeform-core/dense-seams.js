import {inspectSeams} from '../../modeling/freeform/exact-surface-diagnostics.js';
import {scope, distance, tuple} from '../../modeling/freeform/exact-input.js';
import {gapScreenMm, angularScreenDeg} from '../../modeling/freeform/continuity/cross-seam.js';

// At a singular chart a point can still have two well-defined positions.
// D0 is sufficient for an intentional crease or a G0-only inspection.
function positionOnly(shape, row, sample, cad) {
  if (!sample.pointMm || !row.faceIds.length) return null;
  const {hold, close} = scope(), oc = cad.getOC();
  try {
    const edge = shape.edges.map(hold)[row.edgeId], faces = shape.faces.map(hold);
    const uv = hold(new oc.gp_Pnt2d()), p = hold(new oc.gp_Pnt());
    const point = (e, face) => {
      const c = hold(new oc.BRepAdaptor_Curve2d(e.wrapped, face.wrapped));
      c.D0(c.FirstParameter() + sample.t * (c.LastParameter()-c.FirstParameter()), uv);
      hold(new oc.BRepAdaptor_Surface(face.wrapped,false)).D0(uv.X(),uv.Y(),p);
      return tuple(p);
    };
    const a = point(edge, faces[row.faceIds[0]]);
    const b = point(row.faceIds.length===1 ? hold(cad.cast(edge.wrapped.Reversed())) : edge, faces[row.faceIds.at(-1)]);
    return Math.max(distance(a,b), distance(a,sample.pointMm), distance(b,sample.pointMm));
  } catch (error) {
    if (error instanceof WebAssembly.RuntimeError || error instanceof RangeError) throw error;
    return null;
  } finally { close(); }
}

function accumulator() {
  let requestedSamples=0, normalSamples=0, validSamples=0;
  let worstGap=null, worstAngle=null, worstCurvature=null;
  const reasons=new Map();
  function add(row, count, level) {
    requestedSamples+=count;
    const miss=(reason,n=1)=>reasons.set(reason,(reasons.get(reason)??0)+n);
    const {edgeId,faceIds,classification,samples}=row;
    if(samples.length<count)miss(row.reason??classification,count-samples.length);
    for(const sample of samples) {
      const {pointMm,t,positionGapMm}=sample;
      const angleDeg=level==='G0'?null:sample.angleDeg;
      const curvatureDeltaPerMm=level==='G2'?sample.curvatureDeltaPerMm:null;
      if(!Number.isFinite(positionGapMm)||!Number.isFinite(t)||!pointMm?.every(Number.isFinite)){
        miss(sample.reason??'position-unavailable');
        continue;
      }
      const at={edgeId,faceIds,classification,t,pointMm,positionGapMm,
        angleDeg:Number.isFinite(angleDeg)?angleDeg:null,
        curvatureDeltaPerMm:Number.isFinite(curvatureDeltaPerMm)?curvatureDeltaPerMm:null};
      if(!worstGap||positionGapMm>worstGap.positionGapMm)worstGap=at;
      if(level!=='G0'){
        if(!Number.isFinite(angleDeg)){miss(sample.reason??'D1-unavailable');continue;}
        normalSamples++;
        if(!worstAngle||angleDeg>worstAngle.angleDeg)worstAngle=at;
      }
      if(level==='G2'){
        if(!Number.isFinite(curvatureDeltaPerMm)){miss(sample.curvatureReason??'D2-unavailable');continue;}
        if(!worstCurvature||curvatureDeltaPerMm>worstCurvature.curvatureDeltaPerMm)worstCurvature=at;
      }
      validSamples++;
    }
  }
  function report() {
    const worst=worstGap?.positionGapMm>gapScreenMm?worstGap:
      worstAngle?.angleDeg>angularScreenDeg?worstAngle:worstCurvature??worstAngle??worstGap;
    return {basis:'sampled',requestedSamples,normalSamples,validSamples,missingSamples:requestedSamples-validSamples,
      coverage:requestedSamples?validSamples/requestedSamples:0,
      measurementComplete:requestedSamples>0&&validSamples===requestedSamples,
      reasons:[...reasons].map(([reason,count])=>({reason,count})),
      maxGapMm:worstGap?.positionGapMm??null,maxAngleDeg:worstAngle?.angleDeg??null,
      maxCurvatureDeltaPerMm:worstCurvature?.curvatureDeltaPerMm??null,worstGap,worstAngle,worstCurvature,worst};
  }
  return {add,report};
}

// Use the same endpoint-inclusive arc-length stations and signed transverse
// curvature as the public seam inspector. Bound native handles per batch.
export function measureDenseSeams(shape,cad,{edgeIds,intentionalEdgeIds=[],samples=51,continuity='G2'}={}) {
  const topology=shape.edges;
  const ids=edgeIds===undefined?topology.map((_,i)=>i):edgeIds;
  topology.forEach(e=>e.delete());
  if(!['G0','G1','G2'].includes(continuity)||!Number.isInteger(samples)||samples<8||samples>121)
    throw new RangeError('接缝检查需要 G0、G1 或 G2 和每边 8–121 个采样点。');
  if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||
    ids.some(id=>!Number.isInteger(id)||id<0||id>=topology.length)||
    !Array.isArray(intentionalEdgeIds)||new Set(intentionalEdgeIds).size!==intentionalEdgeIds.length||
    intentionalEdgeIds.some(id=>!ids.includes(id)))throw new RangeError('请指定有效且不重复的当前边号，设计棱须包含在选边中。');
  const all=accumulator(), smooth=accumulator(), creases=accumulator(), edges=[];
  const design=new Set(intentionalEdgeIds);
  for(let i=0;i<ids.length;i+=12) {
    const {hold,close}=scope();
    try {
      const batch=ids.slice(i,i+12);
      const report=inspectSeams(shape,{edgeIds:batch,samples,intentionalEdgeIds:batch.filter(id=>design.has(id))},cad,cad.getOC(),hold);
      for(const row of report.edges) {
        const {edgeId,faceIds,classification}=row;
        const crease=design.has(edgeId), level=crease?'G0':continuity;
        if(level==='G0')for(const sample of row.samples){
          if(sample.positionGapMm===undefined)sample.positionGapMm=positionOnly(shape,row,sample,cad);
        }
        const edge=accumulator();
        for(const group of [all,crease?creases:smooth,edge])group.add(row,samples,level);
        edges.push({edgeId,faceIds,classification,continuity:level,...edge.report()});
      }
    } finally { close(); }
  }
  return {samplesPerEdge:samples,continuity,all:all.report(),smooth:smooth.report(),creases:creases.report(),edges};
}
