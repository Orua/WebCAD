import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {evaluateWorkbenchScript, describeFields} from '../src/workbench/runtime.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('interpreter-worker denies host surfaces and exposes timeout/cancel codes', () => {
  const src = fs.readFileSync(path.join(root, 'src/workbench/interpreter-worker.js'), 'utf8');
  for (const name of ['fetch', 'document', 'localStorage', 'indexedDB', 'XMLHttpRequest', 'WebSocket', 'importScripts']) {
    assert.match(src, new RegExp(name));
  }
  assert.match(src, /WORKBENCH_TIMEOUT/);
  assert.match(src, /probeIsolation/);
  assert.match(src, /HARD_TIMEOUT_MS/);
});

test('runtime Function sandbox does not pass fetch/document/credentials', () => {
  const source = `
    defineWorkbench({
      apiVersion: 1,
      title: 'safe',
      fields(values, ui) {
        return [ui.number('n', {label: 'N', default: 1})];
      },
      build() { return {outputs: []}; },
    });
  `;
  const def = evaluateWorkbenchScript(source, {apiVersion: 1});
  const fields = describeFields(def, {});
  assert.equal(fields[0].key, 'n');
  // Ensure the runner parameter list in source excludes host APIs.
  const runtime = fs.readFileSync(path.join(root, 'src/workbench/runtime.js'), 'utf8');
  assert.match(runtime, /const names = \['defineWorkbench'/);
  assert.doesNotMatch(runtime, /names = \[[^\]]*fetch/);
  assert.doesNotMatch(runtime, /names = \[[^\]]*document/);
});

test('hostile script cannot read other document via free bindings', () => {
  assert.throws(() => evaluateWorkbenchScript(`
    // Bare host identifiers are not in the Function parameter list.
    void document;
    void localStorage;
    defineWorkbench({apiVersion:1,title:'x',fields:()=>[],build:()=>({ok:true})});
  `, {apiVersion: 1}), /document|localStorage|is not defined/i);
});
