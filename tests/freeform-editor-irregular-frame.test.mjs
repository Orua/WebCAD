import assert from 'node:assert/strict';
import test from 'node:test';
import { createIrregularFrameCage } from '../src/modeling/freeform-editor/irregular-frame.js';
import { periodicQuadLimitBounds } from '../src/modeling/freeform-editor/periodic-quad-cage.js';
import { validateSubdCage } from '../src/subd-catmark.js';

test('the irregular frame provides a true editable ring and meets its millimeter envelope on the regular limit basis', () => {
  const cage = createIrregularFrameCage();
  const topology = validateSubdCage(cage);
  assert.equal(cage.faces.length, 64);
  assert.equal(cage.vertices.length - topology.edgeFaces.size + cage.faces.length, 0);
  assert.ok(topology.vertexFaces.every(faces => faces.length === 4));
  const bounds = periodicQuadLimitBounds(cage, 48);
  const widths = bounds.max.map((v, i) => v - bounds.min[i]);
  assert.ok(widths.every((value, i) => Math.abs(value - [30, 22, 4][i]) < 0.003));
  const changed = createIrregularFrameCage({ holeRatio: 0.52, widthMm: 32 });
  assert.deepEqual(changed.faces, cage.faces);
  assert.notDeepEqual(changed.vertices, cage.vertices);
  assert.throws(() => createIrregularFrameCage({ holeRatio: 0 }), /孔比例/);
  console.log(JSON.stringify({ widthMm: widths[0], lengthMm: widths[1], thicknessMm: widths[2] }));
});