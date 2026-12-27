import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {appendFileSync, closeSync, mkdirSync, openSync, readFileSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {checkFile, checkLegacyOutput, legacy, requireBuild} from './groups.mjs';

const [buildId, directory] = process.argv.slice(2);
requireBuild(buildId);
const url = new URL(process.env.E_APP_URL);
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && url.pathname.endsWith('/'));
async function checkServer() {
  const response = await fetch(new URL('edition.json', url), {redirect: 'error', signal: AbortSignal.timeout(10000)});
  assert.ok(response.ok, 'Missing edition.json');
  const edition = await response.json();
  assert.equal(edition.edition, 'public');
  assert.equal(edition.buildId, buildId);
}
await checkServer();
const out = resolve(directory);
mkdirSync(out); // never reuse a previous run
const record = data => appendFileSync(join(out, 'legacy.jsonl'), JSON.stringify(data) + '\n');
const failures = [];
for (const name of legacy) {
  const evidence = join(out, name);
  mkdirSync(evidence);
  const args = [checkFile(name)];
  const started = new Date().toISOString();
  const log = name + '.log';
  record({name, started, buildId, status: 'RUNNING', program: 'node', arguments: args, channel: 'msedge', url: url.href});
  const fd = openSync(join(out, log), 'wx');
  let child;
  try {
    child = spawnSync(process.execPath, args, {
      cwd: resolve(import.meta.dirname, '../..'), windowsHide: true, stdio: ['ignore', fd, fd],
      env: {...process.env, E_APP_URL: url.href, E_EVIDENCE_DIR: evidence, E_BROWSER_CHANNEL: 'msedge',
        E_TRANSPARENCY_BASELINE: '0', WEBCAD_ACCEPTANCE_BUILD: buildId},
    });
  } finally {
    closeSync(fd);
  }
  let error = child.error?.message;
  if (!error && child.status === 0) {
    try {
      checkLegacyOutput(name, readFileSync(join(out, log), 'utf8'), buildId);
    } catch (failure) {
      error = failure.message;
    }
  }
  const passed = !error && child.status === 0;
  if (!passed) failures.push(name);
  record({name, started, finished: new Date().toISOString(), buildId, log,
    status: passed ? 'PASS' : 'FAIL', exitCode: child.status, error, signal: child.signal});
  console.log(name, 'exit=' + child.status, passed ? 'PASS' : 'FAIL');
}
await checkServer();
const result = {buildId, total: legacy.length, failures, exitCode: failures.length ? 1 : 0};
writeFileSync(join(out, 'result.json'), JSON.stringify(result, null, 2) + '\n', {flag: 'wx'});
process.exitCode = result.exitCode;
