import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORKBENCH_METHODS,
  WORKBENCH_METHOD_CONTRACTS,
  WORKBENCH_RUNTIME_EXTENSIONS,
  assertWorkbenchMethodsRegistered,
  normalizeScriptExtensions,
  extensionDescriptors,
  workbenchToolId,
} from '../src/workbench/contracts.js';
import {evaluateWorkbenchScript, describeExtensions, invokeScriptExtension, sourceHash} from '../src/workbench/runtime.js';
import {pageCatalogHash, pageDocsHash, searchTools, getTools, infoMetadata, readDocs} from '../src/page-api-docs.js';
import {contextPolicy} from '../src/page-context-policy.js';

test('contracts cover every planned workbench method with complete fields', () => {
  assert.ok(WORKBENCH_METHODS.includes('putScript'));
  assert.ok(WORKBENCH_METHODS.includes('listExtensions'));
  assert.ok(WORKBENCH_METHODS.includes('invokeExtension'));
  for (const name of WORKBENCH_METHODS) {
    const c = WORKBENCH_METHOD_CONTRACTS[name];
    assert.equal(typeof c.title, 'string');
    assert.equal(typeof c.purpose, 'string');
    assert.equal(typeof c.input, 'string');
    assert.equal(typeof c.output, 'string');
    assert.ok(Array.isArray(c.argumentKeys));
    assert.ok(Array.isArray(c.errorCodes));
    assert.ok(['identity', 'revision'].includes(c.contextPolicy));
    assert.equal(contextPolicy(workbenchToolId(name)), c.contextPolicy);
  }
});

test('assertWorkbenchMethodsRegistered catches drift', () => {
  assert.equal(assertWorkbenchMethodsRegistered(WORKBENCH_METHODS), true);
  assert.throws(() => assertWorkbenchMethodsRegistered(WORKBENCH_METHODS.filter(n => n !== 'apply')), /WORKBENCH_CATALOG_DRIFT|Workbench API/);
  assert.throws(() => assertWorkbenchMethodsRegistered([...WORKBENCH_METHODS, 'extraThing']), /WORKBENCH_CATALOG_DRIFT|Workbench API/);
});

test('catalog emits a complete card for every workbench method', () => {
  const ids = WORKBENCH_METHODS.map(workbenchToolId);
  const got = getTools({ids});
  assert.equal(got.items.length, ids.length);
  for (const item of got.items) {
    assert.equal(item.status, 'read');
    assert.ok(item.card);
    assert.equal(item.card.category, 'workbench');
    assert.ok(item.card.purpose || item.card.description);
    assert.ok(item.card.inputContract);
    assert.ok(item.card.outputContract);
    assert.equal(item.card.executableStatus, 'executable');
    assert.ok(Array.isArray(item.card.blockingReasons));
    assert.ok(Array.isArray(item.card.argumentKeys));
    assert.ok(item.card.docsHash);
  }
  const search = searchTools({query: 'workbench putScript', limit: 20});
  assert.ok(search.items.some(hit => hit.id === 'workbench.putScript'));
  const meta = infoMetadata({buildId: 'test', browserReady: true});
  assert.ok(meta.workbenchMethods.includes('putScript'));
  assert.ok(meta.workbenchMethods.includes('listExtensions'));
  assert.equal(typeof pageCatalogHash, 'string');
  assert.equal(typeof pageDocsHash, 'string');
  assert.ok(pageCatalogHash.length > 8);
});

test('api.workbench docs readable', () => {
  const doc = readDocs({docId: 'api.workbench'});
  assert.equal(doc.status, 'read');
  assert.match(doc.body || doc.content || JSON.stringify(doc), /listExtensions|putScript/);
});

test('script extensions normalize, describe, and invoke without main-thread CAD', () => {
  const source = `
defineWorkbench({
  apiVersion: 1,
  title: 'ext-demo',
  fields() { return []; },
  build() {},
  extensions: [
    {
      id: 'script.estimateVolumeHint',
      title: '体积提示',
      description: '纯函数估算提示值',
      inputSchema: {type:'object', properties:{width:{type:'number'}, height:{type:'number'}, depth:{type:'number'}}, required:['width','height','depth']},
      run(args) {
        return {hintMm3: Number(args.width) * Number(args.height) * Number(args.depth)};
      }
    }
  ]
});
`;
  const def = evaluateWorkbenchScript(source);
  const cards = describeExtensions(def);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].id, 'script.estimateVolumeHint');
  assert.equal(cards[0].callable, true);
  assert.equal('run' in cards[0], false);
  const result = invokeScriptExtension(def, 'script.estimateVolumeHint', {width: 2, height: 3, depth: 4});
  assert.deepEqual(result, {hintMm3: 24});
  assert.throws(() => normalizeScriptExtensions([{id: 'cad.output', run() {}}]), /reserved cad/);
  assert.ok(WORKBENCH_RUNTIME_EXTENSIONS.some(x => x.id === 'cad.output' && x.callable === false));
  assert.equal(typeof sourceHash(source), 'string');
});
