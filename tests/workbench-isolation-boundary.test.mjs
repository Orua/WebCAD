import test from 'node:test';
import assert from 'node:assert/strict';
import {runWorkbenchScript} from '../src/workbench/runtime.js';

const source = `
  const hostNames = ['fetch', 'document', 'window', 'navigator', 'localStorage', 'indexedDB',
    'XMLHttpRequest', 'WebSocket', 'importScripts', 'cookieStore', 'postMessage', 'webcad', 'process'];
  function checkHost() {
    if (hostNames.some(name => typeof globalThis[name] !== 'undefined')) throw new Error('Unexpected host binding');
  }
  checkHost();
  defineWorkbench({apiVersion:1, title:'safe',
    fields(values, ui) { checkHost(); return [ui.integer('n')]; },
    build() { checkHost(); },
    extensions: [{id:'script.probe', run() { checkHost(); return {ok: true}; }}],
  });
`;

test('top level, fields, build and extensions run without browser or node capabilities', async () => {
  assert.equal((await runWorkbenchScript({source})).fields[0].key, 'n');
  assert.deepEqual((await runWorkbenchScript({source, type: 'build'})).outputs, []);
  assert.deepEqual((await runWorkbenchScript({source, type: 'invokeExtension', extensionId: 'script.probe'})).result, {ok: true});
});

test('each workbench execution gets a fresh context', async () => {
  await runWorkbenchScript({source: `globalThis.projectMarker = 'one'; ${source}`});
  await assert.rejects(runWorkbenchScript({source: `void projectMarker; ${source}`}), /projectMarker/);
});
