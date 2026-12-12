import {fairBridge} from './fair-bridge.js';
import { faceAt, interpolate } from './spatial-bridge.js';
import {add,sub,scale,dot,norm,cross,unit,distance,tuple} from '../freeform/exact-input.js';

const bounds = {gapMm:1e-5,angleDeg:.05,curvaturePerMm:.001};
const requireValid=(ok,code,message,details={})=>{if(!ok)throw Object.assign(Error(message),{code,details});};
const average=list=>scale(list.reduce(add),1/list.length);
const lerp=(a,b,t)=>a+t*(b-a);
const linear=(a,b,t)=>a.map((v,k)=>lerp(v,b[k],t));
function frame(face,edge,origin,oc,own){
  const line=own(new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped));
  const uv=own(new oc.gp_Pnt2d()),sample=faceAt(own(new oc.BRepAdaptor_Surface(face.wrapped,false)),oc,own);
  const raw=t=>{
    line.D0(lerp(line.FirstParameter(),line.LastParameter(),t),uv);
    return sample(uv.X(),uv.Y());
  };
  const reverse=distance(raw(1).point,origin)<distance(raw(0).point,origin);
  return t=>raw(reverse?1-t:t);
}
function compare(a,b){
  const sign=dot(a.normal,b.normal)<0?-1:1;
  const seed=Math.abs(a.normal[0])<.7?[1,0,0]:[0,1,0];
  const x=unit(cross(a.normal,seed)),y=cross(a.normal,x);
  const d=(u,v)=>a.form(u,v)-sign*b.form(u,v);
  const xx=d(x,x),yy=d(y,y);
  return {gapMm:distance(a.point,b.point),
    angleDeg:Math.atan2(norm(cross(a.normal,b.normal)),Math.abs(dot(a.normal,b.normal)))*180/Math.PI,
    curvaturePerMm:Math.abs((xx+yy)/2)+Math.hypot((xx-yy)/2,d(x,y))};
}
function within(stats,grade){
  return stats.gapMm<=bounds.gapMm&&stats.angleDeg<=bounds.angleDeg&&
    (grade!=='G2'||stats.curvaturePerMm<=bounds.curvaturePerMm);
}
function compareLine(a,b,grade){
  const peak={gapMm:0,angleDeg:0,curvaturePerMm:0};
  for(let i=0;i<=48;i++){
    const stats=compare(a(i/48),b(i/48));
    for(const key in peak)peak[key]=Math.max(peak[key],stats[key]);
  }
  return {...peak,samples:49,passes:within(peak,grade)};
}

export function supportsFor(sources,rows,p,oc,own) {
  const cache=new Map();
  const rails=rows.map(row=>{
    const {sourceIndex,edgeId,sourceEdge}=row;
    const ref=p.boundary.find(item=>item.sourceIndex===sourceIndex&&item.edgeId===edgeId);
    if(!cache.has(sourceIndex))cache.set(sourceIndex,sources[sourceIndex].faces.map(own));
    const faces=cache.get(sourceIndex);
    const ids=faces.flatMap((face,id)=>
      (ref.supportFaceId===undefined||ref.supportFaceId===id)&&face.edges.map(own).some(e=>e.isSame(sourceEdge))?[id]:[]);
    requireValid(ids.length===1,'E_SOURCE','请为每条边指定唯一相邻支承面。',{sourceIndex,edgeId,faceIds:ids});
    return {sourceIndex,edgeId,supportFaceId:ids[0],planar:faces[ids[0]].geomType==='PLANE',at:frame(faces[ids[0]],sourceEdge,row.point,oc,own)};
  });
  const corners=rails.map((rail,i)=>{
    const prior=rails[(i+rails.length-1)%rails.length];
    const stats=compare(prior.at(1),rail.at(0));
    return {corner:i,pointMm:rows[i].point,...stats,compatible:within(stats,p.continuity)};
  });
  const conflicts=corners.filter(c=>!c.compatible);
  requireValid(p.layout==='setback'||!conflicts.length,'E_ENDS','支承面在顶点 '+conflicts.map(c=>c.corner).join('、')+' 不满足 '+p.continuity+'，保留原角时无法接顺。',{conflicts});
  return {rails,corners};
}

function array(Type,values,own){
  const a=own(new Type(1,values.length));values.forEach((v,i)=>a.SetValue(i+1,v));return a;
}
function bernstein(degree,t){
  let binomial=1;
  return Array.from({length:degree+1},(_,i)=>{
    if(i)binomial=binomial*(degree-i+1)/i;
    return binomial*t**i*(1-t)**(degree-i);
  });
}
// Rank each outer patch in the final network's projection frame. Edits are
// restricted to the interior poles of the more variable patches. The
// working copies are committed only after the individual shape gates pass.
export function refinePanels(surfaces,p,axis,oc,own,monotone=false) {
  const mode=p.fairing,limit=p.maxDriftMm??0;
  const examine=(s,mode)=>fairBridge([s],{mode,maxDriftMm:limit,continuity:p.continuity,projectionAxis:axis},oc,own);
  const rows=surfaces.map((s,index)=>{
    const baseline=examine(s,'audit').before;
    return {index,before:baseline.curvatureVariationRmsPerMm2,peakBefore:baseline.maxAbsPrincipalCurvaturePerMm,
      after:baseline.curvatureVariationRmsPerMm2,peakAfter:baseline.maxAbsPrincipalCurvaturePerMm,
      applied:false,reason:'audit',sampledDriftMm:0,driftUpperBoundMm:0};
  });
  const sorted=rows.map(row=>row.before).sort((a,b)=>a-b);
  const threshold=sorted[Math.floor(sorted.length/2)];
  for(const row of rows){
    if(mode==='audit')continue;
    if(monotone){row.reason='protected-monotone-field';continue;}
    if(!limit){row.reason='zero-drift-budget';continue;}
    if(row.before<Math.max(1e-9,threshold)){row.reason='below-median';continue;}
    const result=examine(surfaces[row.index],'optimize');
    Object.assign(row,{applied:result.applied,reason:result.reason,after:result.after.curvatureVariationRmsPerMm2,
      peakAfter:result.after.maxAbsPrincipalCurvaturePerMm,sampledDriftMm:result.sampledDriftMm,
      driftUpperBoundMm:result.driftUpperBoundMm});
  }
  const metrics=key=>({
    curvatureVariationRmsPerMm2:Math.sqrt(rows.reduce((sum,v)=>sum+v[key]**2,0)/rows.length),
    maxAbsPrincipalCurvaturePerMm:Math.max(...rows.map(v=>key==='before'?v.peakBefore:v.peakAfter)),
  });
  const applied=rows.some(r=>r.applied);
  return {mode,applied,maxDriftMm:limit,reason:applied?'improved':mode==='audit'?'audit':
      monotone?'protected-monotone-field':'no-accepted-change',
    method:'panel-variation-median',aggregation:'equal-patch-rms',thresholdPerMm2:threshold,panels:rows,
    repaired:rows.filter(r=>r.applied).map(r=>r.index),sampledDriftMm:Math.max(...rows.map(r=>r.sampledDriftMm)),
    driftUpperBoundMm:Math.max(...rows.map(r=>r.driftUpperBoundMm)),before:metrics('before'),after:metrics('after')};
}

function bezier(net,oc,own){
  const u=net.length,v=net[0].length;
  const poles=own(new oc.NCollection_Array2_gp_Pnt(1,u,1,v));
  net.forEach((row,i)=>row.forEach((p,j)=>poles.SetValue(i+1,j+1,own(new oc.gp_Pnt(...p)))));
  const knots=array(oc.NCollection_Array1_double,[0,1],own);
  const mult=n=>array(oc.NCollection_Array1_int,[n,n],own);
  const geom=own(new oc.Geom_BSplineSurface(poles,knots,knots,mult(u),mult(v),u-1,v-1,false,false));
  return geom;
}
function panelFace(geom,cad,oc,own){
  const builder=own(new oc.BRepBuilderAPI_MakeFace(geom,1e-7));
  requireValid(builder.IsDone(),'E_FACE','不能建立过渡带。');
  return own(new cad.Face(builder.Face()));
}

// Radial seams have a shared physical frame D,M, not shared UV axes.
// H is height along D, J and K are the first and second derivatives along
// M. Interpolating endpoint jets once per seam fixes both adjacent nets.
const diff=a=>a.slice(1).map((x,i)=>(a.length-1)*(x-a[i]));
function elevate(a){
  return [a[0],...a.slice(1).map((p,i)=>linear(p,a[i],(i+1)/a.length)),a.at(-1)];
}
function choose(n,k){
  let value=1;
  for(let i=1;i<=k;i++)value*= (n-i+1)/i;
  return value;
}
function hermite(start,end){
  const n=2*start.length-1,cp=Array(n+1).fill(end);
  for(let k=0;k<start.length;k++){
    let factor=1,value=0;
    for(let i=0;i<=k;i++){
      if(i)factor*=n-i+1;
      value+=choose(k,i)*start[i]/factor;
    }
    cp[k]=value;
  }
  return cp;
}
function solvePair(rows,values){
  const [[a,b],[c,d]]=rows,det=a*d-b*c;
  requireValid(Math.abs(det)>1e-8,'E_FOLD','分界线与相邻边的局部坐标退化。');
  return [(values[0]*d-b*values[1])/det,(a*values[1]-c*values[0])/det];
}
function sharedSeams(nets,outer,inner,axis,f,grade){
  const count=nets.length,degree=nets[0].length-1;
  const planar=v=>sub(v,scale(axis,dot(v,axis)));
  const height=v=>dot(v,axis);
  for(const net of nets)for(let i=0;i<=degree;i++){
    while(net[i].length<10)net[i]=elevate(net[i]);
  }
  for(let k=0;k<count;k++){
    const prev=(k+count-1)%count,next=(k+1)%count;
    const d=planar(sub(inner[k],outer[k])),m=cross(axis,d),s=dot(d,d);
    const sides=[[prev,prev,true],[k,next,false]].map(([index,other,reverse])=>{
      const net=reverse?[...nets[index]].reverse():nets[index];
      const e=planar(sub(outer[other],outer[k]));
      const a=dot(e,d)/s,b=dot(e,m)/s;
      requireValid(Math.abs(b)>1e-7,'E_FOLD','分界与边界相切，无法建立光顺约束。');
      const columns=net.map(row=>row.map(height));
      const derive=n=>columns.map(col=>{for(let i=0;i<n;i++)col=diff(col);return col[0];});
      const A=derive(0),B=derive(1),C=derive(2);
      return {net,a,b,A:diff(A)[0],B:B[0],Bu:diff(B)[0],Buu:diff(diff(B))[0],
        C:C[0],Cu:diff(C)[0],Cuu:diff(diff(C))[0]};
    });
    const matrix=sides.map(({a,b})=>[a,b]);
    const [h1,j0]=solvePair(matrix,sides.map(z=>z.A));
    const [h2,j1]=solvePair(matrix,sides.map(z=>z.Bu+f*z.A));
    const [h3,j2]=solvePair(matrix,sides.map(z=>z.Cu+2*f*(z.Bu+f*z.A)));
    const mean=fn=>(fn(sides[0])+fn(sides[1]))*.5;
    const k0=mean(({a,b})=>-(a*a*h2+2*a*b*j1)/(b*b));
    const k1=mean(({a,b,Buu})=>(Buu-a*a*h3-2*a*b*j2)/(b*b));
    // Minimum-norm solution of the two corner conditions for D²(E²H).
    const rows=sides.map(({a,b})=>[a*a,2*a*b,b*b]);
    const pair=solvePair(rows.map(x=>rows.map(y=>dot(x,y))),sides.map(z=>z.Cuu+4*f*z.Buu));
    const [h4,j3,k2]=add(scale(rows[0],pair[0]),scale(rows[1],pair[1]));
    const g2=grade==='G2';
    const H=hermite([height(outer[k]),h1,h2,g2?h3:0,g2?h4:0],height(inner[k]));
    const J=hermite([j0,j1,g2?j2:0,g2?j3:0],0),K=hermite([k0,k1,k2],0);
    const grid=Array.from({length:10},(_,i)=>i/9);
    const sample=(p,t)=>dot(bernstein(p.length-1,t),p);
    for(const {a,b,net} of sides){
      const values=grid.map(t=>{
        const r=1-f*t;
        const first=r*(a*sample(diff(H),t)+b*sample(J,t));
        const second=r*r*(a*a*sample(diff(diff(H)),t)+2*a*b*sample(diff(J),t)+b*b*sample(K,t));
        return [first,second];
      });
      interpolate(grid.map(t=>bernstein(9,t)),values);
      for(let j=0;j<10;j++){
        const [u,uu]=values[j];
        const h=[H[j],H[j]+u/degree,H[j]+2*u/degree+uu/(degree*(degree-1))];
        for(let i=0;i<(g2?3:2);i++){
          const point=net[i][j];
          net[i][j]=add(point,scale(axis,h[i]-height(point)));
        }
      }
    }
  }
}

// Each band is a graph over one trapezoid. The outer height derivatives
// follow the support's second fundamental form in physical units. The inner
// two derivatives join the planar core. No source face is extended.
export function collar(rows,proj,refs,p,cad,oc,own) {
  const axis=proj.normalMm,vertices=rows.map(row=>row.point);
  const center=p.centerMm??average(vertices);
  const uv=vertices.map(proj.project),c=proj.project(center);
  const side=(a,b,p)=>(b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]);
  requireValid(uv.every((a,i)=>side(a,uv[(i+1)%uv.length],c)>proj.eps),'E_FOLD','过渡带中心必须能看见整圈边界。');
  const inner=vertices.map(v=>{
    const q=linear(v,center,p.bandFraction);
    return add(q,scale(axis,dot(sub(center,q),axis)));
  });
  const count=vertices.length;
  const nets=vertices.map((vertex,i)=>{
    const next=(i+1)%count,degree=10;
    const grid=Array.from({length:degree+1},(_,j)=>.5-.5*Math.cos(j*Math.PI/degree));
    const samples=grid.map(t=>{
      const s=refs.rails[i].at(t);
      const origin=linear(vertex,vertices[next],t),end=linear(inner[i],inner[next],t);
      requireValid(distance(s.point,origin)<1e-6,'E_EDGE','过渡带需要规则直线边界。',{edge:i});
      const w=dot(s.normal,axis);
      requireValid(Math.abs(w)>1e-5,'E_FOLD','支承面在局部投影中接近竖直。',{edge:i});
      const delta=sub(end,origin),tangent=sub(delta,scale(axis,dot(s.normal,delta)/w));
      const acc=p.continuity==='G2'?scale(axis,s.form(tangent,tangent)/w):[0,0,0];
      const planar=sub(delta,scale(axis,dot(delta,axis)));
      return [origin,add(origin,scale(tangent,.2)),add(add(origin,scale(tangent,.4)),scale(acc,.05)),
        sub(end,scale(planar,.4)),sub(end,scale(planar,.2)),end].flat();
    });
    interpolate(grid.map(t=>bernstein(degree,t)),samples);
    const net=samples.map(row=>Array.from({length:6},(_,j)=>row.slice(j*3,j*3+3)));
    return net;
  });
  if(p.layout==='network')sharedSeams(nets,vertices,inner,axis,p.bandFraction,p.continuity);
  const surfaces=nets.map(net=>bezier(net,oc,own));
  const fairing=p.fairing?refinePanels(surfaces,p,axis,oc,own):undefined;
  const panels=surfaces.map(s=>panelFace(s,cad,oc,own));
  const ring=own(cad.assembleWire(inner.map((point,i)=>own(cad.makeLine(point,inner[(i+1)%count])))));
  const core=own(cad.makeFace(ring));
  return {panels:[...panels,core],inner,center,fairing};
}

// An explicit setback replaces each conflicting vertex by a cubic tangent
// to both retained straight portions. Repeated middle poles give zero
// normal curvature at both ends without collapsing the endpoint derivative.
export function setbackPanels(rows,refs,p,cad,oc,own){
  const n=rows.length,points=rows.map(row=>row.point),center=p.centerMm;
  const normals=refs.rails.map(r=>r.at(.5).normal);
  requireValid(center&&Number.isFinite(p.setbackMm)&&p.setbackMm>0,'E_PARAMS','退让量与控制中心均需明确指定。');
  const axis=unit(cross(normals[0],normals[1]));
  requireValid(axis&&refs.rails.every((r,i)=>r.planar&&Math.abs(dot(normals[i],axis))<1e-7),
    'E_SOURCE','退让要求一圈具有共同延伸方向的平面支承。');
  const heights=points.map(q=>dot(sub(center,q),axis)),sense=Math.sign(heights[0]);
  requireValid(heights.every(h=>sense*h>1e-4),'E_FOLD','控制中心须位于全部端点高度的同一侧。');
  const cross2=(a,b,c)=>dot(cross(sub(b,a),sub(c,a)),axis);
  const sign=Math.sign(cross2(points[0],points[1],center));
  const trimmed=points.map((a,i)=>{
    const b=points[(i+1)%n],length=distance(a,b),delta=p.setbackMm/length;
    requireValid(delta<.5-1e-5&&p.setbackMm>1e-4,'E_INTERVAL','退让后没有足够的直边。',{edge:i,length});
    requireValid(sign*cross2(a,b,center)>1e-6&&points.every((q,k)=>k===i||k===(i+1)%n||sign*cross2(a,b,q)>1e-7),
      'E_FOLD','退让要求凸轮廓且中心投影在开口内部。');
    for(let j=0;j<=8;j++)requireValid(distance(refs.rails[i].at(j/8).point,linear(a,b,j/8))<1e-6,
      'E_EDGE','仅可沿直线边界定距退让。');
    return {a:linear(a,b,delta),b:linear(b,a,delta),delta};
  });
  const paths=[],lines=[],corners=[];
  for(const [i,row] of rows.entries()){
    const {a,b,delta}=trimmed[i],j=(i+1)%n,next=trimmed[j].a,vertex=points[j];
    requireValid(sign*cross2(b,next,center)>1e-6,'E_FOLD','退让过大或控制中心太靠近角点。');
    const rails=[a,b],corner=[b,vertex,vertex,next];
    const curve=own(new oc.Geom_BSplineCurve(
      array(oc.NCollection_Array1_gp_Pnt,corner.map(q=>own(new oc.gp_Pnt(...q))),own),
      array(oc.NCollection_Array1_double,[0,1],own),array(oc.NCollection_Array1_int,[4,4],own),3,false));
    const builder=own(new oc.BRepBuilderAPI_MakeEdge(curve));
    requireValid(builder.IsDone(),'E_CURVE','无法生成退让过渡边。');
    const link=own(new cad.Edge(builder.Edge())),trim=own(cad.makeLine(a,b));
    paths.push(rails,corner);
    lines.push({...row,point:a,sourceEdge:trim,endpoints:[a,b],delta,index:i},
      {point:b,sourceEdge:link,endpoints:[b,next],corner:j});
    corners.push({index:j,originalMm:vertex,fromMm:b,toMm:next,
      originalToCurveMidpointMm:distance(vertex,tuple(own(curve.Value(.5)))),
      cornerEnvelopeMm:Math.max(distance(vertex,b),distance(vertex,next))});
  }
  const innerPoint=q=>{
    const elevated=add(q,scale(axis,dot(sub(center,q),axis)));
    return linear(elevated,center,p.bandFraction);
  };
  const rim=[];
  const panels=paths.map(path=>{
    const net=path.map(q=>{
      const elevated=add(q,scale(axis,dot(sub(center,q),axis)));
      return [q,elevated,elevated,innerPoint(q)];
    });
    const face=panelFace(bezier(net,oc,own),cad,oc,own);
    const high=face.edges.map(own).filter(edge=>[own(edge.startPoint),own(edge.endPoint)].every(
      v=>Math.abs(dot(sub(v.toTuple(),center),axis))<1e-6));
    requireValid(high.length===1,'E_FACE','无法追溯退让带与平面中心的接缝。');
    rim.push(high[0]);return face;
  });
  const wire=own(cad.assembleWire(rim.map(edge=>own(edge.clone()))));
  const cap=own(cad.makeFace(wire));
  // Do not share a wire occurrence with the collar before counting sewn seams.
  const copy=own(new oc.BRepBuilderAPI_Transform(cap.wrapped,own(new oc.gp_Trsf()),true,false));
  panels.push(own(cad.cast(own(copy.Shape()))));
  return {panels,lines,center,axis,method:'explicit-corner-setback',setback:{
    requestedMm:p.setbackMm,corners,retained:trimmed.map(({a,b,delta},i)=>({
      sourceIndex:rows[i].sourceIndex,edgeId:rows[i].edgeId,fromMm:a,toMm:b,
      retainedLengthMm:distance(a,b),endFraction:delta
    }))}};
}

export function inspectNetwork(shell,info,rows,refs,p,oc,own){
  const faces=shell.faces.map(own),edges=shell.edges.map(own);
  const outer=info.boundary.map((b,i)=>{
    if(rows[i].corner!==undefined)return null;
    const edge=edges[b.resultEdgeId],face=faces[b.resultFaceId],rail=refs.rails[rows[i].index??i];
    const delta=rows[i].delta??0,range=rows[i].range??[delta,1-delta];
    const stats=compareLine(t=>rail.at(lerp(...range,t)),frame(face,edge,rows[i].point,oc,own),p.continuity);
    requireValid(stats.passes,'E_SEW','第 '+i+' 条外缝实测未达到 '+p.continuity+'。',{...stats,index:i});
    return {...stats,edgeId:b.resultEdgeId,supportFaceId:rail.supportFaceId};
  }).filter(Boolean);
  const interior=info.seams.map(seam=>{
    const edge=edges[seam.edgeId],start=own(edge.startPoint).toTuple();
    const pair=seam.adjacentFaceIds.map(id=>frame(faces[id],edge,start,oc,own));
    return {edgeId:seam.edgeId,...compareLine(...pair,p.continuity)};
  });
  if(p.layout!=='collar')requireValid(interior.every(s=>s.passes),'E_SEW','内部接缝未通过 '+p.continuity+'。',{interior});
  return {limits:bounds,corners:refs.corners,outer,interior,
    maxInteriorAngleDeg:Math.max(...interior.map(s=>s.angleDeg)),
    maxInteriorCurvaturePerMm:Math.max(...interior.map(s=>s.curvaturePerMm)),
    maxBoundaryAngleDeg:Math.max(...outer.map(s=>s.angleDeg)),
    maxBoundaryCurvaturePerMm:Math.max(...outer.map(s=>s.curvaturePerMm)),
    interiorPassed:interior.every(s=>s.passes)};
}
