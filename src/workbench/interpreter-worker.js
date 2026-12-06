import wasmLocation from '@jitl/quickjs-wasmfile-release-sync/wasm?url';
import {runWorkbenchScript} from './runtime.js';
import {sourceHash} from './workbench-hash.js';

self.onmessage = async ({data}) => {
  const {requestId, source, ...input} = data;
  try {
    const result = await runWorkbenchScript({source, ...input}, wasmLocation);
    self.postMessage({...result, requestId, ok: true, sourceHash: sourceHash(source)});
  } catch (error) {
    self.postMessage({
      requestId, ok: false, error: error.message, code: error.code, stage: error.stage,
      path: error.path, line: error.line, column: error.column,
    });
  }
};
