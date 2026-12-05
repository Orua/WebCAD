/**
 * Terminable workbench script worker.
 * Evaluates defineWorkbench source with a frozen capability set — no fetch/DOM/network.
 * Geometry is not built here; the host/CAD worker consumes returned definitions or pure values.
 */
import {evaluateWorkbenchScript, describeFields, sourceHash} from './runtime.js';

self.onmessage = ({data}) => {
  const {requestId, type} = data || {};
  try {
    if (type === 'evaluate') {
      // Deny ambient network in this worker realm for the script path.
      try { self.fetch = undefined; } catch {}
      try { self.XMLHttpRequest = undefined; } catch {}
      try { self.WebSocket = undefined; } catch {}
      const definition = evaluateWorkbenchScript(data.source, {apiVersion: data.apiVersion || 1});
      const fields = describeFields(definition, data.values || {});
      self.postMessage({requestId, ok: true, title: definition.title, apiVersion: definition.apiVersion, fields, sourceHash: sourceHash(data.source)});
      return;
    }
    throw new Error(`Unknown interpreter request ${type}`);
  } catch (error) {
    self.postMessage({requestId, ok: false, error: error.message, code: error.code, stage: error.stage || 'script', path: error.path || null});
  }
};
