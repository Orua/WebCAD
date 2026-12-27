import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {auditLegacy, auditVerified} from '../../scripts/acceptance/audit.mjs';
import {checkFile, legacy, verified} from '../../scripts/acceptance/groups.mjs';

const build = 'a'.repeat(40) + '-public-src-1234567890abcdef';
const other = build.replace('1234', '4321');
const url = 'http://127.0.0.1:12345/';
const name = 'sketch-snap';

function fixture(t, failure = true) {
  const root = mkdtempSync(join(tmpdir(), 'webcad-acceptance-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const dir = join(root, 'initial'), retry = join(root, 'retry'), views = join(root, 'legacy');
  for (const path of [dir, retry, join(retry, 'view'), views]) mkdirSync(path);
  const commands = {
    cards: ['contract-browser.cjs', url, 'out/cards.json', build.slice(0, 40)],
    suppression: ['suppression.cjs'], bridge: ['tests/chain-bridge.browser.mjs'],
    petals: ['tests/freeform-detail.browser.mjs'], preflight: ['scripts/agent-delivery-browser.mjs', '--preflight'],
    recovery: ['scripts/agent-delivery-recovery.mjs'], 'five-api': ['webcad-skills/benchmark/upgrade-run.mjs'],
    'five-ui': ['scripts/agent-delivery-manual.mjs'],
  };
  const drivers = {driver: [], full: []};
  function group(path, key, names) {
    const rows = [];
    for (const check of names) {
      const npm = key === 'browser' && !commands[check];
      const failed = failure && path === dir && check === name;
      const log = check + '.log';
      const started = path === retry ? '2026-01-01T00:10:00Z' : '2026-01-01T00:00:00Z';
      const common = {name: check, started, buildId: build};
      rows.push({...common, status: 'RUNNING', program: npm ? 'npm' : 'node', channel: 'msedge',
        arguments: npm ? ['run', 'test:' + check.replace('ui-page', 'ui:page')] : commands[check] ?? [checkFile(check)]},
      {...common, status: failed ? 'FAIL' : 'PASS', exitCode: +failed, finished: started, log});
      if (path === dir) drivers[key === 'browser' ? 'driver' : 'full'].push(check + ' exit=' + Number(failed));
      const result = check === 'metal-finish-catalog' ? '[{"id":"silver"}]' : '{"ok":true}';
      let receipt = result;
      if (npm) receipt = '[PASS] page-browser; exit=0';
      if (check === 'cards') {
        writeFileSync(join(path, 'cards.json'), JSON.stringify({build}));
        receipt = build + ' []';
      }
      if (check === 'suppression') receipt = JSON.stringify({result: {build, rejected: {status: 'failed'}}, errors: []});
      if (check === 'preflight') receipt = JSON.stringify({identity: {buildId: build}, status: 'PASS'});
      if (check.startsWith('five-')) receipt = ['fair', 'flower', 'frame', 'moon', 'rectangle']
        .map(id => JSON.stringify({[check === 'five-api' ? 'id' : 'caseId']: id, status: 'PASS'})).join('\n');
      writeFileSync(join(path, log), path === views ? 'Page API build ' + build + '\n' + result : receipt);
    }
    writeFileSync(join(path, key + '.jsonl'), rows.map(row => JSON.stringify(row)).join('\n'));
  }
  for (const [key, names] of Object.entries(verified)) group(dir, key, names);
  for (const [key, lines] of Object.entries(drivers)) writeFileSync(join(dir, key + '.log'), lines.join('\n'));
  writeFileSync(join(dir, 'full.exit'), '0');
  group(views, 'legacy', legacy);
  writeFileSync(join(views, 'result.json'), JSON.stringify({buildId: build, total: 15, failures: [], exitCode: 0}));
  if (failure) {
    const navigation = '  - navigating to "' + url + '", waiting until "load"';
    writeFileSync(join(dir, name + '.log'), [
      'node:internal/modules/run_main:107', '    triggerUncaughtException(', '    ^', '',
      'page.goto: Timeout 14000ms exceeded.', 'Call log:', navigation, '',
      '    at /fixture/' + checkFile(name) + ':18:14 {', '  log: [', "    '" + navigation + "'",
      '  ],', "  name: 'TimeoutError'", '}', '', 'Node.js v24.15.0',
    ].join('\n'));
    group(retry, 'views', [name]);
    const result = {midpoint: [1, 2, 3, 4], concentric: [0, 0], tangent: [4, 5, 6, 7]};
    writeFileSync(join(retry, name + '.log'), JSON.stringify(result));
    writeFileSync(join(retry, 'view/E02-result.json'), JSON.stringify({...result, exact: {status: 'read', items: [{curveType: 'line'}, {curveType: 'circle'}]}}));
  }
  return {dir, retry, views};
}

function edit(path, file, transform) {
  const target = join(path, file);
  writeFileSync(target, transform(readFileSync(target, 'utf8')));
}

function cli(...args) {
  return spawnSync(process.execPath, [join(import.meta.dirname, '../../scripts/acceptance/verify.mjs'), ...args],
    {encoding: 'utf8', windowsHide: true});
}

test('complete 24 + 15 passes, missing required legacy directory fails', t => {
  const {dir, views} = fixture(t, false);
  const result = cli(build, dir, views);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).legacy.length, 15);
  assert.equal(cli(build, dir).status, 1);
  assert.equal(cli('--verified-only', build, dir).status, 0);
});

test('full.exit=0 cannot hide a child failure, both attempts survive a valid retry', t => {
  const {dir, views, retry} = fixture(t);
  const first = cli(build, dir, views);
  assert.equal(first.status, 1);
  assert.deepEqual(JSON.parse(first.stdout).failed, [name]);
  const second = cli(build, dir, views, retry);
  assert.equal(second.status, 0, second.stderr);
  const report = JSON.parse(second.stdout);
  assert.equal(report.reportedFullExit, 0);
  assert.equal(report.actualFullExit, 1);
  assert.equal(report.initial.length, 24);
  assert.equal(report.initial.find(item => item.name === name).exitCode, 1);
  assert.equal(report.retries.length, 1);
  assert.equal(report.retries[0].exitCode, 0);
  assert.notEqual(report.retries[0].log, report.initial.find(item => item.name === name).log);
});

for (const [label, source, file, mutate] of [
  ['assertion failure', 'dir', name + '.log', () => 'AssertionError: wrong dimensions'],
  ['mixed assertion and timeout', 'dir', name + '.log', text => 'AssertionError\n' + text],
  ['later timeout', 'dir', name + '.log', text => text.replace('page.goto', 'page.waitForFunction')],
  ['changed timeout', 'dir', name + '.log', text => text.replace('14000', '45000')],
  ['missing group', 'dir', 'geometry.jsonl', text => text.split('\n').slice(2).join('\n')],
  ['duplicate check', 'dir', 'views.jsonl', text => text.replaceAll('multi-view', name)],
  ['incomplete run', 'dir', 'delivery.jsonl', text => text.split('\n').slice(0, -1).join('\n')],
  ['false aggregate log', 'dir', 'full.log', text => text.replace('exit=1', 'exit=0')],
  ['driver failure', 'dir', 'driver.log', text => text.replace('exit=0', 'exit=1')],
  ['skipped npm test', 'dir', 'page-api.log', text => text.replace('PASS', 'SKIP')],
  ['missing delivery case', 'dir', 'five-api.log', text => text.split('\n').slice(1).join('\n')],
  ['wrong API receipt', 'dir', 'cards.json', text => text.replace(build, other)],
  ['wrong preflight', 'dir', 'preflight.log', text => text.replace(build, other)],
  ['wrong build', 'dir', 'browser.jsonl', text => text.replace(build, other)],
  ['wrong retry build', 'retry', 'views.jsonl', text => text.replaceAll(build, other)],
  ['stale retry', 'retry', 'views.jsonl', text => text.replaceAll('2026-', '2025-')],
  ['unrelated retry', 'retry', 'views.jsonl', text => text.replaceAll(name, 'multi-view')],
  ['weakened command', 'retry', 'views.jsonl', text => text.replace('.mjs"', '.mjs","--skip"')],
  ['duplicate retry', 'retry', 'views.jsonl', text => text + '\n' + text],
  ['failed retry', 'retry', 'views.jsonl', text => text.replace('PASS', 'FAIL').replace('"exitCode":0', '"exitCode":1')],
  ['false success', 'retry', 'views.jsonl', text => text.replace('"exitCode":0', '"exitCode":1')],
  ['missing log', 'retry', name + '.log', () => ''],
  ['unmatched artifact', 'retry', 'view/E02-result.json', text => text.replace('[1,2', '[2,2')],
]) {
  test('reject ' + label, t => {
    const paths = fixture(t);
    edit(paths[source], file, mutate);
    assert.throws(() => auditVerified(build, paths.dir, paths.retry));
  });
}

test('reject a dirty build, a missing legacy check, and a wrong page identity', t => {
  const {dir, views} = fixture(t, false);
  assert.throws(() => auditVerified(build + '-working', dir));
  edit(views, 'viewport-performance.log', text => text.replace(build, other));
  assert.throws(() => auditLegacy(build, views));
  edit(views, 'legacy.jsonl', text => text.split('\n').slice(0, -2).join('\n'));
  assert.throws(() => auditLegacy(build, views));
});

test('reject incomplete or failed legacy evidence even with a passing summary', t => {
  const {views, dir} = fixture(t, false);
  edit(views, 'legacy.jsonl', text => text.replace('"status":"PASS","exitCode":0', '"status":"FAIL","exitCode":1'));
  const result = cli(build, dir, views);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /appearance-current/);
});

test('a retry cannot rescue a clean first pass with an unrelated failed wrapper', t => {
  const {dir, retry} = fixture(t, false);
  assert.throws(() => auditVerified(build, dir, retry), /No failure/);
  edit(dir, 'full.exit', () => '1');
  assert.throws(() => auditVerified(build, dir), /full.exit/);
});

test('all historical viewport checks use public page inputs and check build identity', () => {
  assert.equal(new Set(legacy).size, 15);
  for (const check of legacy) {
    const script = readFileSync(join(import.meta.dirname, '../..', checkFile(check)), 'utf8');
    assert.match(script, /await waitForViewport\(page\)/, check);
    assert.doesNotMatch(script, /webcadViewportExperience|\.vite-viewport-e|import\(['"]\/src\//, check);
  }
});
