import assert from 'node:assert/strict';
import {once} from 'node:events';
import {summarizeViewportFrames} from '../../src/viewport-experience/performance/idle-frames.js';

// Edge times the callback itself. Exclude the observer and incidental one-shot
// callbacks by following the application's recurring rAF request IDs between
// successive observations. Missing or ambiguous trace data must fail the check.
function durations(trace, samples) {
  const frames = trace.filter(e => e.name === 'FireAnimationFrame').sort((a, b) => a.ts - b.ts);
  const requests = trace.filter(e => e.name === 'RequestAnimationFrame');
  const positions = new Map(frames.map((e, i) => [e.args.data.id, i]));
  const windows = samples.map(({id}, i) => {
    const index = positions.get(id);
    assert.ok(Number.isInteger(index), 'missing Edge observer callback ' + id);
    return frames.slice(i ? positions.get(samples[i - 1].id) + 1 : 0, index);
  });
  // Each candidate must have scheduled its own successor within the callback.
  let chains = windows[0].map(frame => [frame]);
  for (const window of windows.slice(1)) {
    chains = chains.flatMap(chain => {
      const last = chain.at(-1);
      return window.filter(next => requests.some(e => e.ts >= last.ts && e.ts <= last.ts + last.dur &&
        e.tid === last.tid && e.args.data.id === next.args.data.id)).map(next => [...chain, next]);
    });
  }
  // A viewport callback can also schedule a one-off operation in the last
  // window. Only the continuous loop schedules a further callback each time.
  const loops = chains.filter(chain => {
    const last = chain.at(-1);
    return requests.some(e => e.ts >= last.ts && e.ts <= last.ts + last.dur && e.tid === last.tid);
  });
  assert.equal(loops.length, 1, 'expected exactly one continuous Edge animation loop');
  return loops[0].map(e => e.dur / 1000);
}

export function framePhases(page) {
  let session, observer, trace;
  async function begin(phase) {
    session = await page.context().newCDPSession(page);
    trace = [];
    session.on('Tracing.dataCollected', ({value}) => {
      for (const e of value) if (['FireAnimationFrame', 'RequestAnimationFrame'].includes(e.name)) trace.push(e);
    });
    await session.send('Tracing.start', {categories: 'devtools.timeline'});
    observer = await page.evaluateHandle(async phase => {
      const api = window.webcad.api;
      const start = performance.now();
      const samples = [];
      let previous, error;
      const read = async () => {
        const {perfSeq, sampledAtMs, counts} = await api.getPerformanceState();
        const {frame} = api.getState({fields: ['display']}).display;
        return {perfSeq, sampledAtMs, frame, counts};
      };
      previous = await read();
      async function sample(time) {
        try {
          const current = await read();
          // The public sampler records every callback, including policy skips.
          // Only a non-skipped render increments display.frame. Synchronous
          // renders increment both counters and cancel in this difference.
          const skips = (current.perfSeq - previous.perfSeq) - (current.frame - previous.frame);
          if (current.sampledAtMs !== time || ![0, 1].includes(skips)) throw Error('Unmatched viewport frame');
          const {drawCalls: calls, submittedTriangles: triangles} = current.counts;
          samples.push({id, skipped: skips === 1, calls, triangles,
            intervalMs: samples.length ? time - previous.sampledAtMs : undefined});
          previous = current;
          id = requestAnimationFrame(sample);
        } catch (e) { error = e.message; }
      }
      let id = requestAnimationFrame(sample);
      return () => {
        cancelAnimationFrame(id);
        return {phase, wallMs: performance.now() - start, samples, error};
      };
    }, phase);
  }

  async function finish() {
    try {
      const {phase, wallMs, samples, error} = await observer.evaluate(stop => stop());
      const complete = once(session, 'Tracing.tracingComplete');
      await session.send('Tracing.end');
      await complete;
      assert.ifError(error);
      assert.ok(samples.length >= 2, 'insufficient Edge samples');
      const times = durations(trace, samples);
      samples.forEach((sample, i) => {
        sample.cpuMs = times[i];
        assert.ok([sample.cpuMs, sample.calls, sample.triangles].every(Number.isFinite));
      });
      return {phase, wallMs, source: 'Edge FireAnimationFrame + Page API', ...summarizeViewportFrames(samples)};
    } finally {
      await observer.dispose();
      await session.detach();
    }
  }
  return {begin, finish};
}
