import { isWasmMemoryError } from '../../modeling/io/display-budget.js';
import { refinementPlan } from './adaptive-grid.js';
import { fitExtraordinary } from './extraordinary.js';

function summary(solid, start) {
  const { finalSurfaceDeviation: d, volumeRelativeError, conversion: { seams } } = solid.subdApproximation;
  return {
    maxDeviation: d.maxDeviation, rmsDeviation: d.rmsDeviation, sampleCount: d.sampleCount,
    failedSamples: d.failedSamples, volumeRelativeError, maxNormalDeg: seams.maxNormalDeg, maxGapMm: seams.maxGapMm,
    elapsedMs: performance.now() - start
  };
}

// One refinement only. Retain the initial OCCT solid until the candidate
// passes all construction and comparison gates. No tolerance escalation.
export function buildAdaptive({ cage, sampler, regular, fitGrid, tolerance, build, volumeFailure, conversion, adaptive }) {
  const start = performance.now();
  const plan = refinementPlan(cage, regular, adaptive.initialGrid, tolerance);
  const construct = (stations, options) => {
    const fitted = fitExtraordinary(cage, sampler, regular, fitGrid, stations);
    const report = { ...conversion, tangentPlanes: fitted.tangentPlanes,
      interpolationGrid: fitted.interpolationGrid, adaptive };
    return build(fitted.patches, report, regular, options);
  };
  let initial, refined;
  try {
    initial = construct(null, {inspection:plan, provisional:true});
    const before = adaptive.before = summary(initial, start);
    if (before.failedSamples || !before.sampleCount) throw new Error('Incomplete initial SubD deviation measurement');
    const massError = volumeFailure(before.volumeRelativeError);
    const usable = !massError && before.maxDeviation <= tolerance;
    const stations = plan.stations();
    const marked = stations.filter(Boolean);
    if (!marked.length) {
      if (massError) throw new Error(massError);
      if (!usable) throw new Error(`SubD station budget exhausted, sampled error ${before.maxDeviation} mm`);
      adaptive.status = 'within-tolerance';
    } else {
      adaptive.refinedPatchCount = marked.length;
      adaptive.maxGrid = Math.max(...marked.flat().map(ticks => ticks.length));
      adaptive.addedStations = marked.reduce((n, [u,v]) => n + u.length * v.length - adaptive.initialGrid ** 2, 0);
      const refinementStart = performance.now();
      try {
        refined = construct(stations, {inspection:{}});
        const after = adaptive.after = summary(refined, refinementStart);
        if (after.failedSamples || after.sampleCount !== before.sampleCount || !(after.maxDeviation <= tolerance)) {
          throw new Error(`SubD refined measurement incomplete or exceeds tolerance (${after.maxDeviation} mm)`);
        }
        if (!(after.maxDeviation < before.maxDeviation && after.rmsDeviation < before.rmsDeviation)) {
          throw new Error('SubD refinement did not reduce maximum and RMS deviations');
        }
        if (after.maxNormalDeg > before.maxNormalDeg + 1e-8 || after.maxGapMm > Math.max(1e-9, before.maxGapMm)) {
          throw new Error('SubD refinement degraded sampled seam quality');
        }
        adaptive.status = 'accepted';
        const result = refined; refined = null;
        return result;
      } catch (error) {
        if (!usable || isWasmMemoryError(error) || error instanceof RangeError || error?.code) throw error;
        adaptive.status = 'fallback';
        if (error?.incidentContacts) adaptive.rejectedContacts = error.incidentContacts;
        if (error?.singleCharts) adaptive.rejectedSingleCharts = error.singleCharts;
        if (error?.overlap) adaptive.rejectedOverlap = error.overlap;
        initial.subdApproximation.conversion.fallbackPatchCount = adaptive.refinedPatchCount;
        initial.subdApproximation.conversion.fallbackReason = String(error?.message ?? error);
      }
    }
    const result = initial; initial = null;
    return result;
  } finally { initial?.delete(); refined?.delete(); }
}
