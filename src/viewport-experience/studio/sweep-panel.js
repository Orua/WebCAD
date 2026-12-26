import {createLightSweep} from './light-sweep.js';

const fields = [
  ['azimuth', '扫光方位 °', -180, 180, 1], ['environmentRotation', '环境角度 °', -180, 180, 1],
  ['elevation', '灯光高度 °', -80, 80, 1], ['width', '灯条宽度', .025, .5, .005],
  ['strength', '灯条强度', .1, 4, .05],
];

export function mountSweepPanel(parent, dependencies) {
  const root = document.createElement('details');
  root.className = 'viewport-e-sweep';
  const summary = document.createElement('summary');
  summary.textContent = '扫光';
  const controls = document.createElement('fieldset');
  controls.setAttribute('aria-label', '扫光控制');
  const status = document.createElement('output');
  const map = new Map();
  for (const [key, label, min, max, step] of fields) {
    const wrapper = document.createElement('label');
    const range = document.createElement('input');
    Object.assign(range, {type: 'range', min, max, step});
    range.setAttribute('aria-label', label);
    const precise = document.createElement('input');
    Object.assign(precise, {type: 'number', min, max, step});
    precise.setAttribute('aria-label', '指定' + label);
    wrapper.append(label, range, precise);
    controls.append(wrapper);
    map.set(key, {range, precise});
  }
  function action(label, callback) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', async () => {
      try {
        status.textContent = '';
        await callback();
      } catch (error) {
        status.textContent = error.message;
      }
    });
    controls.append(button);
    return button;
  }
  const play = action('连续扫光', () => sweep.play());
  const pause = action('暂停', () => sweep.pause());
  const reverse = action('反向', () => sweep.reverse());
  action('恢复默认', () => sweep.reset());
  action('存为 A', async () => { await sweep.capture('A'); status.textContent = '已采集 A'; });
  action('采集 B', async () => { await sweep.capture('B'); status.textContent = '已采集 B'; });
  controls.append(status);
  root.append(summary, controls);
  parent.append(root);

  const sweep = createLightSweep({...dependencies, notify(state) {
    play.disabled = state.playing;
    pause.disabled = !state.playing;
    reverse.setAttribute('aria-pressed', String(state.direction < 0));
    for (const [key, {range, precise}] of map) {
      range.value = state[key];
      if (document.activeElement !== precise) precise.value = Math.round(state[key] * 1000) / 1000;
    }
    if (!state.active) root.open = false;
  }});
  for (const [key, {range, precise}] of map) {
    range.addEventListener('input', () => sweep.set({[key]: Number(range.value)}));
    precise.addEventListener('change', () => {
      try { sweep.set({[key]: precise.valueAsNumber}); }
      catch (error) { precise.value = sweep.read()[key]; status.textContent = error.message; }
    });
  }
  root.addEventListener('toggle', () => {
    if (root.open) sweep.start();
    else sweep.stop();
  });
  return {sweep, dispose() { sweep.dispose(); root.remove(); }};
}
