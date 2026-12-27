import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {checkFile, checkLegacyOutput, legacy, requireBuild, verified} from './groups.mjs';

function read(dir, file) {
  const text = readFileSync(join(dir, file), 'utf8').trim();
  assert.ok(text, 'Empty evidence: ' + file);
  return text;
}

function checkCommand({name, program, arguments: args, buildId}) {
  assert.ok(Array.isArray(args) && args.every(arg => typeof arg === 'string'), name + ': invalid arguments');
  if (verified.browser.includes(name) && !['cards', 'suppression'].includes(name)) {
    assert.equal(program, 'npm');
    assert.deepEqual(args, ['run', 'test:' + (name === 'ui-page' ? 'ui:page' : name)]);
    return;
  }
  assert.equal(program, 'node');
  if (name === 'cards') {
    assert.equal(args.length, 4);
    assert.match(args[0], /(?:^|[/\\])contract-browser\.cjs$/);
    assert.match(args[1], /^https?:\/\/(?:127\.0\.0\.1|localhost):\d+\/$/);
    assert.match(args[2], /[/\\]cards\.json$/);
    assert.equal(args[3], buildId.slice(0, 40));
  } else if (name === 'suppression') {
    assert.equal(args.length, 1);
    assert.match(args[0], /(?:^|[/\\])suppression\.cjs$/);
  } else {
    const commands = {
      bridge: ['tests/chain-bridge.browser.mjs'], petals: ['tests/freeform-detail.browser.mjs'],
      preflight: ['scripts/agent-delivery-browser.mjs', '--preflight'],
      recovery: ['scripts/agent-delivery-recovery.mjs'],
      'five-api': ['webcad-skills/benchmark/upgrade-run.mjs'],
      'five-ui': ['scripts/agent-delivery-manual.mjs'],
    };
    assert.deepEqual(args, commands[name] ?? [checkFile(name)], name + ': unexpected command');
  }
}

function checkPassingLog(dir, start, log) {
  const {name, program, buildId} = start;
  // The suppression check intentionally contains a nested failed receipt.
  // Inspect the enclosing result rather than treating it as a suite failure.
  const failure = /^(?:\[(?:FAIL|SKIP|BLOCKED)\]|FAIL(?:ED)?\b|AssertionError|Error:|not ok |page\.goto: Timeout)|"status"\s*:\s*"(?:FAIL|SKIP|BLOCKED|NOT_RUN)"/im;
  assert.ok(!failure.test(log), name + ': failure or skip in passing log');
  for (const id of log.match(/[a-f0-9]{40}-(?:public|integrated)-src-[a-f0-9]{16}(?:-working)?/g) ?? []) {
    assert.equal(id, buildId, name + ': wrong log build');
  }
  if (program === 'npm') {
    assert.match(log, /^\[PASS\] [a-z-]+; exit=0$/m, name + ': missing test runner receipt');
  } else if (name === 'cards') {
    assert.equal(JSON.parse(read(dir, 'cards.json')).build, buildId);
    assert.ok(log.startsWith(buildId + ' '));
  } else if (name === 'preflight') {
    const report = JSON.parse(log);
    assert.equal(report.status, 'PASS');
    assert.equal(report.identity.buildId, buildId);
  } else if (name === 'suppression') {
    const report = JSON.parse(log);
    assert.equal(report.result.build, buildId);
    assert.deepEqual(report.errors, []);
  } else if (name === 'five-api' || name === 'five-ui') {
    const cases = log.split(/\r?\n/).map(line => JSON.parse(line));
    assert.deepEqual(cases.map(item => item[name === 'five-api' ? 'id' : 'caseId']).sort(),
      ['fair', 'flower', 'frame', 'moon', 'rectangle']);
    for (const item of cases) assert.equal(item.status, 'PASS');
  }
}

function attempts(dir, group, names, buildId) {
  const rows = read(dir, group + '.jsonl').split(/\r?\n/).map(line => JSON.parse(line));
  assert.equal(rows.length, names.length * 2, group + ': missing or extra records');
  const expected = new Set(names);
  const records = [];
  for (let i = 0; i < rows.length; i += 2) {
    const start = rows[i], end = rows[i + 1];
    const {name} = start;
    assert.ok(expected.delete(name), group + ': duplicate or unexpected check ' + name);
    assert.equal(start.status, 'RUNNING');
    assert.equal(end.name, name);
    assert.equal(start.buildId, buildId, name + ': wrong start build');
    assert.equal(end.buildId, buildId, name + ': wrong end build');
    assert.equal(start.started, end.started);
    assert.ok(typeof end.started === 'string' && typeof end.finished === 'string' &&
      Date.parse(end.finished) >= Date.parse(end.started), name + ': invalid time');
    checkCommand(start);
    assert.ok(Number.isInteger(end.exitCode), name + ': missing exit');
    assert.equal(end.status, end.exitCode === 0 ? 'PASS' : 'FAIL', name + ': contradictory status');
    assert.ok(!end.signal && !end.error, name + ': child error');
    assert.equal(end.log, name + '.log');
    const log = read(dir, end.log);
    if (end.status === 'PASS') checkPassingLog(dir, start, log);
    if (group === 'legacy') {
      assert.equal(start.channel, 'msedge');
      checkLegacyOutput(name, log, buildId);
    }
    records.push({...end, log: join(dir, end.log), program: start.program, arguments: start.arguments});
  }
  return records;
}

function checkDriver(dir, file, records) {
  const expected = records.map(({name, exitCode}) => name + ' exit=' + exitCode);
  assert.deepEqual(read(dir, file).split(/\r?\n/).sort(), expected.sort(), file + ': inconsistent with group exits');
}

// The historical driver swallowed child failures. Allow only these two initial
// Edge navigation timeouts, never assertion failures or later interaction timeouts.
function checkRetry(dir, first, retry, url) {
  const {name} = first;
  const snap = name === 'sketch-snap';
  assert.ok(snap || name === 'multi-view', name + ': retry not permitted');
  assert.equal(first.exitCode, 1);
  const failure = readFileSync(first.log, 'utf8').trim().replaceAll('\r\n', '\n');
  const navigation = '  - navigating to "' + url + '", waiting until "load"';
  const lines = failure.split('\n');
  assert.match(lines[0], /^node:internal\/modules\/run_main:\d+$/);
  assert.deepEqual(lines.slice(1, 8), ['    triggerUncaughtException(', '    ^', '',
    'page.goto: Timeout ' + (snap ? 14000 : 30000) + 'ms exceeded.', 'Call log:', navigation, '']);
  assert.ok(lines[8].trim().startsWith('at ') && lines[8].replaceAll('\\', '/').endsWith(
    checkFile(name) + (snap ? ':18:14 {' : ':17:14 {')), name + ': wrong timeout origin');
  assert.deepEqual(lines.slice(9, -1), ['  log: [', "    '" + navigation + "'", '  ],', "  name: 'TimeoutError'", '}', '']);
  assert.match(lines.at(-1), /^Node\.js v\d+\.\d+\.\d+$/);
  assert.equal(retry.status, 'PASS');
  assert.deepEqual(retry.arguments, first.arguments);
  assert.equal(retry.program, first.program);
  const output = JSON.parse(read(dir, name + '.log'));
  const artifact = JSON.parse(read(dir, snap ? 'view/E02-result.json' : 'view/E05-quad-result.json'));
  if (snap) {
    for (const [key, length] of [['midpoint', 4], ['concentric', 2], ['tangent', 4]]) {
      assert.ok(Array.isArray(output[key]) && output[key].length === length && output[key].every(Number.isFinite));
      assert.deepEqual(output[key], artifact[key]);
    }
    assert.equal(artifact.exact.status, 'read');
    assert.ok(artifact.exact.items.some(edge => edge.curveType === 'line'));
    assert.ok(artifact.exact.items.some(edge => edge.curveType === 'circle'));
  } else {
    assert.deepEqual(output, artifact);
    assert.deepEqual(output.layouts.map(item => item.layout), ['single', 'quad', 'single']);
    for (const face of ['front', 'top', 'right']) assert.ok(output[face].area > 0);
    assert.ok(Array.isArray(output.pivot) && output.pivot.length === 3 && output.pivot.every(Number.isFinite));
  }
}

export function auditVerified(buildId, dir, retryDir) {
  requireBuild(buildId);
  const groups = Object.fromEntries(Object.entries(verified).map(([group, names]) =>
    [group, attempts(dir, group, names, buildId)]));
  const initial = Object.values(groups).flat();
  assert.deepEqual(readdirSync(dir).filter(file => file.endsWith('.jsonl')).sort(), Object.keys(verified).map(group => group + '.jsonl').sort());
  const full = [...groups.geometry, ...groups.delivery, ...groups.views];
  checkDriver(dir, 'driver.log', groups.browser);
  checkDriver(dir, 'full.log', full);
  const reported = read(dir, 'full.exit');
  const actual = full.some(item => item.exitCode !== 0) ? 1 : 0;
  assert.ok(reported === '0' || (reported === '1' && actual === 1), 'Unexplained full.exit');
  const failed = initial.filter(item => item.exitCode !== 0);
  const result = {buildId, reportedFullExit: Number(reported), actualFullExit: actual, initial, retries: [],
    failed: failed.map(item => item.name), exitCode: failed.length ? 1 : 0};
  if (retryDir === undefined) return result;
  assert.ok(failed.length, 'No failure to retry');
  assert.deepEqual(readdirSync(retryDir).filter(file => file.endsWith('.jsonl')), ['views.jsonl']);
  const retries = attempts(retryDir, 'views', result.failed, buildId);
  const finished = Math.max(...initial.map(item => Date.parse(item.finished)));
  for (const retry of retries) {
    assert.ok(Date.parse(retry.started) > finished, retry.name + ': stale retry');
    checkRetry(retryDir, failed.find(item => item.name === retry.name), retry,
      groups.browser.find(item => item.name === 'cards').arguments[1]);
  }
  return {...result, retries, failed: [], exitCode: 0};
}

export function auditLegacy(buildId, dir) {
  requireBuild(buildId);
  const initial = attempts(dir, 'legacy', legacy, buildId);
  for (const attempt of initial) assert.equal(attempt.exitCode, 0, attempt.name);
  assert.deepEqual(JSON.parse(read(dir, 'result.json')), {buildId, total: legacy.length, failures: [], exitCode: 0});
  return initial;
}
