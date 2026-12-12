import {cross,dot,norm,sub,unit,distance,tuple} from '../freeform/exact-input.js';

const check=(ok,why,code='E_SEW')=>{if(!ok)throw Object.assign(new Error(why),{code});};
const limit={gapMm:1e-5,angleDeg:.05,curvaturePerMm:.001};

// The existing projection test restricts both roofs to graphs over XY. Convert
// the surface derivatives to a height gradient and Hessian in that common chart.
// The coordinate correction in second() matters on non-affine spline supports.
function sampler(surface,oc,own){
  const pos=own(new oc.gp_Pnt()),vectors=Array.from({length:5},()=>own(new oc.gp_Vec()));
  return (u,v)=>{
    surface.D2(u,v,pos,...vectors);
    const [a,b,uu,vv,uv]=vectors.map(tuple);
    const n=cross(a,b),det=n[2];
    check(Math.abs(det)>1e-7*norm(a)*norm(b),'接界与投影方向相切，无法计算稳定的接面约束。','E_FOLD');
    const gx=-n[0]/det,gy=-n[1]/det,normal=unit([-gx,-gy,1]);
    const height=q=>q[2]-gx*q[0]-gy*q[1];
    const first=([x,y])=>x*gx+y*gy;
    const second=([x,y])=>{
      const du=(x*b[1]-y*b[0])/det,dv=(y*a[0]-x*a[1])/det;
      return du*du*height(uu)+2*du*dv*height(uv)+dv*dv*height(vv);
    };
    return {point:tuple(pos),normal,first,second};
  };
}

function boundaryReader(face,edge,reverse,oc,own){
  const surface=own(new oc.BRepAdaptor_Surface(face.wrapped,false));
  // A converted circle need not have a linear angle parameter. On a plane
  // both height derivatives are constant, so no angle inversion is needed.
  if(surface.GetType()===oc.GeomAbs_SurfaceType.GeomAbs_Plane){
    const frame=sampler(surface,oc,own)(0,0);
    return ()=>frame;
  }
  const curve=own(new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped));
  const first=curve.FirstParameter(),length=curve.LastParameter()-first;
  const at=sampler(surface,oc,own),p=own(new oc.gp_Pnt2d());
  return (t,point)=>{
    curve.D0(first+length*(reverse?1-t:t),p);
    const frame=at(p.X(),p.Y());
    check(distance(point,frame.point)<limit.gapMm,'三维边和面上裁剪线的参数不一致。','E_EDGE');
    return frame;
  };
}

function basis(knots,n,p,t){
  let span=p;
  while(span<n-1&&knots[span+1]<=t)span++;
  const values=new Float64Array(n);
  values[span]=1;
  for(let d=1;d<=p;d++){
    for(let i=span-d;i<=span;i++){
      const left=knots[i+d]-knots[i],right=knots[i+d+1]-knots[i+1];
      values[i]=(left>0?(t-knots[i])*values[i]/left:0)+
        (right>0&&i<span?(knots[i+d+1]-t)*values[i+1]/right:0);
    }
  }
  return values;
}

// Greville collocation on a clamped knot vector is totally positive. Solve all
// internal height rows together, retaining the original XY and rational weights.
function interpolate(matrix,rhs){
  const n=matrix.length;
  for(let k=0;k<n;k++){
    const pivot=matrix[k][k];
    check(pivot>1e-11,'边界结点过密，无法稳定插值。','E_CURVE');
    for(let i=k+1;i<n;i++){
      const scale=matrix[i][k]/pivot;
      if(!scale)continue;
      for(let j=k;j<n;j++)matrix[i][j]-=scale*matrix[k][j];
      for(let j=0;j<rhs[i].length;j++)rhs[i][j]-=scale*rhs[k][j];
    }
  }
  for(let i=n-1;i>=0;i--){
    for(let j=0;j<rhs[i].length;j++){
      for(let k=i+1;k<n;k++)rhs[i][j]-=matrix[i][k]*rhs[k][j];
      rhs[i][j]/=matrix[i][i];
    }
  }
  return rhs;
}

function controlHeights(patch,sides,degree,oc,own){
  const n=patch.NbVPoles(),p=patch.VDegree(),knots=[];
  check(n<=384,'接面控制网过密，请缩小待补范围。','E_CAPACITY');
  for(let i=1;i<=patch.NbVKnots();i++){
    for(let j=0;j<patch.VMultiplicity(i);j++)knots.push(patch.VKnot(i));
  }
  check(knots.length===n+p+1,'接面边界必须使用开结点列。','E_CURVE');
  const matrix=[],rhs=[],pos=own(new oc.gp_Pnt());
  for(let j=0;j<n;j++){
    const t=knots.slice(j+1,j+p+1).reduce((sum,x)=>sum+x,0)/p;
    const row=basis(knots,n,p,t);
    matrix.push(row);
    const ends=[0,1].map(side=>{
      patch.D0(side,t,pos);
      const point=tuple(pos),weight=row.reduce((sum,b,k)=>sum+b*patch.Weight(1+side*degree,k+1),0);
      check(weight>1e-10,'边界权重过小。','E_CURVE');
      return {point,weight,frame:sides[side](t,point)};
    });
    const heights=[];
    for(const [i,{point,weight:w,frame}] of ends.entries()){
      const other=ends[1-i],delta=sub(other.point,point),v=other.weight;
      // In homogeneous form the denominator is linear across the gap.
      // First and second derivatives include v/w for rational rail pairs.
      const dz=v*frame.first(delta),ddz=v*v/w*frame.second(delta);
      for(let k=1;k<=degree/2;k++){
        const wk=w+(v-w)*k/degree;
        heights[i?degree-1-k:k-1]=wk*point[2]+k*dz/degree+
          k*(k-1)*ddz/(2*degree*(degree-1));
      }
    }
    rhs.push(heights);
  }
  const solution=interpolate(matrix,rhs);
  for(let i=2;i<=degree;i++)for(let j=1;j<=n;j++){
    const point=patch.Pole(i,j);
    try{
      const z=solution[j-1][i-2]/patch.Weight(i,j);
      check(Number.isFinite(z),'接面插值失败。','E_CURVE');
      point.SetCoord(point.X(),point.Y(),z);patch.SetPole(i,j,point);
    }finally{point.delete();}
  }
}

// Use a common knot schedule. Extra stations are placed where the gap is
// narrow or either rail turns quickly; manual cuts remain exact anchors.
function plan(patch,manual,loop,oc,own){
  if(manual){
    const bounds=[0,...manual,1];
    check(bounds.slice(1).every((v,i)=>v-bounds[i]>=.01-1e-12),'分界参数须递增，相邻至少相差 0.01。','E_INTERVAL');
    return bounds;
  }
  const point=own(new oc.gp_Pnt()),count=64,steps=[0];
  let previous,priorDelta;
  for(let i=0;i<=count;i++){
    const ends=[0,1].map(u=>{patch.D0(u,i/count,point);return tuple(point);});
    if(previous){
      const delta=ends.map((p,k)=>sub(p,previous[k]));
      check(delta.every(v=>norm(v)>1e-9),'边界存在零长度段。','E_EDGE');
      const turn=priorDelta?Math.max(...delta.map((v,k)=>Math.acos(Math.min(1,Math.max(-1,dot(unit(v),unit(priorDelta[k]))))))):0;
      const span=Math.max(...delta.map(norm)),gap=distance(...ends);
      steps.push(steps.at(-1)+span/Math.max(.1,gap)+3*turn);
      priorDelta=delta;
    }
    previous=ends;
  }
  const parts=Math.max(loop?4:2,Math.min(8,Math.ceil(steps.at(-1)/4)));
  const bounds=[0];
  for(let j=1;j<parts;j++){
    const k=steps.findIndex(x=>x>=steps.at(-1)*j/parts);
    if(k<count&&k/count>bounds.at(-1))bounds.push(k/count);
  }
  return [...bounds,1];
}

export function smoothBridge(patch,sources,edges,p,loop,oc,own){
  const sides=sources.map((face,i)=>boundaryReader(face,edges[i],i===1&&p.reverseSecond,oc,own));
  const bounds=plan(patch,p.divisions,loop,oc,own);
  // A knot with insufficient formal continuity must be a measured joint.
  // Degree elevation alone cannot remove a kink already present in a rail.
  for(let i=2;i<patch.NbVKnots();i++){
    if(patch.VDegree()-patch.VMultiplicity(i)>=(p.continuity==='G2'?2:1))continue;
    const t=patch.VKnot(i);
    if(bounds.some(x=>Math.abs(t-x)<1e-10))continue;
    check(!p.divisions&&bounds.length<9&&bounds.every(x=>Math.abs(t-x)>=.01-1e-12),
      '边界存在低阶结点，请在参数 '+t+' 处设置分界并检查接缝。','E_INTERVAL');
    bounds.push(t);bounds.sort((a,b)=>a-b);
  }
  const stations=own(new oc.gp_Pnt());
  const sections=bounds.map(t=>({
    parameter:t,
    endsMm:[0,1].map(u=>{patch.D0(u,t,stations);return tuple(stations);})
  }));
  const degree=p.continuity==='G2'?5:3;
  patch.IncreaseDegree(degree,Math.max(7,patch.VDegree()));
  for(let j=1;j<bounds.length;j++){
    const start=bounds[j-1],stop=bounds[j],pieces=Math.max(2,Math.ceil((stop-start)*16));
    for(let i=1;i<=pieces;i++){
      if(i===pieces&&j===bounds.length-1)continue;
      const v=start+(stop-start)*i/pieces;
      patch.InsertVKnot(v,1,1e-11,false);
    }
  }
  controlHeights(patch,sides,degree,oc,own);
  return {bounds,sections};
}

function curvatureError(a,b){
  // Compare the two second fundamental forms in one physical orthonormal
  // tangent frame. The spectral radius also bounds mixed normal curvature.
  const ex=unit([1,0,a.first([1,0])]),ey=cross(a.normal,ex);
  const delta=v=>a.normal[2]*a.second(v)-b.normal[2]*b.second(v);
  const aa=delta(ex),bb=delta(ey);
  const ab=(delta(ex.map((x,i)=>x+ey[i]))-aa-bb)/2;
  return Math.abs((aa+bb)/2)+Math.hypot((aa-bb)/2,ab);
}

function edgeCheck(edge,supports,oc,own,order){
  const xyz=own(new oc.gp_Pnt()),uv=own(new oc.gp_Pnt2d());
  const curve=own(new oc.BRepAdaptor_Curve(edge.wrapped));
  const start=curve.FirstParameter(),end=curve.LastParameter();
  const sides=supports.map(face=>{
    const line=own(new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped));
    const sample=sampler(own(new oc.BRepAdaptor_Surface(face.wrapped,false)),oc,own);
    return t=>{line.D0(t,uv);return sample(uv.X(),uv.Y());};
  });
  const stats={samples:33,gapMm:0,angleDeg:0,curvaturePerMm:0};
  for(let i=0;i<stats.samples;i++){
    const t=start+(end-start)*i/(stats.samples-1);
    curve.D0(t,xyz);
    const [a,b]=sides.map(side=>side(t));
    const angle=Math.atan2(norm(cross(a.normal,b.normal)),dot(a.normal,b.normal))*180/Math.PI;
    const gap=Math.max(distance(a.point,b.point),distance(a.point,tuple(xyz)),distance(b.point,tuple(xyz)));
    stats.gapMm=Math.max(stats.gapMm,gap);
    stats.angleDeg=Math.max(stats.angleDeg,angle);
    stats.curvaturePerMm=Math.max(stats.curvaturePerMm,curvatureError(a,b));
  }
  check(stats.gapMm<=limit.gapMm && stats.angleDeg<=limit.angleDeg &&
    (order!=='G2'||stats.curvaturePerMm<=limit.curvaturePerMm),
    '补面接缝未达到 '+order+'，位置差 '+stats.gapMm+' mm，法向差 '+stats.angleDeg+'°，曲率差 '+stats.curvaturePerMm+' /mm。');
  return stats;
}

export function verifyBridge(shape,roof,sewing,oc,own,mode,closed){
  const faces=shape.faces.map(own),edges=shape.edges.map(own);
  const order=roof.map(face=>{
    const actual=sewing.IsModified(face)?own(sewing.Modified(face)):face;
    const id=faces.findIndex(f=>f.wrapped.IsSame(actual));
    check(id>=0,'封底后无法追溯补面。');
    return id;
  });
  check(new Set(order).size===roof.length,'封底后补面身份重复。');
  const members=order.map(i=>faces[i].edges.map(own));
  const joins=[];
  for(const [edgeId,edge] of edges.entries()){
    const indices=members.flatMap((list,i)=>list.some(item=>item.wrapped.IsSame(edge.wrapped))?[i]:[]);
    if(indices.length!==2)continue;
    const ids=indices.map(i=>order[i]);
    const type=indices[0]<2?'source':'division';
    const values=edgeCheck(edge,ids.map(i=>faces[i]),oc,own,mode);
    joins.push({type,edgeId,faceIds:ids,...values});
  }
  const count=roof.length-2;
  for(let i=0;i<count;i++){
    const id=order[i+2];
    for(const src of order.slice(0,2))check(joins.some(j=>j.faceIds.includes(id)&&j.faceIds.includes(src)),'有补片未接到两侧原面。');
    if(i||closed)check(joins.some(j=>j.faceIds.includes(id)&&j.faceIds.includes(order[2+(i+count-1)%count])),'漏接内部分界线。');
  }
  check(joins.length===3*count-(closed?0:1),'实际接缝数量与分界规划不符。');
  return {checkedOn:'sewn-brep-pcurves',limits:limit,joins,
    maxGapMm:Math.max(...joins.map(j=>j.gapMm)),maxNormalAngleDeg:Math.max(...joins.map(j=>j.angleDeg)),
    maxCurvatureDifferencePerMm:Math.max(...joins.map(j=>j.curvaturePerMm))};
}
