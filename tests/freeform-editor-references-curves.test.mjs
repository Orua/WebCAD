import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import * as cad from 'replicad';
import { applyReferenceUpdates } from '../src/apply-reference-updates.js';
import { validateProject } from '../src/document-validation.js';
import { assertHistoryEditSafe } from '../src/history-edit-safety.js';
import { inspectReferenceGeometry } from '../src/modeling/feature-references/geometry.js';
import { decodeProject, encodeProjectV4 } from '../src/project-container.js';
import { resolveRebuildFeature } from '../src/rebuild-references.js';
import { createKernel, measureExact, reopenStep } from './freeform-exchange.mjs';

const feature = (id, op, params, refs = []) => ({ id, op, params, refs });

test('a unique cylinder top rim keeps the selected cap through resize, cold reopen and restoration',async()=>{
  const kernel=await createKernel(),cold=new kernel.constructor(kernel.oc);
  const doc={version:4,documentId:'cylinder-rim',imports:{},binaryAssets:{},features:[
    feature('stock','cylinder',{radius:7.15,height:9.25}),
  ]};
  async function commit(k,d){
    const result=await k.rebuild(d,{captureReferences:true});
    const accepted=applyReferenceUpdates(d,result.referenceUpdates);
    k.adoptHistorySignature(accepted);
    return accepted;
  }
  const anchor=d=>d.features[2].topologyReferences.bindings[0].selection.anchors[0];
  function check(k,{radius,height}){
    const face=k.shapes.get('cap'),body=measureExact(k,k.activeShape('finish'));
    assert.ok(body.valid&&body.closed&&body.solidCount===1&&body.faceCount===3);
    assert.ok(Math.abs(body.volume-Math.PI*radius*radius*height)<1e-5);
    assert.ok(Math.abs(cad.measureArea(face)-Math.PI*radius*radius)<1e-5);
    const edges=face.edges;
    try{
      assert.equal(edges.length,1);
      for(let i=0;i<37;i++){
        const p=edges[0].pointAt(i/37);
        try{
          const [x,y,z]=p.toTuple();
          assert.ok(Math.abs(z-height)<1e-7&&Math.abs(Math.hypot(x,y)-radius)<1e-7);
        }finally{p.delete();}
      }
    }finally{edges.forEach(edge=>edge.delete());}
  }
  try{
    await commit(kernel,doc);
    const faces=inspectReferenceGeometry(kernel.activeShape('stock'),cad).faces;
    const top=faces.find(face=>face.role==='plane:2:max').id;
    doc.features.push(
      feature('rim','faceBoundary',{faceId:top,boundary:'outer',result:'edges'},['stock']),
      feature('cap','surfaceFill',{boundary:{kind:'edges',edges:[{kind:'G0',refIndex:0,edgeId:0}]},output:{kind:'surface'}},['rim']),
      feature('finish','replaceSurfacePatch',{removeFaceIds:[top],patches:[{refIndex:1,faceId:0}],toleranceMm:.001},['stock','cap'])
    );
    const original=await commit(kernel,doc);
    assert.match(anchor(original).role,/^cylinder-top-rim:analytic:/);
    check(kernel,original.features[0].params);
    const edited=structuredClone(original);
    edited.features[0].params={radius:8.9,height:11.8};
    assertHistoryEditSafe(original,edited);
    const accepted=await commit(kernel,edited);
    check(kernel,edited.features[0].params);
    await commit(cold,await decodeProject(encodeProjectV4(accepted)));
    check(cold,edited.features[0].params);
    await commit(kernel,original);
    check(kernel,original.features[0].params);

    const old=structuredClone(original);
    // A position-only selection must resolve exactly before gaining a role;
    // the historical fitted support is retained for saved downstream faces.
    anchor(old).role=null;
    delete old.features[3].topologyReferences;
    const unsafe=structuredClone(old);
    unsafe.features[0].params=edited.features[0].params;
    await assert.rejects(commit(kernel,unsafe),e=>e.code==='STALE_REFERENCE'&&e.featureId==='cap');
    const prior=await commit(cold,old);
    assert.match(anchor(prior).role,/^cylinder-top-rim:fitted:/);
    assert.ok(measureExact(cold,cold.activeShape('finish')).surfaces.includes('BSPLINE_SURFACE'));
    const historical=await decodeProject(encodeProjectV4(prior));
    historical.features[0].params=edited.features[0].params;
    await commit(cold,historical);
    assert.ok(measureExact(cold,cold.activeShape('finish')).surfaces.includes('BSPLINE_SURFACE'));

    const replaced=structuredClone(accepted);
    replaced.features[0].id='different-stock';
    replaced.features[1].refs=['different-stock'];
    delete replaced.features[1].topologyReferences;
    replaced.features.pop();
    await assert.rejects(commit(kernel,replaced),e=>e.code==='STALE_REFERENCE'&&e.featureId==='cap');
  }finally{kernel.dispose();cold.dispose();}
});
function arcSketch() {
  const entities = [
    { id: 'bottom', type: 'line', startMm: [0, 0], endMm: [8, 0] },
    { id: 'seam', type: 'arc3', startMm: [8, 0], midMm: [10, 6], endMm: [8, 12] },
    { id: 'top', type: 'line', startMm: [8, 12], endMm: [0, 12] },
    { id: 'back', type: 'line', startMm: [0, 12], endMm: [0, 0] },
  ];
  return { profileVersion: 1, entities, loops: [{ id: 'outer', edges: entities.map(item => ({ entityId: item.id, reversed: false })) }],
    regions: [{ id: 'sheet', outerLoopId: 'outer', holeLoopIds: [] }], output: 'face' };
}
function splineGrid() {
  return { points: [0, 4, 8, 12].map((y, row) => [0, 3, 6, 8].map(x => [x + x * [0, .16, .21, 0][row], y, .06 * x * y])) };
}
function branch(id, source, x) {
  return feature(id, 'copy', { x, y: 0, z: 0, positionMode: 'relative' }, [source]);
}
function pickedEdge(kernel, source, type) {
  const geometry = inspectReferenceGeometry(kernel.activeShape(source), cad, { bridgeCurves: true });
  const candidates = geometry.edges.filter(edge => edge.bridgeCurve?.type === type).filter(edge => {
    const { points } = edge.bridgeCurve;
    return Math.abs(points[0][1] - points.at(-1)[1]) > 11;
  }).sort((a, b) => b.bridgeCurve.points[3][0] - a.bridgeCurve.points[3][0]);
  const edge = candidates[0];
  assert.ok(edge?.bridgeCurve);
  return { edgeId: edge.id, faceId: edge.adjacentFaceIds[0], sign: Math.sign(edge.bridgeCurve.points.at(-1)[1] - edge.bridgeCurve.points[0][1]) };
}
function editable(name, source) {
  return { version: 4, documentId: name, imports: {}, binaryAssets: {}, features: [source, branch('left', source.id, 0), branch('right', source.id, 17)] };
}

for (const [name, type, source] of [
  ['arc', 'CIRCLE', feature('profile', 'sketchProfile', arcSketch())],
  ['spline', 'BSPLINE_CURVE', feature('profile', 'fittedSurface', splineGrid())],
]) test(`${name} bridge restores the guarded curve and support after reopen, then exports exact STEP`, async () => {
  const kernel = await createKernel();
  let cold;
  let doc = editable(`curve-bridge-${name}`, source);
  async function commit(instance, candidate) {
    const result = await instance.rebuild(candidate, { captureReferences: true });
    const accepted = applyReferenceUpdates(candidate, result.referenceUpdates);
    instance.adoptHistorySignature(accepted);
    return { accepted, updates: result.referenceUpdates };
  }
  try {
    await commit(kernel, doc);
    const { sign: signA, ...a } = pickedEdge(kernel, 'left', type), { sign: signB, ...b } = pickedEdge(kernel, 'right', type);
    const bridge = feature('span', 'surfaceBridge', {
      a: { ...a, refIndex: 0, continuity: 'G0' }, b: { ...b, refIndex: 1, continuity: 'G0' },
      pairing: signA === signB ? 'direct' : 'reverse', toleranceMm: 0.02,
    }, ['left', 'right']);
    const legacy = { ...doc, features: [...doc.features, bridge] };
    const legacyEdit = structuredClone(legacy);
    legacyEdit.features.find(item => item.id === 'right').params.x = 20;
    assert.throws(() => assertHistoryEditSafe(legacy, legacyEdit), { code: 'UNSAFE_LEGACY_REFERENCE' });
    doc = (await commit(kernel, legacy)).accepted;
    const original = measureExact(kernel, kernel.activeShape('span'));
    assert.ok(original.valid && original.area > 100);
    const record = doc.features.at(-1).topologyReferences;
    assert.deepEqual(record.bindings.filter(row => row.curve).map(row => row.curve.type), [type, type]);

    const initialStepData = (await kernel.export('step', ['span'])).data;
    const originalStep = typeof initialStepData === 'string' ? new TextEncoder().encode(initialStepData) : initialStepData;
    const saved = encodeProjectV4(doc);
    const reopened = await decodeProject(saved);
    validateProject(reopened);
    assert.deepEqual(reopened.features.at(-1).topologyReferences, record);
    cold = await createKernel();
    await commit(cold, reopened);
    assert.ok(Math.abs(measureExact(cold, cold.activeShape('span')).area - original.area) < 1e-5);

    const sameTypeCount = inspectReferenceGeometry(cold.activeShape('left'), cad, { bridgeCurves: true }).edges
      .filter(edge => edge.bridgeCurve?.type === type).length;
    if (type === 'BSPLINE_CURVE') assert.ok(sameTypeCount > 1);
    let current = reopened, renumber, renumberEdit;
    if (type === 'CIRCLE') {
      const candidate = structuredClone(reopened), loop = candidate.features[0].params.loops[0];
      loop.edges = [...loop.edges.slice(2), ...loop.edges.slice(0, 2)];
      renumberEdit = { action: 'feature.edit', args: { featureId: 'profile', params: { loops: [loop] } } };
      assertHistoryEditSafe(reopened, candidate);
      const numbered = await commit(cold, candidate);
      current = numbered.accepted;
      const picked = pickedEdge(cold, 'left', type);
      const savedId = current.features.at(-1).params.a.edgeId;
      assert.equal(savedId, picked.edgeId);
      assert.notEqual(savedId, a.edgeId);
      const resolved = numbered.updates.find(item => item.featureId === 'span').bindings.find(item => item.path.join('.') === 'a.edgeId');
      assert.equal(resolved.method, 'exact');
      renumber = { before: a.edgeId, after: savedId, method: resolved.method };
    }

    const adjusted = structuredClone(current);
    adjusted.features.find(item => item.id === 'right').params.x = 20;
    assertHistoryEditSafe(current, adjusted);
    const { accepted, updates } = await commit(cold, adjusted);
    const bindings = updates.find(item => item.featureId === 'span').bindings;
    assert.equal(bindings.find(item => item.path.join('.') === 'a.edgeId').method, 'exact');
    assert.equal(bindings.find(item => item.path.join('.') === 'b.edgeId').method, 'translated-curve');
    const actual = measureExact(cold, cold.activeShape('span'));
    assert.ok(actual.valid && actual.faceCount === 1 && actual.area > original.area);
    const bytes = (await cold.export('step', ['span'])).data;
    const artifact = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
    const step = await reopenStep(artifact);
    assert.ok(step.valid && step.faceCount === 1 && step.solidCount === 0);
    assert.ok(Math.abs(step.area - actual.area) < 1e-4);

    const previous = cold.activeShape('span').serialize(), revision = cold.renderVersion;
    const bad = structuredClone(accepted);
    bad.features.find(item => item.id === 'right').params.rz = 15;
    await assert.rejects(cold.rebuild(bad, { captureReferences: true }), error => error.code === 'STALE_REFERENCE');
    assert.equal(cold.activeShape('span').serialize(), previous);
    assert.equal(cold.renderVersion, revision);

    const reversed = structuredClone(accepted.features.at(-1));
    const curve = reversed.topologyReferences.bindings.find(item => item.path.join('.') === 'b.edgeId').curve;
    curve.points.reverse();
    assert.throws(() => resolveRebuildFeature(reversed, new Map([['left', cold.activeShape('left')], ['right', cold.activeShape('right')]]), cad, [], false),
      error => error.code === 'STALE_REFERENCE' && error.details.cause === 'bridge-parameter-direction-changed');
    const left = cold.activeShape('left'), right = cold.activeShape('right');
    const independentA = cad.deserializeShape(left.serialize()), independentB = cad.deserializeShape(left.serialize());
    const duplicateEdges = cad.makeCompound([independentA, independentB]);
    try {
      assert.throws(() => resolveRebuildFeature(accepted.features.at(-1), new Map([['left', duplicateEdges], ['right', right]]), cad, [], false),
        error => error.code === 'STALE_REFERENCE' && error.details.reason === 'ambiguous' && error.details.sourceFeatureId === 'left');
    } finally { [duplicateEdges, independentA, independentB].forEach(shape => shape.delete()); }
    if (process.env.WEBCAD_STAGE4_CURVES) {
      const folder = path.join(process.env.WEBCAD_STAGE4_CURVES, name);
      await fs.mkdir(folder, { recursive: true });
      await fs.writeFile(path.join(folder, 'editable.webcad'), saved);
      await fs.writeFile(path.join(folder, 'legacy.webcad'), encodeProjectV4(legacy));
      await fs.writeFile(path.join(folder, 'original.step'), originalStep);
      await fs.writeFile(path.join(folder, 'edited.webcad'), encodeProjectV4(accepted));
      await fs.writeFile(path.join(folder, 'edited.step'), artifact);
      await fs.writeFile(path.join(folder, 'operations.json'), JSON.stringify({
        edit: { action: 'feature.edit', args: { featureId: 'right', params: { x: 20 } } },
        refusedEdit: { action: 'feature.edit', args: { featureId: 'right', params: { rz: 15 } } },
        bridge: doc.features.at(-1), original, actual, step, bindings, sameTypeCount, renumber, renumberEdit,
      }, null, 2));
    }
    console.log(JSON.stringify({ type, sameTypeCount, renumber, initialAreaMm2: original.area, remappedAreaMm2: actual.area, reopenedStepAreaMm2: step.area }));
  } finally { cold?.dispose(); kernel.dispose(); }
});
