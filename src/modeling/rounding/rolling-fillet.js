import * as cad from 'replicad';
import {chart,closePlanarBack} from '../freeform/shared-edge-bridge.js';
import {scope,tuple,add,sub,scale,unit,dot,cross,norm,distance,lerp} from '../freeform/exact-input.js';
import {makeSurface} from '../../workbench/bspline-solid.js';
import {inspectSeams} from '../freeform/exact-surface-diagnostics.js';
import {measureGeneratedSurfaceRadius} from './section-metrics.js';

function check(condition, message) {
  if (!condition) throw Object.assign(new Error(message), {code:'GEOMETRY_INVALID'});
}

const samples=(n,fn)=>Array.from({length:n+1},(_,i)=>fn(i/n,i));
export function bezierInterpolation(degree) {
  const binomial=[1];
  for(let i=1;i<=degree;i++) binomial.push(binomial[i-1]*(degree+1-i)/i);
  const matrix=samples(degree,(t,i)=>[
    ...binomial.map((w,j)=>w*t**j*(1-t)**(degree-j)),
    ...binomial.map((_,j)=>Number(i===j))
  ]);
  for(let i=0;i<=degree;i++){
    const divisor=matrix[i][i];
    matrix[i]=matrix[i].map(v=>v/divisor);
    for(let j=0;j<=degree;j++)if(j!==i){
      const factor=matrix[j][i];
      matrix[j]=matrix[j].map((v,k)=>v-factor*matrix[i][k]);
    }
  }
  const inverse=matrix.map(row=>row.slice(degree+1));
  return values=>inverse.map(row=>values[0].map((_,k)=>row.reduce((sum,w,i)=>sum+w*values[i][k],0)));
}

function makeOffsets(left,right,radius,oc,hold){
  const p=hold(new oc.gp_Pnt()),du=hold(new oc.gp_Vec()),dv=hold(new oc.gp_Vec());
  function at(side,u,v){
    const {surface,U1,U2,V1,V2}=side;
    surface.D1(U1+(U2-U1)*u,V1+(V2-V1)*v,p,du,dv);
    const axis=scale(tuple(du),U2-U1);
    const n=unit(cross(axis,tuple(dv)));
    check(n&&Math.abs(n[2])>1e-5,'支撑面存在退化或竖直区间');
    return {point:tuple(p),axis,normal:n[2]>0?n:scale(n,-1)};
  }
  if(distance(at(left,1,0).point,at(right,0,0).point)>1e-5)right.surface.VReverse();
  const a=at(left,1,.5), b=at(right,0,.5);
  const sign=Math.sign(dot(a.normal,b.axis));
  const offset=(face,u,v)=>{
    const site=at(face,u,v);
    return {...site,center:add(site.point,scale(site.normal,sign*radius))};
  };
  const angle=Math.acos(Math.max(-1,Math.min(1,dot(a.normal,b.normal))));
  const reach=radius*Math.tan(angle/2);
  const initial=[1-reach/norm(a.axis),.5,reach/norm(b.axis)];
  function solve(t,previous){
    let uv=previous??[initial[0],t,initial[2]];
    const evaluate=([u,v,r])=>sub(offset(left,u,v).center,offset(right,r,t).center);
    for(let i=0;i<18;i++){
      const residual=evaluate(uv);
      if(norm(residual)<2e-11){
        const [u,v,r]=uv;
        check(u>.01&&u<1&&r>0&&r<.99,'滚动接触线越出支撑面宽度');
        const l=offset(left,u,v), h=offset(right,r,t);
        return {uv,center:l.center,left:l.point,right:h.point};
      }
      const partials=uv.map((_,j)=>{
        const plus=uv.slice(),minus=uv.slice();
        plus[j]+=1e-6;minus[j]-=1e-6;
        return scale(sub(evaluate(plus),evaluate(minus)),5e5);
      });
      const [x,y,z]=partials;
      const det=dot(x,cross(y,z));
      check(Math.abs(det)>1e-8,'偏置交线在当前站奇异');
      const changes=[cross(y,z),cross(z,x),cross(x,y)].map(row=>dot(row,residual)/det);
      uv=uv.map((v,j)=>v-changes[j]);
      check(uv.every(v=>v>-.1&&v<1.1),'滚动圆心偏离选定边');
    }
    throw Error('偏置交线求解未收敛');
  }
  // Stop at the first physical trim on either support. A constant offset
  // generally reaches the ends of the two surface charts at different times.
  function boundary(end){
    const outside=t=>end===0?solve(t).uv[1]<0:solve(t).uv[1]>1;
    if(!outside(end))return end;
    let lo=end,hi=.5;
    check(!outside(hi),'圆心轨迹超出支撑面');
    for(let k=0;k<36;k++){
      const mid=(lo+hi)/2;
      if(outside(mid))lo=mid;else hi=mid;
    }
    return hi;
  }
  const first=boundary(0),last=boundary(1);
  check(last-first>.9,'圆角端部超出可用范围');
  return t=>{
    const v=first+(last-first)*t;
    return {...solve(v),v};
  };
}

function envelope(solve,radius) {
  // Fit the section and both UV rails with one sequence of adaptive spans.
  // Each section joins the two exact offset contacts about their common centre.
  const degree=7, across=10;
  const alongFit=bezierInterpolation(degree),arcFit=bezierInterpolation(across);
  const cache=new Map();
  function sample(t){
    if(cache.has(t))return cache.get(t);
    check(cache.size<12000,'滚动轨迹过于复杂');
    const {center,left,right,uv,v}=solve(t);
    check(uv[1]>=-1e-7&&uv[1]<=1+1e-7,'接触线超出支撑面裁剪范围');
    const a=unit(sub(left,center)),b=unit(sub(right,center));
    const angle=Math.acos(Math.min(1,dot(a,b)));
    check(angle>1e-4&&angle<Math.PI-.01,'两侧接触角退化');
    const points=samples(across,s=>add(center,scale(
      add(scale(a,Math.sin((1-s)*angle)),scale(b,Math.sin(s*angle))),radius/Math.sin(angle))));
    const values=[...uv,v,...arcFit(points).flat()];
    cache.set(t,values);
    return values;
  }
  const knots=[0],poles=[];
  function split(start,end,depth){
    const value=s=>sample(start+(end-start)*s);
    const controls=alongFit(samples(degree,value));
    const errorAt=s=>{
      let net=controls;
      while(net.length>1)net=net.slice(1).map((p,i)=>lerp(net[i],p,s));
      return Math.max(...sub(net[0],value(s)).map(Math.abs));
    };
    if([.07,.33,.66,.93].some(t=>errorAt(t)>2e-9)){
      check(depth<16,'滚动接触带无法达到位置精度');
      const mid=(start+end)/2;
      split(start,mid,depth+1);split(mid,end,depth+1);return;
    }
    knots.push(end);
    poles.push(...controls.slice(poles.length?1:0));
  }
  split(0,1,0);
  const mult=knots.map((_,i)=>i===0||i===knots.length-1?degree+1:degree);
  const coordinates=poles.map(row=>samples(across,(_,i)=>row.slice(4+3*i,7+3*i)));
  return {
    patch:{poles:coordinates,uKnotUnique:knots,uMult:mult,uDegree:degree,vKnotUnique:[0,1],vMult:[across+1,across+1],vDegree:across},
    rails:[0,2].map(first=>({degree,knots,mult,points:poles.map(row=>row.slice(first,first+2))}))
  };
}

export function trimEdgeBuilder(surface,world,oc,hold){
  const array=(Type,values)=>{
    const data=hold(new Type(1,values.length));
    values.forEach((v,i)=>data.SetValue(i+1,v));
    return data;
  };
  function edge({points,knots,mult,degree}){
    const poles=points.map(uv=>hold(new oc.gp_Pnt2d(...world(uv))));
    const curve=hold(new oc.Geom2d_BSplineCurve(array(oc.NCollection_Array1_gp_Pnt2d,poles),
      array(oc.NCollection_Array1_double,knots),array(oc.NCollection_Array1_int,mult),degree,false));
    const builder=hold(new oc.BRepBuilderAPI_MakeEdge(curve,surface,0,1));
    check(builder.IsDone(),'支撑面裁边失败');
    const e=hold(builder.Edge());
    check(oc.BRepLib.BuildCurve3d(e,1e-8,oc.GeomAbs_Shape.GeomAbs_C1,14,1024),'裁界三维曲线失败');
    return hold(cad.cast(e));
  }
  return edge;
}

function retainedFace(side,rail,isLeft,oc,hold) {
  const {surface,U1,U2,V1,V2}=side;
  const world=([u,v])=>[U1+(U2-U1)*u,V1+(V2-V1)*v];
  const edge=trimEdgeBuilder(surface,world,oc,hold);
  const start=rail.points[0],end=rail.points.at(-1);
  check(start[1]>=-1e-7&&end[1]<=1+1e-7,'接触轨迹超出实际端部');
  const border=isLeft?0:1;
  // Limit each end trim to the immediate vicinity of the contact rail.
  const path=[end];
  const near=u=>u+(border-u)*.12;
  if(Math.abs(end[1]-1)>1e-7)path.push([near(end[0]),1]);
  path.push([border,1],[border,0]);
  if(Math.abs(start[1])>1e-7)path.push([near(start[0]),0]);
  path.push(start);
  const edges=[edge(rail)];
  for(let i=1;i<path.length;i++)edges.push(edge({points:[path[i-1],path[i]],knots:[0,1],mult:[2,2],degree:1}));
  const wire=hold(cad.assembleWire(edges));
  const face=hold(new oc.BRepBuilderAPI_MakeFace(surface,wire.wrapped,true));
  check(face.IsDone(),'无法保留原支撑面的裁界区域');
  return hold(cad.cast(face.Face()));
}

export function rollingFillet(shape,edge,supports,radius){
  const oc=cad.getOC(),{hold,close}=scope();
  let result;
  try{
    const faces=shape.faces.map(hold);
    const front=faces.filter(f=>hold(f.boundingBox).bounds[0][2]>1e-5);
    check(front.length===2&&front.every(f=>supports.some(s=>f.isSame(s))),'仅支持两张平背正面');
    check(faces.filter(f=>f.geomType==='PLANE'&&hold(f.boundingBox).bounds[1][2]<1e-6&&f.wires.map(hold).length===1).length===1,'需要一张无孔平背');
    for(const face of faces.filter(face=>!front.includes(face))){
      if(face.geomType==='PLANE'&&hold(face.boundingBox).bounds[1][2]<1e-6)continue;
      const ad=hold(new oc.BRepAdaptor_Surface(face.wrapped,true));
      const pt=hold(new oc.gp_Pnt()),du=hold(new oc.gp_Vec()),dv=hold(new oc.gp_Vec());
      for(const u of [.1,.5,.9])for(const v of [.1,.5,.9]){
        ad.D1(ad.FirstUParameter()+(ad.LastUParameter()-ad.FirstUParameter())*u,
              ad.FirstVParameter()+(ad.LastVParameter()-ad.FirstVParameter())*v,pt,du,dv);
        const n=unit(cross(tuple(du),tuple(dv)));
        check(n&&Math.abs(n[2])<1e-7,'滚动圆角不能重建非竖直侧壁');
      }
    }
    const [a,b]=supports.map((face,i)=>chart(face,edge,i,cad,oc,hold));
    const solve=makeOffsets(a,b,radius,oc,hold);
    const {patch,rails}=envelope(solve,radius);
    const supportFaces=[retainedFace(a,rails[0],true,oc,hold),retainedFace(b,rails[1],false,oc,hold)];
    const surface=hold(makeSurface(cad,patch));
    // Verify that the section plane is normal to the centre trajectory.
    for(const t of [.001,.02,.125,.25,.5,.75,.875,.98,.999]){
      const {left,right,center}=solve(t);
      const normal=unit(cross(sub(left,center),sub(right,center)));
      const tangent=unit(sub(solve(t+1e-5).center,solve(t-1e-5).center));
      check(normal&&tangent&&norm(cross(normal,tangent))<1e-3,'接触面法截面偏离圆心轨迹');
      for(const v of [0,.25,.5,.75,1]){
        const position=hold(surface.Value(t,v));
        check(Math.abs(distance(tuple(position),center)-radius)<1e-5,'滚动法截面半径超差');
      }
    }
    const maker=hold(new oc.BRepBuilderAPI_MakeFace(surface,1e-7));
    check(maker.IsDone(),'无法生成滚动圆角面');
    const cap=hold(cad.cast(maker.Face()));
    const measured=measureGeneratedSurfaceRadius(cap,radius,cad);
    result=closePlanarBack([...supportFaces,cap],0,cad,oc,hold);
    const edges=result.edges.map(hold);
    const middle=solve(.5);
    const edgeIds=[middle.left,middle.right].map(position=>{
      const v=hold(cad.makeVertex(position));
      const found=edges.flatMap((e,i)=>cad.measureDistanceBetween(e,v)<1e-6?[i]:[]);
      check(found.length===1,'无法复核实际滚动接界');
      return found[0];
    });
    const {edges:contacts}=inspectSeams(result,{edgeIds,samples:83},cad,oc,hold);
    check(contacts.every(e=>e.measurementComplete&&e.maxGapMm<=1e-5&&e.worst.angleDeg<.1),'滚动圆角接界超差');
    result.sectionCheck={...measured,contactEdgeIds:edgeIds,maxGapMm:Math.max(...contacts.map(e=>e.maxGapMm)),
      maxContactAngleDeg:Math.max(...contacts.map(e=>e.worst.angleDeg))};
    const solid=result;
    result=null;
    return solid;
  }finally{result?.delete();close();}
}
