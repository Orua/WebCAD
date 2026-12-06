import test from 'node:test';
import assert from 'node:assert/strict';
import {runWorkbenchScript} from '../src/workbench/runtime.js';

const script = `defineWorkbench({
  apiVersion: 1,
  title: 'safe',
  fields(values, ui) { return [ui.number('n', {default: 1})]; },
  build(values, cad) {
    const shape = cad.makeBSplineSolid({top: {}, wall: {}});
    cad.output({key: 'sample', shape});
  },
});`;

test('a pure modeling plan contains only the declared shape recipe', async () => {
  const result = await runWorkbenchScript({source: script, type: 'build'});
  assert.equal(result.fields[0].key, 'n');
  assert.equal(result.outputs.length, 1);
  assert.equal(result.outputs[0].key, 'sample');
  assert.deepEqual(result.outputs[0].net, {top: {}, wall: {}});
});

test('a synchronous modeling loop is interrupted and the interpreter remains usable', async () => {
  const source = script.replace('const shape', 'while (true) {} const shape');
  await assert.rejects(runWorkbenchScript({source, type: 'build', timeoutMs: 30}), {code: 'WORKBENCH_TIMEOUT', stage: 'build'});
  assert.equal((await runWorkbenchScript({source: script})).title, 'safe');
});

test('placement composes rotation with an existing translation', async () => {
  const source = script.replace("key: 'sample', shape", "key: 'sample', shape: cad.rotate(cad.translate(shape, [2, 0, 0]), 90)");
  const {outputs: [{placement}]} = await runWorkbenchScript({source, type: 'build'});
  assert.ok(Math.abs(placement.xMm) < 1e-10);
  assert.equal(placement.yMm, 2);
  assert.equal(placement.rotationDeg, 90);
});
