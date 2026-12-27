// Worker replies have transport fields even when the optional witness is
// absent. Keep only the two fields of the projected-groove support schema.
export function grooveSupportData(reply) {
  if (!reply?.surfaceType || !Array.isArray(reply.samples)) return null;
  return {surfaceType:reply.surfaceType,samples:reply.samples};
}

export function restoreGrooveParams(previous) {
  const support = previous?.targetSupport;
  if (!support || !Object.hasOwn(support,'requestId') || support.ok !== true) return previous;
  const {targetSupport,...params} = previous;
  const witness = grooveSupportData(targetSupport);
  return witness ? {...params,targetSupport:witness} : params;
}
