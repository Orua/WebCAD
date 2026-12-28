import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {serialize} from 'node:v8';
import {createKernel} from './freeform-exchange.mjs';
import {createRecoverySaveQueue} from '../src/recovery-save-queue.js';
import {editedProject, emptyProject, fixtureNames, freshProject} from './quality/timeline-fixtures.mjs';
import {recoveryRuntime} from './quality/recovery-runtime.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import {CadKernel} from '../src/cad-kernel.js';
import {recordTimeline,validateTimeline,restoreTimeline} from '../src/document-timeline.js';
import {encodeProjectV4,decodeProject} from '../src/project-container.js';

test('adding a split key ring checkpoints the pending transaction before recording history once',async()=>{
  const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
  const engine=new CadKernel(oc);
  const empty={version:2,documentId:'keyring-history',name:'test',imports:{},features:[]};
  const previous=structuredClone(empty);
  previous.features.push({id:'wrong-ring',op:'quickModel',params:{kind:'ring',innerDiameter:25,sectionSize:3},refs:[]});
  recordTimeline(empty,previous);
  const next=structuredClone(previous);
  next.features.push({id:'split-ring',op:'quickModel',params:{kind:'keyRing',innerDiameterMm:25,outerDiameterMm:33,totalDepthMm:3},refs:[]});
  try{
    await engine.rebuild(next,{headless:true});
    const baked=engine.bakeProject(next,{thresholdMs:0,recordHistory:false}).document;
    recordTimeline(previous,baked);
    validateTimeline(baked);
    const loaded=await decodeProject(encodeProjectV4(baked));
    validateTimeline(loaded);
    assert.equal(loaded.timeline.entries.length,2);
    const old=restoreTimeline(loaded,previous.timeline.entries.at(-1).id);
    assert.deepEqual(old.features.map(f=>f.id),['wrong-ring']);
    const corrected=structuredClone(loaded);
    corrected.features=corrected.features.filter(f=>f.id!=='wrong-ring');
    recordTimeline(loaded,corrected);
    validateTimeline(corrected);
    assert.deepEqual(corrected.features.map(f=>f.id),['split-ring']);
  }finally{engine.dispose();}
});

test('three V4 projects and their autosave snapshots rebuild in a new Node process', async t => {
  const evidence = process.env.WEBCAD_QUALITY_EVIDENCE;
  const dir = fs.mkdtempSync(join(evidence ?? tmpdir(), 'timeline-'));
  if (!evidence) t.after(() => fs.rmSync(dir, {recursive: true}));
  const kernel = await createKernel();
  const records = new Map();
  try {
    for (const name of fixtureNames) {
      const instance = 'test-' + name;
      const initial = emptyProject(name);
      let committed = await freshProject(kernel, name, 0);
      recordTimeline(initial, committed, {maxSteps: 3});
      const prunedId = committed.timeline.baseId;
      const runtime = recoveryRuntime({records, instance, document: committed});
      const writes = [], captures = [];
      const {promise: gate, resolve: release} = Promise.withResolvers();
      const {promise: started, resolve: start} = Promise.withResolvers();
      const q = createRecoverySaveQueue({
        capture() {
          captures.push(runtime.revision);
          return {snapshot: committed, instance, savedRevision: runtime.revision};
        },
        async write(checkpoint) {
          if (checkpoint.savedRevision === 1) {
            start();
            await gate;
          }
          await runtime.persistRecoverySnapshot(checkpoint);
          writes.push(records.get('recovery:' + instance).revision);
        },
        schedule: () => 1,
        cancel() {},
      });
      runtime.revision = 1;
      q.request();
      const writing = q.flush();
      await started;
      try {
        for (const state of [1, 2]) {
          const edited = await editedProject(kernel, committed, name, state);
          recordTimeline(committed, edited);
          validateTimeline(edited);
          committed = edited;
          runtime.revision++;
          for (let i = 0; i < 15; i++) q.request();
        }
        const cancelledDraft = structuredClone(committed);
        cancelledDraft.features[0].params[name === 'ring' ? 'innerDiameter' : 'width'] = 99;
        await kernel.rebuild(cancelledDraft);
        assert.deepEqual(captures, [1]);
      } finally {
        release();
        await writing;
      }
      await q.flush();
      assert.deepEqual(captures, [1, 3]);
      assert.deepEqual(writes, [1, 3]);
      assert.deepEqual(records.get('recovery:' + instance).document, committed);
      const {baseId, entries} = committed.timeline;
      fs.writeFileSync(join(dir, name + '-ids.json'), JSON.stringify([prunedId, baseId, ...entries.map(e => e.id)]));
      fs.writeFileSync(join(dir, name + '.webcad'), encodeProjectV4(committed));
    }
  } finally {
    kernel.dispose();
  }
  assert.equal(records.size, 7);
  fs.writeFileSync(join(dir, 'recovery-records.bin'), serialize(records));
  const child = spawnSync(process.execPath,
    [fileURLToPath(new URL('./quality/timeline-child.mjs', import.meta.url)), dir],
    {encoding: 'utf8', timeout: 120000});
  if (evidence) {
    fs.writeFileSync(join(dir, 'measurements.json'), child.stdout);
    fs.writeFileSync(join(dir, 'child.log'), child.stderr + '\nexit=' + child.status + '\n');
  }
  assert.ifError(child.error);
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(Object.keys(JSON.parse(child.stdout)), fixtureNames);
});
