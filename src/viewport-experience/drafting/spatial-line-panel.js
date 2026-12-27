import {BufferAttribute, BufferGeometry, Group, Line, LineBasicMaterial, Points, PointsMaterial, Vector3} from 'three';
import {confirmSpatialSnap, resolveSpatialPoint, resolveSpatialPointer, spatialFrame, spatialLineMetrics, spatialLineSpec} from './spatial-line.js';
import './spatial-line-panel.css';

const formats = [
  ['world', '世界坐标', ['世界 X', '世界 Y', '世界 Z']],
  ['local', '工作坐标', ['工作 X', '工作 Y', '工作 Z']],
  ['worldDelta', '世界增量', ['世界 ΔX', '世界 ΔY', '世界 ΔZ']],
  ['localDelta', '工作增量', ['工作 ΔX', '工作 ΔY', '工作 ΔZ']],
  ['direction', '长度与方向', ['长度 mm', '方位角 °', '仰角 °']],
  ['relative', '相对上一段方向', ['长度 mm', '相对方位角 °', '相对仰角 °']],
];
const labels = {endpoint: '端点', midpoint: '弧长中点', center: '圆心'};
const print = value => String(Number(value.toFixed(4)));
const sameStamp = (a, b) => a.documentInstanceId === b.documentInstanceId && a.expectedRevision === b.expectedRevision;

function button(text) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = text;
  return element;
}

function linePreview(scene) {
  const object = new Group();
  object.name = 'viewport-e-spatial-draft';
  const lineBuffer = new BufferGeometry();
  const pointBuffer = new BufferGeometry();
  lineBuffer.setAttribute('position', new BufferAttribute(new Float32Array(6), 3));
  pointBuffer.setAttribute('position', new BufferAttribute(new Float32Array(3), 3));
  const line = new Line(lineBuffer, new LineBasicMaterial({color: 0xc26318, depthTest: false}));
  const point = new Points(pointBuffer, new PointsMaterial({color: 0x00799a, size: 9, sizeAttenuation: false, depthTest: false}));
  line.frustumCulled = point.frustumCulled = false;
  line.renderOrder = point.renderOrder = 1100;
  object.add(line, point);
  scene.add(object);
  return {
    set(start, end) {
      line.visible = Boolean(start && end);
      point.visible = Boolean(end);
      if (end) {
        pointBuffer.attributes.position.setXYZ(0, ...end);
        pointBuffer.attributes.position.needsUpdate = true;
      }
      if (line.visible) {
        lineBuffer.attributes.position.setXYZ(0, ...start);
        lineBuffer.attributes.position.setXYZ(1, ...end);
        lineBuffer.attributes.position.needsUpdate = true;
      }
    },
    dispose() {
      object.removeFromParent();
      for (const item of [line, point]) {
        item.geometry.dispose();
        item.material.dispose();
      }
    },
  };
}

export function mountSpatialLine(viewport, {getContext, getFrame, canStart, api}) {
  const scene = viewport.scene;
  const canvas = viewport.renderer.domElement;
  const root = document.createElement('div');
  root.className = 'viewport-e-spatial';
  root.hidden = true;
  const panel = document.createElement('section');
  panel.setAttribute('aria-label', '空间直线输入');
  const mode = document.createElement('select');
  mode.setAttribute('aria-label', '空间输入方式');
  const fields = document.createElement('div');
  fields.className = 'viewport-e-spatial-fields';
  const stage = document.createElement('p');
  const status = document.createElement('output');
  status.setAttribute('aria-live', 'polite');
  const apply = button('确认起点');
  const done = button('结束');
  panel.append(stage, mode, fields, status, apply, done);
  root.append(panel);
  viewport.host.append(root);

  const listeners = new AbortController();
  const signal = listeners.signal;
  let draft;
  let launcher;
  let inputs = [];
  let pointerDown;
  let serial = 0;
  let pending = false;
  let committing = false;

  function positionPanel() {
    if (!draft?.cursor || window.matchMedia('(max-width: 520px)').matches) {
      panel.style.left = '';
      panel.style.top = '';
      return;
    }
    const host = viewport.host.getBoundingClientRect();
    const bounds = panel.getBoundingClientRect();
    const x0 = draft.cursor[0] - host.left;
    const y0 = draft.cursor[1] - host.top;
    const x = x0 + bounds.width + 12 <= host.width ? x0 + 12 : x0 - bounds.width - 12;
    const y = y0 + bounds.height + 12 <= host.height ? y0 + 12 : y0 - bounds.height - 12;
    panel.style.left = `${Math.max(4, Math.min(x, host.width - bounds.width - 4))}px`;
    panel.style.top = `${Math.max(4, Math.min(y, host.height - bounds.height - 4))}px`;
  }

  function configureFields(selected = 'world') {
    mode.replaceChildren(...formats.filter((_, index) => draft?.start ? index !== 5 || draft.previous : index < 2)
      .map(([id, label]) => new Option(label, id)));
    if ([...mode.options].some(option => option.value === selected)) mode.value = selected;
    inputs = formats.find(([id]) => id === mode.value)[2].map(label => {
      const item = document.createElement('input');
      item.type = 'text';
      item.inputMode = 'decimal';
      item.placeholder = label;
      item.setAttribute('aria-label', label);
      return item;
    });
    fields.replaceChildren(...inputs);
    stage.textContent = draft?.start ? '指定终点 · Space 切换捕捉' : '指定起点 · Ctrl 暂停捕捉';
    apply.textContent = draft?.start ? '提交线段' : '确认起点';
  }

  function releasePointer() {
    const id = pointerDown?.pointerId;
    pointerDown = undefined;
    if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }

  function close(focus = false) {
    if (committing) return;
    serial++;
    releasePointer();
    pending = false;
    draft?.preview.dispose();
    draft = undefined;
    delete viewport.spatialLineActive;
    root.hidden = true;
    apply.disabled = done.disabled = false;
    status.textContent = '';
    viewport.lastFrameKey = null;
    if (focus) (launcher?.isConnected ? launcher : canvas).focus({preventScroll: true});
    launcher = undefined;
  }

  function check() {
    if (!draft || committing) return;
    if (!canStart() || !sameStamp(draft.context, getContext())) close();
  }

  function open() {
    if (draft) return close(true);
    if (!canStart()) throw Object.assign(new Error('请先结束当前操作。'),{code:'UI_TASK_ACTIVE'});
    launcher = document.activeElement;
    const frame = structuredClone(getFrame());
    const basis = spatialFrame(frame);
    draft = {frame, basis, context: getContext(), preview: linePreview(scene), candidates: [], candidate: 0};
    viewport.spatialLineActive = true;
    root.hidden = false;
    status.textContent = '';
    configureFields();
    positionPanel();
    canvas.focus({preventScroll: true});
  }

  function solution() {
    const values = inputs.map(input => input.value);
    const typed = values.some(value => value.trim());
    const snap = typed ? null : draft.candidates[draft.candidate];
    return {
      snap,
      point: resolveSpatialPoint({
        mode: mode.value, values, frame: draft.frame, start: draft.start,
        previous: draft.previous, pointer: snap?.world ?? draft.raw,
      }),
    };
  }

  function draw() {
    if (!draft) return;
    try {
      const {point, snap} = solution();
      const coordinates = `XYZ ${point.map(print).join(' / ')} mm`;
      const metrics = draft.start && spatialLineMetrics(draft.start, point, draft.frame);
      const local = draft.basis.local(point);
      draft.readout = {point, local, plane: snap ? 'snap' : draft.pointerPlane, view: draft.view, metrics,
        snap: snap ? {type: snap.type, world: snap.world} : null};
      const work = mode.value.startsWith('local') && '工作 XYZ ' + local.map(print).join(' / ') + ' mm';
      status.textContent = [snap ? labels[snap.type] : draft.pointerPlane === 'view' && '视图平面', coordinates, work,
        metrics && `${print(metrics.lengthMm)} mm · ${print(metrics.azimuthDeg)}° / ${print(metrics.elevationDeg)}°`]
        .filter(Boolean).join(' · ');
      draft.preview.set(draft.start, point);
    } catch (error) {
      draft.readout=null;
      draft.preview.set(draft.start, undefined);
      status.textContent = inputs.some(input => input.value.trim()) ? error.message : '';
    }
    viewport.lastFrameKey = null;
  }

  function pointerPane(event) {
    return viewport.multiView?.active() ? viewport.multiView.viewAt(event) : {
      rect: canvas.getBoundingClientRect(), camera: viewport.camera,
    };
  }

  function readPointer(event, pane) {
    const pointer = {clientX: event.clientX, clientY: event.clientY, pointerType: event.pointerType,
      viewportExperienceRect: pane.rect, viewportExperienceCamera: pane.camera};
    const direction = pane.view ? pane.camera.getWorldDirection(new Vector3()) : undefined;
    const projected = resolveSpatialPointer(viewport.ray(pointer).ray, draft.basis, draft.start, direction);
    draft.raw = projected?.point;
    draft.pointerPlane = projected?.plane;
    const moved = draft.view !== pane.view || !draft.pointer
      || Math.hypot(event.clientX - draft.pointer.clientX, event.clientY - draft.pointer.clientY) > 3;
    draft.pointer = pointer;
    draft.view = pane.view;
    draft.candidates = event.ctrlKey ? [] : viewport.findSnapCandidates(pointer)
      .filter(candidate => labels[candidate.type] && candidate.bodyId && Number.isInteger(candidate.edgeId))
      .map(candidate => ({...candidate, world: candidate.point.toArray()}));
    if (moved || draft.candidate >= draft.candidates.length) draft.candidate = 0;
  }

  async function accept({fromPointer = false} = {}) {
    if (!draft || pending) return;
    check();
    if (!draft) return;
    const ticket = ++serial;
    const context = draft.context;
    const current = () => Boolean(draft && ticket === serial && sameStamp(context, getContext()));
    pending = apply.disabled = true;
    try {
      const input = solution();
      const point = input.snap ? await confirmSpatialSnap(api, context, input.snap, current) : input.point;
      if (!current()) return;
      if (!draft.start) {
        draft.start = point;
        draft.raw = undefined;
        draft.pointerPlane = undefined;
        draft.candidates = [];
        configureFields(mode.value);
      } else {
        const start = draft.start;
        const geometry = spatialLineSpec(start, point, draft.frame, crypto.randomUUID());
        const metrics = spatialLineMetrics(start, point, draft.frame);
        if (!canStart() || !sameStamp(context, getContext())) return close();
        committing = done.disabled = true;
        const result = await api.run({context, idempotencyKey: crypto.randomUUID(),
          steps: [{id: 'space-line', method: 'add', args: geometry}]});
        const step = result.results?.[0]?.result;
        if (result.status !== 'completed' || step?.status !== 'committed') {
          throw new Error(step?.error?.message || result.error?.message || '空间直线未提交');
        }
        const after = getContext();
        if (after.documentInstanceId !== context.documentInstanceId || after.expectedRevision !== step.revisionAfter) {
          throw new Error('工程已变化，请关闭并重新开始');
        }
        draft.context = after;
        draft.previous = metrics;
        draft.start = point;
        draft.raw = undefined;
        draft.pointerPlane = undefined;
        draft.candidates = [];
        configureFields(mode.value);
      }
      draw();
      if (fromPointer) inputs[0].focus({preventScroll: true});
    } catch (error) {
      if (draft && ticket === serial) status.textContent = error.message;
    } finally {
      if (draft && ticket === serial) {
        pending = committing = apply.disabled = done.disabled = false;
      }
    }
  }

  done.addEventListener('click', () => close(true), {signal});
  apply.addEventListener('click', () => void accept(), {signal});
  mode.addEventListener('change', () => { configureFields(mode.value); draw(); }, {signal});
  fields.addEventListener('input', draw, {signal});

  function keydown(event) {
    if (!draft) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Enter' && !event.repeat && event.target.tagName !== 'SELECT'
      && event.target.tagName !== 'BUTTON') {
      event.preventDefault();
      event.stopPropagation();
      void accept();
    } else if (event.code === 'Space' && draft.candidates.length && (event.target === canvas || inputs.includes(event.target) && !event.target.value.trim())) {
      event.preventDefault();
      event.stopPropagation();
      draft.candidate = (draft.candidate + 1) % draft.candidates.length;
      draw();
    }
  }

  panel.addEventListener('keydown', keydown, {signal});
  canvas.addEventListener('keydown', keydown, {signal, capture: true});
  canvas.addEventListener('pointermove', event => {
    if (!draft || pending) return;
    const pane = pointerPane(event);
    if (!pane || pointerDown && pane.view !== pointerDown.view) return;
    readPointer(event, pane);
    draw();
  }, {signal});
  canvas.addEventListener('pointerdown', event => {
    if (!draft || event.button !== 0) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (pending || pointerDown) return;
    const pane = pointerPane(event);
    if (!pane) return;
    if (pane.view) viewport.multiView.setActive(pane.view);
    pointerDown = {...pane, clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId};
    canvas.setPointerCapture(event.pointerId);
  }, {signal, capture: true});
  canvas.addEventListener('pointerup', event => {
    if (!draft || event.button !== 0) return;
    event.stopImmediatePropagation();
    if (event.pointerId !== pointerDown?.pointerId) return;
    const pane = pointerPane(event);
    const clicked = pane && pane.view === pointerDown.view && pane.epoch === pointerDown.epoch
      && ['left', 'top', 'width', 'height'].every(key => pane.rect[key] === pointerDown.rect[key])
      && Math.hypot(event.clientX - pointerDown.clientX, event.clientY - pointerDown.clientY) <= 5;
    releasePointer();
    if (!clicked || pending) return;
    readPointer(event, pane);
    draft.cursor = [event.clientX, event.clientY];
    positionPanel();
    void accept({fromPointer: true});
  }, {signal, capture: true});
  canvas.addEventListener('dblclick', event => {
    if (draft) event.stopImmediatePropagation();
  }, {signal, capture: true});
  for (const event of ['pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(event, e => { if (pointerDown?.pointerId === e.pointerId) releasePointer(); }, {signal});
  }
  return {
    open, check, active: () => Boolean(draft),
    read: () => ({active:!!draft,start:draft?.start,previous:draft?.previous,pending:Boolean(pending),
      ...(draft?{mode:mode.value,readout:draft.readout??null,message:status.textContent}:{})}),
    dispose() { listeners.abort(); close(); root.remove(); },
  };
}
