/**
 * Terminable workbench script worker.
 * Evaluates defineWorkbench source with a frozen capability set — no fetch/DOM/network/credentials/other docs.
 * Geometry is not built here; the host/CAD worker consumes returned definitions or pure values.
 * Script extensions run only in this Worker, never on the page UI thread.
 */
import {evaluateWorkbenchScript, describeFields, describeExtensions, invokeScriptExtension, sourceHash} from './runtime.js';

const HARD_TIMEOUT_MS = 8000;

function denyHostSurfaces() {
  const deny = (name) => {
    try {
      Object.defineProperty(self, name, {
        configurable: true,
        get() { throw Object.assign(new Error(`${name} is unavailable in workbench scripts`), {code: 'WORKBENCH_ISOLATION'}); },
        set() { throw Object.assign(new Error(`${name} is unavailable in workbench scripts`), {code: 'WORKBENCH_ISOLATION'}); },
      });
    } catch {
      try { self[name] = undefined; } catch {}
    }
  };
  for (const name of [
    'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource',
    'document', 'window', 'localStorage', 'sessionStorage', 'indexedDB',
    'caches', 'cookieStore', 'navigator', 'location', 'parent', 'top', 'frames',
    'importScripts', 'open', 'showOpenFilePicker', 'showSaveFilePicker',
  ]) deny(name);
}

function withTimeout(fn, ms, requestId) {
  let timer = null;
  const raced = Promise.race([
    Promise.resolve().then(fn),
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(Object.assign(new Error(`Workbench script timed out after ${ms}ms`), {
          code: 'WORKBENCH_TIMEOUT',
          stage: 'script',
        }));
      }, ms);
    }),
  ]);
  return raced.finally(() => { if (timer) clearTimeout(timer); });
}

self.onmessage = async ({data}) => {
  const {requestId, type} = data || {};
  try {
    denyHostSurfaces();
    const timeoutMs = Number.isFinite(data.timeoutMs) ? Math.min(Math.max(data.timeoutMs, 100), 30000) : HARD_TIMEOUT_MS;
    if (type === 'evaluate') {
      const payload = await withTimeout(() => {
        const definition = evaluateWorkbenchScript(data.source, {apiVersion: data.apiVersion || 1});
        const fields = describeFields(definition, data.values || {});
        const extensions = describeExtensions(definition);
        return {
          title: definition.title,
          apiVersion: definition.apiVersion,
          fields,
          extensions,
          sourceHash: sourceHash(data.source),
        };
      }, timeoutMs, requestId);
      self.postMessage({requestId, ok: true, ...payload});
      return;
    }
    if (type === 'invokeExtension') {
      const payload = await withTimeout(() => {
        const definition = evaluateWorkbenchScript(data.source, {apiVersion: data.apiVersion || 1});
        const result = invokeScriptExtension(definition, data.extensionId, data.args || {});
        return {
          extensionId: data.extensionId,
          sourceHash: sourceHash(data.source),
          result,
        };
      }, timeoutMs, requestId);
      self.postMessage({requestId, ok: true, ...payload});
      return;
    }
    if (type === 'probeIsolation') {
      const probes = {};
      for (const name of ['fetch', 'document', 'localStorage', 'indexedDB', 'XMLHttpRequest', 'WebSocket']) {
        try {
          const value = self[name];
          probes[name] = {available: typeof value === 'function' || (value && typeof value === 'object'), type: typeof value};
          if (name === 'fetch' && typeof value === 'function') await value('https://example.invalid');
        } catch (error) {
          probes[name] = {available: false, blocked: true, code: error.code || null, message: String(error.message || error)};
        }
      }
      self.postMessage({requestId, ok: true, probes, isolated: Object.values(probes).every(p => p.blocked || p.available === false)});
      return;
    }
    throw new Error(`Unknown interpreter request ${type}`);
  } catch (error) {
    self.postMessage({
      requestId,
      ok: false,
      error: error.message,
      code: error.code,
      stage: error.stage || 'script',
      path: error.path || null,
    });
  }
};
