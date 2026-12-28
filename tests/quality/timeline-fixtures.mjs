import assert from 'node:assert/strict';
import * as cad from 'replicad';
import {CadKernel} from '../../src/cad-kernel.js';
import {createReferenceSystem} from '../../src/work-frame.js';
import {validateMaterialSettings} from '../../src/material-density.js';
import {commit, measure, recipe} from '../../scripts/quality/geometry.mjs';
import {measureExact} from '../freeform-exchange.mjs';

export const fixtureNames = ['plate', 'array', 'ring'];
export const states = [0, 1, 2];
const holeGoal = (name, state) => ({
  op: 'faceHole', output: name === 'plate' ? 'single' : 'linearPattern',
  width: state ? 38 : 32, depth: 24, height: 10, x: name === 'plate' && state === 2 ? 13 : 8,
  y: 10, size: 1.25, count: name === 'array' && state === 2 ? 3 : 2, pitch: 48,
});
const ringGoal = state => ({kind: 'ring', innerDiameter: state ? 28 : 24, sectionSize: state === 2 ? 4 : 3});
export const emptyProject = name => ({
  version: 4, documentId: 'timeline-' + name, name, imports: {}, features: [],
  binaryAssets: {}, compiledArtifacts: {}, referenceSystem: createReferenceSystem(),
  materialSettings: validateMaterialSettings(), hidden: [], appearance: {}, colors: {},
  renderFinish: null, workbenches: {}, workbenchDefinitions: {},
});

export async function freshProject(kernel, name, state) {
  const project = emptyProject(name);
  project.features = name === 'ring'
    ? [{id: 'ring', op: 'quickModel', refs: [], params: ringGoal(state)}]
    : (await recipe(kernel, holeGoal(name, state))).features;
  return commit(kernel, project);
}

export async function editedProject(kernel, previous, name, state) {
  const next = structuredClone(previous);
  if (name === 'ring') Object.assign(next.features[0].params, ringGoal(state));
  else {
    const goal = holeGoal(name, state);
    next.features[0].params.width = goal.width;
    if (name === 'plate' && state === 2) next.features[1].params.point = [goal.x, goal.y, goal.height];
    if (name === 'array') next.features[2].params.count = goal.count;
  }
  return commit(kernel, next);
}

const near = (a, b, label) => assert.ok(Number.isFinite(a) && Math.abs(a - b) < 1e-4,
  `${label}: actual=${a} expected=${b}`);
const point = (a, b, label) => b.forEach((value, i) => near(a[i], value, label + '[' + i + ']'));
export async function metrics(kernel, document, name, state) {
  if (name !== 'ring') {
    const {solidCount, volume, bounds, bores} = await measure(kernel, document, holeGoal(name, state));
    return {solidCount, volume, bounds, holes: bores};
  }
  const shape = kernel.activeShape('ring');
  const {solidCount, volume, bounds, valid, closed} = measureExact(kernel, shape);
  const {innerDiameter, sectionSize} = ringGoal(state);
  const r = sectionSize / 2, centerRadius = innerDiameter / 2 + r;
  assert.ok(valid && closed);
  assert.equal(solidCount, 1);
  near(volume, 2 * Math.PI ** 2 * centerRadius * r ** 2, 'ring volume');
  point(bounds.min, [-centerRadius - r, -centerRadius - r, -r], 'ring min');
  point(bounds.max, [centerRadius + r, centerRadius + r, r], 'ring max');
  const axis = cad.makeLine([0, 0, -2 * r], [0, 0, 2 * r]);
  let clearance;
  try {
    clearance = cad.measureDistanceBetween(shape, axis);
    near(clearance, innerDiameter / 2, 'central opening radial clearance');
  } finally {
    axis.delete();
  }
  return {solidCount, volume, bounds, holes: [[0, 0, 0]], clearance};
}

export async function verifyAgainstFresh(oc, document, name, state) {
  const restored = new CadKernel(oc), fresh = new CadKernel(oc);
  try {
    const expected = await freshProject(fresh, name, state);
    const dependencyChain = doc => doc.features.map(({id, op, refs}) => ({id, op, refs}));
    assert.deepEqual(dependencyChain(document), dependencyChain(expected));
    const actual = await metrics(restored, await commit(restored, document), name, state);
    const goal = await metrics(fresh, expected, name, state);
    assert.equal(actual.solidCount, goal.solidCount);
    near(actual.volume, goal.volume, 'reopened vs fresh volume');
    point(actual.bounds.min, goal.bounds.min, 'reopened vs fresh min');
    point(actual.bounds.max, goal.bounds.max, 'reopened vs fresh max');
    assert.equal(actual.holes.length, goal.holes.length);
    actual.holes.forEach((hole, i) => point(hole, goal.holes[i], 'reopened vs fresh hole'));
    if (name === 'ring') near(actual.clearance, goal.clearance, 'reopened vs fresh ring clearance');
    return {dependencies: dependencyChain(document), ...actual};
  } finally {
    restored.dispose();
    fresh.dispose();
  }
}
