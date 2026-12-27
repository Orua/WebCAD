import {PRODUCT_STUDIO_CONTROLS, productStudioSettings} from '../../viewport/product-studio.js';

const fields = {
  softboxWidth: '柔光宽度',
  highlightSoftness: '高光过渡',
  exposure: '展示曝光',
};

export function syncProductStudioPanel(parent, state) {
  const panel = parent?.querySelector?.('.viewport-product-studio');
  if (!panel) return;
  panel.hidden = state.mode !== 'product';
  for (const [key, value] of Object.entries(state.studio ?? productStudioSettings())) {
    const field = panel.querySelector('[name="' + key + '"]');
    field.value = value;
    field.nextElementSibling.value = value.toFixed(2);
  }
}

export function mountProductStudioPanel(parent, modes, render) {
  const panel = document.createElement('details');
  panel.className = 'viewport-product-studio';
  const summary = document.createElement('summary');
  summary.textContent = '摄影棚灯光';
  const form = document.createElement('fieldset');
  form.setAttribute('aria-label', '摄影棚灯光');
  const set = patch => {
    syncProductStudioPanel(parent, modes.set({studio: patch}));
    render();
  };
  for (const [name, spec] of Object.entries(PRODUCT_STUDIO_CONTROLS)) {
    const row = document.createElement('label');
    const input = document.createElement('input');
    Object.assign(input, {name, type: 'range', min: spec.minimum, max: spec.maximum, step: .01});
    input.setAttribute('aria-label', fields[name]);
    input.addEventListener('input', () => set({[name]: input.valueAsNumber}));
    row.append(fields[name], input, document.createElement('output'));
    form.append(row);
  }
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.textContent = '恢复原灯光';
  reset.addEventListener('click', () => set(productStudioSettings()));
  form.append(reset);
  panel.append(summary, form);
  parent.append(panel);
  syncProductStudioPanel(parent, modes.read());
}
