// Ordered, orientation-aware solid lofts. All generated profiles use a stable
// cyclic correspondence so OpenCascade cannot silently rotate a section seam.
import {ownNativeBoolean} from './modeling/io/native-boolean-lifetime.js';
import {integratedArea} from './modeling/surface-area.js';
import {measureSignedVolume} from './signed-volume.js';
import {buildSpinePlateau,plateauVolume} from './spine-plateau.js';
const dispose=v=>{try{v?.delete?.()}catch{}};
const point=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
const norm=v=>Math.hypot(...v);
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=v=>{const n=norm(v);if(n<1e-10)throw new Error('方向向量不得为零');return v.map(x=>x/n)};
const rotate=(v,axis,angle)=>{const c=Math.cos(angle),s=Math.sin(angle),d=dot(axis,v);return v.map((x,i)=>x*c+cross(axis,v)[i]*s+axis[i]*d*(1-c))};
function fail(code,message,report){throw Object.assign(new Error(message),{code,report});}
// Only synthetic cap stations carry this scale. Relative profiles already
// use the reduced width/depth; literal millimetre dimensions need it too.
const capScale=Symbol('capScale');
function profilePoints(station,count=64){
 const p=station.profile??{kind:'ellipse'},kind=p.kind??'ellipse',w=station.widthMm,d=station.depthMm;
 if(kind==='ellipse')return Array.from({length:count},(_,i)=>{const t=2*Math.PI*i/count;return [w/2*Math.cos(t),d/2*Math.sin(t)];});
 if(kind==='superellipse'){
  const e=p.exponent;if(!Number.isFinite(e)||e<2||e>8)throw new Error('superellipse exponent 须为 2–8');
  const q=2/e;return Array.from({length:count},(_,i)=>{const t=2*Math.PI*i/count;return [w/2*Math.sign(Math.cos(t))*Math.abs(Math.cos(t))**q,d/2*Math.sign(Math.sin(t))*Math.abs(Math.sin(t))**q];});
 }
 if(kind==='asymmetric'){
  const dimension=(x,fallback)=>Number.isFinite(x)?x*(station[capScale]??1):x??fallback;
  const up=dimension(p.depthUpMm,d/2),down=dimension(p.depthDownMm,d/2),
   left=dimension(p.widthLeftMm,w/2),right=dimension(p.widthRightMm,w/2);
  if([up,down,left,right].some(x=>!Number.isFinite(x)||x<=0))throw new Error('asymmetric 截面四个半尺寸必须为正');
  return Array.from({length:count},(_,i)=>{const t=2*Math.PI*i/count,c=Math.cos(t),s=Math.sin(t);return [c<0?left*c:right*c,s<0?down*s:up*s];});
 }
 if(kind==='airfoil'){
  const spec=typeof p.naca==='string'?{thicknessPct:Number(p.naca.slice(-2)),camberPct:Number(p.naca[0]),camberPosPct:Number(p.naca[1])*10}:p.naca??{};
  const thick=spec.thicknessPct,camber=spec.camberPct??0,pos=(spec.camberPosPct??0)/100;
  if(!Number.isFinite(thick)||thick<=0||thick>40||!Number.isFinite(camber)||camber<0||camber>20||!Number.isFinite(pos)||pos<0||pos>1)throw new Error('airfoil 须使用有效 NACA 四位数或厚度/弯度参数');
  const upper=[],lower=[],n=count/2;
  for(let i=0;i<=n;i++){const x=(1-Math.cos(Math.PI*i/n))/2,yt=5*thick/100*w*(.2969*Math.sqrt(x)-.1260*x-.3516*x*x+.2843*x**3-.1015*x**4);let yc=0,dy=0;if(camber&&pos>0){if(x<pos){yc=camber/100/(pos*pos)*(2*pos*x-x*x)*w;dy=2*camber/100/(pos*pos)*(pos-x);}else{yc=camber/100/((1-pos)**2)*((1-2*pos)+2*pos*x-x*x)*w;dy=2*camber/100/((1-pos)**2)*(pos-x);}}const a=Math.atan(dy);upper.push([w*(x-yt*Math.sin(a)),yc+yt*Math.cos(a)]);lower.push([w*(x+yt*Math.sin(a)),yc-yt*Math.cos(a)]);}
  const pts=[...upper.toReversed(),...lower.slice(1,-1)];return resampleClosed(pts,count);
 }
 if(kind==='spline'){
  if(!Array.isArray(p.points2d)||p.points2d.length<3||p.points2d.length>128||p.closed!==true||!p.points2d.every(a=>Array.isArray(a)&&a.length===2&&a.every(Number.isFinite)))throw new Error('spline 截面需要 3–128 个有限 points2d 且 closed:true');
  if(!['millimeters','normalized',undefined].includes(p.coordinateMode))throw new Error('spline coordinateMode 须为 millimeters 或 normalized');
  if(!['polyline','periodicSpline',undefined].includes(p.interpolation))throw new Error('spline interpolation 须为 polyline 或 periodicSpline');
  let points=p.points2d;
  if(p.coordinateMode==='normalized')points=fitProfileBounds(points,w,d);
  else if(station[capScale])points=points.map(xy=>xy.map(value=>value*station[capScale]));
  if(p.interpolation==='polyline'){
   const exact=points.map(point=>point.slice());
   if(Math.hypot(...exact[0].map((value,k)=>value-exact.at(-1)[k]))<1e-10)exact.pop();
   if(exact.length<3)throw new Error('显式折线截面至少需要三个不同的有序顶点');
   return exact;
  }
  return resampleClosed(points,count);
 }
 throw new Error(`不支持的截面类型：${kind}`);
}
function fitProfileBounds(points,width,depth){
 const min=[0,1].map(k=>Math.min(...points.map(p=>p[k]))),max=[0,1].map(k=>Math.max(...points.map(p=>p[k])));
 if(max.some((v,k)=>v-min[k]<1e-10))throw new Error('normalized spline 截面两轴范围必须大于零');
 return points.map(p=>p.map((v,k)=>(v-(min[k]+max[k])/2)/(max[k]-min[k])*[width,depth][k]));
}
function makePeriodicWire(station,cad,hold,splitSeam){
 const oc=cad.getOC(),profile=station.profile;
 let points=profile.points2d.slice();
 if(Math.hypot(...points[0].map((v,k)=>v-points.at(-1)[k]))<1e-10)points.pop();
 const array=hold(new oc.NCollection_Array1_gp_Pnt(1,points.length));
 points.forEach((p,i)=>array.SetValue(i+1,hold(new oc.gp_Pnt(p[0],p[1],0))));
 const interpolate=hold(new oc.GeomAPI_Interpolate(hold(new oc.NCollection_HArray1_gp_Pnt(array)),true,1e-7));
 interpolate.Perform();if(!interpolate.IsDone())throw new Error('闭合周期样条插值失败');
 const curve=hold(interpolate.Curve());
 const makeWire=()=>{const edge=hold(new oc.BRepBuilderAPI_MakeEdge(curve)),wire=hold(new oc.BRepBuilderAPI_MakeWire(hold(edge.Edge())));return hold(cad.cast(wire.Wire()));};
 const wire=makeWire(),bounds=hold(wire.boundingBox).bounds,min=bounds[0],max=bounds[1];
 const normalized=profile.coordinateMode==='normalized';
 if(normalized&&[0,1].some(k=>max[k]-min[k]<1e-10))throw new Error('normalized spline 截面两轴范围必须大于零');
 const y=cross(station.normal,station.widthDirection);
 // Affine-transform poles, not interpolation points: chord-length reparameterization
 // after anisotropic scaling would change the source curve and its requested size.
 for(let i=1;i<=curve.NbPoles();i++){
  const p=hold(curve.Pole(i));let xy=[p.X(),p.Y()];
  if(normalized)xy=xy.map((v,k)=>(v-(min[k]+max[k])/2)/(max[k]-min[k])*[station.widthMm,station.depthMm][k]);
  else if(station[capScale])xy=xy.map(value=>value*station[capScale]);
  const v=station.centerMm.map((c,k)=>c+xy[0]*station.widthDirection[k]+xy[1]*y[k]);
  curve.SetPole(i,hold(new oc.gp_Pnt(...v)));
 }
 if(!splitSeam)return makeWire();
 // A one-edge closed wire gives ThruSections no second landmark. Native
 // compatibility can reverse isolated stations, pinching the sweep between
 // otherwise correct sections. Trim the same curve into two exact halves;
 // distinct sides also keep a downstream intersection off a closed patch.
 const first=curve.FirstParameter(),last=curve.LastParameter(),mid=(first+last)/2;
 const writer=hold(new oc.BRepBuilderAPI_MakeWire());
 for(const [a,b] of [[first,mid],[mid,last]]){
  const edge=hold(new oc.BRepBuilderAPI_MakeEdge(curve,a,b));
  writer.Add(hold(edge.Edge()));
 }
 return hold(cad.cast(writer.Wire()));
}
function resampleClosed(points,count){
 const pts=points.slice();if(pts.length>1&&Math.hypot(pts[0][0]-pts.at(-1)[0],pts[0][1]-pts.at(-1)[1])<1e-10)pts.pop();
 const lengths=pts.map((p,i)=>Math.hypot(pts[(i+1)%pts.length][0]-p[0],pts[(i+1)%pts.length][1]-p[1]));const total=lengths.reduce((a,b)=>a+b,0);if(total<1e-9)throw new Error('截面轮廓长度为零');
 return Array.from({length:count},(_,i)=>{let target=total*i/count,j=0;while(target>lengths[j])target-=lengths[j++];const a=pts[j],b=pts[(j+1)%pts.length],f=target/lengths[j];return [a[0]+(b[0]-a[0])*f,a[1]+(b[1]-a[1])*f];});
}
function areaOf(points){let a=0;for(let i=0;i<points.length;i++){const p=points[i],q=points[(i+1)%points.length];a+=p[0]*q[1]-q[0]*p[1];}return Math.abs(a)/2;}
const isPeriodic=s=>s.profile?.kind==='spline'&&s.profile.interpolation==='periodicSpline';
const isEllipse=s=>(s.profile?.kind??'ellipse')==='ellipse';
function tipVolume(station,area,tip){
 // Only the perpendicular height contributes, even for an oblique tip.
 return area*Math.abs(dot(tip.map((v,k)=>v-station.centerMm[k]),station.normal))/3;
}
function sectionArea(station,wire,samples,cad){
 if(!isPeriodic(station))return areaOf(samples);
 // Interpolation points define a periodic curve, not its polygonal boundary.
 // Integrate the actual station wire after normalization and cap scaling.
 const face=cad.makeFace(wire);
 try{return integratedArea(face,cad.getOC(),true);}
 finally{dispose(face);}
}
function makeWire(station,points,cad,held){
 const plane=held(new cad.Plane(station.centerMm,station.widthDirection,station.normal));
 const pen=held(cad.draw(points[0]));for(let i=1;i<points.length;i++)pen.lineTo(points[i]);
 const drawing=held(pen.close()),sketch=held(drawing.sketchOnPlane(plane));return sketch.wire;
}
function makeEllipseWire(station,cad,held){
 const plane=held(new cad.Plane(station.centerMm,station.widthDirection,station.normal));
 const drawing=held(cad.drawEllipse(station.widthMm/2,station.depthMm/2));
 const sketch=held(drawing.sketchOnPlane(plane));return sketch.wire;
}
function capShape(cap){return cap??{kind:'flat'};}
function expandCaps(stations,params){
 let list=stations.map(s=>({...s}));
 for(const side of ['start','end']){
  const cap=capShape(params[`${side}Cap`]);if(!['flat','point','round'].includes(cap.kind))throw new Error(`${side}Cap.kind 须为 flat、point 或 round`);
  if(cap.kind==='round'){
   const length=cap.lengthMm;if(!Number.isFinite(length)||length<=0)throw new Error(`${side}Cap.lengthMm 必须为正`);
   const end=list[side==='start'?0:list.length-1],sign=side==='start'?-1:1;
   const added=[[.25,.88],[.55,.62],[.82,.3]].map(([fraction,scale])=>({...end,
    centerMm:end.centerMm.map((v,i)=>v+sign*length*fraction*end.normal[i]),
    widthMm:end.widthMm*scale,depthMm:end.depthMm*scale,[capScale]:scale}));
   if(side==='start')list=[...added.toReversed(),...list];else list.push(...added);
  }
 }
 return list;
}
// R7-011: a high-degree ThruSections may bulge outside the hull of its own
// stations. Default degree stays 8 (compatibility); this only reports it.
export const LOFT_ENVELOPE_TOLERANCE={fraction:.03,minMm:.5};
export function stationEnvelope(stations,sampled,extraPoints=[]){
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 const add=p=>p.forEach((v,k)=>{if(v<min[k])min[k]=v;if(v>max[k])max[k]=v;});
 stations.forEach((s,i)=>{const y=cross(s.normal,s.widthDirection);for(const [a,b] of sampled[i])add(s.centerMm.map((c,k)=>c+a*s.widthDirection[k]+b*y[k]));});
 extraPoints.forEach(add);return {min,max};
}
export function loftEnvelopeWarning(envelope,bounds,degree){
 if(!bounds)return null;const [bMin,bMax]=bounds,diag=Math.hypot(...envelope.max.map((v,k)=>v-envelope.min[k]));
 const toleranceMm=Math.max(LOFT_ENVELOPE_TOLERANCE.minMm,diag*LOFT_ENVELOPE_TOLERANCE.fraction);
 const overshootMm=[0,1,2].map(k=>Math.max(0,envelope.min[k]-bMin[k],bMax[k]-envelope.max[k]));const worst=Math.max(...overshootMm);
 if(!(worst>toleranceMm))return null;
 return {code:'LOFT_ENVELOPE_EXCEEDED',degree,overshootMm,maxOvershootMm:worst,toleranceMm,stationEnvelope:envelope,resultBounds:{min:bMin,max:bMax},suggestion:degree>2?'loftDegree:2 通常可去掉截面之间的外鼓；或在外鼓处加密截面。':'在外鼓处加密截面或检查截面顺序。'};
}
// A point-to-boundary distance does not tell whether the point is inside.
// Subtract the finished solid from the fitted rail; any remaining span is
// missing material, independently of the optional volume/envelope warnings.
function checkSpineCoverage(edge,solid,cad,hold){
 const oc=cad.getOC();
 const paths=hold(new oc.NCollection_List_TopoDS_Shape()),bodies=hold(new oc.NCollection_List_TopoDS_Shape());
 paths.Append(edge.wrapped);bodies.Append(solid.wrapped);
 const outside=ownNativeBoolean(new oc.BRepAlgoAPI_Cut(),hold);
 outside.SetArguments(paths);outside.SetTools(bodies);
 outside.SetNonDestructive(true);outside.SetRunParallel(false);outside.SetToFillHistory(false);
 outside.Build();
 if(!outside.IsDone()||outside.HasErrors())fail('GEOMETRY_INVALID','无法核对脊线在成品中的覆盖，请检查脊线和截面。');
 const rest=hold(outside.Shape());
 if(rest.IsNull())fail('GEOMETRY_INVALID','脊线覆盖检查未返回结果。');
 for(const raw of cad.iterTopo(rest,'edge')){
  hold(raw);
  fail('GEOMETRY_INVALID','成品在站间偏离脊线，未生成实体。请检查脊线的折返，增加站数或调整放样次数。');
 }
}
export function buildSectionCurveLoft(params,cad,rail=null,transition=null){
 const pipe=rail?.pipe===true;
 let stations=params.stations;
 if(!Array.isArray(stations)||stations.length<2||stations.length>64)throw new Error('多截面模式需要 2–64 个有序截面');
 if(params.closed===true)throw Object.assign(new Error('多截面模式不支持 closed:true。开放 stations 可以提交。近似闭环请让首尾截面重合且 closed:false（伪闭）。恒径闭环用 segments；开放变径用 spine；闭合变径可将两个开放 sections 求并，再实测接头。'),{code:'PARAM_SCHEMA_INVALID',path:'params.closed'});
 if(!['error','warn','off',undefined].includes(params.volumeCheck))throw new Error('volumeCheck 须为 error、warn 或 off');
 if(params.guides?.length)fail('LOFT_GUIDE_UNSUPPORTED','当前 OCCT ThruSections 构建不支持按导轨约束曲面；未生成近似冒充结果',{capability:'guided-loft',supported:false});
 if(params.matchTo)fail('CONTINUITY_UNSUPPORTED','当前特征接口不能读取相邻放样面的边界几何，matchTo 接续校验未执行',{capability:'cross-feature-continuity',supported:false});
 for(const side of ['start','end'])if((params[`${side}Condition`]??'G0')!=='G0')fail('CONTINUITY_UNSUPPORTED',`当前 OCCT ThruSections 不提供 ${side} 端 ${params[`${side}Condition`]} 曲面连续性约束；请使用 G0`,{side,requested:params[`${side}Condition`],supported:['G0'],curvatureContinuity:false});
 const degree=params.loftDegree??8;if(!Number.isInteger(degree)||degree<2||degree>8)throw new Error('放样最高次数须为 2–8 的整数');
 const orthogonalizedStations=[];let priorNormal=null;
 const prepared=stations.map((s,i)=>{
  if(!point(s.centerMm)||!point(s.normal)||!point(s.widthDirection))throw new Error(`截面 ${i} 的中心、法向及料宽方向必须是有限 XYZ`);
  if(!(Number.isFinite(s.widthMm)&&s.widthMm>0&&Number.isFinite(s.depthMm)&&s.depthMm>0))throw new Error(`截面 ${i} 的宽深必须为正`);
  // A fitted rail defines *oriented* tangents. Adjacent tangents may turn
  // through more than 90 degrees without the profile actually reversing.
  let normal=unit(s.normal);const directionSign=!pipe&&priorNormal&&dot(normal,priorNormal)<0?-1:1;if(directionSign<0)normal=normal.map(v=>-v);priorNormal=normal;
  const raw=unit(s.widthDirection),cos=dot(normal,raw),correction=Math.asin(Math.min(1,Math.abs(cos)))*180/Math.PI;
  if(correction>5)throw new Error(`截面 ${i} 法向与料宽方向偏差 ${correction.toFixed(3)}°，超过 5°`);
  const widthDirection=unit(raw.map((v,j)=>v-cos*normal[j]));if(correction>1e-6)orthogonalizedStations.push({i,correctionDeg:correction});
  const startAngleDeg=s.startAngleDeg??params.seamAngleDeg??0;if(!Number.isFinite(startAngleDeg))throw new Error(`截面 ${i} startAngleDeg 必须为有限角度`);
  const x=unit(rotate(widthDirection,normal,startAngleDeg*Math.PI/180));
  if(i&&Math.hypot(...s.centerMm.map((v,j)=>v-stations[i-1].centerMm[j]))<1e-6)throw new Error('相邻截面中心不得重合');
  return {...s,normal,widthDirection:x,startAngleDeg,directionSign};
 });
 const resolved=expandCaps(prepared,params);
 const held=[],hold=v=>{held.push(v);return v;};let result;const capPoints=[];
 const started=performance.now(),timings={};let phase='profiles',phaseStarted=started;
 const mark=next=>{timings[phase]=performance.now()-phaseStarted;phase=next;phaseStarted=performance.now();};
 const diagnostics={stationCount:stations.length,resolvedStationCount:resolved.length,profileKinds:[...new Set(stations.map(s=>s.profile?.kind??'ellipse'))],degree,capKinds:{start:capShape(params.startCap).kind,end:capShape(params.endCap).kind},timings};
 try{
  const sampled=resolved.map(s=>profilePoints(s));
  mark('wires');
  // A repeated spine profile has a shared parameterization before scaling
  // and roll. Do not infer this for unrelated hand-drawn sections.
  const reference=resolved[0].profile;
  const orderedPeriodic=!!params.spine&&resolved.every(s=>Number.isFinite(s.t)&&isPeriodic(s)&&
   s.profile.coordinateMode===reference.coordinateMode&&s.profile.points2d.length===reference.points2d.length&&
   s.profile.points2d.every(([x,y],i)=>x===reference.points2d[i][0]&&y===reference.points2d[i][1]));
  const wires=resolved.map((s,i)=>isEllipse(s)?makeEllipseWire(s,cad,hold):isPeriodic(s)?makePeriodicWire(s,cad,hold,orderedPeriodic):makeWire(s,sampled[i],cad,hold));
  // These generated profiles already share the same angular vertex order.
  // Native compatibility remaps/splits their vertices and can destroy that
  // correspondence as aspect ratios change. Keep it only for other profiles.
  const profileKind=resolved[0].profile?.kind;
  const edgeCounts=wires.map(w=>{const edges=w.edges;try{return edges.length;}finally{edges.forEach(dispose);}});
  const orderedProfiles=['superellipse','asymmetric','airfoil'].includes(profileKind)&&resolved.every((s,i)=>s.profile?.kind===profileKind&&sampled[i].length===sampled[0].length&&edgeCounts[i]===sampled[i].length);
  const nativeCompatibility=!transition&&params.autoAlign!==false&&!orderedProfiles&&!orderedPeriodic;
  diagnostics.correspondence=transition?'coaxial-ellipses':orderedPeriodic?'ordered-periodic-halves':orderedProfiles?'ordered-parametric-vertices':nativeCompatibility?'native-compatibility':'explicit-order';
  diagnostics.profileEdgeCounts=edgeCounts;diagnostics.nativeCompatibility=nativeCompatibility;
  mark('builder');
  const oc=cad.getOC();
  if(transition){
   mark('build');
   diagnostics.construction='spine-plateau';
   diagnostics.transition={startT:transition.a,endT:transition.b,degree:2,continuity:'C1'};
   result=buildSpinePlateau(resolved,transition,cad,hold);
   diagnostics.buildElapsedMs=performance.now()-phaseStarted;
  }else{
   let builder;
   if(pipe){
    // Build against the same fitted edge that supplied the arc-length
    // stations. The solver can refine its spline spans, never the stations.
    diagnostics.construction='spine-pipe';
    const path=hold(cad.assembleWire([rail.edge]));
    builder=hold(new oc.BRepOffsetAPI_MakePipeShell(path.wrapped));
    builder.SetMode(false);
    builder.SetMaxSegments(256);
    builder.SetTolerance(1e-6,1e-6,1e-5);
   }else{
    builder=hold(new oc.BRepOffsetAPI_ThruSections(true,false,1e-6));
    if(typeof builder.CheckCompatibility==='function')builder.CheckCompatibility(nativeCompatibility);
   }
   builder.SetMaxDegree(degree);
   const addPoint=(side)=>{
     // Cap rings and their apex use the same oriented, unit-length section normal.
     const source=side==='start'?prepared[0]:prepared.at(-1),cap=capShape(params[`${side}Cap`]);
     const sign=side==='start'?-1:1,roundLength=cap.kind==='round'?cap.lengthMm:0,step=roundLength||Math.max(1e-4,Math.hypot(...stations.at(side==='start'?1:-2).centerMm.map((v,i)=>v-source.centerMm[i]))*.5);
     const inferred=source.centerMm.map((v,i)=>v+sign*step*source.normal[i]);const p=cap.pointMm??inferred;if(!point(p))throw new Error(`${side}Cap.pointMm 必须是有限 XYZ`);
     if(typeof builder.AddVertex!=='function'||typeof cad.makeVertex!=='function')fail('LOFT_POINT_CAP_UNSUPPORTED','当前 OCCT 构建没有 AddVertex/makeVertex，无法生成点收尾',{capability:'AddVertex',supported:false});
     capPoints.push(p);const vertex=hold(cad.makeVertex(p));if(side==='start')builder.AddVertex(vertex.wrapped);
     else builder.AddVertex(vertex.wrapped);
   };
   mark('start-cap');
   if(['point','round'].includes(capShape(params.startCap).kind))addPoint('start');
   mark('add-wires');
   wires.forEach(w=>pipe?builder.Add(w.wrapped,false,false):builder.AddWire(w.wrapped));
   mark('end-cap');
   if(['point','round'].includes(capShape(params.endCap).kind))addPoint('end');
   mark('build');builder.Build();diagnostics.buildElapsedMs=performance.now()-phaseStarted;
   if(!builder.IsDone()){
    // Some shipped bindings expose GetStatus but cannot marshal its enum. Its
    // failure must never replace the authoritative IsDone=false diagnosis.
    try{const status=builder.GetStatus();const value=status?.value??status;if(typeof value==='number'||typeof value==='string')diagnostics.nativeStatus=value;else diagnostics.nativeStatusUnavailable=true;}
    catch{diagnostics.nativeStatusUnavailable=true;}
    const status=diagnostics.nativeStatus;
    const reason=String(status).endsWith('_ProfilesInconsistent')?'截面顶点或边的对应关系不一致':String(status).endsWith('_NotSameTopology')?'截面开闭或拓扑类型不一致':String(status).endsWith('_WrongUsage')?'点截面的使用顺序不满足内核要求':null;
    fail('LOFT_BUILD_FAILED',`多截面放样构造未完成${reason?`：${reason}`:''}；原模型保持。${status!==undefined?`内核状态：${status}。`:'内核未提供可读状态。'}具体截面位置尚未确认。`);
   }
   if(pipe){
    diagnostics.pipeErrorMm=builder.ErrorOnSurface();
    if(!Number.isFinite(diagnostics.pipeErrorMm)||diagnostics.pipeErrorMm<0||diagnostics.pipeErrorMm>(params.tolerance??.01))
     fail('LOFT_BUILD_FAILED','脊线扫掠拟合误差超过公差，原模型保持。');
    if(!builder.MakeSolid())fail('LOFT_BUILD_FAILED','脊线扫掠无法生成封闭实体，原模型保持。');
   }
   mark('shape');const raw=hold(builder.Shape());
   if(raw.IsNull())fail('LOFT_SHAPE_EMPTY','放样构造返回空形状；原模型保持。');
   result=cad.cast(raw);
  }
  mark('validity');
  const analyzer=hold(new (cad.getOC().BRepCheck_Analyzer)(result.wrapped,true,false,false));if(!analyzer.IsValid())throw new Error('多截面放样拓扑无效，请检查截面顺序、自交及宽深');
  diagnostics.valid=true;mark('solids');
  const solids=result.solids;let volume;
  try{
   diagnostics.solidCount=solids.length;if(solids.length!==1)throw new Error('多截面放样须得到一个实体');
   mark('volume');
   volume=transition||resolved.some(isPeriodic)?measureSignedVolume(result,cad).volumeMm3:cad.measureVolume(result);
   diagnostics.volumeMm3=volume;
   if(!Number.isFinite(volume)||volume<=1e-9)throw new Error('多截面放样须得到一个正体积实体');
  }finally{solids.forEach(dispose)}
  if(rail){
   mark('spine-coverage');
   checkSpineCoverage(rail.edge,result,cad,hold);
   diagnostics.spineCovered=true;
  }
  mark('volume-estimate');
  const areas=transition?[]:resolved.map((s,i)=>capPoints.length&&isEllipse(s)?
   Math.PI/4*s.widthMm*s.depthMm:sectionArea(s,wires[i],sampled[i],cad));
  let estimate=transition?plateauVolume(resolved,transition):0;
  if(transition&&(!Number.isFinite(estimate)||estimate<=0||Math.abs(volume-estimate)>estimate*1e-6))
   fail('GEOMETRY_INVALID','直脊线过渡的实测体积与解析体积不一致，原模型保持。');
  for(let i=0;i<areas.length-1;i++){
   const a=resolved[i],b=resolved[i+1];
   if(pipe){
    // The chord underestimates sharp bends. Here t is a fraction of the
    // measured arc length and the two section areas are analytic.
    estimate+=Math.PI/8*(a.widthMm*a.depthMm+b.widthMm*b.depthMm)*rail.lengthMm*(b.t-a.t);
   }else{
    const delta=b.centerMm.map((v,j)=>v-a.centerMm[j]);
    const projected=Math.abs(dot(unit(delta),unit(a.normal.map((v,j)=>v+b.normal[j]))));
    // A pointed ellipse taper has quadratic area even for linear dimensions.
    // Simpson's rule integrates that frustum exactly. Keep the original
    // station average for non-elliptic spans and flat-ended lofts.
    const meanArea=capPoints.length&&isEllipse(a)&&isEllipse(b)?
     (areas[i]+areas[i+1]+Math.PI/4*(a.widthMm+b.widthMm)*(a.depthMm+b.depthMm))/6:
     (areas[i]+areas[i+1])/2;
    estimate+=meanArea*norm(delta)*Math.max(projected,.05);
   }
  }
  // Point vertices are outside the positive section list. For rounded caps
  // the closest wire is the last synthetic station, not the original end.
  if(diagnostics.capKinds.start!=='flat')estimate+=tipVolume(resolved[0],areas[0],capPoints[0]);
  if(diagnostics.capKinds.end!=='flat')estimate+=tipVolume(resolved.at(-1),areas.at(-1),capPoints.at(-1));
  const ratio=estimate>1e-12?volume/estimate:null;let suspectStations=[];
  if(resolved.length>2){const turns=resolved.slice(1,-1).map((s,j)=>{const a=unit(resolved[j+1].centerMm.map((v,k)=>v-resolved[j].centerMm[k])),b=unit(resolved[j+2].centerMm.map((v,k)=>v-resolved[j+1].centerMm[k]));return {i:j+1,angleDeg:Math.acos(Math.max(-1,Math.min(1,dot(a,b))))*180/Math.PI};}).sort((a,b)=>b.angleDeg-a.angleDeg);suspectStations=turns.slice(0,3).filter(x=>x.angleDeg>0).map(x=>x.i);}
  const mismatch=ratio!==null&&(ratio<.85||ratio>1.15),report={volumeMm3:volume,estimatedVolumeMm3:estimate,ratio,suspectStations,stationsResolved:resolved.map((s,i)=>({i,startAngleDeg:s.startAngleDeg,directionSign:s.directionSign,profileKind:s.profile?.kind??'ellipse',profileSampleCount:sampled[i].length,preservesPolylineVertices:s.profile?.kind==='spline'&&s.profile.interpolation==='polyline'})),orthogonalizedStations,autoAlign:params.autoAlign!==false,warning:resolved.length>=32?{code:'LOFT_COMPLEXITY',stationCount:resolved.length,degree}:null};
  if(mismatch){report.warning={code:'LOFT_VOLUME_MISMATCH',ratio,estimatedVolumeMm3:estimate,volumeMm3:volume,suspectStations};if((params.volumeCheck??'warn')==='error')fail('LOFT_VOLUME_MISMATCH',`放样体积与截面估算不一致（ratio=${ratio.toFixed(3)}）`,report);}
  if(params.volumeCheck==='off')report.warning=null;
  mark('envelope');try{const box=hold(result.boundingBox);report.envelopeWarning=loftEnvelopeWarning(stationEnvelope(resolved,sampled,capPoints),box.bounds,degree);}catch{report.envelopeWarning=null;report.envelopeCheck='unavailable';}
  if(pipe&&report.envelopeWarning)report.envelopeWarning.suggestion='参考脊线本身也可能超出离散截面的包络。请检查拟合路径在站间的走势。';
  mark('complete');report.diagnostics={...diagnostics,phase:'complete',elapsedMs:performance.now()-started};
  result.loftReport=report;const complete=result;result=null;return complete;
 }catch(error){
  timings[phase]=performance.now()-phaseStarted;
  const nativeDetailAvailable=!!error?.message&&!String(error.message).includes('WebAssembly.Exception');
  const wrapped=error instanceof Error?error:new Error('几何内核未提供可读异常详情。',{cause:error});
  throw Object.assign(wrapped,{code:error?.code||'GEOMETRY_INVALID',report:{...error?.report,orthogonalizedStations,stationsResolved:prepared.map((s,i)=>({i,startAngleDeg:s.startAngleDeg,directionSign:s.directionSign})),diagnostics:{...diagnostics,phase,elapsedMs:performance.now()-started,exceptionType:error?.constructor?.name??typeof error,nativeDetailAvailable:error?.code==='LOFT_BUILD_FAILED'?false:nativeDetailAvailable}}});
 }
 finally{dispose(result);held.reverse().forEach(dispose);}
}
