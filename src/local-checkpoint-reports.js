import {binaryHash} from './contracts/operation-schema.js';
import {checksSpineCoverage,usesSpinePipe} from './spine-pipe-policy.js';
const REPORTS=['detailReport','resizeReport','alignmentReport','ellipsoidReport','loftReport','pathPatternReport','threadReport','projectedGrooveReport','guidedLoftReport','variationReport','booleanReport','blendRadiusReport','radiusSearchReport','sourceFreeJunctionReport','sourceJunctionReport','subdApproximation','chainReport','workbenchReport','freeformReport','surfaceFairingReport','surfaceSculptReport','surfaceFillReport','warnings'];
const TOPOLOGY=new Set(['edgeId','edgeIds','faceId','faceIds','entryFaceId','fromFaceId','toFaceId','resolvedEdgeIds','resolvedFaceIds','limitingEdgeIds','selectedEdgeIds','selectedFaceIds']);
const digest=reports=>binaryHash(new TextEncoder().encode(JSON.stringify(reports)));
function clean(value,depth=0){
 if(depth>12)return undefined;
 if(Array.isArray(value))return value.slice(0,4096).map(item=>clean(item,depth+1));
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([key])=>!TOPOLOGY.has(key)).map(([key,item])=>[key,clean(item,depth+1)]).filter(([,item])=>item!==undefined));
 if(typeof value==='number')return Number.isFinite(value)?value:null;
 if(typeof value==='string')return value.slice(0,4096);
 return value;
}
export function checkpointReports(shape){
 const reports=Object.fromEntries(REPORTS.filter(key=>shape[key]!==undefined).map(key=>[key,clean(shape[key])]));
 if(JSON.stringify(reports).length>128*1024)return undefined;
 return {version:1,reports,sha256:digest(reports),topologyIdentifiersOmitted:true};
}
export function restoreCheckpointReports(shape,bundle){
 if(bundle?.version===1&&bundle.reports&&bundle.sha256===digest(bundle.reports))for(const key of REPORTS)if(bundle.reports[key]!==undefined)shape[key]=clean(bundle.reports[key]);
 return shape;
}

// A bare BRep cannot recover the measured deviations to the original
// samples or guides, or the interval checks on the original control net.
function checkedSurface(report){
 return report?.method==='surface-jacobian-hull-v1'&&report.patches>0&&!report.reason;
}
export function hasSurfaceSolveReport({op,params:p},{freeformReport:r,loftReport}){
 if(op==='curveSweep'&&p.pathType==='spine'&&loftReport?.spineSolveVersion!==2)return false;
 if(op==='curveSweep'&&checksSpineCoverage(p)){
  const d=loftReport?.diagnostics;
  return d?.spineCovered===true && (!usesSpinePipe(p)||d.construction==='spine-pipe');
 }
 if(op==='fittedSurface'&&['parameterCubic','fairCubic','uniformCubic'].includes(p.interpolation))
  return r?.kind===op&&r.interpolation===p.interpolation&&Number.isFinite(r.maxCorrespondenceErrorMm)
    &&r.regularity?.method==='tensor-jacobian-v1';
 if(op==='gordonSurface'&&!p.closedU&&!p.closedV)
  return r?.kind===op&&r.weightMode===(p.weightMode??'compatible')&&r.minWeight>0&&Number.isFinite(r.maxDeviationMm)
    &&r.orientationCheck==='adjacent-uv-v1'&&r.areaMethod==='adaptive'&&r.areaMm2>0&&checkedSurface(r.regularity);
 if(op==='variableBridge'&&(r?.kind!==op||!checkedSurface(r.controls?.regularity)||
    r.areaMethod!=='adaptive'||!(r.areaMm2>0)))return false;
 if(op==='variableBridge'&&p.localWeights?.length){
  const guard=r?.controls?.tensionGuard;
  if(r?.kind!==op||guard?.method!=='bridge-tension-bernstein-v1'||!(guard.intervals>0)||guard.reason)return false;
 }
 if(op==='variableBridge'&&p.midGuides?.length){
  const guard=r?.controls?.foldGuard;
  return r?.kind===op&&r.controls?.midGuides?.length===p.midGuides.length&&r.seamQuality?.reached===true
    &&guard?.method==='bridge-progress-bernstein-v1'&&guard.patches>0&&!guard.reason;
 }
 return true;
}
