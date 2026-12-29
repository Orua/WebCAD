import {buildSectionCurveLoft} from './section-curve-loft.js';
import {spineLawKnots} from './spine-law-sampling.js';
import {sampleSplineByLength} from './arc-length.js';
import {checksSpineCoverage,usesSpinePipe} from './spine-pipe-policy.js';
import {spinePlateauTransition} from './spine-plateau.js';

const norm=v=>Math.hypot(...v), dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=v=>{const n=norm(v);if(n<1e-10)throw new Error('脊线包含零长度切线');return v.map(x=>x/n)};
const dist=(a,b)=>norm(a.map((x,i)=>x-b[i]));
const dispose=v=>{try{v?.delete?.()}catch{}};
const rotate=(v,axis,angle)=>{const c=Math.cos(angle),s=Math.sin(angle),d=dot(axis,v),cx=cross(axis,v);return v.map((x,i)=>x*c+cx[i]*s+axis[i]*d*(1-c));};
export function assertInteriorLawPositive(value,name){
 if(value===undefined||typeof value==='number'&&value>0)return;
 if(typeof value==='number')throw new Error(`${name} 在路径内部必须始终为正；常数 0 会让全部截面退化`);
 const samples=value?.samples;
 if(value?.kind!=='spline'||!Array.isArray(samples))return;
 for(const sample of samples){
  if(!Array.isArray(sample)||sample.length!==2||!sample.every(Number.isFinite))continue;
  const [t,v]=sample;
  if(v<0)throw new Error(`${name} 必须为非负有限值`);
  if(v===0&&t!==0&&t!==1)throw new Error(`${name} 在路径内部必须始终为正；只有脊线端点可以为 0，此时以该路径点做点收尾，不能在中途把截面收到 0`);
 }
}
export function sampleLaw(value,t,fallback,name){
 if(value===undefined)return fallback;
 if(typeof value==='number')return value;
 const samples=value?.samples;if(value?.kind!=='spline'||!Array.isArray(samples)||samples.length<2||samples.some(s=>!Array.isArray(s)||s.length!==2||!s.every(Number.isFinite)||s[0]<0||s[0]>1))throw new Error(`${name} 须为数字或含 [t,value] 的 spline.samples`);
 const ordered=samples.toSorted((a,b)=>a[0]-b[0]);if(ordered.some((s,i)=>i&&s[0]<=ordered[i-1][0]))throw new Error(`${name}.samples 的 t 必须严格递增`);
 if(t<=ordered[0][0])return ordered[0][1];if(t>=ordered.at(-1)[0])return ordered.at(-1)[1];
 let i=1;while(ordered[i][0]<t)i++;const a=ordered[i-1],b=ordered[i],f=(t-a[0])/(b[0]-a[0]);return a[1]+(b[1]-a[1])*f;
}
function interpolate(points,t,kind){const scaled=t*(points.length-1),i=Math.min(points.length-2,Math.floor(scaled)),f=scaled-i;
 if(kind!=='bspline')return points[i].map((v,j)=>v*(1-f)+points[i+1][j]*f);
 const p0=points[Math.max(0,i-1)],p1=points[i],p2=points[i+1],p3=points[Math.min(points.length-1,i+2)];
 return p1.map((_,j)=>.5*((2*p1[j])+(-p0[j]+p2[j])*f+(2*p0[j]-5*p1[j]+4*p2[j]-p3[j])*f*f+(-p0[j]+3*p1[j]-3*p2[j]+p3[j])*f*f*f));
}
function samplePolylineByLength(points,fractions){
 const cumulative=[0],tangents=[],bisectors=[];
 for(let i=1;i<points.length;i++){
  const delta=points[i].map((x,j)=>x-points[i-1][j]),length=norm(delta);
  const end=cumulative.at(-1)+length;
  if(!Number.isFinite(end)||end<=cumulative.at(-1))throw new Error('脊线折线段弧长无效');
  const tangent=unit(delta);
  if(i>1){
   // Check every corner, even when the station budget skips this vertex.
   const sum=tangent.map((x,j)=>x+tangents.at(-1)[j]);
   if(norm(sum)<1e-10)throw new Error('脊线折线在点 '+(i-1)+' 反向重合，无法确定角平分线');
   bisectors[i-1]=unit(sum);
  }
  cumulative.push(end);
  tangents.push(tangent);
 }
 const totalLengthMm=cumulative.at(-1);
 const frames=fractions.map(s=>{
  const distance=s*totalLengthMm;
  const vertex=cumulative.findIndex(d=>Math.abs(d-distance)<=8*Number.EPSILON*Math.max(d,distance));
  if(vertex>=0)return {centerMm:[...points[vertex]],normal:bisectors[vertex]??(vertex===0?tangents[0]:tangents.at(-1))};
  const i=cumulative.findIndex(d=>d>distance)-1;
  const normal=tangents[i],centerMm=points[i].map((x,j)=>x+(distance-cumulative[i])*normal[j]);
  return {centerMm,normal};
 });
 return {totalLengthMm,frames};
}
function parameters(count,distribution,points){
 if(!Number.isInteger(count)||count<2||count>64)throw new Error('脊线 stations.count 须为 2–64');
 if(distribution==='uniform'||distribution==='arcLength')return Array.from({length:count},(_,i)=>i/(count-1));
 if(distribution!=='curvature')throw new Error('stations.distribution 须为 uniform、curvature 或 arcLength');
 const seg=points.slice(1).map((p,i)=>dist(p,points[i]));let cumulative=[0];for(const d of seg)cumulative.push(cumulative.at(-1)+d);
 const curv=[0];for(let i=1;i<points.length-1;i++){const a=unit(points[i].map((v,j)=>v-points[i-1][j])),b=unit(points[i+1].map((v,j)=>v-points[i][j]));curv.push(Math.acos(Math.max(-1,Math.min(1,dot(a,b))))); }curv.push(0);
 const density=cumulative.map((d,i)=>d+curv.slice(0,i+1).reduce((s,x)=>s+x,0)*Math.max(cumulative.at(-1),1));const max=density.at(-1);
 return Array.from({length:count},(_,k)=>{const target=max*k/(count-1);let i=1;while(density[i]<target&&i<density.length-1)i++;const f=(target-density[i-1])/(density[i]-density[i-1]||1);return (cumulative[i-1]*(1-f)+cumulative[i]*f)/cumulative.at(-1);});
}
function preserveLawKnots(base,params){
 const knots=spineLawKnots(params),required=new Set(knots);
 const result=base.slice();
 for(const t of knots){
  if(result.includes(t))continue;
  let index=-1,distance=Infinity;
  for(let i=1;i<result.length-1;i++)if(!required.has(result[i])&&Math.abs(result[i]-t)<distance){index=i;distance=Math.abs(result[i]-t);}
  result[index]=t;
 }
 return {parameters:result.sort((a,b)=>a-b),knots};
}
function defaultSpineWidth(params){
 // pathType:spine historically defaulted to a 10 mm section. Honor the shared
 // curveSweep radius / sectionWidth / sectionSize so agents are not given a
 // silently oversized solid when they pass section:"round", radius:….
 if(Number.isFinite(params.radius)&&params.radius>0)return 2*params.radius;
 if(Number.isFinite(params.sectionWidth)&&params.sectionWidth>0)return params.sectionWidth;
 if(Number.isFinite(params.sectionSize)&&params.sectionSize>0)return params.sectionSize;
 return 10;
}
function defaultSpineDepth(params,widthMm){
 if(Number.isFinite(params.radius)&&params.radius>0)return 2*params.radius;
 if(Number.isFinite(params.sectionDepth)&&params.sectionDepth>0)return params.sectionDepth;
 return widthMm;
}
function nearestProfile(law,t){
 // Sorted stations bracket the query. Subtracting the two gaps separately
 // makes 0.2 appear closer to 0.3 than 0.1. An exact knot takes precedence
 // even if its neighbour differs by just one representable value.
 const right=law.findIndex(([s])=>s>=t);
 if(right<0)return law.at(-1)[1];
 if(!right||law[right][0]===t)return law[right][1];
 const middle=(law[right-1][0]+law[right][0])/2;
 return law[t-middle<=Number.EPSILON*Math.max(t,middle)?right-1:right][1];
}
export function buildSpineLoft(params,cad){
 // Recipes saved before rollMode retain the original per-station rotation.
 const rollMode=params.rollMode??'incremental';
 if(!['absolute','incremental'].includes(rollMode))throw new Error('rollMode 须为 absolute 或 incremental');
 const spine=params.spine,points=spine?.pointsMm;if(!Array.isArray(points)||points.length<2||points.length>128||!points.every(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite)))throw new Error('spine.pointsMm 须为 2–128 个有限 XYZ 点');
 if(spine.kind!==undefined&&!['polyline','bspline'].includes(spine.kind))throw new Error('spine.kind 须为 polyline 或 bspline');
 for(let i=1;i<points.length;i++){
  const d=dist(points[i],points[i-1]);
  if(!Number.isFinite(d))throw new Error('脊线点间距须为有限值');
  if(d<1e-8)throw new Error('脊线相邻点不得重合');
 }
 const count=params.stations?.count??32,distribution=params.stations?.distribution??'uniform';
 const baseParameters=parameters(count,distribution,points),up=params.upHint??[0,0,1];
 if(!Array.isArray(up)||up.length!==3||!up.every(Number.isFinite)||norm(up)<1e-9)throw new Error('upHint 须为非零有限 XYZ');
 if(distribution==='arcLength'&&params.tolerance!==undefined&&(!Number.isFinite(params.tolerance)||params.tolerance<1e-5||params.tolerance>.5))throw new Error('样条公差必须在0.00001至0.5毫米之间');
 assertInteriorLawPositive(params.widthLaw,'widthLaw');assertInteriorLawPositive(params.depthLaw,'depthLaw');
 const lawSampling=params.lawSampling??'stations';
 if(!['stations','preserveKnots'].includes(lawSampling))throw new Error('lawSampling 须为 stations 或 preserveKnots');
 const sampling=lawSampling==='preserveKnots'?preserveLawKnots(baseParameters,params):{parameters:baseParameters,knots:[]},ts=sampling.parameters;
 let spineEdge=null;
 if(spine.kind==='bspline'&&points.length>2)spineEdge=cad.makeBSplineApproximation(points,{tolerance:params.tolerance??.01});
 const centerAt=t=>{if(!spineEdge)return interpolate(points,t,'polyline');const p=spineEdge.pointAt(t);try{return typeof p?.toTuple==='function'?p.toTuple():[p.x,p.y,p.z]}finally{dispose(p)}};
 const legacyFrame=t=>{
  const centerMm=centerAt(t),eps=Math.min(1e-4,Math.max(1e-7,.25/(points.length-1))),a=centerAt(Math.max(0,t-eps)),b=centerAt(Math.min(1,t+eps));
  return {centerMm,normal:unit(b.map((v,i)=>v-a[i]))};
 };
 try{
 // t remains the law coordinate. Only arcLength maps it to travelled
 // distance, after the fixed station budget has reserved the law knots.
 const arc=distribution==='arcLength'?(spineEdge?sampleSplineByLength(spineEdge,cad.getOC(),ts):samplePolylineByLength(points,ts)):null;
 const stations=[],tipCaps={};let previousTangent=null,previousWidth=null;
 for(const [index,t] of ts.entries()){
  const {centerMm,normal}=arc?arc.frames[index]:legacyFrame(t);
  let width;if(!previousTangent){width=cross(up,normal);if(norm(width)<1e-8){const axes=[[1,0,0],[0,1,0],[0,0,1]].toSorted((a,b)=>Math.abs(dot(a,normal))-Math.abs(dot(b,normal)));width=cross(axes[0],normal);}width=unit(width);}else{const axis=cross(previousTangent,normal),s=norm(axis),c=Math.max(-1,Math.min(1,dot(previousTangent,normal)));width=s<1e-9?(c<0?previousWidth.map(v=>-v):previousWidth):rotate(previousWidth,axis.map(v=>v/s),Math.atan2(s,c));
   width=unit(width.map((v,i)=>v-normal[i]*dot(width,normal)));if(norm(width)<1e-8)throw new Error('脊线转折处无法构造稳定的旋转最小标架');}
  const roll=sampleLaw(params.rollLawDeg,t,0,'rollLawDeg');
  if(!Number.isFinite(roll))throw new Error('rollLawDeg 必须为有限角度');
  const rolledWidth=unit(rotate(width,normal,roll*Math.PI/180));
  const widthMm=sampleLaw(params.widthLaw,t,defaultSpineWidth(params),'widthLaw'),depthMm=sampleLaw(params.depthLaw,t,defaultSpineDepth(params,widthMm),'depthLaw');
  if(!Number.isFinite(widthMm)||!Number.isFinite(depthMm)||widthMm<0||depthMm<0)throw new Error('widthLaw/depthLaw 必须为非负有限值');
  const atTip=t===ts[0]||t===ts.at(-1);
  if(widthMm===0||depthMm===0){
    if(!atTip)throw new Error('widthLaw/depthLaw 在路径内部必须始终为正；只有脊线端点可以为 0，此时以该路径点做点收尾，不能在中途把截面收到 0');
    const side=t===ts[0]?'start':'end',key=`${side}Cap`,existing=params[key];
    if(existing?.kind&&!['flat','point'].includes(existing.kind))throw new Error(`端点截面为 0 时不能再使用 ${key}.kind=${existing.kind}；零深度端点会在该路径点生成 point 收尾`);
    if(existing?.kind==='point'&&existing.pointMm&&dist(existing.pointMm,centerMm)>1e-6)throw new Error(`${key}.pointMm 必须与零深度端点的路径坐标重合`);
    tipCaps[key]={kind:'point',pointMm:centerMm};
  }else{
    const profileLaw=params.profileLaw;if(profileLaw!==undefined&&(!Array.isArray(profileLaw)||profileLaw.length<2||profileLaw.length>64||profileLaw.some((item,i)=>!Array.isArray(item)||item.length!==2||!Number.isFinite(item[0])||item[0]<0||item[0]>1||!item[1]||typeof item[1]!=='object'||(i&&item[0]<=profileLaw[i-1][0]))))throw new Error('profileLaw 须为 t 严格递增且位于 0..1 的 [[t,profile], ...]');let profile;
    if(profileLaw)profile=nearestProfile(profileLaw,t);
    stations.push({centerMm,normal,widthDirection:rolledWidth,widthMm,depthMm,t,...(profile?{profile}:{})});
  }
  previousTangent=normal;
  previousWidth=rollMode==='absolute'?width:rolledWidth;
 }
 if(stations.length<2)throw new Error('零深度端点之外至少还需要两个正截面，才能生成点收尾的刀具');
 // New all-ellipse sweeps keep the frame-defined seams, as in CommandService.
 // Native compatibility can reorder twisting ellipses or fail during Build.
 const orderedEllipses=arc&&(params.profileLaw===undefined||params.profileLaw.every(([,p])=>p.kind==='ellipse'));
 const autoAlign=orderedEllipses&&params.autoAlign===undefined?false:params.autoAlign;
 const rail=checksSpineCoverage(params)?{edge:spineEdge,lengthMm:arc.totalLengthMm,pipe:usesSpinePipe(params)}:null;
 const transition=spinePlateauTransition(params,stations);
 const result=buildSectionCurveLoft({...params,...tipCaps,pathType:'sections',stations,autoAlign},cad,rail,transition);
 const sections=result.loftReport.stationsResolved;
 // Round caps add equally many sections at each rounded end; point caps
 // add vertices only. Report the actual in-plane seam rotation without
 // feeding it into the next rotation-minimizing frame.
 const first=params.startCap?.kind==='round'?(sections.length-stations.length)/(params.endCap?.kind==='round'?2:1):0;
 result.loftReport={...result.loftReport,spineSolveVersion:2,
  spineFrames:stations.map((s,i)=>{
   const {startAngleDeg,directionSign}=sections[first+i];
   const widthDirection=startAngleDeg===0?s.widthDirection:
     unit(rotate(s.widthDirection,s.normal,directionSign*startAngleDeg*Math.PI/180));
   return {i,t:s.t,...(arc?{distanceMm:s.t*arc.totalLengthMm}:{}),
    centerMm:s.centerMm,widthMm:s.widthMm,depthMm:s.depthMm,normal:s.normal,widthDirection};
  }),
  lawSampling,spineSampling:{coordinateSpace:'operation-local-before-placement',requestedCount:count,
   generatedCount:ts.length,requiredKnots:sampling.knots,...(arc?{distribution,totalLengthMm:arc.totalLengthMm}:{})},
  spineKind:spineEdge?'bspline':'polyline',rollMode,zeroEndDepth:{start:!!tipCaps.startCap,end:!!tipCaps.endCap},
  tipPoints:{start:tipCaps.startCap?.pointMm??null,end:tipCaps.endCap?.pointMm??null}};
 return result;
 }finally{dispose(spineEdge)}
}
