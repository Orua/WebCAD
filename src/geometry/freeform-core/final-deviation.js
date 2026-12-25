import { isWasmMemoryError } from '../../modeling/io/display-budget.js';

const dispose = value => value?.delete?.();
const rethrowFatal = error => { if (isWasmMemoryError(error) || error instanceof RangeError) throw error; };

// The fitter reparameterizes the input lattice. Compare distances to the actual
// corresponding sewn face, never to a point evaluated at the input (u,v).
export function measureFinalDeviation(cad, solid, patches, sampler, fitGrid) {
  const oc = cad.getOC();
  const depth = sampler.levels + 1;
  const steps = fitGrid === 17 && depth >= 5 ? [3, 11, 21, 29].map(i => i / 32) : [1, 5, 11, 15].map(i => i / 16);
  const planned = patches.length * steps.length ** 2;
  const fitOverlap = patches.length * steps.filter(x => Number.isInteger(x * (fitGrid - 1))).length ** 2;
  let sampleCount = 0, sum = 0, squares = 0, worstPoint = null;
  const faces = solid.faces, supports = [], failures = {};
  const fail = (reason, n = 1) => { failures[reason] = (failures[reason] || 0) + n; };
  try {
    for (const face of faces) {
      try { supports.push(oc.BRep_Tool.Surface(face.wrapped)); }
      catch (error) { rethrowFatal(error); supports.push(null); }
    }
    for (let fi = 0; fi < patches.length; fi++) {
      let source, query;
      try {
        source = oc.BRep_Tool.Surface(patches[fi].wrapped);
        // Sewing can reorder faces. Do not silently pick a nearby patch.
        const faceIndex = supports.findIndex(s => s && source.isAliasOf(s));
        if (faceIndex < 0) { fail('unmatchedPatch', steps.length ** 2); continue; }
        query = new oc.BRepExtrema_DistShapeShape();
        query.LoadS2(faces[faceIndex].wrapped);
        for (const u of steps) for (const v of steps) {
          let vertex, point;
          try {
            const reference = sampler.limitVertex(fi, u, v);
            vertex = cad.makeVertex(reference);
            query.LoadS1(vertex.wrapped);
            query.Perform();
            if (!query.IsDone() || !query.NbSolution()) { fail('projectionFailed'); continue; }
            const distance = query.Value();
            if (!Number.isFinite(distance) || distance < 0) { fail('invalidDistance'); continue; }
            if (!worstPoint || distance > worstPoint.distance) {
              point = query.PointOnShape2(1);
              const nearest = [point.X(), point.Y(), point.Z()];
              if (!nearest.every(Number.isFinite)) { fail('invalidPoint'); continue; }
              worstPoint = { patchIndex: fi, faceIndex, u, v, reference, nearest, distance };
            }
            sampleCount++;
            sum += distance;
            squares += distance * distance;
          } catch (error) { rethrowFatal(error); fail('sampleError'); }
          finally { dispose(point); dispose(vertex); }
        }
      } catch (error) { rethrowFatal(error); fail('patchError', steps.length ** 2); }
      finally { dispose(query); dispose(source); }
    }
  } finally { supports.forEach(dispose); faces.forEach(dispose); }
  return {
    version: 1, method: 'smooth-limit-vertex-to-sewn-face', unit: 'mm', referenceDepth: depth,
    gridCoordinates: steps, fitGridOverlap: fitOverlap,
    sampleCount, failedSamples: planned - sampleCount, failures,
    maxDeviation: worstPoint?.distance ?? null, meanDeviation: sampleCount ? sum / sampleCount : null,
    rmsDeviation: sampleCount ? Math.sqrt(squares / sampleCount) : null, worstPoint
  };
}
