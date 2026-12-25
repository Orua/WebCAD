import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as cad from 'replicad';
import init from 'replicad-opencascadejs';
import { CadKernel } from '../src/cad-kernel.js';
import { captureFeatureReferences, rebindFeatureReferences } from '../src/modeling/feature-references/feature.js';
import { captureHolePointSupport, followHolePoint } from '../src/modeling/feature-references/follow-face.js';
import { inspectReferenceGeometry } from '../src/modeling/feature-references/geometry.js';

const oc = await init({ wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url)) });
const doc = features => ({ version: 2, imports: {}, features });
const box = height => ({ id: 'plate', op: 'box', params: { width: 30, depth: 20, height }, refs: [] });
const near = (a, b) => Math.abs(a - b) < 1e-7;
function makeHole(point, faceId, placement) {
  return { id: 'bore', op: 'faceHole', refs: ['plate'], params: { point, faceId, radius: 1.5, through: true, followFace: true },
    ...(placement ? { placement } : {}) };
}
function captured(feature, geometry) {
  const record = captureFeatureReferences(geometry, { sourceFeatureId: 'plate', params: feature.params, paths: [['faceId']] });
  const holePointSupport = captureHolePointSupport(feature, geometry, record);
  return { ...feature, topologyReferences: { ...record, ...(holePointSupport ? { holePointSupport } : {}) } };
}
function resolve(feature, geometry) {
  return rebindFeatureReferences(geometry, feature.topologyReferences, { sourceFeatureId: 'plate', params: feature.params }).params;
}

test('a real face hole follows z=8 to z=10 with unchanged XY and produces the expected through bore', async () => {
  const kernel = new CadKernel(oc);
  try {
    await kernel.rebuild(doc([box(8)]));
    const before = inspectReferenceGeometry(kernel.shapes.get('plate'), cad);
    const top = before.faces.find(f => f.role === 'plane:2:max');
    const feature = captured(makeHole([7, 9, 8], top.id), before);
    assert.ok(feature.topologyReferences.holePointSupport);
    assert.equal(followHolePoint(feature, feature.params, before), null);

    await kernel.rebuild(doc([box(10)]));
    const after = inspectReferenceGeometry(kernel.shapes.get('plate'), cad);
    const resolved = resolve(feature, after);
    assert.equal(after.faces[resolved.faceId].role, 'plane:2:max');
    const old = resolve(feature, after);
    const { followFace, ...oldKernelParams } = old;
    await assert.rejects(
      kernel.rebuild(doc([box(10), { ...feature, params: oldKernelParams }])),
      /孔中心不在所选平面/,
    );
    const point = followHolePoint(feature, resolved, after);
    assert.deepEqual(point, [7, 9, 10]);
    assert.deepEqual(feature.params.point, [7, 9, 8]);
    const { bodies } = await kernel.rebuild(doc([box(10), { ...feature, params: { ...oldKernelParams, point } }]));
    const bore = bodies.find(body => body.id === 'bore');
    assert.equal(bore.solidCount, 1);
    assert.ok(near(bore.volume, 6000 - Math.PI * 1.5 ** 2 * 10));
    const cylinder = (await kernel.queryGeometry('bore', 'face', { surfaceType: 'cylinder' })).items;
    assert.equal(cylinder.length, 1);
    assert.ok(near(cylinder[0].cylinder.origin[0], 7) && near(cylinder[0].cylinder.origin[1], 9));
    console.log(JSON.stringify({ beforePoint: feature.params.point, afterPoint: point, volumeMm3: bore.volume, removedMm3: 6000 - bore.volume }));
  } finally { kernel.dispose(); }
});

test('plane support uses frozen local frame coordinates on an inclined real BRep', () => {
  const kernel = new CadKernel(oc);
  const angle = 37, radians = angle * Math.PI / 180;
  const low = cad.makeBox([0, 0, 0], [30, 20, 8]).rotate(angle, [0, 0, 0], [1, 0, 0]);
  const high = cad.makeBox([0, 0, 0], [30, 20, 10]).rotate(angle, [0, 0, 0], [1, 0, 0]);
  try {
    const before = inspectReferenceGeometry(low, cad), after = inspectReferenceGeometry(high, cad);
    const top = before.faces.find(face => face.normal && near(face.normal[1], -Math.sin(radians)) && near(face.normal[2], Math.cos(radians)));
    const placement = { frameSnapshot: { origin: [0, 0, 0], quaternion: [Math.sin(radians / 2), 0, 0, Math.cos(radians / 2)] } };
    const feature = captured(makeHole([5, 9, 8], top.id, placement), before);
    assert.ok(feature.topologyReferences.holePointSupport);
    const resolved = resolve(feature, after);
    const point = followHolePoint(feature, resolved, after);
    assert.deepEqual(point.slice(0, 2), [5, 9]);
    assert.ok(near(point[2], 10));
    const changedFrame = { ...feature, placement: { frameSnapshot: { ...placement.frameSnapshot, origin: [1, 0, 0] } } };
    assert.equal(followHolePoint(changedFrame, resolved, after), null);
  } finally {
    [low, high].forEach(shape => shape.delete());
    kernel.dispose();
  }
});

test('manual moves, opt-out, missing evidence and normal-axis expressions never silently project', () => {
  const kernel = new CadKernel(oc);
  const low = cad.makeBox([0, 0, 0], [30, 20, 8]), high = cad.makeBox([0, 0, 0], [30, 20, 10]);
  try {
    const before = inspectReferenceGeometry(low, cad), after = inspectReferenceGeometry(high, cad);
    const top = before.faces.find(face => face.role === 'plane:2:max');
    const feature = captured(makeHole([7, 9, 8], top.id), before);
    const rebound = resolve(feature, after);
    const constrained = { ...feature, expressions: { 'point.2': 'thickness' } };
    assert.equal(followHolePoint(constrained, rebound, after), null);

    const tangent = { ...feature, params: { ...feature.params, point: [4, 9, 8] }, expressions: { 'point.0': 'margin' } };
    assert.deepEqual(followHolePoint(tangent, resolve(tangent, after), after), [4, 9, 10]);
    const manuallyMoved = { ...feature, params: { ...feature.params, point: [4, 9, 8] } };
    assert.equal(followHolePoint(manuallyMoved, resolve(manuallyMoved, after), after), null);
    assert.equal(followHolePoint(feature, { ...rebound, point: [4, 9, 8] }, after), null);

    const oldRecipe = { ...feature, topologyReferences: { ...feature.topologyReferences, holePointSupport: undefined } };
    assert.equal(followHolePoint(oldRecipe, rebound, after), null);
    const noOptIn = { ...feature, params: { ...feature.params, followFace: false } };
    assert.equal(followHolePoint(noOptIn, rebound, after), null);
    assert.equal(followHolePoint(feature, { ...rebound, faceId: after.faces.find(face => face.role === 'plane:2:min').id }, after), null);
    const missingAxis = [7, 9, 8];
    delete missingAxis[1];
    assert.equal(captured(makeHole(missingAxis, top.id), before).topologyReferences.holePointSupport, undefined);
    const initiallyInvalid = captured(makeHole([7, 9, 7.99], top.id), before);
    assert.equal(initiallyInvalid.topologyReferences.holePointSupport, undefined);
    assert.equal(followHolePoint(initiallyInvalid, resolve(initiallyInvalid, after), after), null);
  } finally {
    [low, high].forEach(shape => shape.delete());
    kernel.dispose();
  }
});