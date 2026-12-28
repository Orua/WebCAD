import {on} from 'node:events';
import {createKernel} from '../../tests/freeform-exchange.mjs';
import {exercise} from './geometry.mjs';

const requests = on(process, 'message', {close: ['disconnect']});
const kernel = await createKernel();
try {
  process.send({type: 'ready'});
  for await (const [request] of requests) {
    if (request.type === 'stop') {
      process.disconnect();
      break;
    }
    const {case: c} = request;
    const send = message => process.send({index: c.index, ...message});
    const trace = {};
    let result;
    try {
      await exercise(kernel.oc, c, trace, stage => send({type: 'stage', stage}));
      result = {rss: process.memoryUsage.rss()};
    } catch (error) {
      result = {...trace, error: error.message || String(error), code: error.code,
        stack: error.stack, rss: process.memoryUsage.rss()};
      // Remove the trailing rigid operation only if the same check still fails.
      if (c.output !== 'single') {
        const shorter = {...c, output: 'single'}, trial = {};
        try {
          await exercise(kernel.oc, shorter, trial);
        } catch (other) {
          if (trial.stage === trace.stage && other.code === error.code &&
              String(other.message).split(' actual=')[0] === String(result.error).split(' actual=')[0]) {
            result.reduced = {case: shorter, input: trial.input, stage: trial.stage, error: other.message};
          }
        }
      }
    }
    send({type: 'result', result});
    if (result.error) {
      process.disconnect();
      break;
    }
  }
} finally {
  kernel.dispose();
}
