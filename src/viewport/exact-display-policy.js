import {RENDER_QUALITIES} from '../render-quality.js';

// Display tolerances only. Neither source BRep nor export tolerances use this policy.
export const EXACT_DISPLAY = Object.freeze({faceThreshold:200,initialTolerance:.12,initialAngle:.65,
  minTolerance:.0075,maxFacesPerRequest:2,maxRefinedTriangles:1500000});
export function faceErrorBudgetPx(quality){
  return {draft:2,standard:1,fine:.5,ultra:.125}[quality]??1;
}
export function requestedFaceTolerance(mmPerPixel,quality='standard'){
  const target=mmPerPixel*faceErrorBudgetPx(quality);
  const levels=[.12,.06,.03,.015,.0075];
  if(quality==='ultra')levels.push(.005,RENDER_QUALITIES.ultra.tolerance);
  return levels.find(v=>v<=target)??levels.at(-1);
}
export function minimumRefinementTolerance(quality){
  return quality==='ultra'?RENDER_QUALITIES.ultra.tolerance:EXACT_DISPLAY.minTolerance;
}
export function refinementAngularTolerance(quality,tolerance){
  // Coarser on-screen chords do not need the closest view's normal sampling.
  return quality==='ultra'?Math.max(RENDER_QUALITIES.ultra.angularTolerance,Math.min(.18,10*tolerance)):.45;
}
