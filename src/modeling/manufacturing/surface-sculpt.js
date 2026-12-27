import {fairingAudit,fairingVolume,protectedBoundaryAudit,readFairingOptions} from '../freeform/quality/fairing-audit.js';

import {fairingCorrections} from '../freeform/quality/fairing-corrections.js';
import {refineSculptPick} from './surface-sculpt-pick.js';

const AREA_TOLERANCE=1e-9;
const EDGE_PADDING=0.00035;
const PICK_TOLERANCE_MM=0.08;
const MAX_POLES=100000;

const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
const add=(a,b)=>a.map((x,i)=>x+b[i]);
const sub=(a,b)=>a.map((x,i)=>x-b[i]);
const scale=(a,k)=>a.map(x=>x*k);
const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0);
const norm=a=>Math.hypot(...a);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const lerp=(a,b,t)=>a.map((x,i)=>x+t*(b[i]-x));
const unit=a=>scale(a,1/norm(a));
const xyz=p=>[p.X(),p.Y(),p.Z()];
const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x));
const ease=x=>{const t=clamp(x,0,1);return t*t*t*(10+t*(-15+6*t));};

function distanceToSegment(point,a,b){
  const edge=sub(b,a), d=dot(edge,edge);
  return norm(sub(point,lerp(a,b,d>0?clamp(dot(sub(point,a),edge)/d,0,1):0)));
}

function inside(point,segments){
  const [x,y]=point;
  let hit=false;
  for(const {a,b} of segments)if((a[1]>y)!==(b[1]>y)&&x<a[0]+(b[0]-a[0])*(y-a[1])/(b[1]-a[1]))hit=!hit;
  return hit;
}

function orient(a,b,c){return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);}
function crosses(a,b,c,d){
  const side=(a,b,p)=>Math.abs(orient(a,b,p))<1e-10&&p.every((value,i)=>value>=Math.min(a[i],b[i])-1e-10&&value<=Math.max(a[i],b[i])+1e-10);
  return (orient(a,b,c)*orient(a,b,d)<0&&orient(c,d,a)*orient(c,d,b)<0)||side(a,b,c)||side(a,b,d)||side(c,d,a)||side(c,d,b);
}

function trimCoordinates(bounds){
  const u0=bounds.UMin,u1=bounds.UMax,v0=bounds.VMin,v1=bounds.VMax;
  if(![u0,u1,v0,v1].every(Number.isFinite)||u1<=u0||v1<=v0)fail('SCULPT_UNSUPPORTED_FACE','选面没有有效的裁剪参数域');
  return {local:([u,v])=>[(u-u0)/(u1-u0),(v-v0)/(v1-v0)],real:([u,v])=>[u0+u*(u1-u0),v0+v*(v1-v0)],u0,u1,v0,v1};
}

function evaluator(surface,transform,oc){
  return {
    point(uv){const p=surface.Value(...uv);try{p.Transform(transform);return xyz(p);}finally{p.delete();}},
    frame(uv){
      const p=new oc.gp_Pnt(),du=new oc.gp_Vec(),dv=new oc.gp_Vec();
      try{surface.D1(...uv,p,du,dv);du.Transform(transform);dv.Transform(transform);return {u:xyz(du),normal:cross(xyz(du),xyz(dv))};}
      finally{p.delete();du.delete();dv.delete();}
    }
  };
}

function traceSegment(read,t0,t1,a,b,depth,result){
  const mid=(t0+t1)/2,m=read(mid);
  if(depth<10&&(norm(sub(a.p,b.p))>0.40||distanceToSegment(m.a,a.a,b.a)>0.000045)){
    traceSegment(read,t0,mid,a,m,depth+1,result);traceSegment(read,mid,t1,m,b,depth+1,result);return;
  }
  result.push({a:a.a,b:b.a,pa:a.p,pb:b.p,probe:m.a});
}

function trimSegments(face,evaluate,chart,oc){
  const edges=face.edges,segments=[];
  try{
    for(const edge of edges){
      if(oc.BRep_Tool.Degenerated(edge.wrapped))continue;
      const adaptor=new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped);
      try{
        const read=t=>{const point=adaptor.Value(t);try{const uv=[point.X(),point.Y()];return {a:chart.local(uv),p:evaluate.point(uv)};}finally{point.delete();}};
        const start=adaptor.FirstParameter(),end=adaptor.LastParameter();
        if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)fail('SCULPT_UNSUPPORTED_FACE','选面的共边参数无效');
        for(let i=0;i<12;i++){
          const a=start+(end-start)*i/12,b=start+(end-start)*(i+1)/12;
          traceSegment(read,a,b,read(a),read(b),0,segments);
        }
        if(segments.length>8192)fail('SCULPT_CAPACITY','选面的边界过于复杂');
      }finally{adaptor.delete();}
    }
    if(!segments.length)fail('SCULPT_UNSUPPORTED_FACE','选面没有可保护的裁剪边界');
    return {segments,edges:edges.length};
  }finally{edges.forEach(edge=>edge.delete());}
}

function isFaceCenter(point,face){
  if(!face)return false;
  const center=face.center;
  try{return norm(sub(point,center.toTuple()))<=1e-6;}
  finally{center.delete();}
}

function project(points,surface,chart,inverse,trim,oc,centerFace){
  return points.map(point=>{
    const p=new oc.gp_Pnt(...point);
    p.Transform(inverse);
    const probe=new oc.GeomAPI_ProjectPointOnSurf(p,surface,chart.u0,chart.u1,chart.v0,chart.v1,1e-8);
    try{
      if(!probe.NbPoints()||(probe.LowerDistance()>PICK_TOLERANCE_MM&&!isFaceCenter(point,centerFace)))
        fail('SCULPT_OUTSIDE_FACE','定位点不在当前选面上，请重新点选');
      const {U,V}=probe.LowerDistanceParameters(),uv=chart.local([U,V]);
      if(!inside(uv,trim))fail('SCULPT_OUTSIDE_FACE','定位点必须在面轮廓内和孔圈外');
      return uv;
    }finally{probe.delete();p.delete();}
  });
}

function detachSharedSupport(surface,location,face,faces,oc,hold){
  const otherLocation=hold(new oc.TopLoc_Location());
  const shared=faces.some(other=>{
    if(other===face)return false;
    const support=oc.BRep_Tool.Surface(other.wrapped,otherLocation);
    try{return surface.isAliasOf(support);}
    finally{support?.delete();}
  });
  if(!shared)return surface;

  // Split faces share the support handle as well as the seam edges. Retain
  // their existing wires and parameter curves when copying the picked support.
  const trims=face.edges.map(hold).map(edge=>{
    if(oc.BRep_Tool.IsClosed(edge.wrapped,face.wrapped))
      fail('SCULPT_UNSUPPORTED_FACE','共享曲面支撑的选面含周期接缝，无法独立变形');
    const adaptor=hold(new oc.BRepAdaptor_Curve2d(edge.wrapped,face.wrapped));
    return {edge,curve:hold(adaptor.Curve()),from:adaptor.FirstParameter(),to:adaptor.LastParameter(),
      tolerance:oc.BRep_Tool.Tolerance(edge.wrapped)};
  });
  const copied=hold(new oc.Geom_BSplineSurface(surface)),builder=hold(new oc.BRep_Builder());
  builder.UpdateFace(face.wrapped,copied,location,oc.BRep_Tool.Tolerance(face.wrapped));
  for(const {edge,curve,from,to,tolerance} of trims){
    builder.UpdateEdge(edge.wrapped,curve,face.wrapped,tolerance);
    builder.Range(edge.wrapped,face.wrapped,from,to);
  }
  return copied;
}

function polygonScope(points,trim,evaluate,chart){
  const segments=points.map((a,i)=>({a,b:points[(i+1)%points.length]}));
  if(points.some((p,i)=>points.some((q,j)=>i<j&&norm(sub(p,q))<1e-6)))fail('SCULPT_INVALID_REGION','圈区点不能重合');
  let area=0,weighted=[0,0];
  for(let i=0;i<segments.length;i++){
    const {a,b}=segments[i], twice=a[0]*b[1]-a[1]*b[0];
    area+=twice;weighted=add(weighted,scale(add(a,b),twice));
    if(trim.some(line=>crosses(a,b,line.a,line.b)))fail('SCULPT_INVALID_REGION','圈区跨越瓣缘或内孔的边界');
    for(let j=i+2;j<segments.length;j++){
      if(i===0&&j===segments.length-1)continue;
      if(crosses(a,b,segments[j].a,segments[j].b))fail('SCULPT_INVALID_REGION','圈区边界不能自交');
    }
  }
  if(Math.abs(area)<AREA_TOLERANCE)fail('SCULPT_INVALID_REGION','圈区没有有效面积');
  let center=scale(weighted,1/(3*area));
  if(!inside(center,segments)){
    const y=points.map(p=>p[1]).sort((a,b)=>a-b);
    let width=0;
    for(let i=1;i<y.length;i++){
      if(y[i]-y[i-1]<1e-10)continue;
      const h=(y[i]+y[i-1])/2;
      const intersections=segments.filter(({a,b})=>(a[1]>h)!==(b[1]>h)).map(({a,b})=>a[0]+(b[0]-a[0])*(h-a[1])/(b[1]-a[1])).sort((a,b)=>a-b);
      for(let j=0;j+1<intersections.length;j+=2)if(intersections[j+1]-intersections[j]>width){
        width=intersections[j+1]-intersections[j];center=[(intersections[j]+intersections[j+1])/2,h];
      }
    }
  }
  const boundary=[];
  for(const {a,b} of segments){
    const read=t=>{const p=lerp(a,b,t);return {a:p,p:evaluate.point(chart.real(p))};};
    traceSegment(read,0,1,read(0),read(1),0,boundary);
  }
  return {center,distance:(uv,p)=>inside(uv,segments)?0:Math.min(...boundary.map(({pa,pb})=>distanceToSegment(p,pa,pb)))};
}

function directionFor(params,frame,orientation){
  const normal=scale(unit(frame.normal),orientation);
  if(params.kind==='normal')return normal;
  if(params.kind==='vector'){
    if(norm(params.vector)<1e-9)fail('PARAM_RANGE_INVALID','三维方向向量不能为零');
    return unit(params.vector);
  }
  const u=unit(frame.u),v=cross(normal,u),tilt=params.tiltDeg*Math.PI/180,azimuth=params.azimuthDeg*Math.PI/180;
  return add(scale(normal,Math.cos(tilt)),scale(add(scale(u,Math.cos(azimuth)),scale(v,Math.sin(azimuth))),Math.sin(tilt)));
}

function axis(surface,label){
  const knots=[],repeated=[];
  for(let i=1;i<=surface[`Nb${label}Knots`]();i++){
    const x=surface[`${label}Knot`](i);knots.push(x);
    for(let count=surface[`${label}Multiplicity`](i);count>0;count--)repeated.push(x);
  }
  const degree=surface[`${label}Degree`](),count=surface[`Nb${label}Poles`]();
  const poles=Array.from({length:count},(_,i)=>({id:i+1,min:repeated[i],max:repeated[i+degree+1],
    center:repeated.slice(i+1,i+degree+1).reduce((sum,x)=>sum+x,0)/degree}));
  return {knots,poles};
}

function refinement(surface,label,source,chart,spacing,scope,influence){
  const f=(x,y)=>chart.real(label==='U'?[x,y]:[y,x]);
  const lengths=[.15,.5,.85].map(y=>{
    const p=Array.from({length:17},(_,i)=>source.point(f(i/16,y)));
    return p.slice(1).reduce((sum,x,i)=>sum+norm(sub(x,p[i])),0);
  });
  const segments=Math.max(10,Math.ceil(Math.max(...lengths)/spacing));
  if(segments>2400)fail('SCULPT_CAPACITY','影响范围相对于选中面太小');
  const start=f(0,.5)[label==='U'?0:1],finish=f(1,.5)[label==='U'?0:1],width=(finish-start)/segments;
  const knots=axis(surface,label).knots;
  const local=segments>240;
  const crossValues=[scope.center[label==='U'?1:0],.06,.18,.3,.42,.54,.66,.78,.9,.98];
  const withinBrush=x=>!local||crossValues.some(y=>{
    const uv=label==='U'?[x,y]:[y,x];
    return scope.distance(uv,source.point(chart.real(uv)))<influence+spacing*2;
  });
  const additions=Array.from({length:segments-1},(_,i)=>start+(i+1)*width).filter(x=>
    x>knots[0]+1e-10&&x<knots.at(-1)-1e-10&&withinBrush((x-start)/(finish-start))&&
    knots.every(k=>Math.abs(k-x)>width*0.42));
  if(additions.length>240)fail('SCULPT_CAPACITY','局部修形需要的新增控制网超过容量。');
  return additions;
}

function lockedBox(lo,hi,trim){
  if(lo.some(x=>x<EDGE_PADDING)||hi.some(x=>x>1-EDGE_PADDING))return false;
  return !trim.some(({a,b})=>lo.every((x,i)=>Math.max(a[i],b[i])>=x-EDGE_PADDING&&Math.min(a[i],b[i])<=hi[i]+EDGE_PADDING));
}

function selectPoles(surface,scope,source,chart,trim,influence,lockedPoints=[],rings=0){
  const picks=[],guardWidth=Math.max(.20,Math.min(influence*.32,.9));
  const us=axis(surface,'U').poles,vs=axis(surface,'V').poles;
  // Every pole in a V row shares the same ray height and support interval.
  // Keep the exact crossing and padding predicates, but narrow their scans.
  // Cache only one row at a time to bound memory on heavily trimmed faces.
  for (const v of vs) {
    const y = chart.local([chart.u0, v.center])[1];
    const minY = chart.local([chart.u0, v.min])[1] - EDGE_PADDING;
    const maxY = chart.local([chart.u0, v.max])[1] + EDGE_PADDING;
    const crossing = trim.filter(({a,b}) => (a[1] > y) !== (b[1] > y));
    const nearby = trim.filter(({a,b}) => Math.max(a[1],b[1]) >= minY && Math.min(a[1],b[1]) <= maxY);
    for (const u of us) {
      const low=chart.local([u.min,v.min]),high=chart.local([u.max,v.max]),uv=[u.center,v.center],normalized=chart.local(uv);
      if(!inside(normalized,crossing)||!lockedBox(low,high,nearby))continue;
      if(lockedPoints.length){
        // Protect every basis function supporting the lock, plus whole rings
        // around it. Work in knot indices, including nonuniform knot spacing.
        const near=rings?chart.local([us[Math.max(0,u.id-1-rings)].min,vs[Math.max(0,v.id-1-rings)].min]):low;
        const far=rings?chart.local([us[Math.min(us.length-1,u.id-1+rings)].max,vs[Math.min(vs.length-1,v.id-1+rings)].max]):high;
        if(lockedPoints.some(p=>p.every((value,i)=>value>=near[i]-EDGE_PADDING&&value<=far[i]+EDGE_PADDING)))continue;
      }
      const p=source.point(uv),d=scope.distance(normalized,p);
      if(d>=influence)continue;
      let clearance=guardWidth;
      for(const {pa,pb} of trim)clearance=Math.min(clearance,distanceToSegment(p,pa,pb));
      const weight=ease(1-d/influence)*ease(clearance/guardWidth);
      if(weight<=1e-8)continue;
      const pole=surface.Pole(u.id,v.id);
      try{picks.push({u:u.id,v:v.id,point:xyz(pole),weight,low,high});}finally{pole.delete();}
    }
  }
  // Preserve the control traversal order used by smoothing and displacement.
  return picks.sort((a,b) => a.u-b.u || a.v-b.v);
}

function legacyFairingCorrections(surface,us,vs,inner,direction,maxAdjustment){
  const height=us.map(({id:u})=>vs.map(({id:v})=>{
    const p=surface.Pole(u,v);
    try{return dot(xyz(p),direction);}finally{p.delete();}
  }));
  const original=height.map(row=>[...row]);
  const linear=((a,b,left,right,center)=>
    right-left>1e-12?a+(b-a)*(center-left)/(right-left):(a+b)/2);
  for(let iteration=0;iteration<12;iteration++){
    const target=inner.map(p=>{
      const u=p.u-1,v=p.v-1, x=us[u].center,y=vs[v].center;
      const horizontal=linear(height[u-1][v],height[u+1][v],us[u-1].center,us[u+1].center,x);
      const vertical=linear(height[u][v-1],height[u][v+1],vs[v-1].center,vs[v+1].center,y);
      const current=height[u][v];
      const delta=(.5*(horizontal+vertical)-current)*.65*p.weight;
      const limit=maxAdjustment*p.weight;
      return Math.max(original[u][v]-limit,Math.min(original[u][v]+limit,current+delta));
    });
    inner.forEach((p,i)=>{height[p.u-1][p.v-1]=target[i];});
  }
  return inner.map(p=>height[p.u-1][p.v-1]-original[p.u-1][p.v-1]);
}

function fairControlPoles(surface,poles,direction,maxAdjustment,oc,options){
  if(!(maxAdjustment>0))fail('PARAM_RANGE_INVALID','修顺限幅须为大于零的毫米值。');
  const us=axis(surface,'U').poles,vs=axis(surface,'V').poles;
  const inner=poles.filter(p=>p.u>1&&p.v>1&&p.u<us.length&&p.v<vs.length);
  const shifts=options?fairingCorrections(surface,us,vs,inner,direction,options,maxAdjustment,oc):
    legacyFairingCorrections(surface,us,vs,inner,direction,maxAdjustment);
  let maxApplied=0,changed=0;
  for(const [i,pole] of inner.entries()){
    const delta=shifts[i];
    if(Math.abs(delta)<=1e-8)continue;
    const p=new oc.gp_Pnt(...add(pole.point,scale(direction,delta)));
    try{surface.SetPole(pole.u,pole.v,p);}finally{p.delete();}
    maxApplied=Math.max(maxApplied,Math.abs(delta));changed++;
  }
  if(!changed)fail('SCULPT_DISPLACEMENT_UNMET','所选范围没有可修顺的起伏，或被保护位锁住。');
  return {maxControlShiftMm:maxApplied,changedControlPoints:changed};
}

function checkBoundaries(trim,source,result,chart){
  let drift=0, normalDrift=0;
  for(const {probe} of trim){
    const uv=chart.real(probe);
    drift=Math.max(drift,norm(sub(source.point(uv),result.point(uv))));
    const a=source.frame(uv).normal,b=result.frame(uv).normal;
    if(norm(a)>1e-9&&norm(b)>1e-9)normalDrift=Math.max(normalDrift,Math.atan2(norm(cross(a,b)),dot(a,b))*180/Math.PI);
  }
  if(drift>0.00001||normalDrift>0.001)fail('SCULPT_BOUNDARY_CHANGED','共边的位置或切平面发生变化，已保留原件');
  return {maxBoundaryDriftMm:drift,maxBoundaryNormalDriftDeg:normalDrift};
}

function checkFold(poles,trim,source,result,chart,stations){
  const lo=[0,1].map(i=>poles.reduce((n,p)=>Math.min(n,p.low[i]),1));
  const hi=[0,1].map(i=>poles.reduce((n,p)=>Math.max(n,p.high[i]),0));
  let min=1;
  for(let i=0;i<=24;i++)for(let j=0;j<=24;j++){
    const point=[lo[0]+(hi[0]-lo[0])*i/24,lo[1]+(hi[1]-lo[1])*j/24];
    if(!inside(point,trim))continue;
    const uv=chart.real(point),a=source.frame(uv).normal,b=result.frame(uv).normal;
    stations?.push(uv);
    const area=dot(a,a);if(area>1e-16)min=Math.min(min,dot(a,b)/area);
  }
  if(min<=0.04)fail('SCULPT_FOLD','局部位移会翻折曲面，请减小位移或增大过渡范围');
  return min;
}

// The caller owns an isolated BRep. Trim p-curves and 3D edge geometry keep
// their original support data. Only poles whose basis support clears every
// boundary of the selected face can move.
export function buildSurfaceSculpt(isolated,params,oc){
  const options=readFairingOptions(params);
  const faces=isolated.faces,owned=[],hold=value=>{owned.push(value);return value;};
  try{
    const face=faces[params.faceId];
    if(!face||face.geomType!=='BSPLINE_SURFACE')
      fail('SCULPT_UNSUPPORTED_FACE','曲面变形需要 B 样条选面，请选择当前模型中的 B 样条曲面。');
    const location=hold(new oc.TopLoc_Location());
    const support=hold(oc.BRep_Tool.Surface(face.wrapped,location));
    if(typeof support.InsertUKnot!=='function'||support.UDegree()<3||support.VDegree()<3)
      fail('SCULPT_UNSUPPORTED_FACE','该工具需要至少三次的 B 样条曲面');
    const surface=detachSharedSupport(support,location,face,faces,oc,hold);
    const beforeVolume=options?fairingVolume(isolated,oc):null;
    const transform=hold(location.Transformation()),inverse=hold(transform.Inverted());
    const original=hold(new oc.Geom_BSplineSurface(surface)),before=evaluator(original,transform,oc),after=evaluator(surface,transform,oc);
    const chart=trimCoordinates(oc.BRepTools.UVBounds(face.wrapped));
    const {segments,edges}=trimSegments(face,before,chart,oc);
    const periodic=surface.IsUPeriodic()||surface.IsVPeriodic();
    if(surface.IsUPeriodic())surface.SetUNotPeriodic();
    if(surface.IsVPeriodic())surface.SetVNotPeriodic();
    if(periodic){
      for(const u of [.08,.25,.5,.75,.92])for(const v of [.08,.25,.5,.75,.92]){
        const uv=chart.real([u,v]);
        if(norm(sub(before.point(uv),after.point(uv)))>1e-6)
          fail('SCULPT_UNSUPPORTED_FACE','周期面展开改变了原始坐标或位置。');
      }
      checkBoundaries(segments,before,after,chart);
    }
    const pick=params.scope.kind==='point'&&params.scope.pickRay?
      refineSculptPick(face,params.scope.pointMm,params.scope.pickRay,oc,hold):null;
    const inputs=params.scope.kind==='point'?[pick?.position??params.scope.pointMm]:params.scope.pointsMm;
    const points=project(inputs,original,chart,inverse,segments,oc,params.scope.kind==='point'?face:undefined);
    const pointOrigin=params.scope.kind==='point'?before.point(chart.real(points[0])):null;
    const scope=pointOrigin?{center:points[0],distance:(_,p)=>options?.wholeFace?0:norm(sub(p,pointOrigin))}:
      polygonScope(points,segments,before,chart);
    const uv=chart.real(scope.center),anchor=before.point(uv),frame=before.frame(uv);
    if(norm(frame.normal)<1e-8||norm(frame.u)<1e-8)fail('SCULPT_OUTSIDE_FACE','所选位置的切平面不稳定');
    if(pick&&!(norm(sub(anchor,pick.position))<1e-6&&Math.abs(dot(unit(frame.normal),pick.direction))>1e-6))
      fail('SCULPT_OUTSIDE_FACE','射线与选面相切或交点偏离精确支撑面，请换个视角重新点选。');
    const orientation=face.wrapped.Orientation()===oc.TopAbs_Orientation.TopAbs_REVERSED?-1:1;
    const vector=directionFor(params.direction,frame,orientation);
    const local=hold(new oc.gp_Vec(...vector));local.Transform(inverse);
    const localDirection=xyz(local),spacing=clamp(params.influenceMm/9,.07,.6);
    const uKnots=refinement(surface,'U',before,chart,spacing,scope,params.influenceMm),vKnots=refinement(surface,'V',before,chart,spacing,scope,params.influenceMm);
    if((surface.NbUPoles()+uKnots.length)*(surface.NbVPoles()+vKnots.length)>MAX_POLES)
      fail('SCULPT_CAPACITY','选面的控制网超过局部变形容量');
    for(const u of uKnots)surface.InsertUKnot(u,1,1e-10,false);
    for(const v of vKnots)surface.InsertVKnot(v,1,1e-10,false);
    const lockedPoints=params.lockPointsMm?project(params.lockPointsMm,original,chart,inverse,segments,oc):[];
    const poles=selectPoles(surface,scope,before,chart,segments,params.influenceMm,lockedPoints,options?.lockRings);
    if(poles.length<1)fail('SCULPT_DISPLACEMENT_UNMET','定位太靠近锁定边界，或影响范围内没有可移动控制点');
    if(params.strategy==='fair'){
      const amount=params.amountMm??0,limit=amount===0?Infinity:amount;
      const fairing=fairControlPoles(surface,poles,localDirection,limit,oc,options);
      const stations=options?[]:null;
      const boundary=checkBoundaries(segments,before,after,chart),minJacobian=checkFold(poles,segments,before,after,chart,stations);
      oc.BRepTools.Clean(isolated.wrapped);
      if(options){
        fairing.fairing=options;
        fairing.quality=fairingAudit({original,surface,transform,direction:vector,stations,beforeVolume,
          afterVolume:fairingVolume(isolated,oc),oc,hold});
        fairing.quality.protectedBoundary=protectedBoundaryAudit(face,before,after,oc,hold);
        if(fairing.quality.maxDeviationMm>limit+1e-6)
          fail('SCULPT_DISPLACEMENT_UNMET','曲面采样偏差超过修顺限幅。');
      }
      const result=isolated.clone();
      result.surfaceSculptReport={sourceFaceId:params.faceId,scope:params.scope.kind,strategy:'fair',direction:vector,
        ...(pick?{pick:pick.report}:{}),
        influenceMm:params.influenceMm,sourcePointMm:anchor,resultPointMm:after.point(uv),
        lockedPointCount:lockedPoints.length,lockedBoundaryEdgeCount:edges,minSampledOrientationJacobian:minJacobian,...boundary,...fairing};
      return result;
    }
    const apply=amount=>{
      for(const pole of poles){
        const p=new oc.gp_Pnt(...add(pole.point,scale(localDirection,amount*pole.weight)));
        try{surface.SetPole(pole.u,pole.v,p);}finally{p.delete();}
      }
    };
    apply(params.amountMm);
    const actual=dot(sub(after.point(uv),anchor),vector),ratio=params.amountMm/actual;
    if(!Number.isFinite(ratio)||ratio<=0||ratio>1.55)fail('SCULPT_DISPLACEMENT_UNMET','影响区不足以达到设定位移，请扩大范围或将位置移离锁定边界');
    if(Math.abs(ratio-1)>1e-6)apply(params.amountMm*ratio);
    const movedPoint=after.point(uv),displacement=dot(sub(movedPoint,anchor),vector);
    if(Math.abs(displacement-params.amountMm)>0.002)fail('SCULPT_DISPLACEMENT_UNMET','变形量未达到设定值');
    const boundary=checkBoundaries(segments,before,after,chart),minJacobian=checkFold(poles,segments,before,after,chart);
    oc.BRepTools.Clean(isolated.wrapped);
    const result=isolated.clone();
    result.surfaceSculptReport={sourceFaceId:params.faceId,scope:params.scope.kind,direction:vector,
      ...(pick?{pick:pick.report}:{}),
      requestedDisplacementMm:params.amountMm,actualDisplacementMm:displacement,influenceMm:params.influenceMm,
      sourcePointMm:anchor,resultPointMm:movedPoint,sourceUV:uv,changedControlPoints:poles.length,
      lockedBoundaryEdgeCount:edges,sampledBoundaryPoints:segments.length,minSampledOrientationJacobian:minJacobian,...boundary};
    return result;
  }finally{owned.reverse().forEach(value=>value?.delete());faces.forEach(face=>face.delete());}
}
