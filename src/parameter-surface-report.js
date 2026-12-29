import {cross, distance, norm, scope, tuple} from './modeling/freeform/exact-input.js';
import {uniformParameters} from './uniform-surface-grid.js';
import {checkGridRegularity} from './grid-regularity.js';

// Retain every supplied station and probe small intervals even when they lie
// entirely between two of the 41 regular samples.
function probes(axis) {
  const values = new Set([...uniformParameters(41), ...axis]);
  for (let i = 1; i < axis.length; i++) values.add((axis[i - 1] + axis[i]) / 2);
  return values;
}

function direction(vector, u, v) {
  const xyz = tuple(vector), speed = norm(xyz);
  if (!Number.isFinite(speed) || speed <= 1e-10) throw Error(`点阵曲面在 UV (${u}, ${v}) 处偏导退化`);
  return xyz.map(x => x / speed);
}

// The supplied points and the completed face are in the same pre-placement frame.
export function parameterSurfaceReport(shape, oc, config, grid) {
  const {points, interpolation, tolerance, uParameters, vParameters, solution, fairness, lockedNodes} = config;
  const {hold, close} = scope();
  try {
    const faces = shape.faces.map(hold);
    if (faces.length !== 1) throw Error('点阵成面结果必须为一张面');
    const surface = hold(new oc.BRepAdaptor_Surface(faces[0].wrapped, true));
    const p = hold(new oc.gp_Pnt()), du = hold(new oc.gp_Vec()), dv = hold(new oc.gp_Vec());
    const us = probes(uParameters), vs = probes(vParameters);
    const rows = new Map(uParameters.map((t, i) => [t, i]));
    const cols = new Map(vParameters.map((t, j) => [t, j]));
    let minNormalizedJacobian = Infinity, sampleCount = 0;
    let maxCorrespondenceErrorMm = 0, nodeCount = 0;
    let maxLockedErrorMm = 0, lockedNodeCount = 0;
    const locks = new Set(lockedNodes?.map(([i,j]) => i * cols.size + j));
    for (const u of us) for (const v of vs) {
      surface.D1(u, v, p, du, dv);
      const xyz = tuple(p);
      const jacobian = norm(cross(direction(du, u, v), direction(dv, u, v)));
      if (!xyz.every(Number.isFinite) || !(jacobian > 1e-10)) throw Error(`点阵曲面在 UV (${u}, ${v}) 处退化`);
      minNormalizedJacobian = Math.min(minNormalizedJacobian, jacobian);
      sampleCount++;
      const i = rows.get(u), j = cols.get(v);
      if (i === undefined || j === undefined) continue;
      const error = distance(xyz, points[i][j]);
      maxCorrespondenceErrorMm = Math.max(maxCorrespondenceErrorMm, error);
      nodeCount++;
      if (solution) {
        if (distance(xyz, solution.points[i][j]) > 1e-5) throw Error(`fairCubic 成面偏离求解点 [${i},${j}]`);
        if (!i || !j || i === rows.size - 1 || j === cols.size - 1 || locks.has(i * cols.size + j)) {
          maxLockedErrorMm = Math.max(maxLockedErrorMm, error);
          lockedNodeCount++;
        }
      }
    }
    const report = {
      kind: 'fittedSurface', interpolation, basis: 'sampled', frame: 'prePlacement',
      uParameters: [...uParameters], vParameters: [...vParameters], toleranceMm: tolerance,
      maxCorrespondenceErrorMm, nodeCount, minNormalizedJacobian, sampleCount,
      regularity:checkGridRegularity(surface,grid,{p,du,dv}),
    };
    if (solution) {
      Object.assign(report, {
        fairness, energyBasis: 'discreteSecondDifferences', energyBefore: solution.energyBefore,
        energyAfter: solution.energyAfter, lockedNodeCount, maxLockedErrorMm,
      });
      if (maxLockedErrorMm > 1e-5) throw Error('fairCubic 锁点误差超过 0.00001 mm');
      if (maxCorrespondenceErrorMm > tolerance) {
        throw Object.assign(Error(`fairCubic 最大对应位移 ${maxCorrespondenceErrorMm} mm 超过 tolerance ${tolerance} mm`),
          {code: 'FREEFORM_TOLERANCE', report});
      }
    } else if (maxCorrespondenceErrorMm > 1e-5) throw Error(interpolation+' 参数对应误差超过 0.00001 mm');
    return report;
  } finally { close(); }
}
