import assert from 'node:assert/strict';
import test from 'node:test';
import { validateSubdCage } from '../src/subd-catmark.js';
import {
  createNaturalFlowerCage, NATURAL_FLOWER_DEFAULTS, naturalFlowerLimitBounds,
} from '../src/modeling/freeform-editor/natural-flower.js';

const span = (bounds, axis) => bounds.max[axis] - bounds.min[axis];

test('natural flower is a deterministic closed regular quad ring with four uneven lobes and a central opening', () => {
  const cage = createNaturalFlowerCage();
  assert.deepEqual(cage, createNaturalFlowerCage(NATURAL_FLOWER_DEFAULTS));
  const topology = validateSubdCage(cage);
  assert.equal(cage.vertices.length, 64);
  assert.equal(cage.faces.length, 64);
  assert.equal(cage.vertices.length - topology.edgeFaces.size + cage.faces.length, 0, 'closed connected ring has genus one');
  assert.ok(topology.vertexFaces.every(faces => faces.length === 4));

  const rim = cage.vertices.slice(16, 32);
  const radius = index => Math.hypot(...rim[index].slice(0, 2));
  for (const sector of [0, 4, 8, 12]) {
    assert.ok(radius(sector) > radius((sector + 2) % 16) + 2.5);
    assert.ok(radius(sector) > radius((sector + 14) % 16) + 2.5);
  }
  const heights = [0, 4, 8, 12].map(index => cage.vertices[index][2]);
  assert.equal(new Set(heights.map(height => height.toFixed(2))).size, 4, 'all four crown heights are distinct at 0.01 mm resolution');
  assert.ok(cage.vertices[1][2] < cage.vertices[15][2], 'top ring includes a localized groove');
  const inner = cage.vertices.slice(48);
  assert.ok(inner.every(([x, y]) => Math.hypot(x, y) > 1));
});

test('a denser bicubic grid verifies 25 × 25 × 5.8 mm and independent user dimensions keep editable topology', () => {
  const base = createNaturalFlowerCage();
  const bounds = naturalFlowerLimitBounds(base, 48);
  for (const [axis, dimension] of [25, 25, 5.8].entries()) assert.ok(Math.abs(span(bounds, axis) - dimension) < 0.005);
  assert.ok(Math.abs(bounds.min[2]) < 0.005);

  const varied = createNaturalFlowerCage({ widthMm: 30, lengthMm: 22, thicknessMm: 4.5 });
  assert.deepEqual(varied.faces, base.faces);
  const actual = naturalFlowerLimitBounds(varied, 48);
  for (const [axis, dimension] of [30, 22, 4.5].entries()) assert.ok(Math.abs(span(actual, axis) - dimension) < 0.005);
  assert.throws(() => createNaturalFlowerCage({ holeRatio: 0 }), /中心孔比例/);
  console.log(JSON.stringify({ bounds, dimensionsMm: [0, 1, 2].map(axis => span(bounds, axis)), faces: base.faces.length }));
});