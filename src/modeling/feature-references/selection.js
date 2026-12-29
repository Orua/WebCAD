import { isWasmMemoryError } from '../io/display-budget.js';
import {patternRoles} from './pattern-roles.js';
import { captureTopologySelection, inspectReferenceGeometry, resolveTopologySelection } from './geometry.js';

const messages = {
  ambiguous: '重建后的原选中面或边有多个对应，已清空原选择。请重新选择。',
  missing: '原选中的面或边在重建后已失效，请重新选择。',
  source: '原选择所属实体已经改变，请重新选择。',
  unsupported: '无法安全恢复原选中的面或边，请重新选择。',
};

function cleared(intent, reason) {
  return { status: 'cleared', intent, reason, message: messages[reason] ?? messages.unsupported };
}

function failure(intent, error) {
  if (isWasmMemoryError(error)) throw error;
  return cleared(intent, error?.details?.reason ?? 'unsupported');
}

/** Called while the active geometry still belongs to the old committed selection. */
export function captureViewportSelectionReferences(shape, cad, intent, engine) {
  if (!intent) return null;
  if (!shape) return cleared(intent, 'missing');
  if (shape.geometryType === 'mesh' || !shape.wrapped) return cleared(intent, 'unsupported');
  try {
    const geometry = patternRoles(inspectReferenceGeometry(shape,cad),shape,cad,engine?.patternSources?.get(intent.bodyId),engine?.shapes,engine?.patternSources);
    const snapshot = captureTopologySelection(geometry, {
      sourceFeatureId: intent.bodyId, kind: intent.kind, ids: intent.ids, point: intent.point,
    });
    return { status: 'captured', intent, snapshot };
  } catch (error) { return failure(intent, error); }
}

/** Called after the same rebuild or preview generation produces current active geometry. */
export function resolveViewportSelectionReferences(shape, cad, ticket, engine) {
  if (!ticket || ticket.status !== 'captured') return ticket;
  const { intent, snapshot } = ticket;
  if (!shape) return cleared(intent, 'missing');
  if (shape.geometryType === 'mesh' || !shape.wrapped) return cleared(intent, 'unsupported');
  try {
    const geometry = patternRoles(inspectReferenceGeometry(shape,cad),shape,cad,engine?.patternSources?.get(intent.bodyId),engine?.shapes,engine?.patternSources);
    const { ids, bindings } = resolveTopologySelection(geometry, snapshot, { sourceFeatureId: intent.bodyId });
    const rows = intent.kind === 'face' ? geometry.faces : geometry.edges;
    const geomType = ids.length === 1 ? rows.find(row => row.id === ids[0])?.type : null;
    return {
      status: 'restored', intent, bindings,
      selection: { bodyId: intent.bodyId, type: intent.kind, ids, ...(geomType ? { geomType } : {}) },
    };
  } catch (error) { return failure(intent, error); }
}
