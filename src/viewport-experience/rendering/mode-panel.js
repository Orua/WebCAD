import {createRenderModes} from './render-modes.js';
import {mountProductStudioPanel, syncProductStudioPanel} from '../studio/product-studio-panel.js';
import {mountSeamLocation} from '../studio/seam-location-panel.js';
import {mountSweepPanel} from '../studio/sweep-panel.js';
import './mode-panel.css';

export function mountRenderModes(viewport, {getContext, comparison} = {}) {
  const modes = createRenderModes(viewport);
  const root = document.createElement('details');
  root.className = 'viewport-e-render-modes';
  const summary = document.createElement('summary');
  summary.textContent = '显示';
  root.append(summary);
  const panel = document.createElement('section');
  panel.setAttribute('aria-label', '渲染工作模式');
  const mode = document.createElement('select');
  mode.setAttribute('aria-label', '当前显示模式');
  for (const [value, label] of [['modeling', '建模'], ['inspect', '表面检查'], ['product', '产品展示']]) {
    mode.add(new Option(label, value));
  }
  const background = document.createElement('input');
  background.type = 'color';
  background.value = modes.read().background;
  const colorLabel = document.createElement('label');
  colorLabel.append('背景 ', background);
  const guides = document.createElement('input');
  guides.type = 'checkbox';
  const visibility = document.createElement('label');
  visibility.append(guides, '显示编辑辅助');
  const shadow = document.createElement('input');
  shadow.type = 'checkbox';
  shadow.checked = modes.read().contactShadow;
  const shadowLabel = document.createElement('label');
  shadowLabel.append(shadow, '接触阴影');
  const calibration = document.createElement('input');
  calibration.type = 'checkbox';
  calibration.checked = modes.read().calibrateMetal;
  const calibratedLabel = document.createElement('label');
  calibratedLabel.append(calibration, '金属调校');
  const status = document.createElement('output');
  colorLabel.hidden = visibility.hidden = shadowLabel.hidden = calibratedLabel.hidden = true;
  panel.append(mode, colorLabel, visibility, shadowLabel, calibratedLabel, status);
  mountProductStudioPanel(panel, modes, () => viewport.renderFrame());
  const sweepPanel = getContext && comparison ? mountSweepPanel(panel, {viewport, modes, getContext, comparison}) : null;
  const seamLocation = mountSeamLocation(panel, viewport, {
    stopSweep: () => sweepPanel?.sweep.stop(), mode: () => mode.value,
    setMode(value) {
      mode.value = value;
      apply();
    },
  });
  root.append(panel);
  viewport.host.append(root);

  function apply() {
    modes.set({mode: mode.value, background: background.value, showGuides: guides.checked, contactShadow: shadow.checked, calibrateMetal: calibration.checked});
    colorLabel.hidden = shadowLabel.hidden = calibratedLabel.hidden = mode.value !== 'product';
    visibility.hidden = mode.value === 'modeling';
    syncProductStudioPanel(panel, modes.read());
    viewport.renderFrame();
    status.textContent = mode.value === 'inspect' ? '反射预览 · 接缝须核对实测' : '';
  }
  mode.addEventListener('change', () => { sweepPanel?.sweep.stop(); apply(); });
  for (const input of [background, guides, shadow, calibration]) input.addEventListener('input', apply);
  root.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    root.open = false;
    summary.focus();
  });
  return {root, modes, sweep: sweepPanel?.sweep, beforeFrame() {
    sweepPanel?.sweep.guard();
    seamLocation.beforeFrame();
    return modes.beforeFrame();
  }, dispose() {
    sweepPanel?.dispose();
    seamLocation.dispose();
    modes.dispose();
    root.remove();
  }};
}
