import {scope,tuple,cross,dot,unit,scale,fail} from '../freeform/exact-input.js';
import {isWasmMemoryError} from '../io/display-budget.js';

// Sample inside each trimmed face. Neither UV coverage nor an outward normal
// establishes visibility along the release path.
export function sampleCurvedDraft(faces,oc,direction,threshold,resolution){
  if(!Number.isInteger(resolution)||resolution<3||resolution>15)
    fail('PARAM_RANGE_INVALID','曲面每轴采样点数应为 3 至 15 的整数。');
  const curved=faces.flatMap((face,id)=>face.geomType==='PLANE'?[]:[id]);
  const requestedSamples=curved.length*resolution**2;
  if(requestedSamples>16384)fail('SIZE_LIMIT','曲面采样超过 16384 点，请降低采样数或分件检查。');
  const {hold,close}=scope();
  const points=[],summaries=new Map(),counts={positive:0,negative:0,critical:0};
  let outsideTrim=0,missingSamples=0;
  try{
    const ctx=hold(new oc.IntTools_Context()),uv=hold(new oc.gp_Pnt2d());
    const p=hold(new oc.gp_Pnt()),du=hold(new oc.gp_Vec()),dv=hold(new oc.gp_Vec());
    for(const faceId of curved){
      const face=faces[faceId],mesh=hold(new oc.BRepAdaptor_Surface(face.wrapped,true));
      const sign=face.wrapped.Orientation()===oc.TopAbs_Orientation.TopAbs_REVERSED?-1:1;
      const startU=mesh.FirstUParameter(),startV=mesh.FirstVParameter();
      const stepU=(mesh.LastUParameter()-startU)/(resolution+1),stepV=(mesh.LastVParameter()-startV)/(resolution+1);
      const summary={faceId,geomType:face.geomType,validSamples:0,outsideTrim:0,missingSamples:0,
        minAngleDeg:null,maxAngleDeg:null,counts:{positive:0,negative:0,critical:0}};
      for(let i=1;i<=resolution;i++)for(let j=1;j<=resolution;j++){
        const u=startU+i*stepU,v=startV+j*stepV;
        try{
          uv.SetCoord(u,v);
          const state=ctx.StatePointFace(face.wrapped,uv);
          if(state===oc.TopAbs_State.TopAbs_OUT){summary.outsideTrim++;continue;}
          if(state!==oc.TopAbs_State.TopAbs_IN&&state!==oc.TopAbs_State.TopAbs_ON){summary.missingSamples++;continue;}
          mesh.D1(u,v,p,du,dv);
          const normal=unit(cross(tuple(du),tuple(dv))),pointMm=tuple(p);
          if(!normal?.every(Number.isFinite)||!pointMm.every(Number.isFinite)){summary.missingSamples++;continue;}
          const signed=dot(direction,scale(normal,sign));
          const signedAngleDeg=Math.asin(Math.max(-1,Math.min(1,signed)))*180/Math.PI;
          const classification=Math.abs(signedAngleDeg)<threshold?'critical':signedAngleDeg<0?'negative':'positive';
          points.push({faceId,pointMm,signedAngleDeg,classification});
          counts[classification]++;summary.counts[classification]++;
          summary.minAngleDeg=Math.min(summary.minAngleDeg??Infinity,signedAngleDeg);
          summary.maxAngleDeg=Math.max(summary.maxAngleDeg??-Infinity,signedAngleDeg);
          summary.validSamples++;
        }catch(error){
          if(isWasmMemoryError(error)||error instanceof WebAssembly.RuntimeError||error instanceof RangeError||error instanceof TypeError)throw error;
          summary.missingSamples++;
        }
      }
      outsideTrim+=summary.outsideTrim;
      missingSamples+=summary.missingSamples;
      summary.status=!summary.validSamples?'unverified':summary.missingSamples?'partial':'sampled';
      summaries.set(faceId,summary);
    }
    return {summaries,report:{resolution,requestedSamples,validSamples:points.length,outsideTrim,missingSamples,
      unverifiedFaceIds:[...summaries.values()].filter(s=>!s.validSamples).map(s=>s.faceId),counts,points}};
  }finally{close();}
}
