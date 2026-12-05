/**
 * Terminable workbench script worker.
 * Evaluates defineWorkbench source with a frozen capability set — no fetch/DOM/network.
 * Geometry is not built here; the host/CAD worker consumes returned definitions or pure values.
 * Script extensions run only in this Worker, never on the page UI thread.
 */
import {evaluateWorkbenchScript, describeFields, describeExtensions, invokeScriptExtension, sourceHash} from './runtime.js';

function denyNetwork() {
  try { self.fetch = undefined; } catch {}
  try { self.XMLHttpRequest = undefined; } catch {}
  try { self.WebSocket = undefined; } catch {}
}

self.onmessage = ({data}) => {
  const {requestId, type} = data || {};
  try {
    denyNetwork();
    if (type === 'evaluate') {
      const definition = evaluateWorkbenchScript(data.source, {apiVersion: data.apiVersion || 1});
      const fields = describeFields(definition, data.values || {});
      const extensions = describeExtensions(definition);
      self.postMessage({
        requestId,
        ok: true,
        title: definition.title,
        apiVersion: definition.apiVersion,
        fields,
        extensions,
        sourceHash: sourceHash(data.source),
      });
      return;
    }
    if (type === 'invokeExtension') {
      const definition = evaluateWorkbenchScript(data.source, {apiVersion: data.apiVersion || 1});
      const result = invokeScriptExtension(definition, data.extensionId, data.args || {});
      self.postMessage({
        requestId,
        ok: true,
        extensionId: data.extensionId,
        sourceHash: sourceHash(data.source),
        result,
      });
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
