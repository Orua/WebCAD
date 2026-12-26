import {createFrameComparison} from './frame-comparison.js';
import './comparison-panel.css';

function node(tag, text, label) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (label) element.setAttribute('aria-label', label);
  if (tag === 'button') element.type = 'button';
  return element;
}

function range(label, min, max, value) {
  const element = node('input', '', label);
  Object.assign(element, {type: 'range', min, max, value});
  return element;
}

export function mountFrameComparison(host, dependencies) {
  const comparison = createFrameComparison(dependencies);
  const root = node('details');
  root.className = 'viewport-e-compare';
  const panel = node('section', '', '同机位对比');
  const a = node('button', '保存 A');
  const b = node('button', '采集 B');
  const restore = node('button', '恢复 A 机位');
  const show = node('button', '查看对比');
  const clear = node('button', '清空');
  const status = node('output');
  status.setAttribute('aria-live', 'polite');
  panel.append(a, b, restore, show, clear, status);
  root.append(node('summary', '对比'), panel);

  const viewer = node('section', '', '同机位画面对照');
  viewer.className = 'viewport-e-compare-viewer';
  viewer.hidden = true;
  const controls = node('div');
  const close = node('button', '返回视口');
  const mode = node('select', '', '对照方式');
  for (const [id, text] of [['wipe', '滑动对比'], ['side', '并排对比'], ['toggle', '切换 A/B']]) {
    mode.add(new Option(text, id));
  }
  const toggle = node('button', '显示 A');
  const slider = range('对比分界', 0, 100, 50);
  const zoom = range('局部放大', 100, 400, 100);
  const caption = node('output');
  controls.append(mode, toggle, slider, zoom, close, caption);
  const images = node('div');
  images.className = 'viewport-e-compare-images';
  const imageA = node('img');
  imageA.alt = '画面 A';
  const imageB = node('img');
  imageB.alt = '画面 B';
  for (const image of [imageA, imageB]) image.draggable = false;
  const slots = [imageA, imageB].map(image => {
    const slot = node('div');
    slot.append(image);
    return slot;
  });
  images.append(...slots);
  viewer.append(controls, images);
  host.append(root, viewer);
  let side = 'B',origin=[.5,.5];
  let processing = false;

  function render() {
    const {A, B} = comparison.read();
    a.disabled = processing;
    b.disabled = restore.disabled = clear.disabled = processing || !A;
    show.disabled = processing || !B;
    if (!B) viewer.hidden = true;
    if (A && B) {
      imageA.src = A.url;
      imageB.src = B.url;
      images.style.setProperty('--e-image-aspect', A.width / A.height);
      caption.textContent = `A 修订 ${A.revision} · B 修订 ${B.revision} · ${A.width} × ${A.height}`;
    } else {
      imageA.removeAttribute('src');
      imageB.removeAttribute('src');
    }
  }

  function renderView() {
    images.dataset.mode = mode.value;
    images.dataset.side = side;
    images.style.setProperty('--e-split', `${slider.value}%`);
    images.style.setProperty('--e-scale', Number(zoom.value) / 100);
    slider.hidden = mode.value !== 'wipe';
    toggle.hidden = mode.value !== 'toggle';
    toggle.textContent = side === 'A' ? '显示 B' : '显示 A';
  }

  async function perform(operation, success) {
    processing = true;
    render();
    try {
      await operation();
      status.textContent = success;
    } catch (error) {
      status.textContent = error.message;
    } finally {
      processing = false;
      render();
    }
  }

  root.addEventListener('toggle', () => { if (root.open) render(); });
  a.addEventListener('click', () => void perform(() => comparison.capture('A'), '已保存画面 A'));
  b.addEventListener('click', () => void perform(() => comparison.capture('B'), '已保存同机位画面 B'));
  restore.addEventListener('click', () => void perform(() => comparison.restore(), '已恢复 A 机位'));
  clear.addEventListener('click', () => void perform(() => comparison.clear(), ''));
  show.addEventListener('click', () => {
    viewer.hidden = false;
    root.open = false;
    mode.focus();
  });
  const hide = () => {
    viewer.hidden = true;
    root.open = true;
    show.focus();
  };
  close.addEventListener('click', hide);
  viewer.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      hide();
    }
  });
  toggle.addEventListener('click', () => {
    side = side === 'A' ? 'B' : 'A';
    renderView();
  });
  for (const input of [mode, slider, zoom]) input.addEventListener('input', renderView);
  images.addEventListener('click', event => {
    const slot = slots.find(item => item.contains(event.target));
    const bounds = (slot || images).getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    origin=[(event.clientX-bounds.left)/bounds.width,(event.clientY-bounds.top)/bounds.height];
    images.style.setProperty('--e-origin', `${(event.clientX - bounds.left) / bounds.width * 100}% ${(event.clientY - bounds.top) / bounds.height * 100}%`);
  });
  renderView();
  render();
  function read(){
    const A=comparison.metadata('A'),B=comparison.metadata('B');
    return {A,B,visible:!!B&&!viewer.hidden,mode:mode.value,side,splitPercent:slider.valueAsNumber,
      zoom:zoom.valueAsNumber/100,origin:[...origin],processing,message:status.textContent};
  }
  return {root, comparison, read, dispose() {
    comparison.dispose();
    root.remove();
    viewer.remove();
  }};
}
