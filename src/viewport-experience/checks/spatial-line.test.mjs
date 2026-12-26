import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Quaternion, Vector3} from 'three';
import {confirmSpatialSnap, resolveSpatialPoint, spatialLineMetrics, spatialLineSpec} from '../drafting/spatial-line.js';

const frame = {origin: [2, 3, 7], quaternion: [Math.SQRT1_2, 0, 0, Math.SQRT1_2]};
const near = (a, b) => a.forEach((value, index) => assert.ok(Math.abs(value - b[index]) < 1e-9));

test('rotated local deltas, world endpoints and signed relative directions leave the work plane', () => {
  const start = [5, -4, 3];
  const end = resolveSpatialPoint({frame, start, mode: 'localDelta', values: ['4', '6', '3']});
  near(end, [9, -7, 9]);
  near(resolveSpatialPoint({frame, mode: 'world', values: ['-2', '1', '7']}), [-2, 1, 7]);
  const relative = resolveSpatialPoint({frame, start, mode: 'relative', values: [12, -45, -15],
    previous: {azimuthDeg: 80, elevationDeg: 10}});
  const metrics = spatialLineMetrics(start, relative, frame);
  near([metrics.lengthMm, metrics.azimuthDeg, metrics.elevationDeg], [12, 35, -5]);
  assert.throws(() => resolveSpatialPoint({frame, start, mode: 'relative', values: [12, -45, -15]}), /基准/);
});

test('a world segment becomes one exact analytic line recipe, including a near-vertical segment', () => {
  for (const end of [[11, 2, 29], [1, 2, 29]]) {
    const start = [1, 2, 3];
    const shape = spatialLineSpec(start, end, frame, 'line-id');
    assert.equal(shape.params.entities[0].type, 'line');
    assert.deepEqual(shape.placement.frame.origin, start);
    const [length] = shape.params.entities[0].endMm;
    const b = new Vector3(length, 0, 0).applyQuaternion(new Quaternion(...shape.placement.frame.quaternion))
      .add(new Vector3(...start)).toArray();
    near(b, end);
  }
  assert.throws(() => spatialLineSpec([0, 0, 0], [0, 0, 0], frame, 'line-id'), /长度/);
});

test('visual snap is confirmed from the same exact edge and document revision', async () => {
  const context = {documentInstanceId: 'doc', expectedRevision: 4};
  const candidate = {type: 'endpoint', edgeId: 21, bodyId: 'body', world: [1, 2, 3]};
  const api = {queryGeometry: async () => ({status: 'read',
    context: {documentInstanceId: 'doc', revision: 4},
    items: [{topologyId: 21, startPoint: [1, 2, 3], endPoint: [4, 5, 6]}]})};
  assert.deepEqual(await confirmSpatialSnap(api, context, candidate, () => true), [1, 2, 3]);
  await assert.rejects(confirmSpatialSnap(api, context, candidate, () => false), /已变化/);
  await assert.rejects(confirmSpatialSnap(api, context, {...candidate, world: [1.01, 2, 3]}, () => true), /不一致/);
});
