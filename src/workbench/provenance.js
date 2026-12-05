/**
 * Body → script/parameter provenance for JS workbenches.
 * Captures cad.output call sites from the real stack and maps them back to saved source.
 * Parameter paths use stable list item IDs, not array indexes.
 */

const PREAMBLE = '"use strict";\n';
const CALIB_MARKER = '__WB_SOURCE_CALIB__';

let cachedSourceStartAnonLine = null;

export function workbenchSourcePreamble() {
  return PREAMBLE;
}

function parseAnonymousFrames(stack) {
  const frames = [];
  for (const raw of String(stack || '').split(/\n+/)) {
    const match = raw.match(/<anonymous>:(\d+):(\d+)/);
    if (!match) continue;
    frames.push({
      line: Number(match[1]),
      column: Number(match[2]),
      text: raw.trim(),
    });
  }
  return frames;
}

/** Anonymous-line number where user source line 1 begins inside new Function(PREAMBLE + source). */
export function calibrateSourceStartAnonLine() {
  if (cachedSourceStartAnonLine != null) return cachedSourceStartAnonLine;
  try {
    // Same preamble as production evaluation; throw occupies where source line 1 would start.
    new Function(`${PREAMBLE}throw new Error("${CALIB_MARKER}");`)();
  } catch (error) {
    if (!String(error?.message || error).includes(CALIB_MARKER)) throw error;
    const hit = parseAnonymousFrames(error.stack)[0];
    if (!hit) throw Object.assign(new Error('Unable to calibrate workbench source map'), {code: 'WORKBENCH_SOURCE_MAP'});
    cachedSourceStartAnonLine = hit.line;
    return cachedSourceStartAnonLine;
  }
  throw Object.assign(new Error('Workbench source calibration did not throw'), {code: 'WORKBENCH_SOURCE_MAP'});
}

export function resetSourceCalibration() {
  cachedSourceStartAnonLine = null;
}

function sourceLines(source) {
  return String(source ?? '').split(/\n/);
}

/** Expand a call starting at line/column (1-based) to covering paren range when possible. */
function adjustToMemberCallStart(source, startLine, startColumn) {
  const lines = sourceLines(source);
  const text = lines[startLine - 1] || '';
  let i = Math.max(0, Math.min(text.length, startColumn - 1));
  while (i > 0 && /[\w$]/.test(text[i - 1])) i -= 1;
  if (i > 0 && text[i - 1] === '.') {
    i -= 1;
    while (i > 0 && /[\w$]/.test(text[i - 1])) i -= 1;
  }
  return i + 1;
}

export function expandCallRange(source, startLine, startColumn) {
  const lines = sourceLines(source);
  if (startLine < 1 || startLine > lines.length) {
    return {
      start: {line: startLine, column: startColumn},
      end: {line: startLine, column: startColumn},
      text: '',
    };
  }
  startColumn = adjustToMemberCallStart(source, startLine, startColumn);
  let lineIdx = startLine - 1;
  let colIdx = Math.max(0, startColumn - 1);
  let depth = 0;
  let started = false;
  let endLine = startLine;
  let endColumn = startColumn;
  for (; lineIdx < lines.length; lineIdx++) {
    const text = lines[lineIdx];
    const from = lineIdx === startLine - 1 ? colIdx : 0;
    for (let i = from; i < text.length; i++) {
      const ch = text[i];
      if (ch === '(') {
        depth += 1;
        started = true;
      } else if (ch === ')') {
        if (started) depth -= 1;
        if (started && depth === 0) {
          endLine = lineIdx + 1;
          endColumn = i + 2; // exclusive-ish end after ')'
          return {
            start: {line: startLine, column: startColumn},
            end: {line: endLine, column: endColumn},
            text: sliceSource(source, startLine, startColumn, endLine, endColumn),
          };
        }
      }
    }
  }
  const lineText = lines[startLine - 1] || '';
  return {
    start: {line: startLine, column: startColumn},
    end: {line: startLine, column: lineText.length + 1},
    text: lineText.trim(),
  };
}

export function sliceSource(source, startLine, startColumn, endLine, endColumn) {
  const lines = sourceLines(source);
  if (!lines.length) return '';
  if (startLine === endLine) {
    const line = lines[startLine - 1] || '';
    return line.slice(Math.max(0, startColumn - 1), Math.max(0, endColumn - 1));
  }
  const out = [];
  for (let line = startLine; line <= endLine; line++) {
    const text = lines[line - 1] || '';
    if (line === startLine) out.push(text.slice(Math.max(0, startColumn - 1)));
    else if (line === endLine) out.push(text.slice(0, Math.max(0, endColumn - 1)));
    else out.push(text);
  }
  return out.join('\n');
}

/**
 * Map Error.stack captured inside cad.output back onto saved source text.
 * Prefers the first anonymous frame that is not the immediate output helper itself
 * when multiple anonymous frames exist (caller of output).
 */
export function mapStackToSourceRange(stack, source, {sourceStartAnonLine} = {}) {
  const startAnon = sourceStartAnonLine ?? calibrateSourceStartAnonLine();
  const frames = parseAnonymousFrames(stack);
  if (!frames.length) {
    return {status: 'missing', sourceRange: null, reason: 'NO_ANONYMOUS_FRAME'};
  }
  // Skip frames that clearly belong to the capture helper when present in-source.
  const caller = frames.find((frame, index) => {
    if (/Object\.output\b|\.output\b/.test(frame.text) && index === 0 && frames.length > 1) return false;
    return true;
  }) || frames[0];
  const sourceLine = caller.line - startAnon + 1;
  const sourceColumn = Math.max(1, caller.column);
  if (sourceLine < 1 || sourceLine > sourceLines(source).length) {
    return {
      status: 'missing',
      sourceRange: null,
      reason: 'LINE_OUT_OF_RANGE',
      debug: {anonLine: caller.line, sourceStartAnonLine: startAnon, sourceLine},
    };
  }
  const sourceRange = expandCallRange(source, sourceLine, sourceColumn);
  return {status: 'ok', sourceRange, frame: caller};
}

function flattenFields(fields, out = []) {
  for (const field of fields || []) {
    if (!field || typeof field !== 'object') continue;
    if (field.type === 'group') flattenFields(field.fields || [], out);
    else out.push(field);
  }
  return out;
}

/**
 * Resolve parameter path by stable list item id (not array index).
 * List fields store item identity in itemKey (preferred) or legacy key-collision "id".
 */
export function resolveParameterPath(fields, values, outputKey, explicitPath) {
  if (explicitPath && typeof explicitPath === 'object') {
    return normalizeParameterPath(explicitPath, values);
  }
  if (typeof explicitPath === 'string' && explicitPath.trim()) {
    return normalizeParameterPath({path: explicitPath}, values);
  }
  const key = String(outputKey);
  for (const field of flattenFields(fields)) {
    if (field.type !== 'list') continue;
    const listKey = field.listKey || (field.itemKey ? field.key : null) || inferListKey(field, values);
    const itemKey = field.itemKey || (field.key === 'id' ? 'id' : field.key) || 'id';
    const listName = listKey || findListNameHoldingId(values, key, itemKey);
    if (!listName) continue;
    const items = Array.isArray(values?.[listName]) ? values[listName] : [];
    const item = items.find(entry => String(entry?.[itemKey]) === key);
    if (!item) continue;
    return {
      fieldKey: listName,
      itemKey,
      itemId: key,
      path: `${listName}[${itemKey}=${key}]`,
      record: item,
    };
  }
  // Fallback: scan values for any array of objects with matching id.
  if (values && typeof values === 'object') {
    for (const [name, entries] of Object.entries(values)) {
      if (!Array.isArray(entries)) continue;
      const item = entries.find(entry => entry && typeof entry === 'object' && String(entry.id) === key);
      if (item) {
        return {
          fieldKey: name,
          itemKey: 'id',
          itemId: key,
          path: `${name}[id=${key}]`,
          record: item,
        };
      }
    }
  }
  return {
    fieldKey: null,
    itemKey: null,
    itemId: key,
    path: `outputs.${key}`,
    record: null,
  };
}

function inferListKey(field, values) {
  // When createFieldUI overwrote key with item identity "id", recover list name from values.
  if (field.key && field.key !== 'id' && Array.isArray(values?.[field.key])) return field.key;
  return null;
}

function findListNameHoldingId(values, id, itemKey = 'id') {
  if (!values || typeof values !== 'object') return null;
  for (const [name, entries] of Object.entries(values)) {
    if (!Array.isArray(entries)) continue;
    if (entries.some(entry => entry && String(entry[itemKey]) === String(id))) return name;
  }
  return null;
}

function normalizeParameterPath(path, values) {
  if (path.fieldKey && path.itemId != null) {
    const itemKey = path.itemKey || 'id';
    const items = Array.isArray(values?.[path.fieldKey]) ? values[path.fieldKey] : [];
    const record = items.find(entry => String(entry?.[itemKey]) === String(path.itemId)) || path.record || null;
    return {
      fieldKey: path.fieldKey,
      itemKey,
      itemId: String(path.itemId),
      path: path.path || `${path.fieldKey}[${itemKey}=${path.itemId}]`,
      record,
    };
  }
  return {
    fieldKey: path.fieldKey ?? null,
    itemKey: path.itemKey ?? null,
    itemId: path.itemId != null ? String(path.itemId) : null,
    path: path.path || null,
    record: path.record || null,
  };
}

export function buildProvenanceRecord({
  instanceId,
  outputKey,
  sourceHash,
  source,
  stack,
  fields,
  values,
  parameterPath,
  revision = null,
  sourceStartAnonLine,
}) {
  const mapped = mapStackToSourceRange(stack, source, {sourceStartAnonLine});
  const param = resolveParameterPath(fields, values, outputKey, parameterPath);
  const rangeStatus = mapped.status;
  return {
    instanceId,
    outputKey: String(outputKey),
    sourceHash,
    sourceRange: mapped.sourceRange,
    parameterPath: {
      fieldKey: param.fieldKey,
      itemKey: param.itemKey,
      itemId: param.itemId,
      path: param.path,
    },
    revision,
    status: rangeStatus === 'ok' ? 'ok' : rangeStatus,
    reason: mapped.reason || null,
  };
}

export function excerptForRange(source, sourceRange, {radius = 2} = {}) {
  if (!sourceRange?.start) return {excerpt: '', startLine: null, endLine: null};
  const lines = sourceLines(source);
  const from = Math.max(1, sourceRange.start.line - radius);
  const to = Math.min(lines.length, (sourceRange.end?.line || sourceRange.start.line) + radius);
  const excerpt = lines.slice(from - 1, to).map((text, i) => {
    const lineNo = from + i;
    const mark = lineNo >= sourceRange.start.line && lineNo <= (sourceRange.end?.line || sourceRange.start.line) ? '>' : ' ';
    return `${mark}${String(lineNo).padStart(4, ' ')}|${text}`;
  }).join('\n');
  return {excerpt, startLine: from, endLine: to};
}

/**
 * Resolve body/feature selection to provenance candidate(s).
 * Shared sourceRange across loop iterations is normal; outputKey disambiguates.
 */
export function resolveBodyProvenance(document, {bodyId, featureId, outputKey, workbenchId} = {}) {
  const workbenches = document?.workbenches && typeof document.workbenches === 'object' ? document.workbenches : {};
  const features = Array.isArray(document?.features) ? document.features : [];
  const targetFeatureId = featureId || bodyId || null;
  const feature = targetFeatureId ? features.find(f => f.id === targetFeatureId) : null;
  const candidates = [];

  const consider = (wb, output, featureRef) => {
    if (workbenchId && wb.workbenchId !== workbenchId) return;
    if (outputKey != null && String(output.key) !== String(outputKey)) return;
    if (bodyId && output.featureId && output.featureId !== bodyId && featureRef?.id !== bodyId) return;
    if (featureId && output.featureId !== featureId && featureRef?.id !== featureId) return;
    const source = wb.source ?? wb.draftSource ?? '';
    const currentHash = wb.sourceHash ?? wb.draftSourceHash;
    const stored = output.provenance || featureRef?.params?.provenance || null;
    let status = stored?.status || 'missing';
    let record = stored ? {...stored} : null;
    if (record && currentHash && record.sourceHash && record.sourceHash !== currentHash) {
      status = 'stale';
      record = {...record, status: 'stale', reason: 'SOURCE_HASH_MISMATCH'};
    }
    if (!record) {
      record = {
        instanceId: wb.workbenchId,
        outputKey: String(output.key),
        sourceHash: currentHash,
        sourceRange: null,
        parameterPath: resolveParameterPath(wb.fields || [], wb.parameters || wb.draftParameters || {}, output.key),
        revision: wb.provenanceRevision ?? null,
        status: 'missing',
        reason: 'NO_STORED_PROVENANCE',
      };
      status = 'missing';
    }
    const param = resolveParameterPath(
      wb.fields || [],
      wb.draftParameters ?? wb.parameters ?? {},
      output.key,
      record.parameterPath,
    );
    const excerpt = excerptForRange(source, record.sourceRange);
    candidates.push({
      ...record,
      status,
      parameterPath: {
        fieldKey: param.fieldKey,
        itemKey: param.itemKey,
        itemId: param.itemId,
        path: param.path,
      },
      parameterRecord: param.record,
      featureId: output.featureId || featureRef?.id || null,
      bodyId: output.featureId || featureRef?.id || null,
      title: wb.title || null,
      sourceExcerpt: excerpt.excerpt,
      source: undefined, // do not dump full source unless asked
    });
  };

  if (feature?.op === 'jsWorkbenchSolid') {
    const wb = workbenches[feature.params?.workbenchId];
    if (wb) {
      const output = (wb.outputs || []).find(o => o.key === feature.params?.outputKey || o.featureId === feature.id)
        || {key: feature.params?.outputKey, featureId: feature.id, provenance: feature.params?.provenance};
      consider(wb, output, feature);
    }
  }

  for (const wb of Object.values(workbenches)) {
    for (const output of wb.outputs || []) {
      // Skip only if the jsWorkbenchSolid branch already recorded this output.
      if (feature?.op === 'jsWorkbenchSolid' && output.featureId === feature.id) continue;
      if (bodyId && output.featureId && output.featureId !== bodyId) continue;
      if (featureId && output.featureId && output.featureId !== featureId) continue;
      if (!bodyId && !featureId && !outputKey && !workbenchId) continue;
      const featureRef = features.find(f => f.id === output.featureId) || feature || null;
      consider(wb, output, featureRef);
    }
  }

  // Direct workbench+output lookup without a body.
  if (!candidates.length && workbenchId && outputKey != null) {
    const wb = workbenches[workbenchId];
    if (wb) {
      const output = (wb.outputs || []).find(o => String(o.key) === String(outputKey))
        || {key: String(outputKey), featureId: `${workbenchId}__${outputKey}`};
      consider(wb, output, features.find(f => f.id === output.featureId) || null);
    }
  }

  if (!candidates.length) {
    return {status: 'missing', candidates: [], primary: null, reason: 'NO_MATCH'};
  }

  // Multiple distinct parameter records or source ranges → ambiguous choice UI.
  const uniqueParamPaths = new Set(candidates.map(c => c.parameterPath?.path || ''));
  const uniqueRanges = new Set(candidates.map(c => JSON.stringify(c.sourceRange)));
  const ambiguous = candidates.length > 1 && (uniqueParamPaths.size > 1 || (uniqueRanges.size > 1 && uniqueParamPaths.size > 1));
  // Loop petals sharing one sourceRange but different outputKey/parameterPath are NOT ambiguous.
  if (candidates.length > 1 && !ambiguous) {
    // Prefer exact body match.
    const primary = candidates.find(c => c.bodyId === bodyId) || candidates[0];
    return {status: primary.status, candidates, primary, reason: null};
  }
  if (ambiguous) {
    return {status: 'ambiguous', candidates, primary: null, reason: 'MULTIPLE_SOURCES'};
  }
  const primary = candidates[0];
  return {status: primary.status, candidates, primary, reason: primary.reason || null};
}

/**
 * Recompute provenance for one output by re-running stack-less parameter binding
 * and optionally accepting a freshly captured sourceRange from a rebuild.
 */
export function refreshProvenance(wb, outputKey, {captured} = {}) {
  const key = String(outputKey);
  const values = wb.draftParameters ?? wb.parameters ?? {};
  const fields = wb.fields || [];
  const base = captured && captured.outputKey === key ? captured : null;
  const param = resolveParameterPath(fields, values, key, base?.parameterPath);
  return {
    instanceId: wb.workbenchId,
    outputKey: key,
    sourceHash: wb.draftSourceHash ?? wb.sourceHash,
    sourceRange: base?.sourceRange || null,
    parameterPath: {
      fieldKey: param.fieldKey,
      itemKey: param.itemKey,
      itemId: param.itemId,
      path: param.path,
    },
    revision: wb.provenanceRevision ?? null,
    status: base?.sourceRange ? 'ok' : (base?.status || 'missing'),
    reason: base?.sourceRange ? null : (base?.reason || 'NEEDS_REBUILD'),
  };
}

export {PREAMBLE as WORKBENCH_SOURCE_PREAMBLE};
