function sameModel(a, b) {
  return a && b && a.documentInstanceId === b.documentInstanceId && a.revision === b.revision;
}

function activeWork(viewport) {
  return viewport.userViewActive || viewport.viewInteraction !== 'settled' || viewport.busy
    || viewport.measurementPending || viewport.sketch || viewport.measuring || viewport.roundGuide
    || viewport.logoGuide || viewport.reliefGuide || viewport.surfaceSculptGuide
    || viewport.anchorDragEnabled || viewport.draggingGizmo || viewport.draggingAnchor
    || viewport.surfaceAnalysis || viewport.locationMarking || viewport.exactDisplayDetail?.pending
    || viewport.host?.dataset.eMultiActive === 'true'
    || ['inspect', 'product'].includes(viewport.host?.dataset.eRenderMode);
}

export function stableDisplayMatrix(matrix) {
  return matrix.map(value => Math.round(value * 1e9) / 1e9);
}

export function createIdleFramePolicy(viewport, {
  now = () => performance.now(), idleCheckMs = 110, quietMs = 220, enable = false,
} = {}) {
  let enabled = enable;
  let lastRun = -Infinity;
  let busyUntil = -Infinity;
  let cached = 0;
  let wakeContext;
  const wake = () => {
    busyUntil = now() + quietMs;
    cached = 0;
  };

  function allow(forceFine, frame = {}) {
    if (!enabled || forceFine || frame.frameSource !== 'animation-frame') return true;
    const next = now();
    const model = viewport.modelContext;
    const rendered = sameModel(model, viewport.renderedContext);
    const changed = !sameModel(model, wakeContext);
    if (changed || !rendered || viewport.lastFrameKey == null || activeWork(viewport)) wake();
    wakeContext = model;
    if (next < busyUntil || cached < 2 || next - lastRun >= idleCheckMs) {
      lastRun = next;
      return true;
    }
    return false;
  }

  function completed(frame) {
    if (!enabled || frame?.frameSource !== 'animation-frame') return;
    cached = viewport.cachedFrameReused ? Math.min(cached + 1, 2) : 0;
  }

  function set(value) {
    enabled = Boolean(value);
    wake();
    return enabled;
  }

  return {allow, completed, set, wake, enabled: () => enabled,
    fingerprint: () => enabled && !activeWork(viewport) ? stableDisplayMatrix : null};
}

export function summarizeViewportFrames(samples) {
  const sorted = field => samples.map(item => item[field]).filter(Number.isFinite).sort((a, b) => a - b);
  const summary = field => {
    const values = sorted(field);
    const at = percentile => values.length ? values[Math.min(values.length - 1, Math.ceil(values.length * percentile) - 1)] : null;
    return {p50: at(.5), p95: at(.95)};
  };
  const sum = field => samples.reduce((n, item) => n + (item[field] || 0), 0);
  return {
    callbacks: samples.length, skipped: samples.filter(item => item.skipped).length,
    callbackCpuMs: summary('cpuMs'), cadenceMs: summary('intervalMs'), cpuTotalMs: sum('cpuMs'),
    calls: sum('calls'), triangles: sum('triangles'),
  };
}
