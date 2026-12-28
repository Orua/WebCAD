import {run} from '../../scripts/quality/run.mjs';

process.exitCode = await run(['--seed', '17', '--count', '12', '--matrix', 'full'], {
  worker: new URL('./fault-worker.mjs', import.meta.url),
  workerArgs: [process.argv[2]],
  timeoutMs: process.argv[2] === 'timeout' ? 3000 : 10000,
});
