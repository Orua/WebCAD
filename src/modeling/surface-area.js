// The fast OCCT overload uses a fixed quadrature order. This can miss
// most of a short knot span, even for a geometrically valid B-spline.
export function integratedArea(shape,oc,adaptive=false){
  const properties=new oc.GProp_GProps();
  try {
    if(adaptive){
      const error=oc.BRepGProp.SurfaceProperties(shape.wrapped,properties,1e-10,false);
      if(!Number.isFinite(error)||error<0||error>1e-6)
        throw Object.assign(Error('曲面积分未收敛，无法确认面积'),{code:'FREEFORM_TOLERANCE'});
    }else oc.BRepGProp.SurfaceProperties(shape.wrapped,properties,false,false);
    const value=properties.Mass();
    if(!Number.isFinite(value)||value<0)throw Error('表面积积分失败');
    return value;
  } finally {properties.delete();}
}
