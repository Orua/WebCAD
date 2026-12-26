// Replicad's non-adaptive BRepGProp.VolumeProperties can misread swept
// B-spline solids by more than 0.1%. Use OCCT's adaptive Gauss-Kronrod
// integration for the body metadata and explicit measurements alike.
const integrated = new WeakMap();
export const observedIntegratedVolume = shape => integrated.get(shape);

// A certified affine height chart can integrate over its exact planar domain.
// The observation binds only to the in-memory, validated result wrapper.
export function rememberIntegratedVolume(shape, value) {
  if (!Number.isFinite(value) || value <= 0) throw new Error('Invalid integrated solid volume');
  integrated.set(shape,value);
}

export const signedVolume = (shape, oc) => {
  if(integrated.has(shape))return integrated.get(shape);
  const properties = new oc.GProp_GProps();
  try {
    const error = oc.BRepGProp.VolumePropertiesGK(shape.wrapped, properties, 1e-9, true, true, false, false, false);
    const volume = properties.Mass();
    if (!Number.isFinite(error) || error < 0 || !Number.isFinite(volume)) throw new Error('实体体积自适应积分失败');
    return volume;
  } finally { properties.delete(); }
};

export const preciseVolume=(shape,oc)=>Math.abs(signedVolume(shape,oc));

// Only for finished shapes in one kernel or a non-destructive Boolean scope.
// A wrapper alone cannot detect in-place edits to the underlying TShape.
// Mutable callers (e.g. fairing before/after) must keep using the fresh APIs.
export function immutableVolume(shape, oc, cache) {
  const wrapped = shape.wrapped;
  const cached = cache.get(shape);
  if (cached && cached.wrapped === wrapped && cached.oc === oc) return cached.volume;
  const volume = preciseVolume(shape, oc);
  cache.set(shape, { wrapped, oc, volume });
  return volume;
}
