import {contextCommands} from './context-commands.js';
import './context-menu.css';

const key = 'webcad.viewport-e.quick-commands.v1';
function button(text) {
  const node = document.createElement('button');
  node.type = 'button';
  node.textContent = text;
  return node;
}

export function mountContextMenu({viewport, getContext, getEntries, run, storage}) {
  const canvas = viewport.renderer.domElement;
  const handlers = new AbortController();
  const options = {signal: handlers.signal};
  let settings = {favorites: [], recent: []};
  try {
    const data = JSON.parse(storage?.getItem(key) ?? '{}');
    for (const name of ['favorites', 'recent']) {
      if (Array.isArray(data[name])) settings[name] = data[name].filter(id => typeof id === 'string').slice(0, 12);
    }
  } catch {
    // Optional browser storage does not gate command access.
  }
  let menu;
  let session,visibleCommands=null;
  let down;
  let openHandlers;
  const save = () => {
    try { storage?.setItem(key, JSON.stringify(settings)); } catch { /* Session settings are still available. */ }
  };

  function close(focus = false) {
    openHandlers?.abort();
    openHandlers = undefined;
    menu?.remove();
    menu = undefined;
    session = undefined;visibleCommands=null;
    if (focus) canvas.focus({preventScroll: true});
  }
  function check() {
    if (!menu) return;
    const context = getContext();
    if (context.blocked || session !== context.key) close();
  }

  function open(point) {
    const context = getContext();
    if (context.blocked) return;
    close();
    session = context.key;
    openHandlers = new AbortController();
    const listen = {signal: openHandlers.signal};
    menu = document.createElement('section');
    menu.className = 'viewport-e-quick-menu';
    menu.setAttribute('aria-label', '上下文快捷操作');
    const search = document.createElement('input');
    search.type = 'search';
    search.placeholder = '搜索命令';
    search.setAttribute('aria-label', '搜索快捷命令');
    const closeButton = button('关闭');
    const header = document.createElement('div');
    header.append(search, closeButton);
    const list = document.createElement('div');
    list.className = 'viewport-e-quick-list';
    menu.append(header, list);
    viewport.host.append(menu);

    function place() {
      const host = viewport.host.getBoundingClientRect();
      const size = menu.getBoundingClientRect();
      const cursorX = point.x - host.left;
      const cursorY = point.y - host.top;
      const x = cursorX + 16 + size.width <= host.width ? cursorX + 16 : cursorX - size.width - 16;
      const y = cursorY + 16 + size.height <= host.height ? cursorY + 16 : cursorY - size.height - 16;
      menu.style.left = `${Math.max(4, Math.min(x, host.width - size.width - 4))}px`;
      menu.style.top = `${Math.max(4, Math.min(y, host.height - size.height - 4))}px`;
    }

    function render() {
      const entries = contextCommands(getEntries(), {type: context.type, query: search.value, ...settings});
      visibleCommands={type:context.type,entries:entries.map(({id,label})=>({id,label,favorite:settings.favorites.includes(id)}))};
      list.replaceChildren();
      for (const {id, label} of entries) {
        const row = document.createElement('div');
        const action = button(label);
        action.dataset.command = id;
        const favorite = settings.favorites.includes(id);
        const star = button(favorite ? '★' : '☆');
        star.setAttribute('aria-label', `${favorite ? '取消常用' : '设为常用'} ${label}`);
        star.setAttribute('aria-pressed', String(favorite));
        star.addEventListener('click', () => {
          settings.favorites = favorite ? settings.favorites.filter(item => item !== id)
            : [id, ...settings.favorites].slice(0, 12);
          save();
          render();
          search.focus({preventScroll: true});
        });
        action.addEventListener('click', () => {
          check();
          if (!menu || !getEntries().some(entry => entry.id === id && entry.available)) return;
          settings.recent = [id, ...settings.recent.filter(item => item !== id)].slice(0, 12);
          save();
          close();
          run(id);
        });
        row.append(action, star);
        list.append(row);
      }
      if (!entries.length) list.textContent = search.value ? '没有匹配的可用命令' : '搜索可用命令';
      place();
    }

    closeButton.addEventListener('click', () => close(true), listen);
    search.addEventListener('input', render, listen);
    menu.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close(true);
      } else if (event.key === 'Enter' && event.target === search && !event.repeat) {
        event.preventDefault();
        list.querySelector('[data-command]')?.click();
      }
    }, listen);
    document.addEventListener('pointerdown', event => {
      if (menu && !menu.contains(event.target)) close();
    }, {...listen, capture: true});
    render();
    search.focus({preventScroll: true});
  }

  canvas.addEventListener('keydown', event => {
    if (!(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) || event.repeat) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = canvas.getBoundingClientRect();
    const last = viewport.lastPointerEvent;
    open({x: last?.clientX ?? rect.left + rect.width / 2, y: last?.clientY ?? rect.top + rect.height / 2});
  }, options);
  canvas.addEventListener('pointerdown', event => {
    down = event.button === 2 ? {x: event.clientX, y: event.clientY, moved: false} : undefined;
  }, options);
  canvas.addEventListener('pointermove', event => {
    if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4) down.moved = true;
  }, options);
  canvas.addEventListener('pointerup', event => {
    if (event.button === 2 && down && !down.moved && !event.altKey
      && getContext().type !== 'none') open(down);
    down = undefined;
  }, options);
  canvas.addEventListener('pointercancel', () => { down = undefined; }, options);
  const read=()=>menu&&session===getContext().key?structuredClone(visibleCommands):null;
  return {check, close, read, dispose() {
    handlers.abort();
    close();
  }};
}
