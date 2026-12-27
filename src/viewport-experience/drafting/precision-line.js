import {lineMetrics, resolveLine} from './resolve-line.js';
import {createSketchSnap} from './sketch-snap.js';
import {createSnapMarker} from './snap-marker.js';
import {lineIntentConstraints, lineIntentOptions} from './sketch-intent.js';
import {sketchConstraintLabel, sketchConstraintSymbol} from '../../modeling/profiles/profile-sketch-intent.js';
import './precision-line.css';

const fields = {
  polar: ['长度 mm', '角度 °'],
  relative: ['长度 mm', '相对角 °'],
  local: ['X mm', 'Y mm'],
  localDelta: ['ΔX mm', 'ΔY mm'],
  world: ['X mm', 'Y mm', 'Z mm'],
  worldDelta: ['ΔX mm', 'ΔY mm', 'ΔZ mm'],
};
const labels = {
  polar: '长度 / 角度', relative: '相对上一段', local: '局部坐标', localDelta: '局部增量',
  world: '世界坐标', worldDelta: '世界增量',
};
const format = value => String(Number(value.toFixed(3)));
const svgNode = (surface, name) => document.createElementNS(surface.namespaceURI, name);

export function mountPrecisionLine({surface, active, pointerPoint, snapPoint, getFrame, onAdd, onError}) {
  const panel = document.createElement('section');
  panel.className = 'viewport-e-precision';
  panel.hidden = true;
  panel.setAttribute('aria-label', '精确连线');
  panel.setAttribute('aria-description', '空格切换捕捉候选，按住 Ctrl 暂停捕捉。点击接受才能保存关系。');
  const row = document.createElement('div');
  const mode = document.createElement('select');
  mode.setAttribute('aria-label', '尺寸输入方式');
  for (const [key, label] of Object.entries(labels)) {
    mode.add(new Option(label, key));
  }
  const measure = document.createElement('output');
  measure.className = 'viewport-e-precision-value';
  const relationHint = document.createElement('output');
  relationHint.className = 'viewport-e-precision-relation';
  relationHint.setAttribute('aria-live', 'polite');
  const notice = document.createElement('output');
  notice.setAttribute('aria-live', 'polite');
  const actions = document.createElement('div');
  actions.className = 'viewport-e-precision-actions';
  const action = (label, handler) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', handler);
    actions.append(button);
    return button;
  };
  const accept = action('画线并接受约束', () => commit(true, true));
  const skip = action('仅画线', () => commit(true));
  action('取消当前线段', () => { reset(); surface.focus({preventScroll: true}); });
  panel.append(mode, row, measure, relationHint, actions, notice);
  surface.after(panel);
  const overlay = svgNode(surface, 'g');
  overlay.setAttribute('pointer-events', 'none');
  overlay.classList.add('viewport-e-precision-overlay');
  const aid = svgNode(surface, 'path');
  const preview = svgNode(surface, 'path');
  const marker = svgNode(surface, 'circle');
  marker.setAttribute('r', '.45');
  overlay.append(aid, preview, marker);
  surface.append(overlay);
  const engine = createSketchSnap();
  const indicator = createSnapMarker(surface);

  const listeners = new AbortController();
  const options = {capture: true, signal: listeners.signal};
  let start, startSnap, pointer, gridPoint, previousAngle, cursor, down, dragPending, ignoreClick;
  let inputs = [];
  let shift = false;
  let suppress = false;
  let nearby;
  let committing = false, witness=null;

  function buildFields() {
    inputs = fields[mode.value].map(label => {
      const input = document.createElement('input');
      input.type = 'text';
      input.inputMode = 'decimal';
      input.setAttribute('aria-label', label);
      input.placeholder = label;
      return input;
    });
    row.replaceChildren(...inputs);
  }

  function positionPanel() {
    if (!cursor || panel.hidden) return;
    const {width, height} = panel.getBoundingClientRect();
    const x = cursor.x + width + 14 <= window.innerWidth ? cursor.x + 14 : cursor.x - width - 14;
    const y = cursor.y + height + 14 <= window.innerHeight ? cursor.y + 14 : cursor.y - height - 14;
    panel.style.left = `${Math.max(6, Math.min(x, window.innerWidth - width - 6))}px`;
    panel.style.top = `${Math.max(6, Math.min(y, window.innerHeight - height - 6))}px`;
  }

  function project(point) {
    const matrix = surface.getScreenCTM();
    if (!matrix) return null;
    const screen = new DOMPoint(point[0], -point[1]).matrixTransform(matrix);
    return [screen.x, screen.y];
  }

  function refreshSnap() {
    if (!pointer) return;
    if (shift || suppress) nearby = engine.update({point: pointer, disabled: true});
    else nearby = engine.update({point: pointer, start, project});
  }

  function candidate() {
    return shift || suppress || inputs.some(input => input.value.trim()) ? null : nearby;
  }

  const relations = () => lineIntentOptions({start, startSnap, endSnap: candidate(), project});

  function solution(forPointer = false) {
    const values = inputs.map(input => input.value);
    const typed = values.some(value => value.trim());
    const snap = candidate();
    if (snap && (forPointer || mode.value === 'polar')) {
      const endMm = [...snap.position];
      return {startMm: [...start], endMm, ...lineMetrics(start, endMm, getFrame?.())};
    }
    const fallback = suppress ? pointer : gridPoint;
    if (forPointer && !typed) {
      return resolveLine({start, pointer: shift ? pointer : fallback, restrict: shift});
    }
    return resolveLine({
      start, pointer: shift || typed ? pointer : fallback, previousAngleDeg: previousAngle,
      restrict: shift, frame: getFrame?.(), mode: mode.value, values,
    });
  }

  function draw() {
    witness=null;
    indicator.draw(candidate());
    const proposed = relations();
    accept.disabled = !proposed.length;
    skip.disabled = !start || !pointer;
    const snap = candidate();
    relationHint.textContent = proposed.length
      ? proposed.map(({type}) => `${sketchConstraintSymbol(type)} ${sketchConstraintLabel(type)}`).join(' · ')
      : snap?.referenceType === 'arc3' ? '圆弧仅支持位置捕捉。约束支持独立直线和整圆。'
        : snap ? `${snap.label} · 位置捕捉` : '';
    if (!start || !pointer) {
      overlay.style.display = 'none';
      return;
    }
    overlay.style.display = '';
    marker.setAttribute('cx', start[0]);
    marker.setAttribute('cy', -start[1]);
    try {
      witness=solution();
      const {endMm: [x, y], lengthMm, angleDeg, worldEndMm} = witness;
      aid.setAttribute('d', `M ${start[0]} ${-start[1]} H ${x} V ${-y}`);
      preview.setAttribute('d', `M ${start[0]} ${-start[1]} L ${x} ${-y}`);
      const world = mode.value.startsWith('world') ? ` · 世界 ${worldEndMm.map(format).join(', ')} mm` : '';
      measure.textContent = `${format(lengthMm)} mm · ${format(angleDeg)}° · 局部 ${format(x)}, ${format(y)}${world}`;
    } catch (error) {
      aid.removeAttribute('d');
      preview.removeAttribute('d');
      measure.textContent = error.message;
    }
    positionPanel();
  }

  function reset() {
    start = startSnap = pointer = gridPoint = previousAngle = cursor = nearby = down = dragPending = undefined;
    engine.reset();
    suppress = false;
    shift = false;
    mode.value = 'polar';
    buildFields();
    panel.hidden = true;
    notice.textContent = '';
    draw();
  }

  function commit(fromPointer, acceptIntent = false) {
    if (committing || !start || !pointer) return;
    committing = true;
    try {
      const {startMm, endMm, angleDeg} = solution(fromPointer);
      const id = crypto.randomUUID();
      const constraints = acceptIntent ? lineIntentConstraints(id, relations()) : [];
      const result = onAdd({id, type: 'line', startMm, endMm}, constraints);
      notice.textContent = '';
      dragPending = undefined;
      const {closed, line} = result;
      if (closed) {
        reset();
        surface.focus({preventScroll: true});
      } else {
        previousAngle = line ? lineMetrics(line.startMm, line.endMm).angleDeg : angleDeg;
        start = line?.endMm || endMm;
        startSnap = undefined;
        nearby = undefined;
        mode.value = 'polar';
        buildFields();
        if (!fromPointer) inputs[0].focus({preventScroll: true});
        draw();
      }
    } catch (error) {
      witness=null;
      const message = error.draftMessage || error.message;
      notice.textContent = acceptIntent ? `${message}。可选择“仅画线”或取消。` : message;
      positionPanel();
      onError?.(error);
    } finally {
      committing = false;
    }
  }

  function readPointer(event) {
    pointer = pointerPoint(event);
    gridPoint = snapPoint(event, true);
    shift = event.shiftKey;
    suppress = event.ctrlKey;
    refreshSnap();
  }

  surface.addEventListener('pointermove', event => {
    if (!active()) return;
    event.stopImmediatePropagation();
    if (dragPending) return;
    if (inputs.some(input => input === document.activeElement && input.value.trim())) return;
    if (down && !down.dragged && Math.hypot(event.clientX - down.x, event.clientY - down.y) >= 5) {
      down.dragged = true;
      if (!start) {
        start = down.point;
        startSnap = down.snap;
        cursor = {x: down.x, y: down.y};
        panel.hidden = false;
      }
    }
    notice.textContent = '';
    readPointer(event);
    draw();
  }, options);
  surface.addEventListener('pointerdown', event => {
    if (!active() || dragPending || event.button !== 0) return;
    readPointer(event);
    const snap = candidate();
    down = {x: event.clientX, y: event.clientY, snap, point: [...(snap?.position ?? (suppress ? pointer : gridPoint))]};
    ignoreClick = false;
  }, options);
  surface.addEventListener('pointerup', event => {
    if (!active() || !down) return;
    const {dragged} = down;
    down = undefined;
    if (!dragged) return;
    readPointer(event);
    dragPending = true;
    ignoreClick = true;
    draw();
    surface.focus({preventScroll: true});
  }, options);
  surface.addEventListener('pointercancel', () => { if (down) reset(); }, options);
  surface.addEventListener('click', event => {
    if (!active()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (ignoreClick) {
      ignoreClick = false;
      return;
    }
    if (dragPending) return;
    cursor = {x: event.clientX, y: event.clientY};
    readPointer(event);
    if (start) {
      commit(true);
      return;
    }
    startSnap = candidate();
    start = [...(startSnap?.position ?? (suppress ? pointer : gridPoint))];
    refreshSnap();
    panel.hidden = false;
    draw();
    inputs[0].focus({preventScroll: true});
  }, options);

  function keyDown(event) {
    if (!active()) return;
    if (event.key !== 'Escape' && event.target instanceof HTMLButtonElement) return;
    if ((event.key === 'Shift' || event.key === 'Control') && pointer) {
      shift = event.shiftKey;
      suppress = event.ctrlKey;
      refreshSnap();
      draw();
      return;
    }
    if (event.key === ' ' && candidate() && event.target !== mode) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) nearby = engine.cycle();
      draw();
      return;
    }
    if (!start || !['Enter', 'Escape', 'Tab'].includes(event.key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat) return;
    if (event.key === 'Enter') commit(false);
    if (event.key === 'Escape') {
      if (mode.value !== 'polar' || inputs.some(input => input.value)) {
        mode.value = 'polar';
        buildFields();
        inputs[0].focus({preventScroll: true});
        draw();
      } else {
        reset();
        surface.focus({preventScroll: true});
      }
    }
    if (event.key === 'Tab') {
      const items = [mode, ...inputs, ...actions.querySelectorAll('button:not(:disabled)')];
      const index = items.indexOf(document.activeElement);
      items[(index + (event.shiftKey ? -1 : 1) + items.length) % items.length].focus();
    }
  }

  surface.addEventListener('keydown', keyDown, options);
  panel.addEventListener('keydown', keyDown, options);
  panel.addEventListener('input', event => {
    event.stopPropagation();
    if (event.target !== mode) draw();
  });
  panel.addEventListener('change', event => {
    event.stopPropagation();
    if (event.target !== mode) return;
    buildFields();
    inputs[0].focus({preventScroll: true});
    draw();
  });
  for (const target of [surface, panel]) {
    target.addEventListener('keyup', event => {
      if (event.key === 'Shift' || event.key === 'Control') {
        shift = event.shiftKey;
        suppress = event.ctrlKey;
        refreshSnap();
        draw();
      }
    }, options);
  }

  surface.addEventListener('pointerleave', () => {
    if (down) reset();
    indicator.draw(null);
  }, options);
  reset();
  function inspect(){
    const snap=indicator.read();
    if(!active())return {snap};
    return structuredClone({snap,mode:mode.value,startMm:start??null,pointerMm:pointer??null,gridMm:gridPoint??null,
      values:inputs.map(input=>input.value),restricted:shift,snapDisabled:suppress,committing,
      line:witness,relations:relations(),awaitingDragDecision:!!dragPending,error:notice.textContent||(!witness&&start&&pointer?measure.textContent:null)});
  }
  return {reset, inspect, setEntities: engine.setEntities, circleCenter(event) {
    const raw = pointerPoint(event);
    const snap = engine.update({point: raw, project, disabled: event.ctrlKey, preferCenter: true});
    const center = snap?.kind === 'center' ? {...snap, kind: 'concentric', label: '同心'} : snap;
    indicator.draw(center);
    return center?.position ?? (event.ctrlKey ? raw : null);
  }, dispose() {
    listeners.abort();
    panel.remove();
    overlay.remove();
    indicator.dispose();
  }};
}
