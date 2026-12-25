import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeOperationParams } from '../src/operation-registry.js';
import { evaluateDocumentParameters } from '../src/named-parameters.js';
import { buildParameterEditorPatch, listBindableParameterFields } from '../src/modeling/freeform-editor/parameter-fields.js';
import { showParameterEditor } from '../src/ui/freeform/parameter-editor.js';

const measure = (value, unit = 'mm') => ({ value, unit });
const feature = (id, op, params, expressions) => ({ id, op, params, refs: [], ...(expressions ? { expressions } : {}) });
const paths = feature => listBindableParameterFields(feature).map(item => item.path);

test('picker exposes existing contracted dimensions and never topology or angle indices', () => {
  const examples = [
    [feature('shape', 'sketchProfile', {
      entities: [
        { id: 'line', type: 'line', startMm: [0, 0], endMm: [3, 0], unregistered: 6 },
        { id: 'arc', type: 'arc3', startMm: [3, 0], midMm: [4, 1], endMm: [3, 2] },
      ],
    }), ['entities.0.startMm.0', 'entities.0.startMm.1', 'entities.0.endMm.0', 'entities.0.endMm.1',
      'entities.1.startMm.0', 'entities.1.startMm.1', 'entities.1.midMm.0', 'entities.1.midMm.1',
      'entities.1.endMm.0', 'entities.1.endMm.1']],
    [feature('extrude', 'profileExtrude', { distanceMm: 5, direction: 1 }), ['distanceMm']],
    [feature('hole', 'faceHole', { faceId: 2, radius: 1, point: [3, 4, 6] }), ['radius', 'point.0', 'point.1', 'point.2']],
    [feature('edge', 'chamfer', { edgeIds: [2], distance: 0.6, distance2: 0.8, angleDeg: 30, referenceFaceId: 1 }), ['distance', 'distance2']],
    [feature('radius', 'fillet', { edgeIds: [2], radius: { minMm: 0.2, maxMm: 0.8 } }), []],
    [feature('cage', 'subdBody', { cage: { vertices: [[1, 2, 3]], faces: [[0, 1, 2, 3]], creases: [{ edge: [0, 1], sharpness: 0.5 }] } }),
      ['cage.vertices.0.0', 'cage.vertices.0.1', 'cage.vertices.0.2']],
  ];
  for (const [input, expected] of examples) assert.deepEqual(paths(input), expected, input.id);
  const template = feature('preset', 'subdBody', {
    cage: { template: 'curvedRibbon', widthMm: 16, lengthMm: 36, bendDeg: 70, rise: 0.28, bogus: 4, shapeVersion: 2 },
  });
  const fields = listBindableParameterFields(template);
  assert.deepEqual(fields.map(item => [item.path, item.unit]), [['cage.widthMm', 'mm'], ['cage.lengthMm', 'mm'], ['cage.rise', 'scalar']]);
  assert.ok(fields.every(item => /[\p{Script=Han}]/u.test(item.label)));
  assert.equal(typeof showParameterEditor, 'function');
});

test('binding and definition patches preserve untouched expressions and use only explicit deletion', () => {
  const state = {
    parameters: { plateWidth: measure(40), radius: measure(2), quotient: measure('8 / 2', 'scalar') },
    features: [
      feature('plate', 'box', { width: 40, depth: 20, height: 3 }, { width: 'plateWidth' }),
      feature('bevel', 'chamfer', { edgeIds: [2], distance: 0.5 }, { 'edgeIds.0': 'radius' }),
    ],
  };
  const result = buildParameterEditorPatch(state, {
    definitions: [
      { name: 'plateWidth', originalName: 'plateWidth', text: '63.5', unit: 'mm' },
      { name: 'radius', originalName: 'radius', text: '', unit: 'mm', removed: true },
      { name: 'quotient', originalName: 'quotient', text: '8 / 2', unit: 'scalar' },
      { name: '', text: '', unit: 'mm' },
    ],
    bindingRows: [
      { featureId: 'plate', path: 'width', expression: 'plateWidth' },
      { featureId: 'plate', path: 'depth', expression: 'plateWidth / 2' },
      { featureId: 'bevel', path: 'edgeIds.0', expression: 'radius', removed: true },
    ],
  });
  assert.deepEqual(result, {
    parameters: { plateWidth: measure(63.5), radius: null },
    bindings: { plate: { depth: 'plateWidth / 2' }, bevel: { 'edgeIds.0': null } },
  });
  assert.equal(state.parameters.plateWidth.value, 40);
  assert.equal(state.features[1].expressions['edgeIds.0'], 'radius');
});

test('blank drafts do not become numbers or deletion and numeric expressions remain strings', () => {
  const state = { parameters: {}, features: [feature('plate', 'box', { width: 20, depth: 14, height: 7 })] };
  const patch = rows => buildParameterEditorPatch(state, { definitions: [], bindingRows: rows });
  assert.throws(() => patch([{ featureId: 'plate', path: 'width', expression: '   ' }]), /表达式/);
  assert.throws(() => patch([{ featureId: 'plate', path: '__proto__', expression: '1' }]), /只能解除/);
  assert.deepEqual(patch([{ featureId: 'plate', path: 'width', expression: '1.25' }]).bindings, { plate: { width: '1.25' } });
  for (const text of ['', '1e999', '1e-999']) {
    assert.throws(() => buildParameterEditorPatch(state, { definitions: [{ name: 'width', unit: 'mm', text }], bindingRows: [] }), /输入|范围/);
  }
  assert.throws(() => buildParameterEditorPatch(state, { definitions: [
    { name: 'width', unit: 'mm', text: '40' }, { name: 'width', unit: 'scalar', text: '2' },
  ], bindingRows: [] }), /重复/);
});

test('selected cage and sketch fields evaluate through the existing parameter engine', () => {
  const entities = [{ id: 'rect', type: 'rectangle', originMm: [0, 0], widthMm: 20, heightMm: 10 }];
  const sketch = feature('sketch', 'sketchProfile', {
    profileVersion: 1, entities, loops: [{ id: 'outer', edges: [{ entityId: 'rect', reversed: false }] }],
    regions: [{ id: 'shape', outerLoopId: 'outer', holeLoopIds: [] }], output: 'face',
  });
  const cage = feature('cage', 'subdBody', normalizeOperationParams('subdBody', {
    cage: { template: 'irregularFrame', widthMm: 35, lengthMm: 25, sectionWidthMm: 4, irregularity: 0.5 },
  }));
  const state = { parameters: {}, features: [sketch, cage] };
  const { parameters, bindings } = buildParameterEditorPatch(state, {
    definitions: [{ name: 'plateWidth', text: '42', unit: 'mm' }, { name: 'aspect', text: '0.7', unit: 'scalar' }],
    bindingRows: [
      { featureId: 'sketch', path: 'entities.0.widthMm', expression: 'plateWidth' },
      { featureId: 'cage', path: 'cage.widthMm', expression: 'plateWidth' },
      { featureId: 'cage', path: 'cage.irregularity', expression: 'aspect' },
    ],
  });
  const evaluated = evaluateDocumentParameters({ parameters, features: state.features.map(item => ({ ...item, expressions: bindings[item.id] })) });
  assert.equal(evaluated.features[0].params.entities[0].widthMm, 42);
  assert.equal(evaluated.features[1].params.cage.widthMm, 42);
  assert.equal(evaluated.features[1].params.cage.irregularity, 0.7);
});