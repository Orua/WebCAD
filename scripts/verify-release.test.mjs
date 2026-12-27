import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {reportReleaseReview} from './report-release-review.mjs';

const root = resolve(import.meta.dirname, '..');
function fixture(t, edition) {
  const dir = mkdtempSync(resolve(process.env.WEBCAD_TEST_TEMP_DIR || tmpdir(), 'webcad-release-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  if (edition) writeFileSync(resolve(dir, 'edition.json'), JSON.stringify({edition, buildId: 'test-build'}));
  return dir;
}

function rejected(script, args, expected, overrides = {}) {
  const env = {...process.env};
  delete env.WEBCAD_EDITION;
  delete env.WEBCAD_DISTRIBUTION_SCOPE;
  const run = spawnSync(process.execPath, ['scripts/' + script, ...args], {
    cwd: root, encoding: 'utf8', windowsHide: true, env: {...env, ...overrides},
  });
  assert.ifError(run.error);
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stderr, expected);
  assert.doesNotMatch(run.stdout, /check passed|gate passed|APPROVED/);
}

test('public package cannot be submitted for integrated distribution without a preset runtime', t => {
  rejected('verify-public-release.mjs', [fixture(t, 'public'), 'integrated-web'],
    /public requires public-web, got integrated-web/);
});

test('public publication defaults reject integrated packages', t => {
  rejected('verify-public-release.mjs', [fixture(t, 'integrated')],
    /integrated requires integrated-web, got public-web/);
});

test('direct verification binds the environment scope and rejects conflicting arguments', t => {
  const dir = fixture(t, 'integrated');
  const env = {WEBCAD_DISTRIBUTION_SCOPE: 'public-web'};
  rejected('verify-release.mjs', [dir], /integrated requires integrated-web, got public-web/, env);
  rejected('verify-release.mjs', [dir, 'integrated-web'], /conflicting distribution scopes/, env);
});

test('static gate rejects unrelated scopes and missing edition metadata', t => {
  const dir = fixture(t);
  rejected('verify-public-release.mjs', [dir, 'agent-host'], /Invalid static distribution scope/);
  rejected('verify-release.mjs', [dir], /ENOENT[^\n]*edition\.json/);
});

test('matching scope still requires a consistent runtime and module inventory', t => {
  const dir = fixture(t, 'public');
  writeFileSync(resolve(dir, 'build-modules.json'), JSON.stringify({edition: 'integrated', modules: [], emittedFiles: []}));
  rejected('verify-public-release.mjs', [dir, 'public-web'], /Module inventory differs from candidate edition/);
  rejected('verify-release.mjs', [dir], /Configured edition differs/, {WEBCAD_EDITION: 'integrated'});
});

test('integrated review reads actual output bytes and reports all missing or changed files', t => {
  const dir = fixture(t, 'integrated');
  mkdirSync(resolve(dir, 'open-source'));
  mkdirSync(resolve(dir, 'automation/remote-agent'), {recursive: true});
  const identity = {edition: 'integrated', buildId: 'test-build'};
  const path = 'automation/remote-agent/host-adapter.js';
  const bytes = Buffer.from('test\r\n');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  writeFileSync(resolve(dir, path), bytes);
  writeFileSync(resolve(dir, 'open-source/build-inputs.json'), '[]');
  writeFileSync(resolve(dir, 'open-source/inventory.json'), JSON.stringify({
    identity, artifacts: [{path, sha256, sizeBytes: bytes.length}],
  }));
  const report = reportReleaseReview(dir);
  assert.equal(report.diagnosticOnly, true);
  const adapter = report.differences.find(file => file.path === 'public/' + path);
  assert.equal(adapter.actual, sha256);
  assert.equal(adapter.inventoryMatches, true);
  const contract = report.differences.find(file => file.path.endsWith('/runtime-contract.json'));
  assert.equal(contract.actual, null);
  assert.ok(report.inventoryMismatches.includes(contract.path));
  writeFileSync(resolve(dir, 'edition.json'), JSON.stringify({...identity, schemaVersion: 1,
    localPageApi: true, agentWorkspace: true, hostChannels: true, services: 'logo-conversion-only',geometry:'browser-worker'}));
  writeFileSync(resolve(dir, 'build-modules.json'), JSON.stringify({edition: 'integrated', modules: [], emittedFiles: []}));
  rejected('verify-public-release.mjs', [dir, 'integrated-web'], /Integrated helper review blocked.*host-adapter\.js.*runtime-contract\.json/);
  writeFileSync(resolve(dir, path), 'test\n');
  assert.ok(reportReleaseReview(dir).inventoryMismatches.includes(adapter.path));
  writeFileSync(resolve(dir, 'edition.json'), JSON.stringify({...identity, edition: 'public'}));
  assert.throws(() => reportReleaseReview(dir), /Expected an integrated candidate/);
});
