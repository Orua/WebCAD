import assert from 'node:assert/strict';
import * as cad from 'replicad';
import {validShape} from '../src/modeling/freeform/exact-input.js';
import {array} from '../src/modeling/freeform/construction.js';
import {makeSurface} from '../src/workbench/bspline-solid.js';

export function trimPiece(oc,hold,side,{weight=.92,backtrack=false,holes=[]}={}){
  const x0=side?-2:-8,lower=side?.2:.8,fixed=side?1:0;
  const poles=Array.from({length:4},(_,i)=>Array.from({length:4},(_,j)=>{
    const x=x0+10*i/3,y=2*j;
    // Exact cubic Bernstein coefficients for .025*x², not point samples.
    const quadratic=x0*x0+2*x0*10*i/3+100*i*(i-1)/6;
    return [x,y,2+.02*y+(side?.025*quadratic:.05+.12*x)];
  }));
  const surface=hold(makeSurface(cad,{poles,uDegree:3,vDegree:3,
    uKnotUnique:[0,1],vKnotUnique:[0,1],uMult:[4,4],vMult:[4,4]}));
  function edge(points,weights=points.map(()=>1)){
    const n=points.length;
    const spline=hold(new oc.Geom2d_BSplineCurve(
      array(oc.NCollection_Array1_gp_Pnt2d,points.map(p=>hold(new oc.gp_Pnt2d(...p))),hold),
      array(oc.NCollection_Array1_double,weights,hold),array(oc.NCollection_Array1_double,[0,1],hold),
      array(oc.NCollection_Array1_int,[n,n],hold),n-1,false));
    const maker=hold(new oc.BRepBuilderAPI_MakeEdge(spline,surface,0,1));
    assert.ok(maker.IsDone());
    const raw=hold(cad.cast(maker.Edge()));
    assert.ok(oc.BRepLib.BuildCurve3d(raw.wrapped,1e-9,oc.GeomAbs_Shape.GeomAbs_C1,14,512));
    return raw;
  }
  const boundary=backtrack?[[lower,0],[lower+.09,.7],[lower+.04,.3],[lower,1]]:
    [[lower,0],[lower+.08,.5],[lower,1]];
  const rail=edge(boundary,backtrack?[1,1,1,1]:[1,weight,1]);
  const wire=hold(cad.assembleWire([edge([[fixed,0],[lower,0]]),rail,
    edge([[lower,1],[fixed,1]]),edge([[fixed,1],[fixed,0]])]));
  const maker=hold(new oc.BRepBuilderAPI_MakeFace(surface,wire.wrapped,true));
  assert.ok(maker.IsDone());
  for(const [u,v,r] of holes){
     const axis=hold(new oc.gp_Ax2d(hold(new oc.gp_Pnt2d(u,v)),hold(new oc.gp_Dir2d(1,0))));
     const circle=hold(new oc.Geom2d_Circle(axis,r,false));
     const holeMaker=hold(new oc.BRepBuilderAPI_MakeEdge(circle,surface,0,2*Math.PI));
     assert.ok(holeMaker.IsDone());
     const raw=hold(cad.cast(holeMaker.Edge()));
     assert.ok(oc.BRepLib.BuildCurve3d(raw.wrapped,1e-9,oc.GeomAbs_Shape.GeomAbs_C1,14,512));
     maker.Add(hold(cad.assembleWire([raw])).wrapped);
   }
  const face=hold(cad.cast(maker.Face()));
  assert.ok(validShape(face,oc));
  const edgeId=face.edges.map(hold).findIndex(e=>Math.abs(hold(e.pointAt(.5)).x)<1);
  assert.ok(edgeId>=0);
  return {face,edgeId,surface,ref:{refIndex:side,faceId:0,edgeId,continuity:'G2'}};
}

export function oppositeReference(oc,hold,weights=[1,.92,1]){
  const poles=hold(new oc.NCollection_Array2_gp_Pnt(1,4,1,3));
  const data=hold(new oc.NCollection_Array2_double(1,4,1,3));
  for(let i=0;i<=3;i++)for(let j=0;j<=2;j++){
    const dx=-8+8*i/3,y=3*j,square=64-128*i/3+64*i*(i-1)/6;
    poles.SetValue(i+1,j+1,hold(new oc.gp_Pnt(dx-8,y,1.14+.04*dx+.008*square+.02*y)));
    data.SetValue(i+1,j+1,weights[j]);
  }
  const knots=array(oc.NCollection_Array1_double,[0,1],hold);
  const mult=d=>array(oc.NCollection_Array1_int,[d+1,d+1],hold);
  const support=hold(new oc.Geom_BSplineSurface(poles,data,knots,knots,mult(3),mult(2),3,2,false,false));
  const maker=hold(new oc.BRepBuilderAPI_MakeFace(support,1e-7));
  assert.ok(maker.IsDone());
  const face=hold(cad.cast(maker.Face()));
  assert.ok(validShape(face,oc));
  return face;
}
