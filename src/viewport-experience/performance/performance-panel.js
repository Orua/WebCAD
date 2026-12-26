import {createIdleFramePolicy, summarizeViewportFrames} from './idle-frames.js';

export function mountFramePerformance(viewport, host) {
  const policy = createIdleFramePolicy(viewport);
  const control = document.createElement('input');
  control.type = 'checkbox';
  const label = document.createElement('label');
  label.append(control, '空闲时按需绘制');
  host.append(label);
  let events;
  function setPolicies() {
    events?.abort();
    policy.set(control.checked);
    if (!control.checked) return;
    events = new AbortController();
    const options = {capture: true, passive: true, signal: events.signal};
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'keydown', 'input']) {
      viewport.host.addEventListener(type, policy.wake, options);
    }
    window.addEventListener('resize', policy.wake, options);
  }
  control.addEventListener('change', setPolicies);
  let probe;
  let firstAnimationMs;
  function measurePhase(name) {
    probe = {name, previous: null, samples: [], first: performance.now(), startStamp: viewport.lastFrameKey};
  }

  function frameStart(forceFine, frame) {
    const automatic = frame.frameSource === 'animation-frame';
    const current = automatic ? probe : null;
    if (!current && !policy.enabled() && firstAnimationMs !== undefined) return undefined;
    const start = performance.now();
    const normal = policy.allow(forceFine, frame);
    if (!normal) {
      viewport.performanceSampler?.record({
        ...viewport.callbacks.performanceContext?.(), ...viewport.performanceCounts,
        timestampMs: frame.timestampMs, frameSource: 'animation-frame', foreground: document.hasFocus(),
        visible: document.visibilityState === 'visible', interactive: false, capture: false,
        cachedFrameReused: true, resizing: false, contextLost: false, cpuSubmitMs: 0, submittedTriangles: 0, drawCalls: 0,
      });
    }
    const intervalMs = current?.previous == null ? undefined : frame.timestampMs - current.previous;
    if (current) current.previous = frame.timestampMs;

    function put(skipped) {
      if (!current) return;
      if (current.samples.length >= 1800) return;
      const {calls, triangles} = skipped ? {calls: 0, triangles: 0} : viewport.renderer.info.render;
      current.samples.push({skipped, cpuMs: performance.now() - start, intervalMs, calls, triangles});
    }
    if (!normal) {
      put(true);
      return {skip: true};
    }
    return {end() {
      policy.completed(frame);
      if (automatic && firstAnimationMs === undefined) firstAnimationMs = performance.now() - start;
      put(false);
    }};
  }

  return {
    frameStart, measurePhase, fingerprint: policy.fingerprint,
    report() {
      if (!probe) return null;
      const before = JSON.parse(probe.startStamp || '[]');
      const after = JSON.parse(viewport.lastFrameKey || '[]');
      const changingStampSlots = before.flatMap((value, index) => JSON.stringify(value) !== JSON.stringify(after[index]) ? [index] : []);
      const result = {phase: probe.name, changingStampSlots, wallMs: performance.now() - probe.first, ...summarizeViewportFrames(probe.samples)};
      probe = undefined;
      return result;
    },
    read() {
      return {
        enabled: policy.enabled(), firstAnimationMs,
        triangles: viewport.lastRenderedTriangles, ...viewport.renderer.info.memory,
        renderRevision: viewport.renderedContext?.revision,
      };
    },
    dispose() {
      policy.set(false);
      events?.abort();
      control.removeEventListener('change', setPolicies);
      label.remove();
    },
  };
}
