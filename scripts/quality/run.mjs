import {parseArgs} from 'node:util';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {axes,generate,operations,outputs} from './geometry.mjs';
import {runBatch} from './batch.mjs';

export async function run(args, workerOptions) {
  const {values} = parseArgs({args, options: {
    seed: {type: 'string'}, count: {type: 'string'}, start: {type: 'string'},
    replay: {type: 'string'}, matrix: {type: 'string'},
  }});
  function integer(name, def, max, min = 0) {
    const raw = values[name] ?? String(def);
    if (!/^\d+$/.test(raw) || Number(raw) > max || Number(raw) < min) throw Error('Invalid --' + name);
    return Number(raw);
  }
  const seed = integer('seed', Date.now() >>> 0, 0xffffffff);
  const start = integer('start', 0, 1000000000);
  const count = integer('count', 12, 3000, 1);
  if (values.replay !== undefined && Object.keys(values).length !== 1) throw Error('Use --replay alone');
  if (values.matrix !== undefined && values.matrix !== 'full') throw Error('Invalid --matrix');
  const saved = values.replay === undefined ? null : JSON.parse(readFileSync(values.replay, 'utf8'));
  if (values.replay !== undefined && (!saved?.case || saved.version !== 1)) throw Error('Invalid failure report');
  const matrix = saved?.matrix === 'full' ? 'full' : values.matrix ?? 'legacy';
  const cases = saved ? [saved.case] : Array.from({length: count}, (_, i) => generate(seed, start + i, matrix));
  for (const c of cases) {
    if (!operations.includes(c.op) || !outputs.includes(c.output) ||
        (c.axis !== undefined && !axes.includes(c.axis)) ||
        !Number.isSafeInteger(c.index) || c.index < 0 || !Number.isSafeInteger(c.seed) ||
        !['width','depth','height','x','y','size','delta'].every(k => Number.isFinite(c[k])) ||
        !Number.isInteger(c.count) || c.count < 2 || c.count > 3) throw Error('Invalid generated case');
  }

  const dir = 'agent/output/quality';
  mkdirSync(dir, {recursive: true});
  const id = Date.now() + '-' + process.pid;
  let commit = 'unknown';
  try {
    commit = execFileSync('git', ['rev-parse','HEAD'], {encoding: 'utf8', windowsHide: true, stdio: ['ignore','pipe','ignore']}).trim();
  } catch {}
  const report = {version: 1, commit, started: new Date().toISOString(), matrix, seed: cases[0].seed,
    start: cases[0].index, requested: cases.length, passed: 0, failed: 0, peakRss: 0,
    byPair: {}, byCombination: {}, failureStages: {}, failures: []};
  for (const op of operations) for (const output of outputs) for (const axis of axes) {
    report.byCombination[[op, output, axis].join('/')] = {requested: 0, passed: 0, failed: 0, unrun: 0};
  }
  const pair = c => c.op + '/' + c.output;
  const combination = c => report.byCombination[pair(c) + '/' + (c.axis ?? 'height')];
  for (const c of cases) {
    combination(c).requested++;
    combination(c).unrun++;
  }
  const summary = dir + '/' + id + '.json';
  const save = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n');
  const began = performance.now();
  console.log('seed=' + report.seed + ' start=' + report.start + ' count=' + report.requested +
    ' matrix=' + matrix + ' report=' + summary);

  function record(c, msg) {
    const group = report.byPair[pair(c)] ??= {passed: 0, failed: 0};
    const cell = combination(c);
    const status = msg.error ? 'failed' : 'passed';
    report.peakRss = Math.max(report.peakRss, msg.rss ?? 0);
    report[status]++;
    group[status]++;
    cell[status]++;
    cell.unrun--;
    if (!msg.error) return;
    const path = dir + '/' + id + '-failure-' + c.index + '.json';
    const replayCommand = 'npm run test:geometry -- --replay ' + path;
    save(path, {version: 1, commit, matrix, case: c, ...msg, replayCommand});
    report.failures.push(path);
    report.failureStages[msg.stage] = (report.failureStages[msg.stage] ?? 0) + 1;
    console.error(msg.stage, msg.error, '\n' + replayCommand);
  }

  // Bound native heap lifetime. Stop after three failures instead of flooding the machine.
  for (let i = 0; i < cases.length && report.failed < 3;) {
    const {completed, workerError} = await runBatch(cases.slice(i, i + 12), record, workerOptions);
    i += completed;
    if (workerError) {
      report.workerError = workerError;
      console.error(workerError);
    }
    report.durationMs = Math.round(performance.now() - began);
    report.unrun = cases.length - report.passed - report.failed;
    report.executedCoverage = Object.values(report.byCombination).filter(cell => cell.passed + cell.failed > 0).length;
    save(summary, report);
    console.log('passed=' + report.passed + ' failed=' + report.failed + ' unrun=' + report.unrun + ' ms=' + report.durationMs);
    if (workerError) break;
  }
  return report.passed === cases.length && !report.workerError ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await run(process.argv.slice(2));
}
