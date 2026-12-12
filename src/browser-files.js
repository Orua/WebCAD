import {checkScultaPartIds} from './mesh/reconstruction/sculta-transaction.js';
import {LIMITS} from './limits.js';
// Browser-only transfer boundary for the existing document file commands.
// File handles are selected by the UI before calling write; this module never opens a picker.
import {fileByteBudget,FILE_LIMITS,FILE_TYPED_BYTE_BUDGETS} from './browser-file-contracts.js';
import {INSERT_EXTENSIONS,extensionOf} from './open-import-policy.js';
import {PROJECT_V4_LIMITS} from './mesh/project-v4.js';
const MAX_BYTES = FILE_LIMITS.maxBytes;
const MAX_RESOURCES = FILE_LIMITS.maxResources;
const MAX_TOTAL_BYTES = FILE_LIMITS.maxTotalBytes;
const TTL_MS = FILE_LIMITS.ttlSeconds * 1000;

function failure(code, message) {
  return Object.assign(new Error(message), { code });
}

function basename(name) {
  if (typeof name !== 'string' || !name || name.length > 255 || name === '.' || name === '..' ||
      /[\\/\x00-\x1f\x7f<>:"|?*]/u.test(name) || /\.\./u.test(name) || /[. ]$/u.test(name) ||
      /^[a-z][a-z0-9+.-]*:/iu.test(name)) {
    throw failure('NAME_INVALID', 'Expected a safe file basename, without a path or URL');
  }
  return name;
}

function bytesFromBase64(data,maxBytes=MAX_BYTES) {
  // Repeated capture/group regexes overflow V8's stack on ordinary multi-MB
  // STEP projects. Scan flat characters and validate padding separately.
  if (typeof data !== 'string' || data.length > Math.ceil(maxBytes / 3) * 4 + 4 ||
      data.length % 4 !== 0 || /[^A-Za-z0-9+/=]/u.test(data) ||
      (data.includes('=') && !/^[A-Za-z0-9+/]*={1,2}$/u.test(data))) {
    throw failure('ASSET_INVALID', 'Invalid or oversized base64 file payload');
  }
  let binary;
  try { binary = atob(data); } catch { throw failure('ASSET_INVALID', 'Invalid base64 file payload'); }
  if (binary.length > maxBytes) throw failure('SIZE_LIMIT', 'File exceeds browser resource limit');
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function base64FromBytes(bytes) {
  let result = '';
  for (let offset = 0; offset < bytes.length; offset += 32766) {
    result += btoa(String.fromCharCode(...bytes.subarray(offset, offset + 32766)));
  }
  // Chunk boundaries are multiples of three only when chunks are 32766 bytes.
  return result;
}

async function sha256(bytes) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map(n => n.toString(16).padStart(2, '0')).join('');
}

function commandResult(result) {
  if (!result || typeof result !== 'object') throw failure('FILE_COMMAND_FAILED', 'File command returned no result');
  if (result.status === 'failed' || result.status === 'unknown') {
    const error = failure(result.error?.code || 'FILE_COMMAND_FAILED', result.error?.message || 'File command failed');
    if(result.error?.featureId)error.featureId=result.error.featureId;
    if(result.error?.path)error.path=result.error.path;
    error.result = result;
    throw error;
  }
  return result;
}

const typedArrayKind = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag).get;
const arrayBufferByteLength = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get;
const blobSize = typeof Blob === 'undefined' ? null : Object.getOwnPropertyDescriptor(Blob.prototype, 'size').get;
const blobArrayBuffer = typeof Blob === 'undefined' ? null : Blob.prototype.arrayBuffer;
function inputBytes(data) {
  // instanceof rejects genuine inputs from a parent window or iframe. Intrinsic
  // brand checks retain the declared types without trusting tags or duck types.
  if (ArrayBuffer.isView(data) && typedArrayKind.call(data) === 'Uint8Array') return Promise.resolve(new Uint8Array(data));
  let buffer = false;
  try { arrayBufferByteLength.call(data); buffer = true; } catch {}
  if (buffer) return Promise.resolve(new Uint8Array(new Uint8Array(data)));
  let blob = false;
  try { if (blobSize) { blobSize.call(data); blob = true; } } catch {}
  if (blob) return blobArrayBuffer.call(data).then(buffer => new Uint8Array(buffer));
  throw failure('ASSET_INVALID', 'Expected File, Blob, ArrayBuffer or Uint8Array');
}

export function createBrowserFiles({ command, confirmSaved, capture } = {}) {
  if (typeof command !== 'function' || typeof confirmSaved !== 'function') {
    throw new TypeError('command and confirmSaved functions are required');
  }
  const resources = new Map();
  const writing = new Set();
  let usedBytes = 0;

  function purge() {
    const now = Date.now();
    for (const [id, resource] of resources) {
      if (resource.expiresAt <= now && !writing.has(id)) {
        resources.delete(id);
        usedBytes -= resource.size;
      }
    }
  }
  function requireResource(id) {
    purge();
    const resource = resources.get(id);
    if (!resource) throw failure('RESOURCE_EXPIRED', 'Unknown, expired or released file resource');
    return resource;
  }
  async function add({ kind, name, mime, bytes, context, saveSnapshot }) {
    basename(name);
    if (!(bytes instanceof Uint8Array) || bytes.length > fileByteBudget(name)) throw failure('SIZE_LIMIT', 'File exceeds browser resource limit');
    const hash = await sha256(bytes);
    purge();
    if (resources.size >= MAX_RESOURCES || usedBytes + bytes.length > MAX_TOTAL_BYTES) {
      throw failure('RESOURCE_LIMIT', 'Browser file resource capacity reached; release unused resources');
    }
    const resourceId = `${kind === 'input' ? 'ast' : 'art'}_${crypto.randomUUID().replaceAll('-', '')}`;
    const blob = new Blob([bytes], { type: mime || 'application/octet-stream' });
    const descriptor = Object.freeze({ status: kind === 'input' ? 'registered' : 'generated',
      resourceId, name, mime: blob.type, size: blob.size, sha256: hash,
      expiresAt: Date.now() + TTL_MS, ...(context ? { context: Object.freeze({ ...context }) } : {}) });
    resources.set(resourceId, { ...descriptor, blob, kind, saveSnapshot });
    usedBytes += blob.size;
    // Metadata-only signal. The bound native host reads/transfers bytes itself;
    // the model never needs to echo a vector, image or project payload.
    if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined')
      window.dispatchEvent(new CustomEvent('webcad:artifact-ready', {detail:descriptor}));
    return descriptor;
  }
  async function run(context, action, args = {}) {
    return commandResult(await command({ context, action, args }));
  }
  function inputFor(resourceId, extensions) {
    const source = requireResource(resourceId);
    if (source.kind !== 'input') throw failure('ASSET_INVALID', 'Only registered input can be opened or imported');
    const extension = source.name.split('.').pop().toLowerCase();
    if (extension === 'igs' || extension === 'iges') {
      throw failure('CAPABILITY_UNAVAILABLE', 'Static browser build has no local IGES converter');
    }
    if (!extensions.includes(extension)) throw failure('FORMAT_UNSUPPORTED', 'Unsupported input format');
    return source;
  }
  async function generated({ context, action, args, name }) {
    const result = await run(context, action, args);
    if (!['base64','bytes'].includes(result.encoding)) throw failure('ASSET_INVALID', 'Expected base64 from document file command');
    const revision = result.revision ?? result.context?.revision;
    if (revision !== context?.expectedRevision ||
        (result.documentId !== undefined && result.documentId !== context.documentId) ||
        (result.documentInstanceId !== undefined && result.documentInstanceId !== context.documentInstanceId)) {
      throw failure('REVISION_CONFLICT', 'Generated file does not match requested document snapshot');
    }
    const extension = result.extension;
    if (typeof extension !== 'string' || !/^[a-z0-9]{1,8}$/iu.test(extension)) {
      throw failure('ASSET_INVALID', 'File command returned an invalid extension');
    }
    const requestedName=basename(name ?? `document.${extension}`);
    const suffix=requestedName.split('.').at(-1).toLowerCase();
    const matches=suffix===extension.toLowerCase()||extension==='step'&&suffix==='stp'||extension==='brep'&&suffix==='brp';
    // The selected format determines the bytes. A descriptive name need not
    // include an extension; keep accepted CAD aliases and correct stale ones.
    const stem=/\.(webcad|step|stp|stl|brep|brp|png|pdf|jpg|dxf|svg)$/i.test(requestedName)?requestedName.slice(0,requestedName.lastIndexOf('.')):requestedName;
    const outputName=basename(matches?requestedName:`${stem}.${extension}`);
    const savedContext = { sessionId: context.sessionId, documentId: context.documentId,
      documentInstanceId: context.documentInstanceId, revision };
    const artifact=await add({ kind: 'output', name: outputName, mime: result.mime, bytes:result.encoding==='bytes'?result.data:bytesFromBase64(result.data,fileByteBudget(outputName)),
      context: savedContext,
      saveSnapshot: action === 'save' ? { documentId: context.documentId,
        documentInstanceId: context.documentInstanceId, savedRevision: revision } : undefined });
    // R7-002/R7-020: say explicitly what a generated save did not do.
    return {...artifact,...(result.report?{report:result.report}:{}),...(action==='save'?{documentNameChanged:false,dirtyCleared:false,durability:'page-memory-until-expiresAt-or-tab-exit',next:['files.write or files.download','files.confirmWritten','execute document.rename (title)']}:{})};
  }

  return Object.freeze({
    generated:input=>add({...input,kind:"output"}),
    capabilities() { return Object.freeze({ limits:LIMITS, maxBytes: MAX_BYTES, maxResources: MAX_RESOURCES,
      maxTotalBytes: MAX_TOTAL_BYTES, ttlSeconds: TTL_MS / 1000,
      imports: INSERT_EXTENSIONS, replaceExactSource:true, projectSaveModes:['final','editable'], projectImportModes:['assembly','parts'],projectContainerLimits:PROJECT_V4_LIMITS,typedByteBudgets:FILE_TYPED_BYTE_BUDGETS, meshUnits:['mm','cm','m','in'],meshCodec:'webcad-mesh-f64-u32-v1', exports: ['step', 'stl', 'brep', 'png'],
      native: 'webcad', iges: 'unavailable_in_static_browser', transport: 'in-page' }); },
    async register({ name, data, mime } = {}) {
      basename(name);
      if (data?.size > fileByteBudget(name) || data?.byteLength > fileByteBudget(name)) throw failure('SIZE_LIMIT', 'File exceeds browser resource limit');
      return add({ kind: 'input', name, mime: mime ?? data?.type, bytes: await inputBytes(data) });
    },
    // 打开 = replace the current document (project or a single model in a new document).
    // unsaved is required so an agent never silently discards or merges work.
    async open({ context, resourceId, unsaved, units } = {}) {
      if (!['fail', 'discard'].includes(unsaved)) throw failure('PARAM_SCHEMA_INVALID', 'files.open 需要显式 unsaved:"fail"|"discard"；打开会替换当前设计，从不合并。要加入当前设计请用 files.import。');
      const source = inputFor(resourceId, ['webcad', 'json', 'step', 'stp', 'brep', 'brp', 'stl', 'mesh', 'sculta']);
      const mesh = /\.(stl|mesh)$/i.test(source.name);
      if (mesh && !['mm', 'cm', 'm', 'in'].includes(units)) throw failure('MESH_UNITS_REQUIRED', 'Declare STL units; mesh codec units must be mm.');
      const bytes = new Uint8Array(await source.blob.arrayBuffer());
      return run(context, 'open', { name: source.name, mime: source.mime, data: bytes, unsaved, ...(mesh ? { units } : {}) });
    },
    async import({ context, resourceId, placement, idempotencyKey, units, projectMode, scale, replaceFeatureId, partIds } = {}) {
      const source = inputFor(resourceId, INSERT_EXTENSIONS),project=extensionOf(source.name)==='webcad';
      const sculta = extensionOf(source.name) === 'sculta';
      checkScultaPartIds(partIds);
      if (sculta && (placement !== undefined || units !== undefined) || !sculta && partIds !== undefined)
        throw failure('PARAM_SCHEMA_INVALID', 'Sculta 使用源坐标和单位，partIds 只用于 Sculta。');
      const mesh=/\.(stl|mesh)$/i.test(source.name);
      if(mesh&&!['mm','cm','m','in'].includes(units))throw failure('MESH_UNITS_REQUIRED','Declare STL units; mesh codec units must be mm.');
      if(mesh&&source.name.toLowerCase().endsWith('.mesh')&&units!=='mm')throw failure('MESH_UNITS_REQUIRED','Typed mesh codec is already in mm.');
      if(replaceFeatureId!==undefined&&(typeof replaceFeatureId!=='string'||!replaceFeatureId.trim()||placement!==undefined||units!==undefined||!/[.](step|stp|brp|brep)$/i.test(source.name)))
        throw failure('PARAM_SCHEMA_INVALID','Replacement requires an exact source and a target feature ID without placement or units');
      if((replaceFeatureId!==undefined||placement!==undefined||mesh||project||sculta)&&(typeof idempotencyKey!=='string'||!idempotencyKey||idempotencyKey.length>128))throw failure('PARAM_SCHEMA_INVALID','Placed, mesh, Sculta and project imports and exact source replacement require an idempotencyKey');
      if((projectMode!==undefined&&(!project||!['assembly','parts'].includes(projectMode)))||
         (scale!==undefined&&(!project||!Number.isFinite(scale)||scale<=0)))throw failure('PARAM_SCHEMA_INVALID','Only .webcad accepts assembly/parts and a positive uniform scale');
      const bytes = new Uint8Array(await source.blob.arrayBuffer());
      return run(context, 'import', { name: source.name, mime: source.mime, data:bytes,...(partIds?{partIds}:{}),...(replaceFeatureId===undefined?{}:{replaceFeatureId}),...(idempotencyKey===undefined?{}:{idempotencyKey}),...(mesh?{units}:{}),...(placement===undefined?{}:{placement}),...(project?{projectMode:projectMode??'assembly',scale:scale??1}:{}) });
    },
    async inspectInsert({context,resourceId}={}){
      const source=inputFor(resourceId,['webcad','sculta']);
      return run(context,'inspectInsert',{name:source.name,data:new Uint8Array(await source.blob.arrayBuffer())});
    },
    async previewInput({resourceId}={}){
      const source=inputFor(resourceId,['step','stp','brep','brp','sculta']);
      return {name:source.name,mime:source.mime,data:new Uint8Array(await source.blob.arrayBuffer())};
    },
    async referenceInput({resourceId}={}){
      const source=inputFor(resourceId,['png','jpg','jpeg','webp']);
      return {name:source.name,mime:source.mime,sha256:source.sha256,size:source.size,bytes:new Uint8Array(await source.blob.arrayBuffer())};
    },
    new({ context, name, unsaved } = {}) {
      if (unsaved !== undefined && !['fail', 'discard'].includes(unsaved)) throw failure('PARAM_SCHEMA_INVALID', 'files.new 的 unsaved 须为 "fail" 或 "discard"（省略时视为 fail）。新建会替换当前设计。');
      return run(context, 'new', { ...(name === undefined ? {} : { name }), ...(unsaved === undefined ? {} : { unsaved }) });
    },
    save({ context, name, mode } = {}) {
      if(mode!==undefined&&!['final','editable'].includes(mode))throw failure('PARAM_SCHEMA_INVALID','Save mode must be final or editable');
      return generated({context,action:'save',name,args:mode===undefined?undefined:{mode}});
    },
    export({ context, format, ids, name } = {}) {
      if(format==='stp')format='step';
      if(format==='brp')format='brep';
      if (!['step', 'stl', 'brep', 'png'].includes(format)) throw failure('FORMAT_UNSUPPORTED', 'Unsupported export format');
      if(ids!==undefined&&(!Array.isArray(ids)||ids.some(id=>typeof id!=='string'||!id)))
        throw failure('PARAM_SCHEMA_INVALID','ids 须为当前实体 ID 数组。');
      return generated({ context, action: 'export', args: { format, ...(ids === undefined ? {} : { ids }) }, name });
    },
    reattach({resourceId}={}){
      const resource=requireResource(resourceId);
      if(resource.kind!=='output')throw failure('ASSET_INVALID','只能重新附加已生成的文件');
      const {name,mime,size,sha256,expiresAt,context}=resource;
      return {status:'generated',resourceId,name,mime,size,sha256,expiresAt,...(context?{context}:{})};
    },
    async read({ resourceId, as } = {}) {
      const resource = requireResource(resourceId);
      if (as === 'blob') return resource.blob;
      if (as === 'bytes') return new Uint8Array(await resource.blob.arrayBuffer());
      if (as === 'text') {
        try { return new TextDecoder('utf-8', { fatal: true }).decode(await resource.blob.arrayBuffer()); }
        catch { throw failure('PARAM_SCHEMA_INVALID', 'files.read as:"text" requires UTF-8. Use as:"bytes" for arbitrary bytes.'); }
      }
      throw failure('PARAM_SCHEMA_INVALID', 'files.read requires as: "bytes", "text", or "blob". Omitting as does not return file contents.');
    },
    download({ resourceId } = {}) {
      const resource = requireResource(resourceId);
      if (resource.kind !== 'output') throw failure('ASSET_INVALID', 'Only generated output can be downloaded');
      if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
        throw failure('CAPABILITY_UNAVAILABLE', 'Browser download is unavailable');
      }
      const url = URL.createObjectURL(resource.blob);
      try {
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = resource.name;
        anchor.hidden = true;
        document.body.append(anchor);
        try { anchor.click(); } finally { anchor.remove(); }
      } finally { setTimeout(() => URL.revokeObjectURL(url), 60_000); }
      return { status: 'download_initiated', downloadStarted: true, saved: false, resourceId };
    },
    async write({ resourceId, handle } = {}) {
      const resource = requireResource(resourceId);
      if (resource.kind !== 'output') throw failure('ASSET_INVALID', 'Only generated output can be written');
      if (writing.has(resourceId)) throw failure('RESOURCE_BUSY', 'File write already in progress');
      if (typeof FileSystemFileHandle === 'undefined' || !(handle instanceof FileSystemFileHandle) ||
          handle.kind !== 'file' || typeof handle.queryPermission !== 'function' ||
          typeof handle.createWritable !== 'function' || typeof handle.getFile !== 'function') {
        throw failure('HANDLE_REQUIRED', 'A selected FileSystemFileHandle is required');
      }
      writing.add(resourceId);
      try {
        if (await handle.queryPermission({ mode: 'readwrite' }) !== 'granted') {
          throw failure('PERMISSION_REQUIRED', 'File handle needs read/write permission from a user gesture');
        }
        const writable = await handle.createWritable();
        try { await writable.write(resource.blob); await writable.close(); }
        catch (error) { try { await writable.abort?.(); } catch { /* Preserve the write error. */ } throw error; }
        const file = await handle.getFile();
        if (file.size !== resource.size || await sha256(await file.arrayBuffer()) !== resource.sha256) {
          throw failure('HASH_MISMATCH', 'Written file did not match the generated artifact');
        }
        let confirmation;
        if (resource.saveSnapshot) {
          try {
            confirmation = await confirmSaved({ ...resource.saveSnapshot, sha256: resource.sha256, size: resource.size });
          } catch (error) {
            confirmation = { saved: false, error: { code: error.code || 'SAVE_CONFIRMATION_FAILED', message: error.message } };
          }
        }
        return { status: 'write_verified', written: true, verified: true, resourceId, sha256: resource.sha256,
          ...(confirmation === undefined ? {} : { confirmation }) };
      } finally { writing.delete(resourceId); }
    },
    async confirmWritten({ resourceId, size, sha256: hash } = {}) {
      const resource = requireResource(resourceId);
      if (resource.kind !== 'output' || !resource.saveSnapshot) {
        throw failure('ASSET_INVALID', 'Only a generated native project snapshot can be confirmed');
      }
      if (!Number.isSafeInteger(size) || size !== resource.size ||
          typeof hash !== 'string' || hash !== resource.sha256) {
        throw failure('HASH_MISMATCH', 'External write receipt does not match the generated snapshot');
      }
      // An authorized client has performed its own disk write and readback.
      // This assertion cannot prove disk fsync or grant filesystem access.
      const confirmation = await confirmSaved({ ...resource.saveSnapshot,
        sha256: resource.sha256, size: resource.size });
      return { status: 'client_write_confirmed', resourceId,
        writeConfirmation: 'client_reported_verified_write',
        sha256: resource.sha256, size: resource.size, confirmation };
    },
    release({ resourceId } = {}) {
      if (writing.has(resourceId)) throw failure('RESOURCE_BUSY', 'File write already in progress');
      const resource = requireResource(resourceId);
      resources.delete(resourceId);
      usedBytes -= resource.size;
      return { released: true, resourceId };
    },
  });
}
