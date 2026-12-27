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

// OCCT's point-reference GK can get stuck on a half-cylinder whose trim
// crosses the angular seam (e.g. a slot cut in a rotated work frame).
// Select a flux plane from the BRep itself, so copied and imported solids
// follow the same rule. Preserve orientation, closure and GK tolerance.
function slotFluxPlane(shape,oc) {
  const faces=new oc.TopExp_Explorer(shape.wrapped,oc.TopAbs_ShapeEnum.TopAbs_FACE);
  try{
    for(;faces.More();faces.Next()){
      const item=faces.Current();
      let face,surface,cylinder,axis,dir,point,normal;
      try{
        face=oc.TopoDS.Face(item);
        surface=new oc.BRepAdaptor_Surface(face,false);
        if(surface.GetType()!==oc.GeomAbs_SurfaceType.GeomAbs_Cylinder)continue;
        surface.Initialize(face,true);
        const span=surface.LastUParameter()-surface.FirstUParameter();
        if(Math.abs(span-Math.PI)>1e-7)continue;
        cylinder=surface.Cylinder();axis=cylinder.Axis();dir=axis.Direction();
        if(Math.max(Math.abs(dir.X()),Math.abs(dir.Y()),Math.abs(dir.Z()))>=1-1e-12)continue;
        point=axis.Location();normal=new oc.gp_Dir(1,2,3);
        return new oc.gp_Pln(point,normal);
      }finally{
        normal?.delete();point?.delete();dir?.delete();axis?.delete();cylinder?.delete();
        surface?.delete();face?.delete();item.delete();
      }
    }
  }finally{faces.delete();}
}

export const signedVolume = (shape, oc) => {
  if(integrated.has(shape))return integrated.get(shape);
  const properties = new oc.GProp_GProps();
  let plane;
  try {
    plane=slotFluxPlane(shape,oc);
    const error = plane
      ? oc.BRepGProp.VolumePropertiesGK(shape.wrapped, properties, plane, 1e-9, true, true, false, false, false)
      : oc.BRepGProp.VolumePropertiesGK(shape.wrapped, properties, 1e-9, true, true, false, false, false);
    const volume = properties.Mass();
    if (!Number.isFinite(error) || error < 0 || !Number.isFinite(volume)) throw new Error('实体体积自适应积分失败');
    return volume;
  } finally { plane?.delete();properties.delete(); }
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
