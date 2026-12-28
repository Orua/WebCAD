import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {generate} from '../../scripts/quality/geometry.mjs';

const cli = fileURLToPath(new URL('../../scripts/quality/run.mjs', import.meta.url));
const harness = fileURLToPath(new URL('./runner.mjs', import.meta.url));

function launch(t, label, script, args, prepare = () => {}) {
  const evidence = process.env.WEBCAD_QUALITY_EVIDENCE;
  const cwd = mkdtempSync(join(evidence ?? tmpdir(), label + '-'));
  if (!evidence) t.after(() => rmSync(cwd, {recursive: true}));
  prepare(cwd);
  const run = spawnSync(process.execPath, [script, ...args], {cwd, encoding: 'utf8', timeout: script === cli ? 200000 : 60000});
  if (evidence) writeFileSync(join(cwd, 'process.log'), run.stdout + run.stderr + '\nexit=' + run.status + '\n');
  assert.ifError(run.error);
  const path = run.stdout.match(/report=(\S+\.json)/)?.[1];
  assert.ok(path, run.stderr);
  const read = path => JSON.parse(readFileSync(join(cwd, path), 'utf8'));
  const report = read(path);
  assert.equal(report.passed + report.failed + report.unrun, report.requested);
  assert.deepEqual(
    ['requested','passed','failed','unrun'].map(key =>
      Object.values(report.byCombination).reduce((sum, cell) => sum + cell[key], 0)),
    [report.requested, report.passed, report.failed, report.unrun],
  );
  return {status: run.status, report, failures: report.failures.map(read)};
}

for (const [mode, totals, indexes, error] of [
  ['one', [11, 1, 0], [2], /injected fault/],
  ['three', [5, 3, 4], [1, 4, 7], /injected fault/],
  ['timeout', [11, 1, 0], [2], /edit exceeded/],
  ['crash', [11, 1, 0], [2], /worker exited 23/],
  ['exit', [11, 1, 0], [2], /worker exited 0/],
  ['empty', [11, 1, 0], [2], /worker exited 0/],
  ['duplicate', [12, 0, 0], []],
  ['startup-exit', [0, 0, 12], []],
]) {
  test('geometry CLI worker accounting: ' + mode, t => {
    const {status, report, failures} = launch(t, mode, harness, [mode]);
    assert.equal(status, mode === 'duplicate' ? 0 : 1);
    assert.deepEqual([report.passed, report.failed, report.unrun], totals);
    assert.deepEqual(failures.map(row => row.case.index), indexes);
    for (const row of failures) {
      assert.equal(row.stage, 'edit');
      assert.match(row.error, error);
    }
    if (mode === 'startup-exit') assert.equal(report.workerError, 'worker exited 0');
  });
}

test('real CLI replays the saved V1 failure and retains a same-cause reduction', t => {
  const {axis, ...oldCase} = generate(17, 0);
  const saved = {version: 1, case: {...oldCase, output: 'mirror', x: -100}};
  const replay = (label, row) => launch(t, label, cli, ['--replay', 'input.json'],
    cwd => writeFileSync(join(cwd, 'input.json'), JSON.stringify(row)));
  const original = replay('legacy-replay', saved);
  assert.equal(original.status, 1);
  assert.equal(original.report.executedCoverage, 1);
  assert.equal(original.report.byCombination['faceHole/mirror/height'].failed, 1);
  const [failure] = original.failures;
  assert.deepEqual(failure.case, saved.case);
  assert.equal(failure.stage, 'create');
  assert.match(failure.error, /point|face|outside|孔/i);
  assert.equal(failure.reduced.case.output, 'single');
  assert.equal(failure.reduced.stage, failure.stage);
  assert.equal(failure.reduced.error, failure.error);
  const minimized = replay('reduced-replay', {...failure, case: failure.reduced.case});
  assert.equal(minimized.status, 1);
  assert.equal(minimized.failures[0].stage, failure.stage);
  assert.equal(minimized.failures[0].error, failure.error);
  const valid = replay('legacy-no-axis', {version: 1, case: oldCase});
  assert.equal(valid.status, 0);
  assert.equal(valid.report.passed, 1);
});
