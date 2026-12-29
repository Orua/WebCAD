function measure(raw,oc,properties,epsilon){
  if(epsilon){
    const error=oc.BRepGProp.SurfaceProperties(raw,properties,epsilon,false);
    if(!Number.isFinite(error)||error<0||error>1e-6)
      throw Object.assign(Error('曲面积分未收敛，无法确认面积'),{code:'FREEFORM_TOLERANCE'});
  }else oc.BRepGProp.SurfaceProperties(raw,properties,false,false);
  const value=properties.Mass();
  if(!Number.isFinite(value)||value<0)throw Error('表面积积分失败');
  return value;
}

// Very close guide knots can produce sharp ridges. OCCT's reported error
// alone can miss a ridge even when two adaptive orders disagree. Restrict
// the extra check to untrimmed, single-patch-in-V cubic × sextic bridges.
function bridgeArea(shape,oc,properties,initial){
  if(shape.wrapped.ShapeType()!==oc.TopAbs_ShapeEnum.TopAbs_FACE||
      shape.geomType!=='BSPLINE_SURFACE'||!oc.BRep_Tool.NaturalRestriction(shape.wrapped))return initial;
  const s=oc.BRep_Tool.Surface(shape.wrapped);
  try{
    if(s.UDegree()!==3||s.VDegree()!==6||s.NbVKnots()!==2||s.NbUKnots()>64)return initial;
    const u=Array.from({length:s.NbUKnots()},(_,i)=>s.UKnot(i+1));
    const average=(u.at(-1)-u[0])/(u.length-1);
    if(!u.some((t,i)=>i&&t-u[i-1]<average/10))return initial;
    if(Math.abs(measure(shape.wrapped,oc,properties,1e-9)-initial)<=1e-8*initial)return initial;
    let budget=1024;
    function span(a,b){
      if(--budget<0)throw Object.assign(Error('导向区间面积未收敛，请调整内点间距。'),{code:'FREEFORM_TOLERANCE'});
      const maker=new oc.BRepBuilderAPI_MakeFace(s,a,b,s.VKnot(1),s.VKnot(2),1e-7);
      let patch;
      try{
        if(!maker.IsDone())throw Object.assign(Error('无法分片核对导向区间面积。'),{code:'FREEFORM_TOLERANCE'});
        patch=maker.Face();
        return measure(patch,oc,properties,1e-10);
      }finally{patch?.delete();maker.delete();}
    }
    function refine(a,b,whole,depth){
      const mid=(a+b)/2,left=span(a,mid),right=span(mid,b),sum=left+right;
      if(Math.abs(sum-whole)<=Math.max(1e-10,sum*1e-8))return sum;
      if(depth>=14)throw Object.assign(Error('导向区间面积未收敛，请调整内点间距。'),{code:'FREEFORM_TOLERANCE'});
      return refine(a,mid,left,depth+1)+refine(mid,b,right,depth+1);
    }
    return u.slice(1).reduce((sum,b,i)=>sum+refine(u[i],b,span(u[i],b),0),0);
  }finally{s.delete();}
}

// The fast OCCT overload uses a fixed quadrature order. This can miss
// most of a short knot span, even for a geometrically valid B-spline.
export function integratedArea(shape,oc,adaptive=false){
  const properties=new oc.GProp_GProps();
  try {
    const initial=measure(shape.wrapped,oc,properties,adaptive?1e-10:0);
    return adaptive?bridgeArea(shape,oc,properties,initial):initial;
  } finally {properties.delete();}
}
