import {resolveLine} from './resolve-line.js';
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
  const row = document.createElement('div');
  const mode = document.createElement('select');
  mode.setAttribute('aria-label', '尺寸输入方式');
  for (const [key, label] of Object.entries(labels)) {
    mode.add(new Option(label, key));
  }
  const measure = document.createElement('output');
  measure.className = 'viewport-e-precision-value';
  panel.append(mode, row, measure);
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

  const listeners = new AbortController();
  const options = {capture: true, signal: listeners.signal};
  let start, pointer, snapped, previousAngle, cursor;
  let inputs = [];
  let shift = false;
  let committing = false;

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

  function solution(forPointer = false) {
    const values = inputs.map(input => input.value);
    const typed = values.some(value => value.trim());
    if (forPointer && !typed) {
      return resolveLine({start, pointer: shift ? pointer : snapped, restrict: shift});
    }
    return resolveLine({
      start, pointer: shift || typed ? pointer : snapped, previousAngleDeg: previousAngle,
      restrict: shift, frame: getFrame?.(), mode: mode.value, values,
    });
  }

  function draw() {
    if (!start || !pointer) {
      overlay.style.display = 'none';
      return;
    }
    overlay.style.display = '';
    marker.setAttribute('cx', start[0]);
    marker.setAttribute('cy', -start[1]);
    try {
      const {endMm: [x, y], lengthMm, angleDeg, worldEndMm} = solution();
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
    start = pointer = snapped = previousAngle = cursor = undefined;
    shift = false;
    mode.value = 'polar';
    buildFields();
    panel.hidden = true;
    draw();
  }

  function commit(fromPointer) {
    if (committing || !start || !pointer) return;
    committing = true;
    try {
      const {startMm, endMm, angleDeg} = solution(fromPointer);
      const closed = onAdd({id: crypto.randomUUID(), type: 'line', startMm, endMm});
      if (closed) {
        reset();
        surface.focus({preventScroll: true});
      } else {
        previousAngle = angleDeg;
        start = endMm;
        mode.value = 'polar';
        buildFields();
        if (!fromPointer) inputs[0].focus({preventScroll: true});
        draw();
      }
    } catch (error) {
      measure.textContent = error.message;
      onError?.(error);
    } finally {
      committing = false;
    }
  }

  function readPointer(event) {
    pointer = pointerPoint(event);
    snapped = snapPoint(event);
    shift = event.shiftKey;
  }

  surface.addEventListener('pointermove', event => {
    if (!active() || !start) return;
    event.stopImmediatePropagation();
    if (inputs.some(input => input === document.activeElement && input.value.trim())) return;
    readPointer(event);
    draw();
  }, options);
  surface.addEventListener('click', event => {
    if (!active()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    cursor = {x: event.clientX, y: event.clientY};
    readPointer(event);
    if (start) {
      commit(true);
      return;
    }
    start = [...snapped];
    panel.hidden = false;
    draw();
    inputs[0].focus({preventScroll: true});
  }, options);

  function keyDown(event) {
    if (!active() || !start) return;
    if (!['Enter', 'Escape', 'Tab', 'Shift'].includes(event.key)) return;
    if (event.key === 'Shift') {
      shift = true;
      draw();
      return;
    }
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
      const items = [mode, ...inputs];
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
      if (event.key === 'Shift') {
        shift = false;
        draw();
      }
    }, options);
  }

  reset();
  return {reset, dispose() {
    listeners.abort();
    panel.remove();
    overlay.remove();
  }};
}
