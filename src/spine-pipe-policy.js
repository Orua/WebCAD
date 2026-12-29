// A section loft only interpolates the supplied wires. For these sweeps the
// complete path is available and the sections are regular all the way to
// both caps. Keep the same decision when validating a saved checkpoint.
export function checksSpineCoverage(params) {
  if (params?.pathType !== 'spine' || params.stations?.distribution !== 'arcLength' ||
      params.spine?.kind !== 'bspline' || !(params.spine.pointsMm?.length > 2)) return false;
  if (params.profileLaw !== undefined && (!Array.isArray(params.profileLaw) ||
      !params.profileLaw.every(row => row?.[1]?.kind === 'ellipse'))) return false;
  if ([params.startCap,params.endCap].some(cap => cap && cap.kind !== 'flat')) return false;
  // A zero end size implicitly creates a point cap. It has no section wire.
  return ![params.widthLaw,params.depthLaw].some(law =>
    Array.isArray(law?.samples) && law.samples.some(row => row?.[1] === 0));
}

export function usesSpinePipe(params) {
  // OCCT's pipe surface approximation can miss the rail by millimetres
  // with a quadratic limit. Multi-section pipe laws can also twist through
  // the axis while interpolating a size change. Preserve the section loft
  // for those inputs, but check the result against the entire edge as well.
  const constant=law=>law===undefined || Number.isFinite(law) ||
    Array.isArray(law?.samples)&&law.samples.every(row=>row?.[1]===law.samples[0]?.[1]);
  const roll=params?.rollLawDeg;
  return checksSpineCoverage(params) && (params.loftDegree ?? 8) >= 3 &&
    params.autoAlign!==true && constant(params.widthLaw) && constant(params.depthLaw) &&
    constant(roll) && (params.rollMode==='absolute'||!(roll?.samples?.[0]?.[1]??roll));
}
