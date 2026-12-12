// Replicad's non-adaptive BRepGProp.VolumeProperties can misread swept
// B-spline solids by more than 0.1%. Use OCCT's adaptive Gauss-Kronrod
// integration for the body metadata and explicit measurements alike.
export const signedVolume = (shape, oc) => {
  const properties = new oc.GProp_GProps();
  try {
    const error = oc.BRepGProp.VolumePropertiesGK(shape.wrapped, properties, 1e-9, true, true, false, false, false);
    const volume = properties.Mass();
    if (!Number.isFinite(error) || error < 0 || !Number.isFinite(volume)) throw new Error('实体体积自适应积分失败');
    return volume;
  } finally { properties.delete(); }
};

export const preciseVolume=(shape,oc)=>Math.abs(signedVolume(shape,oc));
