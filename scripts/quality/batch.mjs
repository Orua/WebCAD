import {fork} from 'node:child_process';

// A worker earns a result only for the case currently dispatched to it.
// Wait for close before starting another heap, including after timeouts.
export function runBatch(cases, record, {
  worker = new URL('./worker.mjs', import.meta.url),
  workerArgs = [],
  timeoutMs = 60000,
} = {}) {
  return new Promise(resolve => {
    const child = fork(worker, workerArgs, {windowsHide: true});
    let completed = 0;
    let active;
    let stage = 'startup';
    let closing = false;
    let problem;
    let timer;

    function arm() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        problem = `${stage} exceeded ${timeoutMs / 1000} seconds`;
        closing = true;
        child.kill('SIGKILL');
      }, timeoutMs);
    }

    function dispatch() {
      active = cases[completed];
      stage = 'worker';
      arm();
      child.send({case: active});
    }

    arm();
    child.on('message', msg => {
      if (closing || problem) return;
      if (stage === 'startup' && msg?.type === 'ready') {
        dispatch();
        return;
      }
      if (!active || msg?.index !== active.index) return;
      if (msg.type === 'stage' && typeof msg.stage === 'string') {
        stage = msg.stage;
        return;
      }
      if (msg.type !== 'result' || !msg.result ||
          !Number.isFinite(msg.result.rss) ||
          (msg.result.error !== undefined && typeof msg.result.error !== 'string')) return;
      record(active, msg.result);
      completed++;
      active = undefined;
      if (msg.result.error || completed === cases.length) {
        closing = true;
        stage = 'shutdown';
        arm();
        if (!msg.result.error) child.send({type: 'stop'});
      } else {
        dispatch();
      }
    });
    child.on('error', error => {
      problem ??= error.message;
      closing = true;
      child.kill('SIGKILL');
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const error = problem ?? `worker exited ${signal ?? code}`;
      if (active) {
        record(active, {stage, error});
        completed++;
        resolve({completed});
      } else {
        resolve({completed, workerError: problem || code !== 0 || !closing ? error : undefined});
      }
    });
  });
}
