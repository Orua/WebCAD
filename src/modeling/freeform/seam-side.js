import {tuple,sub,dot,add,scale,unit,norm} from './exact-input.js';

// Reversed normals alone do not distinguish orientation from a fold.
export function sideRelation(value){
  if(!Number.isFinite(value))return 'unresolved';
  return value>=.999?'same':value<=-.999?'opposite':'angled';
}

export function sideAudit(edge,adjacent,t,oc,hold){
  const stepMm=2e-4;
  const context=hold(new oc.IntTools_Context());
  const xyz=hold(new oc.gp_Pnt()),du=hold(new oc.gp_Vec()),dv=hold(new oc.gp_Vec());
  const curve=hold(new oc.BRepAdaptor_Curve(edge.wrapped));
  curve.D1(curve.FirstParameter()+t*(curve.LastParameter()-curve.FirstParameter()),xyz,du);
  const tangent=unit(tuple(du));
  if(!tangent)throw Error('singular-edge');
  const uv=hold(new oc.gp_Pnt2d()),d=hold(new oc.gp_Vec2d());
  const sides=adjacent.map(face=>{
    const line=hold(new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped));
    const surface=hold(new oc.BRepAdaptor_Surface(face.wrapped,false));
    line.D1(line.FirstParameter()+t*(line.LastParameter()-line.FirstParameter()),uv,d);
    const q=[uv.X(),uv.Y()],crossUv=[-d.Y(),d.X()];
    surface.D1(...q,xyz,du,dv);
    const contact=tuple(xyz),transverse=add(scale(tuple(du),crossUv[0]),scale(tuple(dv),crossUv[1]));
    const step=stepMm/norm(transverse);
    if(!Number.isFinite(step)||step<=0)throw Error('singular-surface');
    const positions=[-1,1].map(sign=>{
      const vector=add(q,scale(crossUv,step*sign));
      const at=hold(new oc.gp_Pnt2d(...vector)),state=context.StatePointFace(face.wrapped,at);
      surface.D0(...vector,xyz);
      const diff=sub(tuple(xyz),contact);
      return {sign,state:state.value,inside:state===oc.TopAbs_State.TopAbs_IN,dir:unit(sub(diff,scale(tangent,dot(diff,tangent))))};
    });
    const inside=positions.filter(x=>x.inside);
    return {positions,interior:inside.length===1?inside[0].dir:null};
  });
  const transverseDot=sides.every(s=>s.interior)?Math.max(-1,Math.min(1,dot(sides[0].interior,sides[1].interior))):null;
  return {sides,transverseDot,stepMm,relation:sideRelation(transverseDot)};
}
