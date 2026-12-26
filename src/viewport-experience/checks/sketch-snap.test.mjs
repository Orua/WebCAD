import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSketchSnap} from '../drafting/sketch-snap.js';

const line = (id, startMm, endMm) => ({id, type: 'line', startMm, endMm});
const circle = (id, centerMm, diameterMm) => ({id, type: 'circle', centerMm, diameterMm});
const project = point => point.map(value => value * 10);
function setup(...entities) {
  const snap = createSketchSnap();
  snap.setEntities(entities);
  return {snap, at: (point, start, options) => snap.update({point, start, project, ...options})};
}

test('midpoints, circle points and intersections rank by screen distance', () => {
  const {at} = setup(line('a', [0, 0], [10, 0]), line('b', [3, -3], [3, 2]), circle('c', [16, 0], 6));
  assert.equal(at([5, .12]).kind, 'midpoint');
  assert.equal(at([3.03, .04]).kind, 'intersection');
  assert.equal(at([16, .1]).kind, 'center');
  assert.deepEqual(at([16.1, 2.9]).position, [16, 3]);
  assert.equal(at([75, 90]), null);
});

test('extension, parallel and perpendicular produce constrained endpoints', () => {
  const {at, snap} = setup(line('a', [0, 0], [7, 0]));
  at([6, .1]);
  const extension = at([9, .02]);
  assert.equal(extension.kind, 'extension');
  assert.deepEqual(extension.position, [9, 0]);
  let candidate = at([10, 5.1], [3, 5]);
  for (let i = 0; i < 8 && candidate?.kind !== 'parallel'; i++) candidate = snap.cycle();
  assert.equal(candidate?.kind, 'parallel');
  assert.deepEqual(candidate.position, [10, 5]);
  candidate = at([3.05, 4], [3, -5]);
  for (let i = 0; i < 8 && candidate?.kind !== 'perpendicular'; i++) candidate = snap.cycle();
  assert.equal(candidate?.kind, 'perpendicular');
  assert.deepEqual(candidate.position, [3, 4]);
  assert.equal(at([7.1, 0], undefined, {disabled: true}), null);
});

test('actual tangency is offered only for an exterior starting point', () => {
  const {snap, at} = setup(circle('c', [0, 0], 20));
  const start = [15, 0];
  const x = 100 / 15;
  const target = [x, Math.sqrt(100 - x ** 2)];
  const find = origin => {
    let hit = at([target[0] + .05, target[1]], origin);
    for (let i = 0; i < 8 && hit?.kind !== 'tangent'; i++) hit = snap.cycle();
    return hit;
  };
  const tangent = find(start);
  assert.equal(tangent.kind, 'tangent');
  assert.ok(Math.abs(Math.hypot(...tangent.position) - 10) < 1e-9);
  const [a, b] = tangent.position;
  assert.ok(Math.abs(a * (a - start[0]) + b * (b - start[1])) < 1e-9);
  assert.notEqual(find([5, 0])?.kind, 'tangent');
});
