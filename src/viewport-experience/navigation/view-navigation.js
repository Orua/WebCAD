import {Box3, Vector3} from 'three';
import {cameraDifferences, readCameraState} from './camera-state.js';

export function createViewNavigation({viewport, bookmarks, getContext, getSelection, onDisplayChange}) {
  let scope, observations = [], cursor = -1, timer, restoring = false, disposed = false;
  const previousCursorZoom = viewport.controls.zoomToCursor;

  function enterDocument() {
    const context = getContext();
    if (scope === context?.documentInstanceId) return;
    clearTimeout(timer);
    scope = context?.documentInstanceId;
    observations = [];
    cursor = -1;
  }

  function record() {
    clearTimeout(timer);
    enterDocument();
    if (disposed || !scope || restoring) return;
    const snapshot = readCameraState(viewport);
    if (cursor >= 0 && cameraDifferences(observations[cursor], snapshot).every(key => key === 'aspect')) return;
    observations = [...observations.slice(0, cursor + 1), snapshot].slice(-32);
    cursor = observations.length - 1;
  }

  function schedule() {
    if (restoring || disposed) return;
    clearTimeout(timer);
    timer = setTimeout(record, 200);
  }

  async function step(offset, options) {
    if (restoring) return {status: 'cancelled'};
    record();
    const next = cursor + offset;
    if (next < 0 || next >= observations.length) return {status: 'unavailable'};
    const active = scope;
    restoring = true;
    try {
      const result = await bookmarks.restoreState(observations[next], options);
      if (result.status === 'applied' && getContext()?.documentInstanceId === active) cursor = next;
      return result;
    } finally {
      restoring = false;
    }
  }

  function selectedBounds() {
    const ids = new Set(getSelection().bodyIds);
    const bounds = new Box3();
    for (const entry of viewport.drawEntries()) {
      if (entry.root.visible && ids.has(entry.logicalId ?? entry.body.id)) bounds.expandByObject(entry.root);
    }
    if (bounds.isEmpty()) throw new Error('请先选中可见对象');
    return bounds;
  }

  function focus({zoom = 1} = {}) {
    if (!(zoom >= 1 && zoom <= 4)) throw new Error('缩放倍率须为 1–4');
    const bounds = selectedBounds();
    record();
    viewport.fit(bounds);
    if (zoom > 1) {
      const state = viewport.cameraPose();
      const origin = new Vector3(...state.target);
      state.position = new Vector3(...state.position).sub(origin).multiplyScalar(1 / zoom).add(origin).toArray();
      if (state.orthographicHeightMm) state.orthographicHeightMm /= zoom;
      viewport.setCamera(state);
    }
    record();
    return readCameraState(viewport);
  }

  function pivot(point = getSelection().point) {
    if (!point?.length || point.length !== 3 || !point.every(Number.isFinite)) {
      throw new Error('请先在面或边上选取旋转中心');
    }
    record();
    const state = viewport.cameraPose();
    state.position = state.position.map((value, index) => value + point[index] - state.target[index]);
    state.target = [...point];
    viewport.setCamera(state);
    record();
    return readCameraState(viewport);
  }

  function display(mode) {
    if (mode === 'selectedOnly' && !getSelection().bodyIds.length) throw new Error('请先选中对象');
    viewport.setTemporaryDisplay(mode);
    onDisplayChange?.();
    return viewport.temporaryDisplay;
  }

  viewport.controls.addEventListener('change', schedule);
  return {
    check: enterDocument, focus, pivot, display,
    previous: options => step(-1, options), next: options => step(1, options),
    zoomToCursor(enabled) { viewport.controls.zoomToCursor = Boolean(enabled); },
    read() { return {cursor, count: observations.length, zoomToCursor: viewport.controls.zoomToCursor}; },
    dispose() {
      disposed = true;
      clearTimeout(timer);
      viewport.controls.zoomToCursor = previousCursorZoom;
      viewport.controls.removeEventListener('change', schedule);
    },
  };
}
