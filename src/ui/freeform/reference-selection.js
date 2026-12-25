const validIds = ids => Array.isArray(ids) && ids.length > 0 &&
  ids.every(id => Number.isInteger(id) && id >= 0) && new Set(ids).size === ids.length;
const validPoint = point => Array.isArray(point) && point.length === 3 && point.every(Number.isFinite);
const sameArray = (a, b) => !a ? !b : !!b && a.length === b.length && a.every((value, i) => value === b[i]);

/** Capture UI identity before the worker overwrites the currently committed BRep. */
export function createViewportSelectionIntent(selection, { documentInstanceId, revision }) {
  if (!['face', 'edge'].includes(selection?.type) || typeof selection.bodyId !== 'string' || !selection.bodyId ||
      !validIds(selection.ids) || typeof documentInstanceId !== 'string' || !documentInstanceId ||
      !Number.isSafeInteger(revision) || revision < 0) return null;
  return {
    documentInstanceId, revision, bodyId: selection.bodyId, kind: selection.type, ids: [...selection.ids],
    ...(validPoint(selection.point) ? { point: [...selection.point] } : {}),
  };
}

function sameIntent(a, b) {
  return !!a && !!b && a.documentInstanceId === b.documentInstanceId && a.revision === b.revision &&
    a.bodyId === b.bodyId && a.kind === b.kind && sameArray(a.ids, b.ids) && sameArray(a.point, b.point);
}

function cleared(reason, message = '无法安全恢复原选中的面或边，请重新选择。') {
  return { status: 'cleared', selection: null, reason, message };
}

/** Apply only to the visible body and the unchanged old selection for this transaction. */
export function applyViewportSelectionRecovery(result, {
  intent, documentInstanceId, revision, previousSelection, selectedIds, bodyIds, hiddenIds = [],
}) {
  if (!intent) return { status: 'ignored' };
  const current = createViewportSelectionIntent(previousSelection, { documentInstanceId, revision });
  if (!sameIntent(intent, current)) return { status: 'superseded' };
  if (!bodyIds.includes(intent.bodyId) || hiddenIds.includes(intent.bodyId)) {
    return cleared('missing', '原选择所属实体已移除或隐藏，已清空原选中的面或边。');
  }
  if (!selectedIds.includes(intent.bodyId)) return { status: 'ignored' };
  if (!result) return cleared('unsupported');
  if (!sameIntent(intent, result.intent)) return { status: 'superseded' };
  if (result.status === 'cleared') return cleared(result.reason, result.message);
  const { selection, bindings } = result;
  if (result.status !== 'restored' || selection?.bodyId !== intent.bodyId || selection.type !== intent.kind ||
      !validIds(selection.ids) || selection.ids.length !== intent.ids.length ||
      !Array.isArray(bindings) || bindings.length !== intent.ids.length ||
      bindings.some((binding, i) => binding?.oldId !== intent.ids[i] || binding.id !== selection.ids[i] ||
        !['exact', 'unique-role'].includes(binding.method))) return cleared('unsupported');

  const restored = { bodyId: selection.bodyId, type: selection.type, ids: [...selection.ids] };
  if (selection.geomType) restored.geomType = selection.geomType;
  if (intent.point && bindings.every(binding => binding.method === 'exact')) restored.point = [...intent.point];
  return { status: 'restored', selection: restored };
}