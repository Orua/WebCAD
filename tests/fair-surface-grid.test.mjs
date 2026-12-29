import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as cad from 'replicad';
import init from 'replicad-opencascadejs';
import { solveFairGrid } from '../src/fair-surface-grid.js';
import { uniformSurfaceGrid } from '../src/uniform-surface-grid.js';
import { makePatchFace } from '../src/geometry/freeform-core/regular.js';
import { scope, tuple, distance } from '../src/modeling/freeform/exact-input.js';

const grid = (m, n, fn) => Array.from({ length: m }, (_, i) => Array.from({ length: n }, (_, j) => fn(i, j)));
const height = (i, j) => 1.6 * (1 - ((i - 4) / 4) ** 2) * (1 - ((j - 4) / 4) ** 2);
const perimeter = (i, j) => i === 0 || j === 0 || i === 8 || j === 8;
const locks = [[4, 4], [2, 6]];
function noisyDome(calibrated) {
  const points = grid(9, 9, (i, j) => [2 * i, 2 * j,
    height(i, j) + (perimeter(i, j) ? 0 : (i + j) % 2 ? -0.08 : 0.08)]);
  if (calibrated) {
    points[4][4][2] = 1.8;
    points[2][6][2] = 0.9;
  }
  return points;
}

// Independent line-wise calculation, including lines whose points are all fixed.
function energy(points) {
  let sum = 0;
  const columns = points[0].map((_, j) => points.map(row => row[j]));
  for (const line of [...points, ...columns]) for (let i = 2; i < line.length; i++) {
    for (const k of [0, 1, 2]) sum += (line[i][k] - 2 * line[i - 1][k] + line[i - 2][k]) ** 2;
  }
  return sum;
}

function uniformFace(points, oc, hold) {
  const { poles, u, v } = uniformSurfaceGrid(points);
  const face = hold(makePatchFace(cad, {
    poles, uDegree: u.degree, vDegree: v.degree,
    uKnotUnique: u.knots, uMult: u.multiplicities, vKnotUnique: v.knots, vMult: v.multiplicities,
  }, 0.15));
  assert.ok(hold(new oc.BRepCheck_Analyzer(face.wrapped, true)).IsValid());
  assert.equal(Array.from(cad.iterTopo(face.wrapped, 'solid'), hold).length, 0);
  assert.equal(Array.from(cad.iterTopo(face.wrapped, 'face'), hold).length, 1);
  const adaptor = hold(new oc.BRepAdaptor_Surface(face.wrapped, true));
  const p = hold(new oc.gp_Pnt());
  return (u, v) => {
    adaptor.D0(u, v, p);
    return tuple(p);
  };
}

test('calibrated dome retains the four uniform edges and both locks on the actual BRep', async t => {
  const points = noisyDome(true), original = structuredClone(points);
  const result = solveFairGrid(points, { fairness: 0.1, lockedNodes: locks });
  assert.deepEqual(points, original);
  assert.ok(Math.abs(result.energyBefore - 11.68155) < 1e-10);
  assert.ok(Math.abs(result.energyAfter - 3.21744252) < 1e-8);
  const oc = await init({ wasmBinary: readFileSync(new URL(
    '../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url)) });
  cad.setOC(oc);
  const { hold, close } = scope();
  try {
    const before = uniformFace(points, oc, hold), after = uniformFace(result.points, oc, hold);
    const actual = grid(9, 9, (i, j) => after(i / 8, j / 8));
    assert.ok(Math.abs(energy(points) - result.energyBefore) < 1e-10);
    assert.ok(Math.abs(energy(actual) - result.energyAfter) < 1e-10);
    let maxMove = 0, maxLocked = 0, maxEdge = 0, sum = 0, count = 0, fixed = 0;
    actual.forEach((row, i) => row.forEach((p, j) => {
      const move = distance(p, points[i][j]);
      assert.ok(distance(p, result.points[i][j]) < 1e-9);
      maxMove = Math.max(maxMove, move);
      if (perimeter(i, j) || locks.some(([r, c]) => r === i && c === j)) {
        assert.deepEqual(result.points[i][j], points[i][j]);
        assert.notEqual(result.points[i][j], points[i][j]);
        maxLocked = Math.max(maxLocked, move);
        fixed++;
      }
      if (!perimeter(i, j) && Math.abs(i - 4) + Math.abs(j - 4) > 1) {
        sum += (p[2] - height(i, j)) ** 2;
        count++;
      }
    }));
    for (let n = 0; n <= 128; n++) {
      const s = n / 128;
      for (const uv of [[0, s], [1, s], [s, 0], [s, 1]])
        maxEdge = Math.max(maxEdge, distance(before(...uv), after(...uv)));
    }
    const rms = Math.sqrt(sum / count);
    t.diagnostic(JSON.stringify({ maxMove, maxLocked, maxEdge, rms, energyAfter: energy(actual) }));
    assert.equal(count, 44);
    assert.equal(fixed, 34);
    assert.ok(maxLocked <= 1e-5 && maxEdge <= 1e-5);
    assert.ok(maxMove <= 0.15 && Math.abs(maxMove - 0.09675834) < 1e-8);
    assert.ok(rms <= 0.03 && Math.abs(rms - 0.0249061) < 1e-8);
  } finally { close(); }
});

test('default smoothing without calibration, redundant perimeter locks and a rigid transform', () => {
  const points = noisyDome(false);
  const result = solveFairGrid(points);
  assert.deepEqual(result, solveFairGrid(points, { fairness: 0.1, lockedNodes: [[0, 0], [2, 8]] }));
  assert.ok(result.energyAfter < result.energyBefore);
  const transform = ([x, y, z]) => [10 + 0.6 * x + 0.8 * z, 2 + 0.8 * x - 0.6 * z, y - 30];
  const transformed = solveFairGrid(points.map(row => row.map(transform)));
  assert.ok(Math.abs(result.energyAfter - transformed.energyAfter) < 1e-10);
  result.points.forEach((row, i) => row.forEach((p, j) =>
    assert.ok(distance(transform(p), transformed.points[i][j]) < 1e-10)));
});

test('affine invariance, all locked, and a single free point with a closed-form solution', () => {
  const plane = grid(3, 12, (i, j) => [i + j, 2 * j, 7 - 3 * i + 4 * j]);
  assert.deepEqual(solveFairGrid(plane, { fairness: 100 }).points, plane);
  const bump = grid(3, 3, (i, j) => [i, j, Number(i === 1 && j === 1)]);
  assert.deepEqual(solveFairGrid(bump, { lockedNodes: [[1, 1]] }).points, bump);
  const result = solveFairGrid(bump, { fairness: 100 });
  assert.ok(Math.abs(result.points[1][1][2] - 1 / 801) < 1e-14);
});

test('reject invalid weights, locks and non-finite grid data', () => {
  const points = noisyDome(true);
  for (const fairness of [null, '1', 0, -1, NaN, Infinity, 100.01])
    assert.throws(() => solveFairGrid(points, { fairness }), /fairness/);
  const many = Array.from({ length: 33 }, (_, n) => [Math.floor(n / 9), n % 9]);
  for (const lockedNodes of [null, {}, [[2]], [[1, 2, 3]], [[1.1, 1]], [[-1, 0]], [[0, 9]],
    [[9, 0]], [['1', 2]], [[0, 1], [0, 1]], [[2, 6], [2, 6]], many])
    assert.throws(() => solveFairGrid(points, { lockedNodes }), /lockedNodes/);
  points[3][1][2] = Infinity;
  assert.throws(() => solveFairGrid(points), /points/);
  points[3][1][2] = Number.MAX_VALUE;
  assert.throws(() => solveFairGrid(points), /fairCubic/);
});
