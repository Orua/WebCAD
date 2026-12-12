import {inspectSeams} from '../freeform/exact-surface-diagnostics.js';
import * as cad from 'replicad';
import {topologyDetails} from './topology.js';
import {bezierInterpolation,trimEdgeBuilder} from './rolling-fillet.js';
import {add,distance,dot,norm,scale,scope,sub,tuple,unit} from '../freeform/exact-input.js';
import {closePlanarBack} from '../freeform/shared-edge-bridge.js';
import {makeSurface} from '../../workbench/bspline-solid.js';

const guard=(ok,message)=>{if(!ok)throw Object.assign(new Error(message),{code:'GEOMETRY_INVALID'});};
const xy=p=>p.slice(0,2);
const sample=(n,fn)=>Array.from({length:n+1},(_,i)=>fn(i/n));
function coordinates(a,b,p){
  const det=a[0]*b[1]-a[1]*b[0];
  guard(Math.abs(det)>1e-10,'立壁接界的局部坐标退化');
  return [(p[0]*b[1]-p[1]*b[0])/det,(a[0]*p[1]-a[1]*p[0])/det];
}

function rail(edge,corner,face,oc,hold){
  const a=hold(new oc.BRepAdaptor_Curve(edge.wrapped));
  guard(a.GetType()===oc.GeomAbs_CurveType.GeomAbs_BSplineCurve,'需要直壁上缘的样条曲线');
  const raw=hold(a.BSpline()),curve=hold(new oc.Geom_BSplineCurve(raw));
  guard(!curve.IsRational(),'当前立壁轨迹需要非有理曲线');
  curve.Segment(a.FirstParameter(),a.LastParameter(),1e-9);
  const reverse=distance(tuple(hold(curve.StartPoint())),corner)>1e-6;
  if(reverse)curve.Reverse();
  const trail=hold(new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped));
  const support=hold(new oc.BRepGProp_Face(face.wrapped,false));
  const pos=hold(new oc.gp_Pnt()),normal=hold(new oc.gp_Vec());
  function gradient(t){
    const uv=trail.Value(trail.FirstParameter()+(trail.LastParameter()-trail.FirstParameter())*(reverse?1-t:t));
    try{
      support.Normal(uv.X(),uv.Y(),pos,normal);
      guard(Math.abs(normal.Z())>1e-9,'顶面在立壁收尾处退化');
      return [-normal.X()/normal.Z(),-normal.Y()/normal.Z()];
    }finally{uv.delete();}
  }
  const p=hold(new oc.gp_Pnt()),v=hold(new oc.gp_Vec());
  const lo=curve.FirstParameter(),span=curve.LastParameter()-lo;
  function at(t){
    curve.D1(lo+span*t,p,v);
    return {p:tuple(p),d:scale(tuple(v),span)};
  }
  guard(distance(at(0).p,corner)<1e-6,'端部未连接到指定立壁');
  return {curve,at,lo,span,gradient};
}

function filletArc(a,b,radius){
  // The centre lies on both inward offsets in the base plane.
  const ta=unit(xy(a.at(0).d)),tb=unit(xy(b.at(0).d));
  const inward=(p,q)=>unit(sub(q,scale(p,dot(p,q))));
  const na=inward(ta,tb),nb=inward(tb,ta);
  function offset(rail,t,basis){
    const {p,d}=rail.at(t);
    const n=unit([-d[1],d[0]]);
    return add(xy(p),scale(n,dot(n,basis)>0?radius:-radius));
  }
  let u=0,v=0;
  for(let i=0;i<12;i++){
    const p=offset(a,u,na),q=offset(b,v,nb);
    if(distance(p,q)<1e-10)break;
    const da=scale(sub(offset(a,u+1e-6,na),p),1e6);
    const db=scale(sub(offset(b,v+1e-6,nb),q),1e6);
    const [du,dv]=coordinates(da,db,sub(q,p));
    u+=du;v-=dv;
    guard(u>0&&v>0&&u<.45&&v<.45,'圆角超出当前立壁端部可用段');
  }
  const center=offset(a,u,na);
  guard(distance(center,offset(b,v,nb))<1e-8,'立壁偏置线不相交');
  const axis=unit(sub(xy(a.at(u).p),center)),end=unit(sub(xy(b.at(v).p),center));
  const theta=Math.acos(Math.max(-1,Math.min(1,dot(axis,end))));
  function uv(t){
    if(t===0)return [1,0];
    if(t===1)return [0,1];
    const goal=add(center,scale(add(scale(axis,Math.sin((1-t)*theta)),scale(end,Math.sin(t*theta))),radius/Math.sin(theta)));
    let s=u*(1-t)**2,h=v*t*t;
    for(let i=0;i<10;i++){
      const left=a.at(s),right=b.at(h);
      const error=sub(goal,xy(sub(add(left.p,right.p),a.at(0).p)));
      if(norm(error)<1e-11)return [s/u,h/v];
      const step=coordinates(left.d,right.d,error);
      s+=step[0];h+=step[1];
    }
    throw Error('无法确定圆弧在补面上的位置');
  }
  return {u,v,uv,center};
}

function roundCap(a,b,radius,corner,oc,hold){
  const {u,v,uv,center}=filletArc(a,b,radius);
  const axis=(rail,end)=>{
    const c=rail.curve;
    c.Segment(rail.lo,rail.lo+end*rail.span,1e-9);
    c.IncreaseDegree(9);
    c.InsertKnot(rail.lo+.045*end*rail.span,7,1e-10,false);
    const knots=Array.from({length:c.NbKnots()},(_,i)=>(c.Knot(i+1)-rail.lo)/(end*rail.span));
    const mult=knots.map((_,i)=>c.Multiplicity(i+1));
    const poles=Array.from({length:c.NbPoles()},(_,i)=>tuple(hold(c.Pole(i+1))));
    const expanded=knots.flatMap((k,i)=>Array(mult[i]).fill(k));
    const slopes=poles.map((_,i)=>{
      const t=expanded.slice(i+1,i+c.Degree()+1).reduce((sum,k)=>sum+k,0)/c.Degree();
      return rail.gradient(t*end);
    });
    return {knots,mult,poles,slopes,degree:c.Degree()};
  };
  // Pull the circular XY boundary back to the triangular cap. The two
  // straight UV axes are the unmodified original upper edges.
  const degree=12,points=bezierInterpolation(degree)(sample(degree,uv));
  const x=axis(a,u),y=axis(b,v);
  const poles=x.poles.map(p=>y.poles.map(q=>sub(add(p,q),corner)));
  // Only the inward derivative rows move. Keep both original curves exactly.
  const dx=xy(sub(x.poles[1],corner)),dy=xy(sub(y.poles[1],corner));
  for(let i=1;i<x.poles.length;i++)poles[i][1][2]=poles[i][0][2]+dot(x.slopes[i],dy);
  for(let j=1;j<y.poles.length;j++){
    const height=poles[0][j][2]+dot(y.slopes[j],dx);
    poles[1][j][2]=j===1?(height+poles[1][j][2])/2:height;
  }
  const surface=hold(makeSurface(cad,{poles,uDegree:x.degree,vDegree:y.degree,uKnotUnique:x.knots,vKnotUnique:y.knots,uMult:x.mult,vMult:y.mult}));
  const edge=trimEdgeBuilder(surface,p=>p,oc,hold);
  const line=(p,q)=>edge({points:[p,q],knots:[0,1],mult:[2,2],degree:1});
  const arc=edge({points,knots:[0,1],mult:[degree+1,degree+1],degree});
  const wire=hold(cad.assembleWire([line([0,0],[1,0]),arc,line([0,1],[0,0])]));
  const maker=hold(new oc.BRepBuilderAPI_MakeFace(surface,wire.wrapped,true));
  guard(maker.IsDone(),'端部补面裁剪失败');
  const error=Math.max(...sample(41,t=>Math.abs(distance(xy(hold(arc.pointAt(t)).toTuple()),center)-radius)));
  guard(error<=1e-5,'侧壁截面半径超差');
  return {face:hold(cad.cast(maker.Face())),error,center,
    anchor:hold(arc.pointAt(.5)).toTuple()};
}

function inspectSegments(solid,segments,oc,hold){
  const faces=solid.faces.map(hold),edges=solid.edges.map(hold);
  const rows=topologyDetails(solid,{connectivityOnly:true});
  const baseHeight=faces.map(face=>hold(face.boundingBox).bounds[0][2]);
  for(const segment of segments){
    const v=hold(cad.makeVertex(segment.anchor));
    const matches=rows.filter(r=>cad.measureDistanceBetween(v,edges[r.edgeId])<1e-6);
    guard(matches.length===1,'无法定位补口与立壁的公共边');
    const pair=matches[0].adjacentFaceIds;
    const cap=pair.find(i=>baseHeight[i]>1e-5),wall=pair.find(i=>baseHeight[i]<=1e-5);
    guard(pair.length===2&&cap!==undefined&&wall!==undefined,'补口没有形成连续立壁');
    const contacts=rows.filter(r=>r!==matches[0]&&(r.adjacentFaceIds.includes(cap)||
      r.adjacentFaceIds.includes(wall)&&r.adjacentFaceIds.every(i=>faces[i].geomType!=='PLANE')));
    guard(contacts.length===4,'补口接触边数量异常');
    const actual=inspectSeams(solid,{edgeIds:contacts.map(r=>r.edgeId),samples:83},cad,oc,hold);
    guard(actual.edges.every(e=>e.measurementComplete&&e.maxGapMm<=1e-5&&e.worst.angleDeg<=.1),'补口接触边角度或位置超差');
    segment.maxContactAngleDeg=Math.max(...actual.edges.map(e=>e.worst.angleDeg));
    segment.maxGapMm=Math.max(...actual.edges.map(e=>e.maxGapMm));
  }
}

export function roundWallRoots(shape,requests){
  const {hold,close}=scope(),oc=cad.getOC();
  try{
    const faces=shape.faces.map(hold),edges=shape.edges.map(hold),rows=topologyDetails(shape);
    const front=new Set(),base=[];
    for(const [id,face] of faces.entries()){
      const [lo,hi]=hold(face.boundingBox).bounds;
      if(lo[2]>1e-5)front.add(id);
      else if(hi[2]<1e-6&&face.geomType==='PLANE')base.push(face);
      else{
        const ad=hold(new oc.BRepAdaptor_Surface(face.wrapped,true));
        const props=hold(new oc.BRepGProp_Face(face.wrapped,false));
        const pos=hold(new oc.gp_Pnt()),n=hold(new oc.gp_Vec());
        for(const u of [.15,.5,.85])for(const v of [.15,.5,.85]){
          props.Normal(ad.FirstUParameter()+(ad.LastUParameter()-ad.FirstUParameter())*u,
            ad.FirstVParameter()+(ad.LastVParameter()-ad.FirstVParameter())*v,pos,n);
          guard(Math.abs(n.Z())<1e-7&&Math.hypot(n.X(),n.Y())>1e-8,'补口需要原有竖直侧壁');
        }
      }
    }
    guard(base.length===1&&base[0].wires.map(hold).length===1,'需要无孔单平背');
    const caps=[],segments=[];
    for(const {edgeId,radius} of requests){
      const row=rows[edgeId];
      guard(row?.sharp&&row.adjacentFaceIds.length===2,'请选择有效的立壁锐边');
      const corner=row.startPoint[2]>row.endPoint[2]?row.startPoint:row.endPoint;
      guard(Math.abs(row.bounds[0][2])<1e-5&&distance(xy(row.startPoint),xy(row.endPoint))<1e-6&&corner[2]>radius,'所选边必须为平背竖直边');
      const rails=row.adjacentFaceIds.map(wall=>{
        const top=rows.filter(r=>r.adjacentFaceIds.includes(wall)&&r.adjacentFaceIds.some(f=>front.has(f))&&
          Math.min(distance(r.startPoint,corner),distance(r.endPoint,corner))<1e-6);
        guard(top.length===1,'无法唯一定位侧壁顶部曲线');
        return rail(edges[top[0].edgeId],corner,faces[top[0].adjacentFaceIds.find(id=>front.has(id))],oc,hold);
      });
      for(const [i,id] of row.adjacentFaceIds.entries()){
        const normal=hold(faces[id].normalAt(row.midpoint)).toTuple();
        guard(dot(normal,rails[1-i].at(0).d)>0,'补口只适用于向内凹的立壁交角');
      }
      const cap=roundCap(rails[0],rails[1],radius,corner,oc,hold);
      caps.push(cap.face);
      segments.push({edgeId,radius,corner,anchor:cap.anchor,center:cap.center,maxRadiusErrorMm:cap.error});
    }
    const solid=closePlanarBack([...Array.from(front,id=>faces[id]),...caps],0,cad,oc,hold);
    try{inspectSegments(solid,segments,oc,hold);}catch(error){solid.delete();throw error;}
    solid.wallSegments=segments;
    return solid;
  }finally{close();}
}
