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
  assert.equal(template.topology.vertexCount, cage.vertices.length);
  assert.equal(template.topology.faceCount, cage.faces.length);
  assert.equal(template.topology.extraordinaryVertexCount, topology.vertexFaces.filter(faces => faces.length !== 4).length);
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
  assert.deepEqual(FREEFORM_CAGE_TEMPLATES.map(item => item.id), ['roundedBlock', 'pebble', 'waterdrop', 'naturalPetal',
    'asymmetricLeaf', 'curvedRibbon', 'irregularFrame', 'domedPlaque', 'crescentMoon', 'naturalFlower']);
  for (const template of FREEFORM_CAGE_TEMPLATES) {
    assert.deepEqual(template.fields.map(([key]) => key).sort(), Object.keys(template.defaults).sort());
    assert.deepEqual(Object.keys(template.ranges).sort(), Object.keys(template.defaults).sort());
  }
  assert.throws(() => createFreeformTemplateCage('__proto__'), /未知自由造型模板/);
});


function heightSection(refined, x, y) {
  const heights = [];
  for (const f of refined.faces) {
    for (const ids of [[f[0], f[1], f[2]], [f[0], f[2], f[3]]]) {
      const [a, b, c] = ids.map(id => refined.vertices[id]);
      const determinant = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
      if (Math.abs(determinant) < 1e-10) continue;
      const u = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / determinant;
      const v = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / determinant;
      const w = 1 - u - v;
      if (Math.min(u, v, w) >= -1e-8) heights.push(u * a[2] + v * b[2] + w * c[2]);
    }
  }
  assert.ok(heights.length >= 2);
  return { min: Math.min(...heights), max: Math.max(...heights) };
}

test('rounded block keeps wide shoulder sections and rounds the corners', () => {
  const { refined, measured } = verifySolidTemplate('roundedBlock');
  const center = section(refined, 1, 0, 0), shoulder = section(refined, 1, 7, 0), corner = section(refined, 1, 9, 0);
  assert.ok(shoulder.span > center.span * 0.9);
  assert.ok(corner.span < center.span * 0.88);
  assert.ok(heightSection(refined, 9, 7).max < heightSection(refined, 0, 0).max - 0.7);
  console.log(JSON.stringify({ id: 'roundedBlock', dimensionsMm: measured, centerMm: center.span, shoulderMm: shoulder.span, cornerMm: corner.span }));
});

test('asymmetric leaf narrows at both ends with an offset tip and raised middle', () => {
  const { refined, measured } = verifySolidTemplate('asymmetricLeaf');
  const center = section(refined, 1, 0, 0), root = section(refined, 1, -12, 0), tip = section(refined, 1, 12, 0);
  assert.ok(root.span < center.span * 0.8 && tip.span < center.span * 0.8);
  assert.ok((tip.min + tip.max - root.min - root.max) / 2 > 0.8);
  assert.ok(heightSection(refined, 0, 0).max > heightSection(refined, 4, 0).max + 0.15);
  console.log(JSON.stringify({ id: 'asymmetricLeaf', dimensionsMm: measured, rootMm: root.span, tipMm: tip.span }));
});

test('curved ribbon shifts both ends while retaining a wide thin belt', () => {
  const { refined, measured } = verifySolidTemplate('curvedRibbon');
  const middle = section(refined, 1, 0, 0), start = section(refined, 1, -13, 0), end = section(refined, 1, 13, 0);
  const midpoint = span => (span.min + span.max) / 2;
  assert.ok(midpoint(start) - midpoint(middle) > 1.5 && midpoint(end) - midpoint(middle) > 1.5);
  assert.ok(start.span > middle.span * 0.8 && measured[2] < measured[1] * 0.15);
  console.log(JSON.stringify({ id: 'curvedRibbon', dimensionsMm: measured, centerShiftMm: midpoint(end) - midpoint(middle) }));
});

test('the plaque top has a stronger crown than the bottom', () => {
  const { refined, measured } = verifySolidTemplate('domedPlaque');
  const center = heightSection(refined, 0, 0), edge = heightSection(refined, 8, 0);
  assert.ok(center.max - edge.max > 0.55);
  assert.ok(center.max - edge.max > 2 * (edge.min - center.min));
  console.log(JSON.stringify({ id: 'domedPlaque', dimensionsMm: measured, topRiseMm: center.max - edge.max, bottomRiseMm: edge.min - center.min }));
});

test('a single natural petal has a narrower root and a curled, higher lobe', () => {
  const { refined, measured } = verifySolidTemplate('naturalPetal');
  const root = section(refined, 1, -7, 0), tip = section(refined, 1, 7, 0);
  const rootHeight = heightSection(refined, 0, -6), tipHeight = heightSection(refined, 0, 6);
  assert.ok(tip.span > root.span * 1.5);
  assert.ok(tipHeight.max - rootHeight.max > 0.8);
  console.log(JSON.stringify({ id: 'naturalPetal', dimensionsMm: measured, rootMm: root.span, lobeMm: tip.span, curlMm: tipHeight.max - rootHeight.max }));
});