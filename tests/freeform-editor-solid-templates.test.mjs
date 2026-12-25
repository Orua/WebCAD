import assert from 'node:assert/strict';
import test from 'node:test';
import { refineCatmullClark, validateSubdCage } from '../src/subd-catmark.js';
import { smoothCageLimitBounds } from '../src/modeling/freeform-editor/solid-cage-templates.js';
import { createFreeformTemplateCage, FREEFORM_CAGE_TEMPLATES } from '../src/modeling/freeform-editor/templates.js';

function section(refined, axis, coordinate, extents) {
  const projected = [];
  for (const key of refined.edgeFaces.keys()) {
    const [a, b] = key.split(':').map(Number).map(i => refined.vertices[i]);
    if (a[axis] === coordinate) projected.push(a[extents]);
    if (b[axis] === coordinate) projected.push(b[extents]);
    if ((a[axis] - coordinate) * (b[axis] - coordinate) < 0) {
      const t = (coordinate - a[axis]) / (b[axis] - a[axis]);
      projected.push(a[extents] + t * (b[extents] - a[extents]));
    }
  }
  assert.ok(projected.length > 4);
  return { min: Math.min(...projected), max: Math.max(...projected), span: Math.max(...projected) - Math.min(...projected) };
}

function verifySolidTemplate(id) {
  const cage = createFreeformTemplateCage(id);
  const topology = validateSubdCage(cage);
  const template = FREEFORM_CAGE_TEMPLATES.find(value => value.id === id);
  const bounds = smoothCageLimitBounds(cage, 3);
  const measured = bounds.max.map((value, i) => value - bounds.min[i]);
  assert.equal(cage.vertices.length, 42);
  assert.equal(cage.faces.length, 40);
  assert.equal(cage.vertices.length - topology.edgeFaces.size + cage.faces.length, 2);
  const { widthMm, lengthMm, thicknessMm } = template.defaults;
  assert.ok(measured.every((value, i) => Math.abs(value - [widthMm, lengthMm, thicknessMm][i]) < 0.035));
  return { refined: refineCatmullClark(cage, 3), measured };
}

test('waterdrop provides a closed fuller base and measurable tapered tip', () => {
  const { refined, measured } = verifySolidTemplate('waterdrop');
  const base = section(refined, 1, -7, 0), tip = section(refined, 1, 7, 0);
  assert.ok(base.span > tip.span * 1.25);
  console.log(JSON.stringify({ id: 'waterdrop', dimensionsMm: measured, baseMm: base.span, tipMm: tip.span }));
});

test('pebble provides a closed low profile with unequal side sections', () => {
  const { refined, measured } = verifySolidTemplate('pebble');
  const negative = section(refined, 0, -7, 1), positive = section(refined, 0, 7, 1);
  assert.ok(positive.span - negative.span > 0.5);
  assert.ok(measured[2] < measured[0] * 0.25);
  console.log(JSON.stringify({ id: 'pebble', dimensionsMm: measured, negativeMm: negative.span, positiveMm: positive.span }));
});

test('moon provides a closed crescent with two ends and an open concave side', () => {
  const { refined, measured } = verifySolidTemplate('crescentMoon');
  const center = section(refined, 1, 0, 0), lower = section(refined, 1, -10, 0), upper = section(refined, 1, 10, 0);
  assert.ok(center.min > 0);
  assert.ok(lower.min < -7 && upper.min < -7);
  console.log(JSON.stringify({ id: 'crescentMoon', dimensionsMm: measured, concaveX: [lower.min, center.min, upper.min] }));
});

test('the unified template catalog offers stable option keys and rejects unknown IDs', () => {
  assert.deepEqual(FREEFORM_CAGE_TEMPLATES.map(item => item.id), ['naturalFlower', 'irregularFrame', 'waterdrop', 'pebble', 'crescentMoon']);
  for (const template of FREEFORM_CAGE_TEMPLATES) {
    assert.deepEqual(template.fields.map(([key]) => key).sort(), Object.keys(template.defaults).sort());
  }
  assert.throws(() => createFreeformTemplateCage('__proto__'), /未知自由造型模板/);
});