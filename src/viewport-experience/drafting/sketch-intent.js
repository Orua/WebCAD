const coincident = (end, snap) => snap?.kind === 'endpoint' && snap.referenceType === 'line'
  ? {type: 'coincident', end, targetId: snap.referenceId, targetPoint: snap.referencePoint}
  : null;

export function lineIntentOptions({start, startSnap, endSnap, project}) {
  if (!start || !endSnap) return [];
  const relations = [coincident('start', startSnap), coincident('end', endSnap)].filter(Boolean);
  const {kind, position, referenceId, referenceType, guide} = endSnap;
  if (endSnap.axisRelation) relations.push({type: kind});
  else if (kind === 'endpoint') {
    const length = Math.hypot(position[0] - start[0], position[1] - start[1]);
    // Combine a close axis inference with the picked endpoint. The trial solve
    // decides whether those two aims can be satisfied together.
    const screen = project(position);
    for (const [type, foot, span] of [
      ['horizontal', [position[0], start[1]], Math.abs(position[0] - start[0])],
      ['vertical', [start[0], position[1]], Math.abs(position[1] - start[1])],
    ]) {
      const aligned = project(foot);
      if (span > length * .9 && screen && aligned && Math.hypot(screen[0] - aligned[0], screen[1] - aligned[1]) <= 6) {
        relations.push({type});
        break;
      }
    }
  } else if (referenceType === 'line' && ['parallel', 'perpendicular'].includes(kind)) {
    relations.push({type: kind, targetId: referenceId});
  } else if (kind === 'tangent' && referenceType === 'circle') {
    const [dx, dy] = position.map((value, axis) => value - start[axis]);
    const [cx, cy] = guide[0].map((value, axis) => value - start[axis]);
    relations.push({type: 'tangent', targetId: referenceId, side: dx * cy - dy * cx < 0 ? 'right' : 'left'});
  }
  return relations;
}

export function lineIntentConstraints(entityId, relations) {
  return relations.map(({type, end, targetId, targetPoint, side}) => {
    if (type === 'coincident') return {type, first: {entityId, point: end}, second: {entityId: targetId, point: targetPoint}};
    if (type === 'tangent') return {type, lineId: entityId, circleId: targetId, side};
    if (targetId) return {type, firstId: entityId, secondId: targetId};
    return {type, entityId};
  });
}
