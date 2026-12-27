import {solveProfileConstraints} from './profile-constraints.js';

const symbols = {
  horizontal: '—', vertical: '│', coincident: '□', parallel: '∥', perpendicular: '⊥',
  tangent: '◯', length: '↔', fixPoint: '⌖',
};
const labels = {
  horizontal: '水平', vertical: '竖直', coincident: '端点重合', parallel: '平行',
  perpendicular: '垂直', tangent: '线圆相切', length: '驱动长度', fixPoint: '固定起点',
};

export const sketchConstraintLabel = type => labels[type] || type;
export const sketchConstraintSymbol = type => symbols[type] || '·';

export function sketchConstraintEntityIds(constraint) {
  return [...new Set([
    constraint.entityId, constraint.firstId, constraint.secondId, constraint.lineId,
    constraint.circleId, constraint.first?.entityId, constraint.second?.entityId, constraint.point?.entityId,
  ].filter(Boolean))];
}

export function sketchConflictSummary(error, profile, newEntityId) {
  const bad = error.diagnostics?.constraintResiduals
    .filter(item => !item.satisfied)
    .map(item => profile.constraints?.[item.index])
    .filter(Boolean);
  if (!bad?.length) return error.message;
  const names = new Map(profile.entities.map((entity,index)=>[entity.id,`图元 ${index + 1}`]));
  if (newEntityId) names.set(newEntityId,'新线段');
  const conflicts = bad.map(relation => {
    const references = sketchConstraintEntityIds(relation).map(id => names.get(id) || id);
    return `${sketchConstraintLabel(relation.type)}（${references.join('、')}）`;
  });
  return `约束未同时满足：${conflicts.join('、')}`;
}

function signature(constraint) {
  if (constraint.type === 'coincident') {
    const points = [constraint.first, constraint.second].map(ref => `${ref.entityId}:${ref.point}`).sort();
    return JSON.stringify([constraint.type, ...points]);
  }
  if (['parallel', 'perpendicular'].includes(constraint.type)) {
    return JSON.stringify([constraint.type, ...[constraint.firstId, constraint.secondId].sort()]);
  }
  const {id, ...equation} = constraint;
  return JSON.stringify(Object.keys(equation).sort().map(key => [key, equation[key]]));
}

export function appendSketchIntent(existing, proposed) {
  const constraints = [...existing];
  const known = new Set(existing.map(signature));
  const duplicates = [];
  for (const relation of proposed) {
    const key = signature(relation);
    if (known.has(key)) duplicates.push(relation);
    else {
      known.add(key);
      constraints.push({...relation, id: relation.id || crypto.randomUUID()});
    }
  }
  return {constraints, duplicates};
}

const distance = (a, b) => a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : Infinity;
const openProfile = profile => {
  const byId = new Map(profile.entities.map(entity => [entity.id, entity]));
  const loops = [];
  const chains = [...(profile.chains || [])];
  for (const path of profile.loops || []) {
    const first = path.edges[0], last = path.edges.at(-1);
    const a = byId.get(first?.entityId), b = byId.get(last?.entityId);
    const closed = a?.type === 'circle' ||
      distance(a?.[first.reversed ? 'endMm' : 'startMm'], b?.[last.reversed ? 'startMm' : 'endMm']) <= 1e-6;
    (closed ? loops : chains).push(path);
  }
  if (profile.output === 'face' && !chains.length) return profile;
  return {...profile, output: 'wire', loops, chains, regions: []};
};

/** Validate and solve stored intent using the same local plane and analytic IDs as the sketch. */
export function solveSketchIntent(profile, {draft = false, diagnose = false} = {}) {
  const constraints = profile.constraints === undefined ? [] : profile.constraints;
  if (!Array.isArray(constraints)) {
    throw Object.assign(new Error('草图约束须为显式数组'), {code: 'PROFILE_CONSTRAINT_INVALID', path: 'params.constraints'});
  }
  if (!constraints.length && !diagnose) return {profile, diagnostics: null};
  if (profile.entities.some(entity => !['line', 'circle'].includes(entity.type))) {
    throw Object.assign(new Error('草图约束支持独立直线和整圆。参数图形请先转换为独立直线；含圆弧或样条的草图暂不支持约束求解。'), {
      code: 'PROFILE_CONSTRAINT_UNSUPPORTED', path: 'params.entities',
    });
  }
  const source = draft ? openProfile(profile) : profile;
  const result = solveProfileConstraints(source, constraints);
  if (!result.success) {
    const details = result.diagnostics?.constraintResiduals.filter(item => !item.satisfied)
      .map(item => {
        const relation = constraints[item.index];
        return relation && `${sketchConstraintLabel(relation.type)} ${sketchConstraintEntityIds(relation).join('、')}${relation.id ? `（${relation.id}）` : ''}`;
      }).filter(Boolean);
    throw Object.assign(new Error([result.error.message, ...(details || [])].join(' · ')), {
      code: result.error.code, path: result.error.path, diagnostics: result.diagnostics,
    });
  }
  // Preserve authored construction geometry and the exact accepted seed for a
  // no-op solve. Arrays, path roles and placement remain those of the sketch.
  return {profile: result.diagnostics.iterations === 0 ? profile : {...profile, entities: result.profile.entities},
    diagnostics: result.diagnostics};
}
