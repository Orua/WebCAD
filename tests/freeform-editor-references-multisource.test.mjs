import assert from 'node:assert/strict';
import test from 'node:test';
import * as cad from 'replicad';
import { createKernel } from './freeform-exchange.mjs';
import { applyReferenceUpdates } from '../src/apply-reference-updates.js';
import { validateProject } from '../src/document-validation.js';
import { assertHistoryEditSafe } from '../src/history-edit-safety.js';
import { featureReferencesCover } from '../src/modeling/feature-references/contract.js';
import { inspectReferenceGeometry } from '../src/modeling/feature-references/geometry.js';
import { decodeProject, encodeProjectV4 } from '../src/project-container.js';
import { resolveRebuildFeature } from '../src/rebuild-references.js';
import { rebuildWithPool } from '../src/rebuild-dispatch.js';

const feature = (id, op, params, refs = []) => ({ id, op, params, refs });
function profile(points, first = 0) {
  const entities = points.map((startMm, i) => ({ id: `line${i}`, type: 'line', startMm, endMm: points[(i + 1) % points.length] }));
  const order = [...entities.slice(first), ...entities.slice(0, first)];
  return { profileVersion: 1, entities, loops: [{ id: 'outline', edges: order.map(entity => ({ entityId: entity.id, reversed: false })) }],
    regions: [{ id: 'area', outerLoopId: 'outline', holeLoopIds: [] }], output: 'face' };
}
const rectangle = (min, max, first) => profile([[min, 0], [max, 0], [max, 12], [min, 12]], first);
const empty = features => ({ version: 4, documentId: 'two-sheet-bridge', imports: {}, binaryAssets: {}, features });

function atX(shape, x) {
  const edges = shape.edges;
  try {
    const points = edges.map(edge => [edge.startPoint, edge.endPoint]);
    try {
      const positions = points.map(pair => pair.map(p => p.toTuple()));
      const ids = positions.flatMap((pair, id) => pair.every(p => Math.abs(p[0] - x) < 1e-8) ? [id] : []);
      assert.equal(ids.length, 1);
      const [edgeId] = ids;
      return { edgeId, sign: Math.sign(positions[edgeId][1][1] - positions[edgeId][0][1]) };
    } finally { points.flat().forEach(point => point.delete()); }
  } finally { edges.forEach(edge => edge.delete()); }
}

test('two-source OC surface bridge remaps within each source through rebuild and editable reopen', async () => {
  const kernel = await createKernel();
  let reopenedKernel;
  const initial = empty([feature('left', 'sketchProfile', rectangle(0, 10)), feature('right', 'sketchProfile', rectangle(15, 25))]);
  const rebuild = (instance, doc) => rebuildWithPool(instance, doc, { workers: 2, captureReferences: true });
  try {
    await rebuild(kernel, initial);
    const a = atX(kernel.activeShape('left'), 10), b = atX(kernel.activeShape('right'), 15);
    const bridge = feature('span', 'surfaceBridge', {
      a: { refIndex: 0, faceId: 0, edgeId: a.edgeId, continuity: 'G0' },
      b: { refIndex: 1, faceId: 0, edgeId: b.edgeId, continuity: 'G0' },
      pairing: a.sign === b.sign ? 'direct' : 'reverse', toleranceMm: 0.01,
    }, ['left', 'right']);
    let doc = { ...initial, features: [...initial.features, bridge] };
    const first = await rebuild(kernel, doc);
    assert.ok(Math.abs(cad.measureArea(kernel.activeShape('span')) - 60) < 1e-5);
    assert.equal(first.parallelRebuild, undefined);
    doc = applyReferenceUpdates(doc, first.referenceUpdates);
    const record = doc.features[2].topologyReferences;
    assert.equal(record.version, 2);
    assert.deepEqual(record.bindings.map(row => row.selection.sourceFeatureId), ['left', 'left', 'right', 'right']);
    assert.equal(featureReferencesCover({ ...doc.features[2], refs: ['right', 'left'] }, record), false);

    const left = kernel.activeShape('left'), right = kernel.activeShape('right');
    const reversed = structuredClone(doc.features[2]);
    const direction = reversed.topologyReferences.bindings[1].direction;
    reversed.topologyReferences.bindings[1].direction = direction.map(value => -value);
    assert.throws(() => resolveRebuildFeature(reversed, new Map([['left', left], ['right', right]]), cad, [], false),
      error => error.code === 'STALE_REFERENCE' && error.details.cause === 'bridge-parameter-direction-changed');

    const copyA = cad.deserializeShape(left.serialize()), copyB = cad.deserializeShape(left.serialize());
    const duplicate = cad.makeCompound([copyA, copyB]);
    try {
      const updates = [];
      assert.throws(() => resolveRebuildFeature(doc.features[2], new Map([['left', duplicate], ['right', right]]), cad, updates, false),
        error => error.code === 'STALE_REFERENCE' && error.details.reason === 'ambiguous' && error.details.sourceFeatureId === 'left');
      assert.deepEqual(updates, []);
    } finally { [duplicate, copyA, copyB].forEach(shape => shape.delete()); }
    kernel.adoptHistorySignature(doc);

    const candidate = structuredClone(doc);
    candidate.features[0].params = rectangle(0, 11, 2);
    assertHistoryEditSafe(doc, candidate);
    const rebuilt = await rebuild(kernel, candidate);
    const update = rebuilt.referenceUpdates.find(row => row.featureId === 'span');
    const accepted = applyReferenceUpdates(candidate, rebuilt.referenceUpdates);
    const updatedBridge = accepted.features[2];
    const leftEdge = atX(kernel.activeShape('left'), 11).edgeId;
    assert.equal(updatedBridge.params.a.edgeId, leftEdge);
    assert.notEqual(leftEdge, a.edgeId);
    assert.equal(updatedBridge.params.b.edgeId, b.edgeId);
    assert.equal(update.bindings.find(row => row.path.join('.') === 'a.edgeId').method, 'unique-role');
    assert.equal(update.bindings.find(row => row.path.join('.') === 'b.edgeId').method, 'exact');
    assert.ok(Math.abs(cad.measureArea(kernel.activeShape('span')) - 48) < 1e-5);
    assert.equal(candidate.features[2].params.a.edgeId, a.edgeId);
    kernel.adoptHistorySignature(accepted);

    const reopened = await decodeProject(encodeProjectV4(accepted));
    validateProject(reopened);
    assert.deepEqual(reopened.features[2].topologyReferences, updatedBridge.topologyReferences);
    reopenedKernel = await createKernel();
    await rebuild(reopenedKernel, reopened);
    assert.ok(Math.abs(cad.measureArea(reopenedKernel.activeShape('span')) - 48) < 1e-5);
    const afterReopen = structuredClone(reopened);
    afterReopen.features[1].params = rectangle(16, 25, 1);
    assertHistoryEditSafe(reopened, afterReopen);
    const afterReopenResult = await rebuild(reopenedKernel, afterReopen);
    const reboundDocument = applyReferenceUpdates(afterReopen, afterReopenResult.referenceUpdates);
    assert.equal(reboundDocument.features[2].params.b.edgeId, atX(reopenedKernel.activeShape('right'), 16).edgeId);
    assert.ok(Math.abs(cad.measureArea(reopenedKernel.activeShape('span')) - 60) < 1e-5);
    reopenedKernel.adoptHistorySignature(reboundDocument);

    const badUpdate = structuredClone(update);
    badUpdate.bindings.find(row => row.path.join('.') === 'a.edgeId').sourceFeatureId = 'right';
    assert.throws(() => applyReferenceUpdates(candidate, [badUpdate]), /引用/);
    const intactShape = reopenedKernel.activeShape('span').serialize();
    const revision = reopenedKernel.renderVersion;
    const removed = structuredClone(reboundDocument);
    removed.features[0].params = profile([[0, 0], [11, 0], [9, 6], [11, 12], [0, 12]]);
    await assert.rejects(rebuild(reopenedKernel, removed), error =>
      error.code === 'STALE_REFERENCE' && error.details.reason === 'missing');
    assert.equal(reopenedKernel.activeShape('span').serialize(), intactShape);
    assert.equal(reopenedKernel.renderVersion, revision);
    assert.deepEqual(inspectReferenceGeometry(reopenedKernel.activeShape('left'), cad).faces.map(face => face.wireCount), [1]);
    console.log(JSON.stringify({ originalEdge: a.edgeId, remappedEdge: leftEdge, originalAreaMm2: 60, editedAreaMm2: 48, reopenedAreaMm2: 48 }));
  } finally { reopenedKernel?.dispose(); kernel.dispose(); }
});