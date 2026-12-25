import assert from 'node:assert/strict';
import test from 'node:test';
import { createIrregularFrameCage } from '../src/modeling/freeform-editor/irregular-frame.js';
import { periodicQuadLimitBounds, samplePeriodicQuadLimit } from '../src/modeling/freeform-editor/periodic-quad-cage.js';
import { validateSubdCage } from '../src/subd-catmark.js';

function centralSections(cage, axis) {
  const transverse = 1 - axis;
  const sides = { negative: [], positive: [] };
  for (let j = 0; j < 128; j++) {
    const ring = j / 32;
    for (let sector = 0; sector < 16; sector++) {
      let low = sector, high = sector + 1;
      const entry = samplePeriodicQuadLimit(cage, low, ring)[transverse];
      if (entry * samplePeriodicQuadLimit(cage, high, ring)[transverse] > 0) continue;
      for (let k = 0; k < 30; k++) {
        const mid = (low + high) / 2;
        if (entry * samplePeriodicQuadLimit(cage, mid, ring)[transverse] > 0) low = mid;
        else high = mid;
      }
      const point = samplePeriodicQuadLimit(cage, (low + high) / 2, ring);
      sides[point[axis] < 0 ? 'negative' : 'positive'].push(point);
    }
  }
  return Object.values(sides).map(points => {
    assert.equal(points.length, 128);
    const radial = points.map(point => point[axis]), z = points.map(point => point[2]);
    return { widthMm: Math.max(...radial) - Math.min(...radial), heightMm: Math.max(...z) - Math.min(...z) };
  });
}

test('irregular frame provides an editable annulus with the specified plan envelope and local cross-section', () => {
  const cage = createIrregularFrameCage();
  const topology = validateSubdCage(cage);
  assert.equal(cage.faces.length, 64);
  assert.equal(cage.vertices.length - topology.edgeFaces.size + cage.faces.length, 0);
  assert.ok(topology.vertexFaces.every(faces => faces.length === 4));

  const bounds = periodicQuadLimitBounds(cage, 48);
  const dimensions = bounds.max.map((v, i) => v - bounds.min[i]);
  assert.ok(Math.abs(dimensions[0] - 35) < 0.003 && Math.abs(dimensions[1] - 25) < 0.003);
  assert.ok(dimensions[2] > 4, 'varied height along the ring raises the global envelope above the local thickness');

  const widths = [];
  for (let i = 0; i < 256; i++) {
    const u = i / 16;
    const outer = samplePeriodicQuadLimit(cage, u, 1), inner = samplePeriodicQuadLimit(cage, u, 3);
    const top = samplePeriodicQuadLimit(cage, u, 0), bottom = samplePeriodicQuadLimit(cage, u, 2);
    widths.push(Math.hypot(outer[0] - inner[0], outer[1] - inner[1]));
    assert.ok(Math.abs(top[2] - bottom[2] - 4) < 1e-10);
  }
  const widthRange = [Math.min(...widths), Math.max(...widths)];
  assert.ok(widthRange.every(width => Math.abs(width - 4) < 0.15));
  const sections = { x: centralSections(cage, 0), y: centralSections(cage, 1) };
  for (const { widthMm, heightMm } of [...sections.x, ...sections.y]) {
    assert.ok(Math.abs(widthMm - 4) < 0.3);
    assert.ok(Math.abs(heightMm - 4) < 0.003);
  }
  console.log(JSON.stringify({ dimensions, widthRange, sections }));
});

test('dimensions and physical section width are independent controls with stable topology', () => {
  const base = createIrregularFrameCage();
  const changed = createIrregularFrameCage({ sectionWidthMm: 4.4, widthMm: 32 });
  assert.deepEqual(changed.faces, base.faces);
  assert.notDeepEqual(changed.vertices, base.vertices);
  assert.throws(() => createIrregularFrameCage({ sectionWidthMm: 18 }), /贯通的中心开口/);
});