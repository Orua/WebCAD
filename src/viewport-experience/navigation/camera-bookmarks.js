import {applyCameraState, cameraDifferences, interpolateCamera, readCameraState, validateCameraState} from './camera-state.js';

function viewError(code, message) {
  return Object.assign(new Error(message), {code});
}

export function createCameraBookmarks({viewport, getContext, storage, animationMs = 230}) {
  const memory = new Map();
  let queued, moving;

  function scope() {
    const context = getContext();
    if (!context?.documentId || !context?.documentInstanceId) {
      throw viewError('VIEW_CONTEXT_REQUIRED', '没有活动文档');
    }
    return context;
  }
  const key = context => `webcad.viewport-e.camera.v1.${context.documentId}`;
  function load(context) {
    const id = context.documentId;
    if (memory.has(id)) return memory.get(id);
    let bookmarks = [];
    try {
      const saved = JSON.parse(storage?.getItem(key(context)) ?? '[]');
      if (Array.isArray(saved)) bookmarks = saved.slice(0, 32).filter(item => {
        try {
          return typeof item.name === 'string' && !!item.name && validateCameraState(item.camera);
        } catch {
          return false;
        }
      });
    } catch {
      // Storage access is optional.
    }
    memory.set(id, bookmarks);
    return bookmarks;
  }

  function write(context, entries) {
    memory.set(context.documentId, entries);
    try {
      storage?.setItem(key(context), JSON.stringify(entries));
    } catch {
      // The bookmark is retained in this session.
    }
  }

  function save(name, {overwrite = false} = {}) {
    const context = scope();
    const label = typeof name === 'string' ? name.trim() : '';
    if (!label || label.length > 60) throw viewError('VIEW_NAME_INVALID', '请输入 1–60 字的机位名称');
    const list = load(context);
    if (list.some(item => item.name === label) && !overwrite) {
      throw viewError('VIEW_NAME_EXISTS', '已有同名机位');
    }
    const next = list.filter(item => item.name !== label);
    if (next.length >= 32) throw viewError('VIEW_LIMIT', '此文档最多保存 32 个机位');
    const item = {name: label, camera: readCameraState(viewport)};
    write(context, [...next, item]);
    return structuredClone(item);
  }

  function remove(name) {
    const context = scope();
    const current = load(context);
    const next = current.filter(item => item.name !== name);
    if (next.length === current.length) throw viewError('VIEW_NOT_FOUND', '未找到机位');
    write(context, next);
  }

  function stop() {
    if (!moving) return;
    cancelAnimationFrame(queued);
    moving.resolve({status: 'cancelled'});
    moving = undefined;
  }

  async function restoreState(camera, {animate = true} = {}) {
    validateCameraState(camera);
    stop();
    const origin = readCameraState(viewport);
    const context = scope();
    const finish = () => {
      const applied = applyCameraState(viewport, camera);
      return {status: 'applied', camera: applied, differences: cameraDifferences(camera, applied)};
    };
    if (!animate || animationMs <= 0 || !cameraDifferences(origin, camera).length) return finish();
    return new Promise((resolve, reject) => {
      const started = performance.now();
      moving = {resolve};
      const tick = now => {
        try {
          if (scope().documentInstanceId !== context.documentInstanceId) {
            stop();
            return;
          }
          const fraction = Math.min(1, (now - started) / animationMs);
          if (fraction === 1) {
            moving = undefined;
            resolve(finish());
            return;
          }
          const eased = fraction * fraction * (3 - 2 * fraction);
          applyCameraState(viewport, interpolateCamera(origin, camera, eased));
          queued = requestAnimationFrame(tick);
        } catch (error) {
          moving = undefined;
          reject(error);
        }
      };
      queued = requestAnimationFrame(tick);
    });
  }

  async function restore(name, options) {
    const mark = load(scope()).find(item => item.name === name);
    if (!mark) throw viewError('VIEW_NOT_FOUND', '未找到机位');
    return restoreState(mark.camera, options);
  }

  viewport.controls?.addEventListener('start', stop);
  return {
    save, remove, restore, restoreState, stop,
    list: () => structuredClone(load(scope())),
    read: () => readCameraState(viewport),
    dispose() {
      stop();
      viewport.controls?.removeEventListener('start', stop);
      memory.clear();
    },
  };
}
