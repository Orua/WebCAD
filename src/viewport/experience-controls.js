import {validateSchema} from '../contracts/operation-schema.js';
import {EXPERIENCE_SCHEMA} from './experience-schema.js';
import {productStudioSettings} from './product-studio.js';
import {syncProductStudioPanel} from '../viewport-experience/studio/product-studio-panel.js';

const blocked = 'UI_TASK_ACTIVE';
const unavailable = 'CAPABILITY_UNAVAILABLE';
const stale = 'STALE_REFERENCE';
class ViewError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.path = 'experience';
  }
}
function requireView(ok, code = unavailable, message = '当前视口不支持此操作。') {
  if (!ok) throw new ViewError(code, message);
}
const errorCodes = new Map([
  ['VIEW_NOT_FOUND', stale], ['VIEW_CONTEXT_REQUIRED', stale], ['VIEW_LIMIT', 'PARAM_RANGE_INVALID'],
  ['VIEW_NAME_INVALID', 'PARAM_SCHEMA_INVALID'], ['VIEW_NAME_EXISTS', 'SELECTION_CONFLICT'],
  ['COMPARE_BUSY', blocked], ['COMPARE_SPLIT_VIEW', blocked], ['COMPARE_A_REQUIRED', stale],
  [stale, stale], [blocked, blocked], ['COMPARE_FRAME_MISMATCH', stale], ['COMPARE_RENDER_STALE', stale], ['COMPARE_CAPTURE_STALE', stale]
]);
const reasons = new Set(['no-frame', 'inactive', 'disabled', 'split-view', 'interactive-overlay',
  'output-settings', 'fewer-than-two-translucent-bodies', 'unsupported-transparency',
  'no-intersection', 'framebuffer-budget', 'no-rendered-surfaces', 'render-pass-error']);
const count = n => Number.isSafeInteger(n) && n >= 0 ? n : 0;
const validName = name => typeof name === 'string' && name.length > 0 && name.length <= 60
  && name === name.trim() && !/[\u0000-\u001f\u007f]/.test(name);
const hasDocument = value => Boolean(value?.documentInstanceId && value.documentId);
const sameDocument = (a, b) => hasDocument(a) && a.documentInstanceId === b?.documentInstanceId && a.documentId === b.documentId;

function read(component, project) {
  if (!component) return null;
  try { return project(component.read()); }
  catch { return null; } // An unmounted panel must not break getState().
}

function renderState(value) {
  if (!['modeling','inspect','product'].includes(value.mode)
    || typeof value.background !== 'string' || !/^#[0-9a-f]{6}$/i.test(value.background)) return null;
  return {mode:value.mode, background:value.background, showGuides:value.showGuides === true,
    contactShadow:value.contactShadow === true, calibrateMetal:value.calibrateMetal === true,
    ...(value.studio && {studio:productStudioSettings(value.studio)}),
    ...(Number.isSafeInteger(value.temporaryMaterials) && {temporaryMaterials:count(value.temporaryMaterials)})};
}

function transparencyState(value) {
  return {enabled:value.enabled === true, active:value.active === true,
    ...(reasons.has(value.reason) ? {reason:value.reason} : {}),
    ...(value.active === true ? {layers:count(value.layers), surfaces:count(value.surfaces)} : {})};
}

function comparisonState(frames, context) {
  const result = {};
  for (const slot of ['A','B']) {
    const frame = frames[slot];
    if (sameDocument(frame, context)) {
      result[slot] = {revision:count(frame.revision), width:count(frame.width), height:count(frame.height)};
    }
  }
  return result;
}

// Never accept DOM selectors or event names from the request. These fixed
// controls are also used by the E panels when they collect a later edit.
function checkbox(panel, label) {
  const wrapper = [...(panel?.querySelectorAll?.(':scope > label') ?? [])]
    .find(node => node.textContent.trim() === label);
  return wrapper?.querySelector('input[type="checkbox"]');
}

function syncRender(panel, value) {
  if (!panel || !value) return;
  const select = panel.querySelector('select[aria-label="当前显示模式"]');
  if (select) select.value = value.mode;
  const product = value.mode === 'product';
  for (const [input, key, hidden] of [
    [panel.querySelector('input[type="color"]'), 'background', !product],
    [checkbox(panel, '显示编辑辅助'), 'showGuides', value.mode === 'modeling'],
    [checkbox(panel, '接触阴影'), 'contactShadow', !product],
    [checkbox(panel, '金属调校'), 'calibrateMetal', !product]
  ]) {
    if (!input) continue;
    if (key === 'background') input.value = value[key];
    else input.checked = value[key];
    input.parentElement.hidden = hidden;
  }
  const output = panel.querySelector(':scope > output');
  if (output) output.textContent = value.mode === 'inspect' ? '反射预览 · 接缝须核对实测' : '';
  syncProductStudioPanel(panel, value);
}

export function createExperienceControls({
  bookmarks, comparison, navigation, lightSweep, renderModes, multiView, framePerformance, transparency, viewport, refresh
}) {
  const find = selector => viewport.host?.querySelector?.(selector);
  const panel = () => find('.viewport-e-render-modes > section');
  let running = false, owner;
  // The view route cannot overwrite a manual bookmark, a changed camera, or
  // one from another opening of the same document. Only the panel owns storage.
  const saved = new Map();
  function context() {
    const {documentId, documentInstanceId, revision} = viewport.modelContext ?? {};
    const current = {documentId, documentInstanceId, revision};
    if (!sameDocument(current, owner)) {
      saved.clear();
      owner = current;
    }
    return current;
  }
  function list() {
    const entries = bookmarks.list().slice(0, 32).filter(mark => validName(mark.name));
    for (const [name, stamp] of saved) {
      if (!entries.some(mark => mark.name === name && JSON.stringify(mark.camera) === stamp)) saved.delete(name);
    }
    return entries.map(mark => ({name:mark.name, modifiable:saved.has(mark.name)}));
  }
  function state() {
    const current = context();
    let marks = null;
    if (bookmarks && hasDocument(current)) {
      try { marks = list(); } catch { /* No active document yet. */ }
    }
    return {
      render:read(renderModes, renderState),
      ...(viewport.seamLocation && {seamLocation:viewport.seamLocation.read()}),
      lightSweep:read(lightSweep,({active,playing,direction,azimuth,elevation,environmentRotation,width,strength})=>
        ({active,playing,direction,azimuth,elevation,environmentRotation,width,strength})),
      layout:read(multiView, value => ['single','dual','quad'].includes(value.layout)
        ? {layout:value.layout, active:value.active === true, count:count(value.count),
          ...(Number.isSafeInteger(value.meshes) && {meshes:count(value.meshes)}),
          ...((value.activeView === null || ['front','top','right','perspective'].includes(value.activeView))
            && {activeView:value.activeView})} : null),
      transparency:read(transparency, transparencyState),
      idle:read(framePerformance, value => ({enabled:value.enabled === true})),
      navigation:read(navigation, value => ({cursor:Number.isSafeInteger(value.cursor) ? value.cursor : -1,
        count:count(value.count), zoomToCursor:value.zoomToCursor === true})),
      bookmarks:marks, comparison:read(comparison, frames => comparisonState(frames, current))
    };
  }

  function changeBookmark(action, {name, overwrite}) {
    requireView(bookmarks);
    name = name.trim();
    requireView(validName(name), 'PARAM_SCHEMA_INVALID', '请输入有效的机位名称。');
    const mark = list().find(item => item.name === name);
    if (action === 'bookmarkRestore') {
      requireView(mark, stale, '找不到当前文档的机位。');
      return bookmarks.restore(name, {animate:false});
    }
    if (action === 'bookmarkRemove' || overwrite) {
      requireView(mark?.modifiable, stale, '只能更改当前文档实例中由此接口保存且未变化的机位。');
    }
    if (action === 'bookmarkRemove') {
      bookmarks.remove(name);
      saved.delete(name);
    } else {
      requireView(!mark || overwrite, 'SELECTION_CONFLICT', '已有同名机位。');
      const item = bookmarks.save(name, {overwrite:overwrite === true});
      if (item?.camera) saved.set(name, JSON.stringify(item.camera));
    }
    const root = find('.viewport-e-bookmarks');
    if (root?.open) root.dispatchEvent(new Event('toggle'));
  }

  function setIdle(enabled) {
    requireView(framePerformance);
    const control = checkbox(panel(), '空闲时按需绘制');
    // The original E panel owns the wake listeners and has no public setter.
    if (framePerformance.setEnabled) framePerformance.setEnabled(enabled);
    else {
      requireView(control && !control.disabled);
      control.checked = enabled;
      control.dispatchEvent(new Event('change'));
    }
    const actual = framePerformance.read().enabled;
    if (control) control.checked = actual === true;
    requireView(actual === enabled);
  }

  function perform(action, args, current) {
    switch (action) {
      case 'lightSweep': {
        requireView(lightSweep);
        if(args.operation!=='stop'){
          requireView(!multiView?.active?.()&&!viewport.sketch&&!viewport.measuring,blocked,'请先切回单视图并结束当前视口工具。');
        }
        if(args.operation==='start'||args.operation==='play'||args.operation==='set'){
          lightSweep.start();
          const details=find('.viewport-e-sweep');
          if(details)details.open=true;
        }
        if(args.operation==='set')lightSweep.set(args.settings);
        else if(args.operation!=='start')lightSweep[args.operation]();
        break;
      }
      case 'render':
        requireView(renderModes);
        requireView(!lightSweep?.read().active&&!find('.viewport-e-sweep[open]'), blocked, '请先停止扫光。');
        renderModes.set(args);
        syncRender(panel(), renderState(renderModes.read()));
        break;
      case 'seamLocation':
        requireView(viewport.seamLocation);
        try { return viewport.seamLocation.run(args.operation); }
        catch (error) { throw new ViewError(errorCodes.get(error?.code) ?? unavailable, error.message); }
      case 'layout': {
        requireView(multiView);
        requireView(args.layout === 'single' || !(lightSweep?.read().active || viewport.sketch || viewport.measuring
          || viewport.locationMarking || viewport.anchorDragEnabled || (viewport.gizmoMode ?? 'off') !== 'off'),
        blocked, '请先结束当前视口工具。');
        multiView.set(args.layout);
        const select = panel()?.querySelector('select[aria-label="视口布局"]');
        if (select) select.value = args.layout;
        break;
      }
      case 'transparency': {
        requireView(transparency);
        transparency.setEnabled(args.enabled);
        const toggle = checkbox(panel(), '交叉透明排序');
        if (toggle) toggle.checked = args.enabled;
        break;
      }
      case 'idle': setIdle(args.enabled); break;
      case 'zoomToCursor': {
        requireView(navigation);
        navigation.zoomToCursor(args.enabled);
        const toggle = checkbox(find('.viewport-e-bookmarks > section'), '以鼠标为缩放中心');
        if (toggle) toggle.checked = args.enabled;
        break;
      }
      case 'focus':
        requireView(navigation);
        try { navigation.focus(args); }
        catch { throw new ViewError('SELECTION_CONFLICT', '请先选中可见对象。'); }
        break;
      case 'pivot': requireView(navigation); navigation.pivot([...args.point]); break;
      case 'previous': requireView(navigation); return navigation.previous({animate:false});
      case 'next': requireView(navigation); return navigation.next({animate:false});
      case 'bookmarkSave': case 'bookmarkRestore': case 'bookmarkRemove':
        return changeBookmark(action, args);
      case 'compareCapture': case 'compareRestore': case 'compareClear': {
        requireView(comparison);
        const frames = comparison.read();
        if (action === 'compareClear') {
          requireView(!frames.A || sameDocument(frames.A, current), stale);
          comparison.clear();
          break;
        }
        requireView(!multiView?.active?.(), blocked, '请先切回单视图。');
        if (args.slot !== 'A') requireView(sameDocument(frames.A, current), stale, '请先采集当前文档的画面 A。');
        if (action === 'compareRestore') return comparison.restore();
        return comparison.capture(args.slot);
      }
      default: throw new ViewError('PARAM_SCHEMA_INVALID', '未知的视口操作。');
    }
  }

  async function apply(input) {
    try { validateSchema(EXPERIENCE_SCHEMA, input, 'experience'); }
    catch { throw new ViewError('PARAM_SCHEMA_INVALID', '请检查视口操作及参数。'); }
    requireView(!running && !viewport.busy && !viewport.transformPending, blocked, '请等待当前视口操作完成。');
    const current = context();
    requireView(hasDocument(current), stale, '请先打开当前文档。');
    const {action, ...args} = input;
    running = true;
    try {
      const result = await perform(action, args, current);
      requireView(result?.status !== 'unavailable', unavailable, '没有更多观察视角。');
      requireView(result?.status !== 'cancelled', blocked, '视角切换已取消。');
      requireView(sameDocument(current, context()), stale);
      requireView(current.revision === viewport.modelContext.revision, 'REVISION_CONFLICT', '操作期间修订已变化。');
      if (action === 'compareCapture' || action === 'compareClear') {
        const root = find('.viewport-e-compare');
        if (root?.open) root.dispatchEvent(new Event('toggle'));
        const viewer = find('.viewport-e-compare-viewer');
        if (viewer) viewer.hidden = true;
      }
      refresh?.();
      const frame = await viewport.frame();
      requireView(sameDocument(current, context()), stale);
      requireView(current.revision === viewport.modelContext.revision, 'REVISION_CONFLICT', '操作期间修订已变化。');
      requireView(frame?.status !== 'failed', unavailable, '视口绘制失败。');
      return state();
    } catch (error) {
      if (error instanceof ViewError) throw error;
      throw new ViewError(errorCodes.get(error?.code) ?? unavailable, '请核对当前文档、机位和视口状态。');
    } finally { running = false; }
  }
  return {state, apply};
}
