import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { once } from 'node:events';
import init from 'replicad-opencascadejs';
import { CadKernel } from '../src/cad-kernel.js';
import { SUBD_EXAMPLE } from '../src/subd-contract.js';
import { evaluateDocumentParameters } from '../src/named-parameters.js';
import { assertHistoryEditSafe } from '../src/history-edit-safety.js';
import { rebuildFingerprints } from '../src/rebuild-cache.js';
import { decodeProject } from '../src/project-container.js';
import { saveCommittedProject } from '../src/project-save.js';
import { recordTimeline, restoreTimeline, timelineList } from '../src/document-timeline.js';
import { validateProject } from '../src/document-validation.js';

async function kernel() {
  const oc = await init({ wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url)) });
  return new CadKernel(oc);
}

// Run the production codec and the cold rebuild in distinct worker realms.
// Only the browser Worker transport is adapted for node:test.
if (!isMainThread && workerData === 'codec') {
  globalThis.self = { postMessage: (data, transfer) => parentPort.postMessage(data, transfer) };
  await import('../src/project-codec-worker.js');
  parentPort.once('message', data => self.onmessage({ data }));
} else if (!isMainThread) {
  const doc = await decodeProject(workerData);
  validateProject(doc);
  const cold = await kernel();
  try {
    const result = await cold.rebuild(evaluateDocumentParameters(doc), { headless: true });
    parentPort.postMessage({ metrics: metrics(cold), replay: result.perFeatureMs.map(row => row.reused) });
  } finally { cold.dispose(); }
}

function createWorker() {
  const worker = new Worker(new URL(import.meta.url), { workerData: 'codec' });
  const codec = { postMessage: data => worker.postMessage(data), terminate: () => worker.terminate() };
  worker.on('message', data => codec.onmessage?.({ data }));
  worker.on('error', error => codec.onerror?.(error));
  return codec;
}

async function editable(doc) {
  const { bytes, report } = await saveCommittedProject(doc, null, { mode: 'editable', createWorker });
  assert.equal(report.saveMode, 'editable');
  const reopened = await decodeProject(bytes);
  assert.equal(reopened.version, 4);
  validateProject(reopened);
  assert.deepEqual(reopened.features, doc.features);
  assert.deepEqual(reopened.timeline, doc.timeline);
  return { bytes, reopened };
}

function metrics(engine) {
  const result = engine.measure('bore'), source = engine.shapes.get('form').subdApproximation;
  const shape = engine.activeShape('bore'), faces = shape.faces;
  const check = new engine.oc.BRepCheck_Analyzer(shape.wrapped, true, false, false);
  try {
    assert.ok(check.IsValid());
    assert.equal(result.solidCount, 1);
    assert.equal(result.shellCount, 1);
    assert.ok(result.volume > 0 && result.volume < source.volume);
    assert.equal(faces.filter(face => face.geomType === 'CYLINDRE' || face.geomType === 'CYLINDER').length, 1);
    assert.equal(source.brushReport.length, 2);
    assert.ok(source.brushReport.every(b => b.affectedControlPoints > 0 && b.maxDisplacementMm > 0));
    assert.equal(source.brushReport[0].protectedInRange, 1);
    return { ...result, faceCount: faces.length, beforeCut: source.volume };
  } finally { check.delete(); faces.forEach(f => f.delete()); }
}

const change = (previous, edit, label) => {
  const candidate = structuredClone(previous);
  edit(candidate);
  const next = evaluateDocumentParameters(candidate, { previousDocument: previous });
  assertHistoryEditSafe(previous, next);
  recordTimeline(previous, next, { label });
  validateProject(next);
  return next;
};

function project() {
  const empty = { version: 4, documentId: 'subd-history', features: [], imports: {}, binaryAssets: {},
    parameters: { crown: { value: 10, unit: 'mm' }, diameter: { value: 2.4, unit: 'mm' } } };
  const plain = change(empty, d => {
    d.features.push({ id: 'form', op: 'subdBody', params: structuredClone(SUBD_EXAMPLE), refs: [],
      expressions: { 'cage.vertices.6.2': 'crown' } });
  }, 'Control cage');
  const brushed = change(plain, d => {
    d.features[0].params.brushes = [
      { mode: 'inflate', centerMm: [0,0,10], radiusMm: 20, strength: .2, protectVertexIds: [5] },
      { mode: 'smooth', centerMm: [10,10,10], radiusMm: 8, strength: .015 }
    ];
  }, 'Inflate and smooth');
  return change(brushed, d => {
    d.features.push({ id:'bore', op:'hole', refs:['form'], expressions:{ radius:'diameter / 2' },
      params:{ radius:1.2, depth:30, x:0, y:0, z:-15, axis:'Z', direction:1 } });
    // Later in the timeline, independent of both branches of the edit.
    d.features.push({ id:'control', op:'box', refs:[], params:{ width:2, depth:3, height:4 } });
  }, 'Drill and add independent body');
}

if (isMainThread) test('editable V4 cage history replays the bore, reuses a separate branch and rolls back failures', async () => {
  const engine = await kernel();
  try {
    const doc = project();
    const { reopened } = await editable(doc);
    const initial = await engine.rebuild(reopened);
    const before = metrics(engine);
    const saved = timelineList(reopened).entries.at(-1).id;
    const initialControl = initial.bodies.find(b => b.id === 'control');
    const edited = change(reopened, d => { d.parameters.crown.value = 10.5; }, 'Raise one control');
    assert.equal(edited.features[0].params.cage.vertices[6][2], 10.5);
    assert.equal(reopened.features[0].params.cage.vertices[6][2], 10);
    assert.deepEqual(edited.features[1].refs, ['form']);
    const a = rebuildFingerprints(reopened), b = rebuildFingerprints(edited);
    assert.notEqual(a.get('form'), b.get('form'));
    assert.notEqual(a.get('bore'), b.get('bore'));
    assert.equal(a.get('control'), b.get('control'));
    const incremental = await engine.rebuild(edited);
    assert.deepEqual(incremental.perFeatureMs.map(x => [x.featureId,x.reused]), [['form',false],['bore',false],['control',true]]);
    const control = incremental.bodies.find(x => x.id === 'control');
    assert.equal(control.positions, initialControl.positions);
    assert.equal(control.renderVersion, initialControl.renderVersion);
    const after = metrics(engine);
    assert.ok(after.volume > before.volume);
    const { bytes, reopened: loaded } = await editable(edited);
    const cold = new Worker(new URL(import.meta.url), { workerData: bytes });
    try {
      const [result] = await once(cold, 'message');
      assert.deepEqual(result.replay, [false,false,false]);
      assert.deepEqual(result.metrics, after);
    } finally { await cold.terminate(); }

    const undo = restoreTimeline(loaded, saved);
    recordTimeline(loaded, undo, { label: 'Undo' });
    validateProject(undo);
    await engine.rebuild(undo);
    assert.deepEqual(metrics(engine), before);
    const redo = restoreTimeline(undo, timelineList(loaded).entries.at(-1).id);
    recordTimeline(undo, redo, { label: 'Redo' });
    validateProject(redo);
    await engine.rebuild(redo);
    assert.deepEqual(metrics(engine), after);
    const committed = engine.activeShape('bore');
    const missed = change(redo, d => { d.features[1].params.x = 100; }, 'Missed hole');
    await assert.rejects(engine.rebuild(missed), { featureId:'bore', code:'NO_MATERIAL_REMOVED', recoveryAction:'CORRECT_PARAMETERS' });
    assert.equal(engine.activeShape('bore'), committed);
    assert.deepEqual(metrics(engine), after);
    assert.equal((await engine.rebuild(redo)).cacheHit, 'incremental-prefix');
    const stale = structuredClone(redo);
    stale.features[1].refs = ['missing'];
    assert.throws(() => validateProject(stale), { featureId:'bore' });
    assert.equal(engine.activeShape('bore'), committed);
    console.log(JSON.stringify({ before, after, v4Bytes: bytes.byteLength, steps: timelineList(redo).storedSteps }));
  } finally { engine.dispose(); }
});

if (isMainThread) test('SubD selector expressions cannot retarget a crease, cage face or protected brush vertex', async () => {
  const doc = { version:4, documentId:'legacy-subd-selectors', imports:{}, parameters:{
    height:{ value:1, unit:'mm' }, crown:{ value:10, unit:'mm' }
  }, features:[{ id:'form', op:'subdBody', refs:[], params:structuredClone(SUBD_EXAMPLE) }] };
  const feature = doc.features[0];
  feature.params.cage.creases = [{ edge:[0,1], sharpness:.5 }];
  feature.params.brushes = [{ mode:'inflate', centerMm:[0,0,10], radiusMm:20, strength:.2, protectVertexIds:[1] }];
  const parametric=structuredClone(doc);
  parametric.features[0].params.cage={template:'naturalFlower',widthMm:25};
  parametric.features[0].expressions={'cage.widthMm':'crown'};
  assert.equal(evaluateDocumentParameters(parametric).features[0].params.cage.widthMm,10);
  const paths = ['cage.faces.0.3','cage.creases.0.edge.1','brushes.0.protectVertexIds.0'];
  for (const path of paths) {
    const changed = structuredClone(doc);
    changed.features[0].expressions = { [path]:'height' };
    assert.throws(() => evaluateDocumentParameters(changed, { previousDocument:doc }), {
      code:'PARAM_PATH_INVALID', featureId:'form', path:'features.0.expressions.' + path
    });
    changed.parameters.height.value = 3;
    assert.throws(() => evaluateDocumentParameters(changed), { code:'PARAM_PATH_INVALID' });
  }

  feature.expressions = Object.fromEntries(paths.map(path => [path,'height']));
  feature.expressions['cage.vertices.6.2'] = 'crown';
  const { reopened } = await editable(doc);
  const warnings = [];
  const loaded = evaluateDocumentParameters(reopened, { previousDocument:reopened, onWarning: w => warnings.push(w) });
  assert.deepEqual(loaded, reopened);
  assert.deepEqual(warnings.map(w => w.path), paths.map(path => 'features.0.expressions.' + path));
  assert.ok(warnings.every(w => w.code === 'SUBD_TOPOLOGY_BINDING_PROTECTED' && w.featureId === 'form' && w.index === 1));
  const edit = structuredClone(loaded);
  edit.parameters.crown.value = 11;
  const safe = evaluateDocumentParameters(edit, { previousDocument:loaded });
  assert.equal(safe.features[0].params.cage.vertices[6][2], 11);
  assert.deepEqual(safe.features[0].params.cage.creases[0].edge, [0,1]);
  edit.parameters.height.value = 3;
  assert.throws(() => evaluateDocumentParameters(edit, { previousDocument:loaded }), {
    code:'UNSAFE_LEGACY_REFERENCE', featureId:'form', recoveryAction:'RESELECT_TOPOLOGY'
  });
  edit.features[0].expressions[paths[0]] = 'crown';
  assert.throws(() => evaluateDocumentParameters(edit, { previousDocument:loaded }), {code:'PARAM_PATH_INVALID'});
  assert.deepEqual(loaded, reopened);
});
