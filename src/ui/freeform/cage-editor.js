import {
  cageBrushPreview, cageFeaturePatch, cagePointCenter, createCageDraft, selectedCageVertices, transformCageVertices, unitDirection,
} from '../../modeling/freeform-editor/cage.js';
import { prepareSoftCageMove, softCageWeights } from '../../modeling/freeform-editor/soft-selection.js';
import { mountCageViewport } from './cage-viewport.js';

/** onCommit edits the existing feature and may reject. A closed task discards its entire local draft. */
export function showSubdCageEditor({ feature, viewport, openDialog, closeDialog, element, button, onCommit, onDirtyChange, onStateChange }) {
  const { cage, elements, brushes } = createCageDraft(feature.params);
  const dialog = openDialog('编辑控制笼', '拖动三轴手柄，或输入数值后按「调整草稿」。Shift 可多选。', { returnToSelect: true });
  const selected = { vertex: new Set(), edge: new Set(), face: new Set() };
  const pins = new Set();
  let vertices = cage.vertices.map(point => [...point]), gesture = null, drawing, submitting = false, closed = false;

  function choose(name, label, options) {
    const labelNode = element('label', { class: 'form-field' });
    const input = element('select', { name });
    for (const [value, text] of options) input.append(element('option', { value }, text));
    labelNode.append(element('span', {}, label), input);
    return { row: labelNode, input };
  }

  function checkbox(name, label, checked = false) {
    const row = element('label', { class: 'form-field' });
    const input = element('input', { type: 'checkbox', name });
    input.checked = checked;
    row.append(element('span', {}, label), input);
    return { row, input };
  }

  const selection = choose('cageSelectionMode', '选择对象', [['vertex', '控制点'], ['edge', '控制边'], ['face', '控制面']]);
  const mode = choose('cageTransformMode', '变换', [['move', '平移'], ['scale', '缩放'], ['rotate', '旋转']]);
  const show = checkbox('cageVisible', '显示控制笼', true);
  const points = checkbox('cagePoints', '显示控制点', true);
  const translucent = checkbox('cageTranslucent', '半透明显示', true);
  const box = checkbox('cageBoxSelection', '框选');
  const brushPreview = checkbox('cageBrushPreview', '叠加笔刷回放点');
  brushPreview.row.hidden = brushes.length === 0;
  const direction = checkbox('cageDirectionalMove', '沿指定方向平移');
  const soft = checkbox('cageSoftSelection', '软选择');
  const alongNormals = checkbox('cageSoftNormals', '沿各点局部法向');
  const falloff = choose('cageSoftFalloff', '距离衰减', [['smooth', '平滑'], ['linear', '线性']]);
  const radius = element('input', { type: 'number', name: 'cageSoftRadius', min: '0.01', step: 'any', value: 12 });
  const strength = element('input', { type: 'number', name: 'cageSoftStrength', min: '0', max: '1', step: 'any', value: 1 });
  const softPanel = element('div', { class: 'property-form' });
  for (const [text, input] of [['影响半径 mm', radius], ['跟随强度 0–1', strength]]) {
    const row = element('label', { class: 'form-field' });
    row.append(element('span', {}, text), input);
    softPanel.append(row);
  }
  softPanel.append(falloff.row, alongNormals.row);
  const summary = element('p', { class: 'property-footnote', role: 'status' });
  const message = element('p', { class: 'form-error', role: 'alert' });
  const numeric = element('div', { class: 'property-form' });

  function selectionSpec() {
    return {
      vertexIds: [...selected.vertex],
      edges: [...selected.edge].map(id => [...elements.edge[id]]),
      faceIds: [...selected.face],
    };
  }

  function showError(error) { message.textContent = error?.message || String(error); }
  function activeIds() { return selectedCageVertices(elements, selectionSpec()); }
  function movableIds() { return activeIds().filter(id => !pins.has(id)); }
  function changed() { return vertices.some((p, id) => p.some((v, axis) => v !== cage.vertices[id][axis])); }

  function softOptions() {
    return soft.input.checked && mode.input.value === 'move' ? {
      radiusMm: radius.valueAsNumber, strength: strength.valueAsNumber, falloff: falloff.input.value,
      alongNormals: alongNormals.input.checked, protectVertexIds: [...pins],
    } : null;
  }

  function state() {
    return {
      featureId: feature.id, selection: selectionSpec(), pinnedVertexIds: [...pins].sort((a, b) => a - b),
      affectedVertexIds: activeIds(), dirty: changed(), submitting,
      visible: show.input.checked, translucent: translucent.input.checked, showPoints: points.input.checked,
      boxPicking: box.input.checked, selectionMode: selection.input.value, transformMode: mode.input.value,
      softSelection: soft.input.checked && mode.input.value === 'move' ? {
        ...softOptions(), radiusMm: radius.valueAsNumber || null,
        strength: Number.isFinite(strength.valueAsNumber) ? strength.valueAsNumber : null,
      } : null,
    };
  }

  function update() {
    if (closed) return;
    const dirty = changed();
    summary.textContent = `选中 ${activeIds().length} 个控制点 · 固定 ${pins.size} 个`;
    apply.disabled = submitting || !dirty;
    adjust.disabled = submitting || !movableIds().length;
    reset.disabled = submitting || !dirty;
    pin.disabled = submitting || !movableIds().length;
    unpin.disabled = submitting || activeIds().every(id => !pins.has(id));
    for (const control of dialog.querySelectorAll('input, select')) control.disabled = submitting;
    cancel.disabled = submitting;
    drawing?.update();
    onDirtyChange?.(dirty);
    onStateChange?.(state());
  }

  function setSelection(kind, ids, additive) {
    if (submitting) return;
    if (!additive) Object.values(selected).forEach(values => values.clear());
    for (const id of ids) {
      if (additive && selected[kind].has(id)) selected[kind].delete(id);
      else selected[kind].add(id);
    }
    message.textContent = '';
    update();
  }

  let fields = {};
  function drawInputs() {
    const options = softOptions();
    soft.row.hidden = mode.input.value !== 'move';
    softPanel.hidden = !options;
    direction.row.hidden = mode.input.value !== 'move' || !!options?.alongNormals;
    numeric.replaceChildren();
    fields = {};
    if (options?.alongNormals) {
      numberField('amount', '法向位移 mm', 0);
      return;
    }
    const isScale = mode.input.value === 'scale';
    const axisKind = mode.input.value === 'rotate' || direction.input.checked && !isScale;
    const labels = isScale ? ['X 倍数', 'Y 倍数', 'Z 倍数'] :
      axisKind ? ['方向 X', '方向 Y', '方向 Z'] : ['ΔX mm', 'ΔY mm', 'ΔZ mm'];
    const defaults = isScale ? [1, 1, 1] : axisKind ? [0, 0, 1] : [0, 0, 0];
    for (const [i, key] of ['x', 'y', 'z'].entries()) numberField(key, labels[i], defaults[i]);
    if (mode.input.value === 'rotate') numberField('amount', '角度 °', 0);
    else if (axisKind) numberField('amount', '沿方向位移 mm', 0);
  }

  function numberField(key, label, initial) {
    const row = element('label', { class: 'form-field' });
    const input = element('input', { type: 'number', step: 'any', name: `cageValue${key}`, value: initial });
    fields[key] = input;
    row.append(element('span', {}, label), input);
    numeric.append(row);
  }

  function numericValue(key) {
    const input = fields[key];
    if (!Number.isFinite(input?.valueAsNumber)) throw new Error('请填写有效的变换数值。');
    return input.valueAsNumber;
  }

  function numericTransform() {
    const vector = ['x', 'y', 'z'].map(numericValue);
    if (mode.input.value === 'scale') return { kind: 'scale', factors: vector };
    if (mode.input.value === 'rotate') return { kind: 'rotate', axis: vector, angleDeg: numericValue('amount') };
    if (direction.input.checked) return { kind: 'move', direction: vector, distanceMm: numericValue('amount') };
    return { kind: 'move', deltaMm: vector };
  }

  function adjustDraft() {
    try {
      const options = softOptions();
      if (!options) vertices = transformCageVertices(vertices, activeIds(), numericTransform(), pins);
      else {
        const move = prepareSoftCageMove({ ...cage, vertices }, activeIds(), options).move;
        const transform = options.alongNormals ? { distanceMm: numericValue('amount') } : numericTransform();
        if (transform.direction) {
          const deltaMm = unitDirection(transform.direction).map(value => value * transform.distanceMm);
          vertices = move({ deltaMm });
        } else vertices = move(transform);
      }
      message.textContent = '';
      update();
    } catch (error) { showError(error); }
  }

  const adjust = button('调整草稿', adjustDraft, 'secondary');
  const reset = button('重置草稿', () => {
    vertices = cage.vertices.map(point => [...point]);
    message.textContent = '';
    update();
  }, 'secondary');
  const pin = button('固定选点', () => { activeIds().forEach(id => pins.add(id)); update(); }, 'secondary');
  const unpin = button('取消固定', () => { activeIds().forEach(id => pins.delete(id)); update(); }, 'secondary');
  const clear = button('清除选择', () => setSelection(selection.input.value, [], false), 'secondary');
  const cancel = button('取消', () => closeDialog(), 'secondary');
  const apply = button('应用控制笼', async () => {
    if (!changed() || submitting) return;
    message.textContent = '';
    submitting = true;
    update();
    try {
      const result = await onCommit(feature.id, cageFeaturePatch(cage, vertices));
      if (result === false || ['failed', 'rejected'].includes(result?.status)) {
        throw new Error(result?.error?.message || result?.message || '控制笼编辑未能提交。');
      }
      if (!closed) closeDialog(false);
    } catch (error) {
      if (!closed) showError(error);
    } finally {
      submitting = false;
      update();
    }
  }, 'primary');

  const controls = element('div', { class: 'dialog-footer' });
  controls.append(clear, pin, unpin);
  const footer = element('div', { class: 'dialog-footer' });
  footer.append(cancel, reset, adjust, apply);
  dialog.append(selection.row, show.row, points.row, translucent.row, box.row, brushPreview.row, summary,
    controls, mode.row, soft.row, softPanel, direction.row, numeric, message, footer);

  for (const control of [selection, show, points, translucent, box, brushPreview]) control.input.addEventListener('change', update);
  for (const control of [mode, direction, soft, alongNormals]) control.input.addEventListener('change', () => { drawInputs(); update(); });
  for (const input of [radius, strength, falloff.input]) input.addEventListener('input', update);
  drawInputs();

  let brushSources, brushVertices;
  function brushOverlay() {
    if (!brushPreview.input.checked) return null;
    if (brushSources !== vertices) {
      brushSources = vertices;
      try {
        brushVertices = cageBrushPreview({ ...cage, vertices }, brushes).vertices;
      } catch (error) {
        brushVertices = null;
        showError(error);
      }
    }
    return brushVertices;
  }

  function softOverlay() {
    const options = softOptions();
    if (!options) return {};
    try {
      if (gesture) return { weights: gesture.soft?.weights, normalDirection: gesture.soft?.primaryDirection };
      if (options.alongNormals) {
        const prepared = prepareSoftCageMove({ ...cage, vertices }, activeIds(), options);
        return { weights: prepared.weights, normalDirection: prepared.primaryDirection };
      }
      return { weights: softCageWeights(vertices, activeIds(), options) };
    } catch {
      return {};
    }
  }

  dialog._acceptSelection = true;
  dialog._onClose = () => {
    closed = true;
    drawing?.close();
    onDirtyChange?.(false);
    onStateChange?.(null);
  };
  try {
    drawing = mountCageViewport(viewport, elements, {
      read: () => ({ ...state(), selected, pins, vertices, vertexIds: new Set(activeIds()),
        dragCenter: gesture?.center, brushVertices: brushOverlay(), ...softOverlay() }),
      select: setSelection,
      onGesture(action) {
        if (action === 'start') {
          const options = softOptions(), ids = activeIds();
          try {
            const softMove = options ? prepareSoftCageMove({ ...cage, vertices }, ids, options) : null;
            gesture = { vertices, ids, center: cagePointCenter(vertices, movableIds()), soft: softMove };
            message.textContent = '';
          } catch (error) {
            gesture = null;
            showError(error);
          }
        } else {
          if (action === 'cancel' && gesture) vertices = gesture.vertices;
          gesture = null;
          update();
        }
      },
      onTransform(transform) {
        if (!gesture) return;
        vertices = gesture.soft ? gesture.soft.move(transform) : transformCageVertices(gesture.vertices, gesture.ids, transform, pins);
        message.textContent = '';
        update();
      },
      onError: showError,
    });
    update();
    return { state, close: closeDialog };
  } catch (error) {
    closeDialog();
    throw error;
  }
}