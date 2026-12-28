import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {deserialize} from 'node:v8';
import {decodeProject} from '../../src/project-container.js';
import {restoreTimeline, validateTimeline} from '../../src/document-timeline.js';
import {createKernel} from '../freeform-exchange.mjs';
import {emptyProject, fixtureNames, states, verifyAgainstFresh} from './timeline-fixtures.mjs';
import {recoveryRuntime} from './recovery-runtime.mjs';

const dir = process.argv[2];
const projects = new Map();
const kernel = await createKernel();
const measurements = {};
try {
  for (const name of fixtureNames) {
    const bytes = readFileSync(join(dir, name + '.webcad'));
    const loaded = await decodeProject(bytes);
    validateTimeline(loaded);
    assert.equal(loaded.documentId, 'timeline-' + name);
    const ids = JSON.parse(readFileSync(join(dir, name + '-ids.json'), 'utf8'));
    assert.equal(loaded.timeline.pruned, 1);
    assert.deepEqual([loaded.timeline.baseId, ...loaded.timeline.entries.map(entry => entry.id)], ids.slice(1));
    const current = structuredClone(loaded);
    for (const id of [ids[0], 'invalid-id']) {
      assert.throws(() => restoreTimeline(loaded, id), {code: 'HISTORY_INVALID'});
    }
    assert.deepEqual(loaded, current);
    assert.throws(() => restoreTimeline({...loaded, documentId: 'foreign'}, ids[1]), {code: 'HISTORY_INVALID'});
    const corrupt = structuredClone(loaded);
    corrupt.timeline.entries[0].patch = [{path: ['features', 9999, 'params'], value: {}}];
    assert.throws(() => validateTimeline(corrupt), {code: 'HISTORY_INVALID'});
    await assert.rejects(decodeProject(bytes.subarray(0, bytes.length - 10)), {code: 'PROJECT_FORMAT_INVALID'});

    measurements[name] = {history: []};
    for (const state of states) {
      const restored = restoreTimeline(loaded, ids[state + 1]);
      measurements[name].history.push(await verifyAgainstFresh(kernel.oc, restored, name, state));
    }
    assert.deepEqual(loaded, current);
    projects.set(name, {loaded, id: ids.at(-1)});
  }

  for (const name of fixtureNames) {
    const {loaded} = projects.get(name);
    const foreign = projects.get(name === 'ring' ? 'plate' : 'ring').id;
    assert.throws(() => restoreTimeline(loaded, foreign), {code: 'HISTORY_INVALID'});
  }

  const records = deserialize(readFileSync(join(dir, 'recovery-records.bin')));
  for (const name of fixtureNames) {
    const instance = 'test-' + name;
    const current = emptyProject('currently-open');
    const row = records.get('recovery:' + instance);
    assert.equal(row.revision, 3);
    const checkpoint = {instanceId: instance, savedAt: row.savedAt};
    let rebuilt;
    const runtime = recoveryRuntime({records, document: current, rebuild: async (document, options) => {
      assert.equal(options.restoring, true);
      assert.equal(options.save, false);
      rebuilt = await verifyAgainstFresh(kernel.oc, document, name, 2);
    }});
    assert.throws(() => runtime.validateDocument({...row.document, timeline: {...row.document.timeline, base: {}}}),
      {code: 'HISTORY_INVALID'});
    await assert.rejects(runtime.recoverUnsavedProject({apply: true, checkpoint: {...checkpoint, savedAt: 0}}),
      {code: 'RECOVERY_CHANGED'});
    assert.equal(runtime.documentModel, current);
    assert.equal(rebuilt, undefined);
    const reply = await runtime.recoverUnsavedProject({apply: true, checkpoint});
    assert.equal(reply.status, 'opened');
    assert.equal(reply.revision, 3);
    measurements[name].recovery = rebuilt;
  }
  console.log(JSON.stringify(measurements, null, 2));
} finally {
  kernel.dispose();
}
