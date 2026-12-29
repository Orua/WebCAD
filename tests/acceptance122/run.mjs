// Use a new, disposable localhost page only. This driver creates and replaces many documents.
import { recipes } from './cases.mjs';
import { browserCases } from './browser.mjs';
import { listOperations, validateOperationExample, validateOperationRefs } from '../../src/operation-registry.js';
import { readFileSync } from 'node:fs';
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';

const blocked = ['*/cadservices/*', '*/v1/compute/*', '*/v1/jobs/*', '*/v1/capabilities*'];
const accepted = JSON.parse(
  readFileSync(new URL('../../contracts/accepted-capabilities.json', import.meta.url)),
).operations;

function validateRecipe(recipe, ids) {
  const { op, params, refs, file } = recipe;
  assert.ok(Array.isArray(refs), 'Missing references for ' + op);
  if (file) {
    assert.ok(op === 'import' || op === 'open', 'Unexpected file fixture for ' + op);
    assert.equal(refs.length, 0);
    return;
  }
  assert.ok(ids.has(op), 'Unknown fixture operation: ' + op);
  validateOperationRefs(op, refs.map((_, i) => 'ref' + i));
  // The workbench obtains its runtime IDs only after putScript and preview.
  if (op === 'jsWorkbenchSolid') assert.ok(params.source?.trim(), 'Missing workbench script');
  else validateOperationExample(op, params);
  for (const ref of refs) validateRecipe(ref, ids);
}

export function prepareMatrix(cards = listOperations()) {
  const cases = recipes(cards);
  const ids = new Set(cards.map(c => c.id));
  for (const id of accepted) assert.ok(ids.has(id), 'Missing accepted operation: ' + id);
  for (const [key, recipe] of Object.entries(cases)) {
    assert.match(key, /^[a-zA-Z]+$/);
    assert.equal(recipe.op, key);
    validateRecipe(recipe, ids);
  }
  return cases;
}

export function checkMatrixResult(cases, result) {
  assert.ok(!result.error, result.error);
  assert.deepEqual(result.network, []);
  const ids = Object.keys(cases).sort();
  assert.deepEqual(Object.keys(result.rows).sort(), ids);
  const files = [];
  for (const name of ids) {
    const row = result.rows[name];
    assert.equal(row.name, name);
    assert.equal(row.stage, 'done', name + ' ' + row.error);
    assert.ok(row.undoRedo, name);
    files.push(name + '.webcad');
    if (name !== 'remove') {
      const format = name.startsWith('mesh') && name !== 'meshReconstruct' ? 'stl' : 'step';
      assert.equal(row.file?.format, format, name);
      files.push(name + '.' + format);
    }
  }
  assert.deepEqual([...result.files].sort(), files.sort());
}

function instrument() {
  window.kernelTrace = [];
  window.pageRequests = [];
  const orig = window.fetch.bind(window);
  window.fetch = (url, ...args) => {
    window.pageRequests.push(new URL(url.url || url, location.href).pathname);
    return orig(url, ...args);
  };
  const Worker = window.Worker;
  window.Worker = class extends Worker {
    constructor(url, options) {
      const script = new URL(url, location.href).href;
      const wrapper =
        'const base=' +
        JSON.stringify(script) +
        ";const read=self.fetch.bind(self);self.fetch=(url,...args)=>{const u=new URL(url.url||url,base);self.postMessage({kind:'check-resource',path:u.pathname});if(u.origin!==new URL(base).origin||!u.pathname.startsWith('/webcad/')||u.pathname.includes('/cadservices/'))throw Error('non-static route');return read(url,...args)};import " +
        JSON.stringify(script) +
        ';';
      super(
        script.includes('cad-worker-bootstrap-')
          ? URL.createObjectURL(new Blob([wrapper], { type: 'text/javascript' }))
          : url,
        options,
      );
      this.addEventListener('message', (event) => {
        const m = event.data;
        if (m.kind === 'check-resource') {
          pageRequests.push(m.path);
          event.stopImmediatePropagation();
          return;
        }
        if (['startup', 'progress'].includes(m.kind))
          kernelTrace.push([m.kind, m.progress.label || m.progress.phase]);
      });
    }
  };
  for (const prop of ['localStorage', 'sessionStorage']) {
    const data = new Map();
    Object.defineProperty(window, prop, {
      value: {
        getItem: (k) => data.get(k) ?? null,
        setItem: (k, v) => data.set(k, String(v)),
        removeItem: (k) => data.delete(k),
        get length() {
          return data.size;
        },
        key: (i) => Array.from(data.keys())[i],
      },
    });
  }
}
export async function runGeometryMatrix(page, site, destination) {
  const u = new URL(site);
  assert.equal(u.origin, 'http://localhost');
  assert.ok(u.pathname.startsWith('/webcad/') && !u.search && !u.hash);
  assert.equal(await page.url(), 'about:blank', 'Only a fresh test tab may run this suite');
  const cases = prepareMatrix();
  await mkdir(destination);
  for (const folder of ['data', 'step']) await mkdir(path.join(destination, folder));
  const sources = {},
    input = new URL('./input/', import.meta.url);
  for (const f of await readdir(input))
    sources[f] = (await readFile(new URL(f, input))).toString('base64');
  await writeFile(path.join(destination, 'inputs.json'), JSON.stringify(cases, null, 2));
  await page.cdp('Network.enable');
  await page.cdp('Network.setBlockedURLs', { urls: blocked });
  await page.cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: '(' + instrument.toString() + ')()',
  });
  await page.goto(site);
  await page.waitForFunction(() => window.webcad?.api.getState().summary.kernelReady, undefined, {
    timeout: 60000,
  });
  // Install the local test function by CDP. Pass file bytes separately from executable code.
  await page.cdp('Runtime.evaluate', { expression: 'window.startMatrix=' + browserCases.toString() });
  await page.evaluate(
    (args) => {
      window.startMatrix(args).catch((e) => (window.auditError = e.message));
    },
    { cases, pass: 'matrix', sources },
  );
  await page.waitForFunction(() => window.current122 === 'done' || !!window.auditError, undefined, {
    timeout: 900000,
  });
  const result = await page.evaluate(() => ({
    rows: outcomes,
    error: window.auditError,
    files: Object.keys(files122),
    network: pageRequests.filter((x) => /cadservices|compute\/jobs|\/v1\/(jobs|capabilities)/i.test(x)),
    trace: kernelTrace.length,
    assets: performance.getEntriesByType('resource').map((e) => new URL(e.name).pathname),
    workerAndPage: pageRequests,
    entry: location.pathname,
    bundle: document.querySelector('script[type=module]')?.src,
  }));
  result.operationIds = Object.keys(cases);
  await writeFile(path.join(destination, 'matrix.json'), JSON.stringify(result, null, 2));
  for (const name of result.files) {
    assert.match(name, /^[a-zA-Z]+\.(step|webcad|stl)$/);
    const data = await page.evaluate((name) => {
      let raw = '';
      const bytes = window.files122[name];
      for (let i = 0; i < bytes.length; i += 8192)
        raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return btoa(raw);
    }, name);
    const bytes = Buffer.from(data, 'base64'),
      isProject = name.endsWith('.webcad');
    if (!isProject)
      assert.ok(
        result.rows[name.split('.')[0]].file.sha256.endsWith(
          createHash('sha256').update(bytes).digest('hex'),
        ),
      );
    await writeFile(path.join(destination, isProject ? 'data' : 'step', name), bytes);
  }
  checkMatrixResult(cases, result);
  return { count: result.operationIds.length, files: result.files.length, trace: result.trace };
}
