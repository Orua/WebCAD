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

export function placeSubdivisionReport(report,frame){
  const d=report.finalSurfaceDeviation;
  if(!d||!frame)return report;
  const worst=d.worstPoint;
  const transformed=worst?{...worst,reference:worldPoint(frame,worst.reference),nearest:worldPoint(frame,worst.nearest)}:null;
  return {...report,cageToWorld:frame,brushCoordinateSystem:'cage-local',
    finalSurfaceDeviation:{...d,coordinateSystem:'world',worstPoint:transformed}};
}
