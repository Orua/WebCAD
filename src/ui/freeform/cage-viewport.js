import { Group,Vector3 } from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { cagePointCenter } from '../../modeling/freeform-editor/cage.js';

function setAttrs(node, attributes) {
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
}

function onSegment([x, y], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

function insidePolygon([x, y], corners) {
  let inside = false;
  for (let i = 0; i < corners.length; i++) {
    const [ax, ay] = corners[i], [bx, by] = corners[(i + 1) % corners.length];
    if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) inside = !inside;
  }
  return inside;
}

export function pickProjectedCageElement(mode, cornersById, xy) {
  let best = null;
  cornersById.forEach((corners, id) => {
    if (corners.some(p => !p)) return;
    const distance = mode === 'vertex' ? Math.hypot(xy[0] - corners[0][0], xy[1] - corners[0][1]) :
      mode === 'edge' ? onSegment(xy, ...corners) : insidePolygon(xy, corners) ? 0 : Infinity;
    if (distance > 9) return;
    const depth = corners.reduce((sum, p) => sum + p[2], 0) / corners.length;
    if (!best || distance < best.distance || (distance === best.distance && depth < best.depth)) best = { id, distance, depth };
  });
  return best?.id ?? null;
}

export function windowCageElements(cornersById, [x0, y0, x1, y1]) {
  const minX = Math.min(x0, x1), maxX = Math.max(x0, x1);
  const minY = Math.min(y0, y1), maxY = Math.max(y0, y1);
  return cornersById.flatMap((corners, id) => corners.every(p =>
    p && p[0] >= minX && p[0] <= maxX && p[1] >= minY && p[1] <= maxY) ? [id] : []);
}

export function mountCageViewport(viewport, elements, { read, select, onGesture, onTransform, onError, frame }) {
  const { host, controls, scene } = viewport;
  const canvas = viewport.renderer.domElement;
  const layer = canvas.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'svg');
  layer.setAttribute('aria-hidden', 'true');
  layer.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;overflow:hidden;pointer-events:none';
  host.append(layer);

  function add(tag, attrs) {
    const node = canvas.ownerDocument.createElementNS(layer.namespaceURI, tag);
    setAttrs(node, attrs);
    layer.append(node);
    return node;
  }

  const brushRings = [0, 1].map(() => add('circle', { fill: '#7c3aed18', stroke: '#7c3aed', 'stroke-dasharray': '5 4', 'stroke-width': 1.5 }));
  const faceMarks = elements.face.map(() => add('polygon', {}));
  const edgeMarks = elements.edge.map(() => add('line', { 'stroke-linecap': 'round' }));
  const vertexMarks = elements.vertex.map(() => add('circle', { stroke: '#fff', 'stroke-width': 1.4 }));
  const brushMarks = elements.vertex.map(() => add('circle', { r: 3, fill: '#7c3aed' }));
  const box = add('rect', { fill: '#2563eb20', stroke: '#2563eb', visibility: 'hidden' });

  const proxy = new Vector3();
  const xAxis = new Vector3(1, 0, 0);
  const screenRight = new Vector3();
  const previousTouchAction = canvas.style.touchAction;
  const previousSelectionMode = viewport.selectionMode;
  const previousGizmo = viewport.gizmoMode;
  viewport.setGizmo('off');
  viewport.setSelectionMode('view');
  const handle = new TransformControls(viewport.camera, canvas);
  const pivot = viewport.gizmoProxy.clone(false);
  // Work in cage coordinates throughout a drag, including normals and scale.
  const placement=new Group();
  if(frame){
    placement.position.fromArray(frame.origin);
    placement.quaternion.fromArray(frame.quaternion);
  }
  placement.add(pivot);
  scene.add(placement, handle.getHelper());
  placement.updateMatrixWorld(true);
  const toLocal=placement.quaternion.clone().invert();
  handle.setSize(0.72);
  handle.setSpace('world');
  handle.setTranslationSnap(viewport.displayPreferences?.dimensionPrecisionMm ?? 0.01);
  handle.setRotationSnap((viewport.displayPreferences?.anglePrecisionDeg ?? 0.1) * Math.PI / 180);

  let projected = [], pointer = null, handlePointer = null, moving = false, controlsEnabled = true, closed = false;
  const canEdit = () => !viewport.busy && !viewport.interactionLocked && !read().submitting;

  function update(drawOnly = false) {
    if (closed) return;
    const state = read();
    const { width, height } = canvas.getBoundingClientRect();
    const camera = viewport.camera;
    camera.updateMatrixWorld();
    const project = point => {
      proxy.fromArray(point).applyMatrix4(placement.matrixWorld).project(camera);
      if (Math.abs(proxy.z) > 1 || ![proxy.x, proxy.y, proxy.z].every(Number.isFinite)) return null;
      return [(proxy.x + 1) * width / 2, (1 - proxy.y) * height / 2, proxy.z];
    };
    projected = state.vertices.map(project);
    screenRight.copy(xAxis).applyQuaternion(camera.quaternion).applyQuaternion(toLocal);
    brushRings.forEach((ring, i) => {
      const center = state.brushPreview?.centers[i];
      const hit = center && project(center);
      const rim = hit && project(center.map((value, axis) => value + state.brushPreview.radiusMm * screenRight.getComponent(axis)));
      if (!hit || !rim) ring.setAttribute('visibility', 'hidden');
      else setAttrs(ring, { cx: hit[0], cy: hit[1], r: Math.hypot(hit[0] - rim[0], hit[1] - rim[1]), visibility: 'visible' });
    });
    layer.style.display = state.visible ? '' : 'none';
    layer.style.opacity = state.translucent ? '0.63' : '1';

    const selected = state.selected;
    function cornersFor(ids) { return ids.map(id => projected[id]); }
    faceMarks.forEach((node, id) => {
      const corners = cornersFor(elements.face[id]), active = selected.face.has(id);
      if (corners.includes(null) || (!active && state.selectionMode !== 'face')) {
        node.setAttribute('visibility', 'hidden');
        return;
      }
      setAttrs(node, { points: corners.map(p => p.slice(0, 2).join(',')).join(' '),
        fill: active ? '#f97316' : '#0891b2', 'fill-opacity': active ? 0.35 : 0.12, visibility: 'visible' });
    });
    edgeMarks.forEach((node, id) => {
      const [a, b] = cornersFor(elements.edge[id]), active = selected.edge.has(id);
      if (!a || !b) {
        node.setAttribute('visibility', 'hidden');
        return;
      }
      setAttrs(node, { x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke: active ? '#c2410c' : '#0e7490',
        'stroke-width': active ? 3.5 : 1.8, visibility: 'visible' });
    });
    vertexMarks.forEach((node, id) => {
      const hit = projected[id], active = state.vertexIds.has(id), pinned = state.pins.has(id);
      const weight = state.weights?.[id] ?? 0;
      if (!hit || !state.showPoints && !active && !pinned && !weight) {
        node.setAttribute('visibility', 'hidden');
        return;
      }
      setAttrs(node, { cx: hit[0], cy: hit[1], r: active || pinned ? 5.5 : 4 + 1.5 * weight,
        fill: pinned ? '#475569' : active ? '#c2410c' : weight > 0 ? '#2563eb' : '#0e7490',
        opacity: active || pinned || !weight ? 1 : 0.35 + 0.65 * weight, visibility: 'visible' });
    });
    brushMarks.forEach((node, id) => {
      const hit = state.brushVertices?.[id] && project(state.brushVertices[id]);
      if (!hit || !projected[id] || Math.hypot(hit[0] - projected[id][0], hit[1] - projected[id][1]) < 0.5) {
        node.setAttribute('visibility', 'hidden');
        return;
      }
      setAttrs(node, { cx: hit[0], cy: hit[1], visibility: 'visible' });
    });

    handle.camera = viewport.camera;
    handle.enabled = canEdit() && state.visible && !state.boxPicking && !['brush', 'topology'].includes(state.transformMode);
    if (moving || drawOnly) return;
    const movable = [...state.vertexIds].filter(id => !state.pins.has(id));
    const center = cagePointCenter(state.vertices, movable);
    if (!center || !handle.enabled) {
      handle.detach();
      viewport.lastFrameKey = null;
      return;
    }
    pivot.position.fromArray(center);
    if (state.normalDirection) pivot.quaternion.setFromUnitVectors(xAxis, proxy.fromArray(state.normalDirection));
    else pivot.quaternion.identity();
    handle.setSpace(frame || state.normalDirection ? 'local' : 'world');
    handle.showY = handle.showZ = !state.normalDirection;
    pivot.scale.set(1, 1, 1);
    pivot.updateMatrixWorld();
    handle.setMode(state.transformMode === 'move' ? 'translate' : state.transformMode);
    handle.attach(pivot);
    viewport.lastFrameKey = null;
  }

  function adjustForCamera() { update(true); }
  function rememberGesture() {
    moving = true;
    controlsEnabled = controls.enabled;
    controls.enabled = false;
    onGesture('start');
  }
  function updateGesture() {
    if (!moving) return;
    const mode = handle.getMode();
    try {
      if (mode === 'translate') {
        const center = read().dragCenter;
        if (!center) return;
        onTransform({ kind: 'move', deltaMm: pivot.position.toArray().map((value, i) => value - center[i]) });
      } else if (mode === 'scale') {
        onTransform({ kind: 'scale', factors: pivot.scale.toArray() });
      } else {
        const { x, y, z, w } = pivot.quaternion;
        const sine = Math.hypot(x, y, z);
        onTransform({ kind: 'rotate', axis: sine > 1e-12 ? [x, y, z] : [0, 0, 1],
          angleDeg: 2 * Math.atan2(sine, w) * 180 / Math.PI });
      }
    } catch (error) { onError(error); }
  }
  function finishGesture(cancel = false) {
    if (!moving) return;
    moving = false;
    controls.enabled = controlsEnabled;
    onGesture(cancel ? 'cancel' : 'end');
    queueMicrotask(() => update());
  }

  const position = event => {
    const rect = canvas.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
  };
  const corners = mode => elements[mode].map(ids => ids.map(id => projected[id]));
  const additive = event => event.shiftKey || event.ctrlKey || event.metaKey;

  function down(event) {
    if (event.target !== canvas || event.button !== 0 || event.altKey || !read().visible || !canEdit()) return;
    const state = read();
    if (handle.enabled && handle.object && !state.boxPicking) {
      const [x, y] = position(event), r = canvas.getBoundingClientRect();
      handle.pointerHover({ x: 2 * x / r.width - 1, y: 1 - 2 * y / r.height });
      if (handle.axis) {
        handlePointer = event.pointerId;
        return;
      }
    }
    const xy = position(event);
    const id = state.selectionMode === 'vertex' && !state.showPoints ? null :
      pickProjectedCageElement(state.selectionMode, corners(state.selectionMode), xy);
    if (!state.boxPicking && id === null) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    pointer = { id: event.pointerId, xy, mode: state.selectionMode, picked: id, box: state.boxPicking };
    canvas.setPointerCapture(event.pointerId);
  }

  function move(event) {
    if (!pointer?.box || pointer.id !== event.pointerId) return;
    const [x, y] = position(event), [a, b] = pointer.xy;
    setAttrs(box, { x: Math.min(x, a), y: Math.min(y, b), width: Math.abs(a - x), height: Math.abs(b - y), visibility: 'visible' });
    event.stopImmediatePropagation();
  }

  function release(event) {
    if (event.pointerId === handlePointer) handlePointer = null;
    if (!pointer || pointer.id !== event.pointerId) return;
    const recorded = pointer;
    pointer = null;
    box.setAttribute('visibility', 'hidden');
    const xy = position(event);
    const ids = recorded.box && Math.hypot(...xy.map((v, i) => v - recorded.xy[i])) >= 5 ?
      windowCageElements(corners(recorded.mode), [...recorded.xy, ...xy]) :
      recorded.picked === null ? [] : [recorded.picked];
    select(recorded.mode, ids, additive(event));
    event.stopImmediatePropagation();
  }

  function cancelGesture() {
    if (!moving && !pointer && handlePointer === null) return false;
    const pointerId = pointer?.id ?? handlePointer;
    pointer = handlePointer = null;
    box.setAttribute('visibility', 'hidden');
    finishGesture(true);
    handle.pointerUp({ button: 0 });
    if (pointerId !== null && canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    return true;
  }

  function cancel(event) {
    if (event.pointerId === pointer?.id || event.pointerId === handlePointer) cancelGesture();
  }
  const listeners = { pointerdown: down, pointermove: move, pointerup: release, pointercancel: cancel, lostpointercapture: cancel };
  for (const [event, listener] of Object.entries(listeners)) host.addEventListener(event, listener, true);
  controls.addEventListener('change', adjustForCamera);
  handle.addEventListener('mouseDown', rememberGesture);
  handle.addEventListener('objectChange', updateGesture);
  handle.addEventListener('mouseUp', () => finishGesture());
  const observer = new ResizeObserver(adjustForCamera);
  observer.observe(canvas);
  update();

  return {
    update,
    cancelGesture,
    close() {
      if (closed) return;
      closed = true;
      cancelGesture();
      for (const [event, listener] of Object.entries(listeners)) host.removeEventListener(event, listener, true);
      controls.removeEventListener('change', adjustForCamera);
      observer.disconnect();
      handle.dispose();
      canvas.style.touchAction = previousTouchAction;
      if (!viewport.interactionLocked) {
        if (viewport.selectionMode === 'view') viewport.setSelectionMode(previousSelectionMode);
        if (viewport.gizmoMode === 'off' && previousGizmo !== 'off') viewport.setGizmo(previousGizmo);
      }
      scene.remove(placement, handle.getHelper());
      layer.remove();
      viewport.lastFrameKey = null;
    },
  };
}