import {
  cageBrushPreview, cageFeaturePatch, cagePointCenter, cageSelectionElements, createCageDraft, selectedCageVertices,
  transformCageVertices, unitDirection,
} from '../../modeling/freeform-editor/cage.js';
import { worldPoint } from '../../work-frame.js';
import { createCageDraftHistory } from '../../modeling/freeform-editor/draft-history.js';
import { prepareSoftCageMove, softCageWeights } from '../../modeling/freeform-editor/soft-selection.js';
import { applySubdBrushes } from '../../subd-brushes.js';
import { mountCageViewport } from './cage-viewport.js';
import { createCageBrushPanel } from './cage-brush-panel.js';
import { applyCageTopology, createCageTopologyPanel } from './cage-topology-panel.js';

/** onCommit edits the existing feature and may reject. A closed task discards its entire local draft. */
export function showSubdCageEditor({ feature, frame, viewport, openDialog, closeDialog, element, button, onCommit, onDirtyChange, onStateChange }) {
  const { cage, elements: originalElements, brushes } = createCageDraft(feature.params);
  const dialog = openDialog('编辑控制笼', '拖动三轴手柄，或输入数值后按「调整草稿」。Shift 可多选。', { returnToSelect: true });
  const selected = { vertex: new Set(), edge: new Set(), face: new Set() };
  const pins = new Set(), history = createCageDraftHistory();
  let draftCage = cage, elements = originalElements, baseBrushes = brushes, draftBrushes = brushes;
  let replaySource = null, replayed = null, previewKey = null, preview = null;
  let vertices = cage.vertices.map(point => [...point]), gesture = null, drawing, submitting = false, closed = false;
  let commitController = null, phase = 'editing', lastError = null;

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
  const mode = choose('cageTransformMode', '变换', [['move', '平移'], ['scale', '缩放'], ['rotate', '旋转'], ['brush', '雕刻笔刷'], ['topology', '控制笼拓扑']]);
  const show = checkbox('cageVisible', '显示控制笼', true);
  const points = checkbox('cagePoints', '显示控制点', true);
  const translucent = checkbox('cageTranslucent', '半透明显示', true);
  const box = checkbox('cageBoxSelection', '框选');
  const brushPreview = checkbox('cageBrushPreview', '叠加笔刷回放点');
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
  const brushPanel = createCageBrushPanel({ element, button, onChange: update, onAdd: addBrush, onRemove: removeBrush });
  const topologyPanel = createCageTopologyPanel({ element, button, selectKind: setSelectionKind, onApply: adjustTopology });

  function selectionSpec() {
    return {
      vertexIds: [...selected.vertex],
      edges: [...selected.edge].map(id => [...elements.edge[id]]),
      faceIds: [...selected.face],
    };
  }

  function showError(error) {
    lastError = { message: error?.message || String(error), ...(error?.code ? { code: error.code } : {}) };
    message.textContent = lastError.message;
  }
  function clearError() {
    phase = 'editing';
    lastError = null;
    message.textContent = '';
  }
  function snapshot() {
    return { draftCage, elements, vertices, baseBrushes, draftBrushes, pins: [...pins],
      selection: Object.fromEntries(Object.entries(selected).map(([kind, ids]) => [kind, [...ids]])) };
  }
  function restore(direction) {
    if (closed || submitting || gesture) return false;
    const previous = history[direction](snapshot());
    if (!previous) return false;
    const remount = previous.elements !== elements;
    ({ draftCage, elements, vertices, baseBrushes, draftBrushes } = previous);
    pins.clear();
    previous.pins.forEach(id => pins.add(id));
    for (const [kind, ids] of Object.entries(previous.selection)) {
      selected[kind].clear();
      ids.forEach(id => selected[kind].add(id));
    }
    if (remount) mountView();
    clearError();
    update();
    return true;
  }
  function sameVertices(a, b) {
    return a.length === b.length && a.every((point, id) => point.every((value, axis) => value === b[id][axis]));
  }
  function activeIds() { return selectedCageVertices(elements, selectionSpec()); }
  function movableIds() { return activeIds().filter(id => !pins.has(id)); }
  function cageChanged() {
    return draftCage !== cage || vertices.some((p, id) => p.some((v, axis) => v !== cage.vertices[id][axis]));
  }
  function changed() { return cageChanged() || draftBrushes !== brushes; }

  function softOptions() {
    return soft.input.checked && mode.input.value === 'move' ? {
      radiusMm: radius.valueAsNumber, strength: strength.valueAsNumber, falloff: falloff.input.value,
      alongNormals: alongNormals.input.checked, protectVertexIds: [...pins],
    } : null;
  }

  function state() {
    return {
      featureId: feature.id, phase, error: lastError ? { ...lastError } : null, ...history.state(),
      selection: selectionSpec(), pinnedVertexIds: [...pins].sort((a, b) => a - b),
      affectedVertexIds: activeIds(), dirty: changed(), submitting, brushCount: draftBrushes.length,
      vertexCount: vertices.length, faceCount: draftCage.faces.length,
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
    dialog.dataset.taskState = phase;
    const { canUndo, canRedo } = history.state();
    undo.disabled = submitting || !!gesture || !canUndo;
    redo.disabled = submitting || !!gesture || !canRedo;
    apply.disabled = submitting || !!gesture || !dirty;
    adjust.disabled = submitting || !movableIds().length || ['brush', 'topology'].includes(mode.input.value);
    reset.disabled = submitting || !dirty;
    pin.disabled = submitting || !movableIds().length;
    unpin.disabled = submitting || activeIds().every(id => !pins.has(id));
    for (const control of dialog.querySelectorAll('input, select')) control.disabled = submitting;
    cancel.disabled = submitting;
    const closeButton = dialog.querySelector('.close-button');
    if (closeButton) closeButton.disabled = submitting;
    const sculpting = mode.input.value === 'brush';
    const topology = mode.input.value === 'topology';
    topologyPanel.update({ shown: topology, submitting });
    adjust.hidden = sculpting || topology;
    numeric.hidden = sculpting || topology;
    brushPreview.row.hidden = sculpting || draftBrushes.length === 0;
    const planned = sculpting ? brushCandidate() : null;
    brushPanel.update({ shown: sculpting, canAdd: planned?.report?.maxDisplacementMm > 0 && draftBrushes.length < 64,
      added: draftBrushes.length - baseBrushes.length, submitting, summaryText: planned?.problem ??
        (planned?.report ? `本笔影响 ${planned.report.affectedControlPoints} 个控制点 · 草稿新增 ${draftBrushes.length - baseBrushes.length} 笔` :
          draftBrushes.length >= 64 ? '已达到 64 笔上限。' : '选择控制点、控制边或控制面定位笔刷中心。') });
    drawing?.update();
    onDirtyChange?.(dirty);
    // Materialize arrays only when an Agent explicitly requests inspection.
    onStateChange?.(state(),()=>{
      const overlay=viewportState();
      return structuredClone({...state(),frame,coordinateSystem:'cage-local',
        cage:{...draftCage,vertices},brushes:draftBrushes,
        weights:overlay.weights??null,normalDirection:overlay.normalDirection??null,
        displayVerticesWorld:overlay.vertices.map(point=>worldPoint(frame,point)),
        brushPreview:planned?{stroke:planned.stroke,report:planned.report,problem:planned.problem,
          verticesWorld:planned.vertices?.map(point=>worldPoint(frame,point))}:null});
    });
  }

  function setSelection(kind, ids, additive) {
    if (submitting) return;
    if (!additive) Object.values(selected).forEach(values => values.clear());
    for (const id of ids) {
      if (additive && selected[kind].has(id)) selected[kind].delete(id);
      else selected[kind].add(id);
    }
    clearError();
    update();
  }

  function setSelectionKind(kind) {
    if (selection.input.value === kind) return;
    selection.input.value = kind;
    setSelection(kind, [], false);
  }

  let fields = {};
  function drawInputs() {
    const options = softOptions();
    soft.row.hidden = mode.input.value !== 'move';
    softPanel.hidden = !options;
    direction.row.hidden = mode.input.value !== 'move' || !!options?.alongNormals;
    numeric.replaceChildren();
    fields = {};
    if (['brush', 'topology'].includes(mode.input.value)) return;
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
      const before = snapshot();
      const options = softOptions();
      if (!options) vertices = transformCageVertices(vertices, activeIds(), numericTransform(), pins);
      else {
        const move = prepareSoftCageMove({ ...draftCage, vertices }, activeIds(), options).move;
        const transform = options.alongNormals ? { distanceMm: numericValue('amount') } : numericTransform();
        if (transform.direction) {
          const deltaMm = unitDirection(transform.direction).map(value => value * transform.distanceMm);
          vertices = move({ deltaMm });
        } else vertices = move(transform);
      }
      if (!sameVertices(before.vertices, vertices)) history.remember(before);
      clearError();
      update();
    } catch (error) { showError(error); }
  }

  const adjust = button('调整草稿', adjustDraft, 'secondary');
  const reset = button('重置草稿', () => {
    history.remember(snapshot());
    baseBrushes = draftBrushes = brushes;
    vertices = cage.vertices.map(point => [...point]);
    if (draftCage !== cage) {
      draftCage = cage;
      elements = originalElements;
      pins.clear();
      Object.values(selected).forEach(values => values.clear());
      mountView();
    }
    clearError();
    update();
  }, 'secondary');
  const undo = button('撤销草稿', () => restore('undo'), 'secondary');
  const redo = button('重做草稿', () => restore('redo'), 'secondary');
  const pin = button('固定选点', () => {
    history.remember(snapshot());
    activeIds().forEach(id => pins.add(id));
    update();
  }, 'secondary');
  const unpin = button('取消固定', () => {
    history.remember(snapshot());
    activeIds().forEach(id => pins.delete(id));
    update();
  }, 'secondary');
  const clear = button('清除选择', () => setSelection(selection.input.value, [], false), 'secondary');
  const cancel = button('取消', () => closeDialog(), 'secondary');
  const apply = button('应用控制笼', async () => {
    if (!changed() || submitting || gesture) return;
    clearError();
    submitting = true;
    phase = 'submitting';
    commitController = new AbortController();
    update();
    try {
      const patch = cageChanged() ? cageFeaturePatch(draftCage, vertices) : {};
      if (draftBrushes !== brushes) patch.brushes = structuredClone(draftBrushes);
      const result = await onCommit(feature.id, patch, { signal: commitController.signal });
      if (result === false || ['failed', 'rejected', 'unknown', 'cancelled'].includes(result?.status)) {
        throw new Error(result?.error?.message || result?.message || '控制笼编辑未能提交。');
      }
      commitController = null;
      if (!closed) closeDialog(false);
    } catch (error) {
      if (!closed) {
        phase = 'failed';
        showError(error);
      }
    } finally {
      commitController = null;
      submitting = false;
      update();
    }
  }, 'primary');

  const controls = element('div', { class: 'cage-actions' });
  controls.append(clear, pin, unpin);
  const historyControls = element('div', { class: 'cage-actions' });
  historyControls.append(undo, redo);
  const footer = element('div', { class: 'dialog-footer' });
  footer.append(cancel, reset, adjust, apply);
  dialog.append(selection.row, show.row, points.row, translucent.row, box.row, brushPreview.row, summary,
    controls, historyControls, mode.row, soft.row, softPanel, direction.row, numeric, brushPanel.root, topologyPanel.root, message, footer);

  for (const control of [selection, show, points, translucent, box, brushPreview]) control.input.addEventListener('change', update);
  for (const control of [mode, direction, soft, alongNormals]) control.input.addEventListener('change', () => {
    if (mode.input.value === 'topology') topologyPanel.enter();
    drawInputs();
    update();
  });
  for (const input of [radius, strength, falloff.input]) input.addEventListener('input', update);
  drawInputs();

  function replayCage() {
    if (replaySource?.vertices === vertices && replaySource?.brushes === draftBrushes) return replayed;
    replaySource = { vertices, brushes: draftBrushes };
    try {
      replayed = cageBrushPreview({ ...draftCage, vertices }, draftBrushes);
    } catch (error) {
      replayed = null;
      showError(error);
    }
    return replayed;
  }

  function brushCandidate() {
    const base = replayCage();
    if (!base) return null;
    try {
      const stroke = brushPanel.read(base.vertices, activeIds(), pins);
      if (!stroke) return null;
      const key = JSON.stringify([base.vertices, stroke]);
      if (key !== previewKey) {
        const result = applySubdBrushes(base, [stroke]);
        const [report] = result.brushReport;
        previewKey = key;
        preview = { stroke, report, vertices: result.vertices, problem: report.warning?.message };
      }
      return preview;
    } catch (error) {
      return { problem: error.message };
    }
  }

  function addBrush() {
    const planned = brushCandidate();
    if (!(planned?.report?.maxDisplacementMm > 0) || draftBrushes.length >= 64) return;
    history.remember(snapshot());
    draftBrushes = [...draftBrushes, planned.stroke];
    clearError();
    update();
  }

  function removeBrush() {
    history.remember(snapshot());
    draftBrushes = draftBrushes.length > baseBrushes.length + 1 ? draftBrushes.slice(0, -1) : baseBrushes;
    clearError();
    update();
  }

  function adjustTopology(action, amount, axis, offsetMm) {
    try {
      const before = { ...draftCage, vertices };
      const result = applyCageTopology(before, action, amount, axis, offsetMm, selectionSpec(), [...pins]);
      if (JSON.stringify(before) === JSON.stringify(result.cage)) return;
      const next = cageSelectionElements(result.cage);
      history.remember(snapshot());
      if (result.vertexIndexMap) {
        const indexMap = result.vertexIndexMap;
        const remap = ids => [...new Set(ids.map(id => indexMap[id]))];
        const remapBrushes = source => source.map(brush => brush.protectVertexIds ?
          { ...brush, protectVertexIds: remap(brush.protectVertexIds) } : brush);
        const reindexedPins = remap([...pins]);
        pins.clear();
        reindexedPins.forEach(id => pins.add(id));
        draftBrushes = draftBrushes === baseBrushes ? remapBrushes(baseBrushes) : remapBrushes(draftBrushes);
        baseBrushes = draftBrushes.length === baseBrushes.length ? draftBrushes : remapBrushes(baseBrushes);
      }
      draftCage = result.cage;
      vertices = result.cage.vertices;
      const elementCountsChanged = Object.keys(next).some(kind => next[kind].length !== elements[kind].length);
      elements = next;
      if (elementCountsChanged || result.vertexIndexMap) {
        Object.values(selected).forEach(values => values.clear());
        mountView();
      }
      clearError();
      update();
    } catch (error) { showError(error); }
  }

  function viewportState() {
    const sculpting = mode.input.value === 'brush';
    const planned = sculpting ? brushCandidate() : null;
    return {
      ...state(), selected, pins, vertexIds: new Set(activeIds()), dragCenter: gesture?.center,
      vertices: sculpting ? replayCage()?.vertices ?? vertices : vertices,
      brushVertices: sculpting ? planned?.vertices : brushPreview.input.checked ? replayCage()?.vertices : null,
      brushPreview: planned?.stroke ? {
        radiusMm: planned.stroke.radiusMm,
        centers: [planned.stroke.centerMm, planned.report.mirroredCenterMm].filter(Boolean),
      } : null,
      ...softOverlay(),
    };
  }
  function softOverlay() {
    const options = softOptions();
    if (!options) return {};
    try {
      if (gesture) return { weights: gesture.soft?.weights, normalDirection: gesture.soft?.primaryDirection };
      if (options.alongNormals) {
        const prepared = prepareSoftCageMove({ ...draftCage, vertices }, activeIds(), options);
        return { weights: prepared.weights, normalDirection: prepared.primaryDirection };
      }
      return { weights: softCageWeights(vertices, activeIds(), options) };
    } catch {
      return {};
    }
  }

  dialog._acceptSelection = true;
  dialog._cancelPicking = () => {
    if (submitting) return true;
    if (drawing?.cancelGesture()) return true;
    if (!box.input.checked) return false;
    box.input.checked = false;
    update();
    return true;
  };
  dialog._onClose = () => {
    if (closed) return;
    closed = true;
    commitController?.abort();
    drawing?.close();
    onDirtyChange?.(false);
    onStateChange?.(null);
  };
  function mountView() {
    drawing?.close();
    drawing = mountCageViewport(viewport, elements, {
      read: viewportState,frame,
      select: setSelection,
      onGesture(action) {
        if (action === 'start') {
          const options = softOptions(), ids = activeIds();
          try {
            const softMove = options ? prepareSoftCageMove({ ...draftCage, vertices }, ids, options) : null;
            gesture = { vertices, ids, center: cagePointCenter(vertices, movableIds()), soft: softMove, before: snapshot() };
            clearError();
            update();
          } catch (error) {
            gesture = null;
            showError(error);
          }
        } else {
          if (gesture) {
            if (action === 'cancel') vertices = gesture.vertices;
            else if (!sameVertices(gesture.vertices, vertices)) history.remember(gesture.before);
          }
          gesture = null;
          update();
        }
      },
      onTransform(transform) {
        if (!gesture) return;
        vertices = gesture.soft ? gesture.soft.move(transform) : transformCageVertices(gesture.vertices, gesture.ids, transform, pins);
        clearError();
        update();
      },
      onError: showError,
    });
  }

  try {
    mountView();
    update();
    return { state, close() { if (!closed) closeDialog(); }, undoDraft: () => restore('undo'), redoDraft: () => restore('redo') };
  } catch (error) {
    closeDialog();
    throw error;
  }
}