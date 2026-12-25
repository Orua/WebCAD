import test from 'node:test';
import assert from 'node:assert/strict';
import { patchDocumentParameters } from '../src/named-parameters.js';
import { SUBD_EXAMPLE } from '../src/subd-contract.js';
import { decodeProject, encodeProjectV4 } from '../src/project-container.js';
import { recordTimeline, restoreTimeline } from '../src/document-timeline.js';
import { validateProject } from '../src/document-validation.js';
import { createKernel, measureExact } from './freeform-exchange.mjs';

const mm = value => ({ value, unit:'mm' });
const scalar = value => ({ value, unit:'scalar' });
const box = () => ({ version:1, imports:{}, features:[{
  id:'box', op:'box', refs:[], params:{ width:10, depth:8, height:2 }
}] });
const crown = 'cage.vertices.6.2';

test('detach one existing binding at its pre-edit value while editing its shared dependency', () => {
  const initial = patchDocumentParameters(box(), {
    parameters:{ span:mm(20), gap:mm(2), inside:mm('span - gap') },
    bindings:{ box:{ width:'inside', depth:'span / 2', height:'gap' } }
  });
  const before = structuredClone(initial);
  const patch = { parameters:{ span:mm(30), inside:null }, bindings:{ box:{ width:null } } };
  const next = patchDocumentParameters(initial, patch);
  assert.deepEqual(next.features[0].params, { width:18, depth:15, height:2 });
  assert.deepEqual(next.features[0].expressions, { depth:'span / 2', height:'gap' });
  assert.deepEqual(next.parameters, { span:mm(30), gap:mm(2) });
  assert.deepEqual(initial, before);
  patch.parameters.span.value = 50;
  assert.equal(next.parameters.span.value, 30);
  // A saved numeric leaf may predate resolution of a loaded expression.
  initial.features[0].params.width = 5;
  const frozen = patchDocumentParameters(initial, { bindings:{ box:{ width:null } } });
  assert.equal(frozen.features[0].params.width, 18);
  assert.equal(initial.features[0].params.width, 5);
});

test('partial deletion, malformed requests and invalid units fail without altering any earlier edit', () => {
  const current = patchDocumentParameters(box(), {
    parameters:{ x:mm(12), y:mm('x / 2') }, bindings:{ box:{ width:'x', depth:'y' } }
  });
  const before = structuredClone(current);
  for (const [patch, code] of [
    [{ parameters:{ x:null }, bindings:{ box:{ width:null } } }, 'PARAM_UNDEFINED'],
    [{ parameters:{ y:null } }, 'PARAM_UNDEFINED'],
    [{ parameters:{ missing:null } }, 'PARAM_UNDEFINED'],
    [{ parameters:{ x:mm('y') } }, 'PARAM_CYCLE'],
    [{ parameters:{ x:scalar(2) }, bindings:{ box:{ depth:null } } }, 'PARAM_UNIT_MISMATCH'],
    [{ parameters:{ x:mm(-5) } }, 'PARAM_RANGE_INVALID'],
    [{ parameters:JSON.parse('{"__proto__":null}') }, 'PARAM_SCHEMA_INVALID'],
    [{ bindings:{ constructor:{ width:null } } }, 'PARAM_PATH_INVALID'],
    [{ bindings:{ box:JSON.parse('{"__proto__":"x"}') } }, 'PARAM_PATH_INVALID'],
    [{ bindings:{ box:{ 'width.constructor':null } } }, 'PARAM_PATH_INVALID'],
    [{ bindings:{ stale:{ width:null } } }, 'STALE_REFERENCE'],
    [{ bindings:{ box:{ height:null } } }, 'PARAM_PATH_INVALID'],
    [{ bindings:{ box:{ depth:17 } } }, 'PARAM_SCHEMA_INVALID'],
    [{ bindings:{ box:null } }, 'PARAM_SCHEMA_INVALID'],
    [{ parameters:null }, 'PARAM_SCHEMA_INVALID']
  ]) {
    assert.throws(() => patchDocumentParameters(current, patch), { code });
    assert.deepEqual(current, before);
  }
});

test('explicit and template cage paths preserve units and safely detach a protected legacy index', () => {
  const doc = { version:2, imports:{}, features:[
    { id:'explicit', op:'subdBody', refs:[], params:structuredClone(SUBD_EXAMPLE) },
    { id:'template', op:'subdBody', refs:[], params:{ cage:{ template:'roundedBlock', widthMm:20, roundness:.5 } } }
  ] };
  const bound = patchDocumentParameters(doc, {
    parameters:{ length:mm(12), ratio:scalar(.7) },
    bindings:{ explicit:{ [crown]:'length' }, template:{ 'cage.widthMm':'length', 'cage.roundness':'ratio' } }
  });
  assert.equal(bound.features[0].params.cage.vertices[6][2], 12);
  assert.equal(bound.features[1].params.cage.roundness, .7);
  assert.throws(() => patchDocumentParameters(bound, { parameters:{ ratio:mm(1) } }), { code:'PARAM_UNIT_MISMATCH' });
  assert.throws(() => patchDocumentParameters(bound, { parameters:{ ratio:scalar(2) } }), { code:'PARAM_RANGE_INVALID' });
  const key = 'cage.creases.0.edge.1';
  bound.features[0].params.cage.creases = [{ edge:[0,1], sharpness:.5 }];
  assert.throws(() => patchDocumentParameters(bound, { bindings:{ explicit:{ [key]:'length' } } }), { code:'PARAM_PATH_INVALID' });
  bound.features[0].expressions[key] = 'length';
  const detached = patchDocumentParameters(bound, { bindings:{ explicit:{ [key]:null } } });
  assert.deepEqual(detached.features[0].params.cage.creases[0].edge, [0,1]);
  assert.deepEqual(detached.features[0].expressions, { [crown]:'length' });
});

test('V4 keeps a detached control point, a live bore expression, undo and a valid exact solid', async () => {
  const input = { version:4, documentId:'subd-parameter-patch', imports:{}, binaryAssets:{}, features:[
    { id:'form', op:'subdBody', params:structuredClone(SUBD_EXAMPLE), refs:[] },
    { id:'bore', op:'hole', params:{radius:1,depth:30,z:-15}, refs:['form'] }
  ] };
  const first = patchDocumentParameters(input, { parameters:{ lift:mm(10.5), diameter:mm(2.4) },
    bindings:{ form:{ [crown]:'lift' }, bore:{ radius:'diameter / 2' } } });
  const kernel = await createKernel();
  try {
    await kernel.rebuild(first);
    const before = measureExact(kernel, kernel.activeShape('bore'));
    const next = patchDocumentParameters(first, { parameters:{ lift:null }, bindings:{ form:{ [crown]:null } } });
    assert.equal(Object.hasOwn(next.features[0], 'expressions'), false);
    assert.equal(Object.hasOwn(next.parameters, 'lift'), false);
    recordTimeline(first, next, { label:'Detach control height' });
    const reopened = await decodeProject(encodeProjectV4(next));
    validateProject(reopened);
    assert.deepEqual(restoreTimeline(reopened, reopened.timeline.baseId).features, first.features);
    assert.equal(reopened.features[0].params.cage.vertices[6][2], 10.5);
    await kernel.rebuild(reopened);
    const unchanged = measureExact(kernel, kernel.activeShape('bore'));
    assert.deepEqual(unchanged, before);
    const committed = kernel.activeShape('bore');
    assert.throws(() => patchDocumentParameters(reopened, { parameters:{ diameter:null } }), { code:'PARAM_UNDEFINED' });
    assert.equal(kernel.activeShape('bore'), committed);
    const wider = patchDocumentParameters(reopened, { parameters:{ diameter:mm(3.2) } });
    const result = await kernel.rebuild(wider);
    assert.deepEqual(result.perFeatureMs.map(row => row.reused), [true,false]);
    const after = measureExact(kernel, kernel.activeShape('bore'));
    assert.ok(after.valid && after.closed && after.solidCount === 1);
    assert.ok(after.volume < before.volume);
    assert.equal(wider.features[0].params.cage.vertices[6][2], 10.5);
    console.log(JSON.stringify({ before:before.volume, detached:unchanged.volume, wider:after.volume }));
  } finally { kernel.dispose(); }
});
