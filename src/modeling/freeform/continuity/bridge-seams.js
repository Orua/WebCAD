import {cross,curveReader,distance,dot,norm,scale} from '../exact-input.js';
import {measureKernelEdgeFaceNormal} from '../../rounding/kernel-normal.js';
import {crossSeamReader,seamContinuity} from './cross-seam.js';

function findEdge(output,reader,toleranceMm){
  const a=reader.at(0),b=reader.at(1);
  const candidates=output.flatMap(({edge,edgeId,curve})=>{
    const p=curve.at(0),q=curve.at(1);
    const direct=Math.max(distance(p,a),distance(q,b));
    const reverse=Math.max(distance(p,b),distance(q,a));
    if(Math.min(direct,reverse)>toleranceMm||Math.abs(direct-reverse)<1e-9)return [];
    return [{edge,edgeId,curve,reversed:reverse<direct}];
  });
  if(candidates.length!==1)throw new Error(candidates.length?'ambiguous-trim-edge':'missing-trim-edge');
  return candidates[0];
}

// Endpoint comparisons must include the real vertices. In the interior,
// use a unique extremum on the bounded output edge if parameters differ.
function outputFraction(t,position,matched,ctx) {
  const expected=matched.reversed?1-t:t;
  if(!t||t===1||distance(position,matched.curve.at(expected))<=1e-7)return expected;
  const {cad,oc}=ctx;
  const query=new oc.BRepExtrema_DistShapeShape(),vertex=cad.makeVertex(position);
  try {
    query.LoadS1(vertex.wrapped);query.LoadS2(matched.edge.wrapped);query.Perform();
    if(!query.IsDone()||query.NbSolution()!==1)throw new Error('ambiguous-trim-station');
    const {first,last}=matched.curve;
    const value=(query.ParOnEdgeS2(1).t-first)/(last-first);
    if(!(value>0&&value<1))throw new Error('invalid-trim-station');
    return value;
  }finally{query.delete();vertex.delete();}
}

function sampleSide(side,patch,output,count,limits,ctx,index){
  const {oc,hold}=ctx;
  const {edge,face,reader,continuity,source}=side;
  const row={classification:index?'sideB':'sideA',source,continuity,faceIds:[0],edgeId:null,samples:[]};
  try{
    const matched=findEdge(output,reader,limits.gapMm);
    row.edgeId=matched.edgeId;
    const curvature=crossSeamReader(reader,[face,patch],oc,hold);
    for(let i=0;i<count;i++){
      const t=i/(count-1);
      try{
        const pointMm=reader.at(t),outputT=outputFraction(t,pointMm,matched,ctx);
        const a=measureKernelEdgeFaceNormal(edge,face,t,oc);
        const b=measureKernelEdgeFaceNormal(matched.edge,patch,outputT,oc);
        // These faces have not been sewn. Compare tangent planes with a
        // common normal sign, retaining the original orientation evidence.
        const cosine=dot(a.normal,b.normal),sin=norm(cross(a.normal,b.normal));
        const angleDeg=Math.atan2(sin,Math.abs(cosine))*180/Math.PI;
        const positionGapMm=Math.max(a.gapMm,b.gapMm,distance(a.point,b.point),distance(a.edgePoint,b.edgePoint));
        row.samples.push({t,outputT,pointMm,positionGapMm,angleDeg,opposedNormals:cosine<0,
          ...curvature(t,a,cosine<0?{...b,normal:scale(b.normal,-1)}:b)});
      }catch(error){
        if(error instanceof WebAssembly.RuntimeError)throw error;
        row.samples.push({t,reason:error?.message||'trim-measurement-unavailable'});
      }
    }
  }catch(error){
    if(error instanceof WebAssembly.RuntimeError)throw error;
    row.reason=error?.message||'trim-edge-unavailable';
  }
  return row;
}

export function bridgeSeamQuality(face,sides,count,limits,ctx) {
  const {oc,hold}=ctx;
  const output=face.edges.map(hold).map((edge,edgeId)=>({edge,edgeId,curve:curveReader(edge,oc,hold)}));
  const rows=sides.map((side,index)=>sampleSide(side,face,output,count,limits,ctx,index));
  if(rows[0].edgeId!==null&&rows[0].edgeId===rows[1].edgeId){
    for(const row of rows){row.samples=[];row.reason='duplicate-trim-edge';}
  }
  const edges=rows.map(row=>{
    const {edgeId,source,continuity,samples}=row;
    const stats=seamContinuity([row],count);
    const reached=stats.normalSamples===count&&stats.maxGapMm<=limits.gapMm&&
      (continuity==='G0'||stats.maxAngleDeg<=limits.angleDeg)&&
      (continuity!=='G2'||stats.coverage===1&&stats.maxCurvatureDeltaPerMm<=limits.curvatureDeltaPerMm);
    return {edgeId,source,continuity,reached,...stats,endpoints:samples.length?[samples[0],samples.at(-1)]:[]};
  });
  return {...seamContinuity(rows,count),method:'final-trim-pcurves',limits,edges,
    reached:edges.every(edge=>edge.reached)};
}
