import {worldPoint} from '../../work-frame.js';

// A creation placement is a rigid transform of (point - sourceAnchor).
// Keep recipe vertices and brush centers local. Projection and picking
// use the same frozen frame as the placed BRep, including bounds anchors.
export function cageFrame(placement,anchor=placement?.sourcePoint){
  if(!placement)return {origin:[0,0,0],quaternion:[0,0,0,1]};
  if(!anchor)return null;
  const frame=placement.frameSnapshot;
  return {origin:worldPoint(frame,anchor.map(value=>-value)),quaternion:[...frame.quaternion]};
}

function placeSeamSamples(conversion,frame){
  const {seams,adaptive}=conversion;
  if(!seams?.dense&&!seams?.designCreases&&!adaptive?.before?.dense&&!adaptive?.after?.dense)return conversion;
  const placed=structuredClone(conversion);
  for(const group of [placed.seams?.dense,placed.seams?.designCreases,
    placed.adaptive?.before?.dense,placed.adaptive?.after?.dense]){
    if(!group||group.coordinateSystem==='world')continue;
    for(const key of ['worst','worstGap','worstAngle','worstCurvature']){
      const sample=group[key];
      if(sample?.pointMm)group[key]={...sample,pointMm:worldPoint(frame,sample.pointMm)};
    }
    group.coordinateSystem='world';
  }
  return placed;
}

export function placeSubdivisionReport(report,frame){
  const d=report.finalSurfaceDeviation;
  if(!frame)return report;
  if(report.conversion)report={...report,conversion:placeSeamSamples(report.conversion,frame)};
  if(!d)return report;
  const worst=d.worstPoint;
  const transformed=worst?{...worst,reference:worldPoint(frame,worst.reference),nearest:worldPoint(frame,worst.nearest)}:null;
  return {...report,cageToWorld:frame,brushCoordinateSystem:'cage-local',
    finalSurfaceDeviation:{...d,coordinateSystem:'world',worstPoint:transformed}};
}
