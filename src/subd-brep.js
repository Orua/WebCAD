import { createRebuildSamplerCache, makeCatmullClarkSampler, validateSubdCage } from './subd-catmark.js';
import { prepareSubdDetail } from './subd-detail.js';
import { checkDetailProtection } from './geometry/freeform-core/detail-protection.js';
import { measureFinalDeviation } from './geometry/freeform-core/final-deviation.js';
import { screenSingleCharts } from './geometry/freeform-core/single-chart.js';
import { screenPatchIntersections } from './geometry/freeform-core/intersections.js';
import { inspectPatchSeams, verifySewnTopology } from './geometry/freeform-core/patch-seams.js';
import { buildAdaptive } from './geometry/freeform-core/adaptive.js';
import { measureNormalTrigger } from './geometry/freeform-core/normal-refinement.js';
import { fitExtraordinary } from './geometry/freeform-core/extraordinary.js';
import { regularPatch, makePatchFace } from './geometry/freeform-core/regular.js';
import { isWasmMemoryError } from './modeling/io/display-budget.js';
import { sewFaces } from './surface-repair.js';

const rebuildSampler = createRebuildSamplerCache();
const dispose = value => { try { value?.delete?.(); } catch {} };
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const volumeFailure = error => error >= .02
  ? `SubD BRep volume differs from the refined limit-surface reference by ${(error * 100).toFixed(3)}% (limit 2%)`
  : null;

function validateCageOrientation(cage) {
  const directed = new Map();
  for (const face of cage.faces) for (let i = 0; i < 4; i++) {
    const a = face[i], b = face[(i + 1) % 4], k = a < b ? `${a}:${b}` : `${b}:${a}`;
    const list = directed.get(k) ?? []; list.push(`${a}:${b}`); directed.set(k, list);
  }
  for (const [edge, uses] of directed) if (uses.length !== 2 || uses[0] === uses[1]) throw new Error(`faces must be consistently oriented at edge ${edge}`);
  const signed = cage.faces.reduce((sum, f) => {
    const a = cage.vertices[f[0]], b = cage.vertices[f[1]], c = cage.vertices[f[2]], d = cage.vertices[f[3]];
    return sum + dot(a, cross(b, c)) / 6 + dot(a, cross(c, d)) / 6;
  }, 0);
  if (signed < 0) throw new Error('faces must have outward orientation (positive signed cage volume)');
}

function referenceIntegrals(sampler, faceCount, divisions = 32) {
  let area = 0, volume = 0;
  for (let fi = 0; fi < faceCount; fi++) {
    const grid = Array.from({ length: divisions + 1 }, (_, i) => Array.from({ length: divisions + 1 }, (_, j) => sampler.sample(fi, i / divisions, j / divisions)));
    for (let i = 0; i < divisions; i++) for (let j = 0; j < divisions; j++) {
      const a = grid[i][j], b = grid[i + 1][j], c = grid[i + 1][j + 1], d = grid[i][j + 1];
      for (const [p, q, r] of [[a, b, c], [a, c, d]]) {
        const pq = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], pr = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
        area += Math.hypot(...cross(pq, pr)) / 2;
        volume += dot(p, cross(q, r)) / 6;
      }
    }
  }
  return { area, volume: Math.abs(volume), divisions };
}

function fitFaceSamples(points, cad, tolerance) {
  const oc = cad.getOC(), rows = points.length, cols = points[0].length;
  let array, fitter, surface, maker, face, wrapped;
  const handles = [];
  try {
    array = new oc.NCollection_Array2_gp_Pnt(1, rows, 1, cols);
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
      const p = new oc.gp_Pnt(...points[i][j]); handles.push(p); array.SetValue(i + 1, j + 1, p);
    }
    fitter = new oc.GeomAPI_PointsToBSplineSurface(array, 1, 3, oc.GeomAbs_Shape.GeomAbs_C2, tolerance);
    if (!fitter.IsDone()) throw new Error('Catmull–Clark limit patch B-spline fitting failed');
    surface = fitter.Surface(); maker = new oc.BRepBuilderAPI_MakeFace(surface, tolerance);
    if (!maker.IsDone()) throw new Error('Catmull–Clark B-spline face construction failed');
    face = maker.Face(); wrapped = cad.cast(face); face = null;
    const output = wrapped; wrapped = null; return output;
  } finally { handles.forEach(dispose); dispose(wrapped); dispose(face); dispose(maker); dispose(surface); dispose(fitter); dispose(array); }
}

/** Build a real sewn OCCT solid from Catmull–Clark limit samples; never emits a display mesh. */
export function buildSubdBRep(params, cad) {
  const cage = validateSubdCage(params?.cage ?? params);
  validateCageOrientation(cage);
  if (!cad?.getOC?.()) throw new Error('OpenCascade runtime is not initialized');
  const sampleDepth = params?.sampleDepth ?? 5;
  const fitGrid = params?.fitGrid ?? 9;
  const referenceGrid = params?.referenceGrid ?? 32;
  const sewingTolerance = params?.sewingTolerance ?? 0.02;
  const fittingTolerance = params?.fittingTolerance ?? 0.02;
  if(!Number.isInteger(referenceGrid)||referenceGrid<4||referenceGrid>64)throw new Error('referenceGrid须为4–64整数');
  if(cage.faces.length*4**(sampleDepth+1)>200000)throw Object.assign(new Error('细分求值含额外一层精度对照：cage.faces.length * 4 ** (sampleDepth + 1) 超过200000面预算，请降低控制笼密度或采样层级'),{code:'SIZE_LIMIT'});
  if (!Number.isInteger(sampleDepth) || sampleDepth < 3 || sampleDepth > 6) throw new Error('sampleDepth must be an integer in [3,6]');
  if (!Number.isInteger(fitGrid) || fitGrid < 5 || fitGrid > 17) throw new Error('fitGrid must be an integer in [5,17]');
  if (!(sewingTolerance > 0 && sewingTolerance <= .5) || !(fittingTolerance > 0 && fittingTolerance <= .5)) throw new Error('BRep tolerances must be in (0,0.5] mm');
  const detail = prepareSubdDetail(cage, params.detailLayer, params.sourceTemplate, params.conversionMode);
  const sampler = detail?.grid ? makeCatmullClarkSampler(cage, sampleDepth, detail.grid) : rebuildSampler(cage, sampleDepth);
  const reference = referenceIntegrals(sampler, cage.faces.length, referenceGrid);
  let maxLimitSampleError = 0;
  for (let fi = 0; fi < cage.faces.length; fi++) for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
    maxLimitSampleError = Math.max(maxLimitSampleError, distance(sampler.sample(fi, i / 4, j / 4), sampler.sample(fi, i / 4, j / 4, sampleDepth + 1)));
  }

  function build(patches, conversion, regular, {inspection, provisional = false} = {}) {
    const faces = [];
    let solid;
    try {
      for (let fi = 0; fi < cage.faces.length; fi++) {
        if (patches) faces.push(makePatchFace(cad, patches[fi], fittingTolerance));
        else {
          const points = Array.from({ length: fitGrid }, (_, i) => Array.from({ length: fitGrid }, (_, j) => sampler.sample(fi, i / (fitGrid - 1), j / (fitGrid - 1))));
          faces.push(fitFaceSamples(points, cad, fittingTolerance));
        }
      }
      if (patches) {
        conversion.seams = inspectPatchSeams(cage, faces, regular, cad, sewingTolerance);
        conversion.intersectionScreen = screenPatchIntersections(cage, patches, faces, cad, adaptiveMode);
      }
      solid = sewFaces({ faces, tolerance: sewingTolerance, makeSolid: true }, cad);
      const area = cad.measureArea(solid), volume = cad.measureVolume(solid);
      const volumeRelativeError = Math.abs(volume - reference.volume) / Math.max(reference.volume, 1e-12);
      const areaRelativeError = Math.abs(area - reference.area) / Math.max(reference.area, 1e-12);
      if (adaptiveMode && (![area, volume, reference.area, reference.volume].every(n => Number.isFinite(n) && n > 0) ||
          ![areaRelativeError, volumeRelativeError].every(Number.isFinite))) {
        throw new Error('Non-finite or invalid SubD mass properties');
      }
      const massError = volumeFailure(volumeRelativeError);
      if (massError && !provisional) throw new Error(massError);
      const finalSurfaceDeviation = measureFinalDeviation(cad, solid, faces, sampler, conversion?.interpolationGrid ?? fitGrid, inspection);
      if (patches && !inspection && (finalSurfaceDeviation.failedSamples || finalSurfaceDeviation.maxDeviation > fittingTolerance)) {
        throw new Error(`SubD tensor patch measurement: ${finalSurfaceDeviation.failedSamples} failures, max ${finalSurfaceDeviation.maxDeviation} mm, limit ${fittingTolerance} mm`);
      }
      // An out-of-budget initial fit can only drive refinement. Run incident
      // sections on admissible adaptive results, including a legacy fallback.
      const checkContacts = adaptiveMode && !massError && !finalSurfaceDeviation.failedSamples &&
        Number.isFinite(finalSurfaceDeviation.maxDeviation) && finalSurfaceDeviation.maxDeviation <= fittingTolerance;
      if (checkContacts) {
        conversion.intersectionScreen ??= screenPatchIntersections(cage, null, faces, cad);
        conversion.intersectionScreen.singleCharts = screenSingleCharts(faces, cad);
      }
      if (patches || checkContacts) {
        conversion.seams ??= {};
        conversion.seams.sewnTopology = verifySewnTopology(cage, solid, faces, cad, checkContacts,
          smoothMode ? keys=>measureNormalTrigger({solid,cad,cage,keys,conversion,inspection,sewingTolerance}) : undefined);
      }
      // A successful legacy fit intentionally has no conversion object.
      // Expose the surface composition independently of the requested mode.
      const exactPatchCount = conversion?.exactPatchCount ?? 0;
      const fittedPatchCount = faces.length - exactPatchCount;
      const report = {
        conversionSummary: { actualMode: !exactPatchCount ? 'fitted' : fittedPatchCount ? 'mixed' : 'exactRegular',
          exactPatchCount, fittedPatchCount },
        sampleDepth, fitGrid, fittingTolerance, sewingTolerance, area, volume,
        referenceArea: reference.area, referenceVolume: reference.volume, areaRelativeError, volumeRelativeError,
        maxLimitSampleError, finalSurfaceDeviation, limitSampleGrid: 5, referenceGrid: reference.divisions,
        patchCount: faces.length, creaseCount: cage.sharpness.size, representation: 'sewn-occt-bspline-faces'
      };
      if (conversion) report.conversion = conversion;
      if (detail) {
        report.detailLayer = {...detail.report};
        if (detail.grid && detail.protect)
          report.detailLayer.protection = checkDetailProtection(cage,detail,faces,solid,cad);
      }
      Object.defineProperty(solid, 'subdApproximation', { value: report, enumerable: true });
      const result = solid; solid = null;
      return result;
    } finally { dispose(solid); faces.forEach(dispose); }
  }

  const smoothMode = ['adaptiveSmooth','adaptiveStrict'].includes(params?.conversionMode);
  const adaptiveMode = smoothMode || params?.conversionMode === 'adaptive';
  if (!adaptiveMode && params?.conversionMode !== 'exactRegular') {
    try { return build(); }
    catch (error) {
      if (error?.details?.reason !== 'UNSEWN_BOUNDARIES' || cage.sharpness.size) throw error;
      // Independent approximations can differ along a shared cage edge.
      // Fit the same limit stations on both sides without raising tolerances
      // or substituting exact regular patches for the requested fit.
      const regular = cage.faces.map(() => null);
      const fitted = fitExtraordinary(cage, sampler, regular, fitGrid);
      return build(fitted.patches, {
        version: 1, mode: 'fitted', exactPatchCount: 0, fittedPatchCount: fitted.patches.length,
        fallbackPatchCount: fitted.patches.length, fallbackReason: 'unsewn-fit-boundaries',
        initialSewing: error.details, tangentPlanes: fitted.tangentPlanes, interpolationGrid: fitted.interpolationGrid
      }, regular);
    }
  }
  const patches = cage.faces.map((_, fi) => regularPatch(cage, fi, detail, sampler));
  const regularPatchCount = patches.filter(Boolean).length;
  const conversion = {
    version: 1, mode: params.conversionMode, regularPatchCount, exactPatchCount: 0,
    fittedPatchCount: patches.length, fallbackPatchCount: 0, fallbackReason: null
  };
  if (adaptiveMode) {
    const initialGrid = 2 ** Math.floor(Math.log2(fitGrid - 1)) + 1;
    conversion.adaptive = {
      status: 'not-applicable', initialGrid, maxGrid: initialGrid, refinedPatchCount: 0, addedStations: 0,
      ...(smoothMode?{targetAngleDeg:.3,strict:params.conversionMode==='adaptiveStrict',normalTriggers:[]}:{}),
      triggerMm: fittingTolerance / 2, before: null, after: null
    };
  }
  if (cage.sharpness.size) conversion.fallbackReason = 'persistent-crease';
  else {
    try {
      const accepted = { ...conversion, exactPatchCount: regularPatchCount, fittedPatchCount: patches.length - regularPatchCount };
      if (accepted.fittedPatchCount) {
        if (adaptiveMode) return buildAdaptive({ cage, sampler, regular: patches, fitGrid, tolerance: fittingTolerance,
          build, volumeFailure, conversion: accepted, adaptive: conversion.adaptive });
        const fitted = fitExtraordinary(cage, sampler, patches, fitGrid);
        return build(fitted.patches, { ...accepted, tangentPlanes: fitted.tangentPlanes, interpolationGrid: fitted.interpolationGrid }, patches);
      }
      return build(patches, accepted, patches);
    } catch (error) {
      if (isWasmMemoryError(error) || error instanceof RangeError || error?.code) throw error;
      if (error?.incidentContacts && adaptiveMode) conversion.adaptive.rejectedContacts = error.incidentContacts;
      if (error?.singleCharts && adaptiveMode) conversion.adaptive.rejectedSingleCharts = error.singleCharts;
      if (error?.overlap && adaptiveMode) conversion.adaptive.rejectedOverlap = error.overlap;
      conversion.fallbackReason = String(error?.message ?? error);
      if (detail?.grid) throw Object.assign(new Error('细节层重建失败，已保留原模型。'+conversion.fallbackReason),
        {code:'GEOMETRY_INVALID',report:{conversion}});
      if(smoothMode)throw Object.assign(new Error('光顺加密失败，已保留原模型。'+conversion.fallbackReason),
        {code:'GEOMETRY_INVALID',report:{conversion}});
    }
  }
  conversion.fallbackPatchCount = patches.length;
  if (adaptiveMode) conversion.adaptive.status = 'fallback';
  // Adaptive fallback must pass the same independent witnesses, not a
  // sparser legacy grid that could overlook the original failure.
  if (!adaptiveMode) return build(null, conversion);
  let fallback;
  try {
    fallback = build(null, conversion, null, {inspection:{}});
    const d = fallback.subdApproximation.finalSurfaceDeviation;
    if (d.failedSamples || !d.sampleCount || !Number.isFinite(d.maxDeviation) || d.maxDeviation > fittingTolerance) {
      throw new Error('Incomplete or out-of-tolerance final surface measurement');
    }
    return fallback;
  } catch (error) {
    const finalSurfaceDeviation = fallback?.subdApproximation.finalSurfaceDeviation;
    dispose(fallback);
    if (isWasmMemoryError(error) || error instanceof RangeError || error?.code) throw error;
    throw Object.assign(new Error(`SubD adaptive fit failed (${conversion.fallbackReason}), fallback failed (${error?.message ?? error})`),
      { code: 'GEOMETRY_INVALID', report: { conversion, finalSurfaceDeviation, fallbackContacts: error?.incidentContacts,
        fallbackSingleCharts: error?.singleCharts, fallbackOverlap: error?.overlap } });
  }
}

export { referenceIntegrals as integrateSubdLimitReference };
