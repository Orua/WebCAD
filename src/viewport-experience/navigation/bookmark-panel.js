import {createCameraBookmarks} from './camera-bookmarks.js';
import {createViewNavigation} from './view-navigation.js';
import {mountNavigationActions} from './navigation-actions.js';
import './bookmark-panel.css';

function element(tag, {text = '', label, type} = {}) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (label) node.setAttribute('aria-label', label);
  if (type) node.type = type;
  return node;
}

export function mountCameraBookmarks(host, dependencies) {
  const bookmarks = createCameraBookmarks(dependencies);
  const navigation = dependencies.getSelection ? createViewNavigation({...dependencies, bookmarks}) : null;
  const details = element('details');
  details.className = 'viewport-e-bookmarks';
  const summary = element('summary', {text: '机位'});
  const panel = element('section', {label: '观察机位'});
  const marks = element('select', {label: '已保存机位'});
  const name = element('input', {label: '机位名称', type: 'text'});
  name.maxLength = 60;
  name.placeholder = '机位名称';
  const save = element('button', {text: '保存', type: 'button'});
  const restore = element('button', {text: '恢复', type: 'button'});
  const remove = element('button', {text: '删除', type: 'button'});
  const animation = element('input', {type: 'checkbox'});
  animation.checked = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const preference = element('label');
  preference.append(animation, '平滑切换');
  const status = element('output');
  status.setAttribute('aria-live', 'polite');
  panel.append(name, save, marks, restore, remove, preference, status);
  details.append(summary, panel);
  host.append(details);

  function render(selected = marks.value) {
    const list = bookmarks.list();
    marks.replaceChildren(...list.map(item => new Option(item.name, item.name)));
    if (list.some(item => item.name === selected)) marks.value = selected;
    restore.disabled = remove.disabled = list.length === 0;
  }

  async function report(action) {
    try {
      status.textContent = '';
      await action();
    } catch (error) {
      status.textContent = error.message;
    }
  }

  if (navigation) mountNavigationActions(panel, navigation, {report, animate: () => animation.checked});

  details.addEventListener('toggle', () => {
    if (details.open) void report(() => render());
  });
  save.addEventListener('click', () => void report(() => {
    const saved = bookmarks.save(name.value);
    name.value = '';
    render(saved.name);
    status.textContent = '机位已保存';
  }));
  restore.addEventListener('click', () => void report(async () => {
    const result = await bookmarks.restore(marks.value, {animate: animation.checked});
    status.textContent = result.status === 'cancelled' ? '已取消切换'
      : result.differences.includes('aspect') ? '机位已恢复，窗口比例已变化' : '机位已恢复';
  }));
  remove.addEventListener('click', () => void report(() => {
    bookmarks.remove(marks.value);
    render();
  }));
  name.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      save.click();
    }
  });
  details.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    details.open = false;
    summary.focus();
  });
  return {root:details, bookmarks, navigation, dispose() {
    navigation?.dispose();
    bookmarks.dispose();
    details.remove();
  }};
}
