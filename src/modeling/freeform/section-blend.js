import {chart,mergeBasis} from './shared-edge-bridge.js';
import {add,sub,dot,cross,norm,unit,scale,distance,tuple,fail} from './exact-input.js';
import {makeSurface} from '../../workbench/bspline-solid.js';
import {offsetSplineControls} from '../../workbench/precision-fit.js';

function need(ok,message){
  if(!ok)fail('FREEFORM_BRIDGE',message);
}
const value=p=>{try{return tuple(p);}finally{p.delete();}};

function evaluator(oc,hold) {
  const p=hold(new oc.gp_Pnt()),vectors=Array.from({length:5},()=>hold(new oc.gp_Vec()));
  return (surface,u,v)=>{
    surface.D2(u,v,p,...vectors);
    return {p:tuple(p),d:tuple(vectors[0]),dv:tuple(vectors[1]),dd:tuple(vectors[2])};
  };
}

// The first support leaves the return along the thickness axis.
// The second enters the cheek in the projection perpendicular to it.
// Work with derivatives in each support's actual parameter domain.
function section(a,b,options) {
  const axis='XYZ'.indexOf(options.axis),projection=x=>Math.hypot(...x.filter((_,i)=>i!==axis));
  const gap=sub(b.p,a.p);
  const h=options.entry*gap[axis]/a.d[axis],k=options.exit*projection(gap)/projection(b.d);
  need(h>0&&k>0&&Number.isFinite(h+k)&&dot(b.d,gap)>0,'厚度方向或接界顺序不符，请检查第一侧卷面和第二侧主面。');
  return [
    add(a.p,scale(a.d,h)),
    add(a.p,add(scale(a.d,h*(1+options.carry)),scale(a.dd,1.25*h*h))),
    add(b.p,add(scale(b.d,-2*k),scale(b.dd,1.25*k*k))),
    add(b.p,scale(b.d,-k)),
  ];
}

function audit(supports,patch,read,stations,tolerance) {
  let minBend=Infinity,worst,minArea=Infinity,negative=0;
  const seams=[0,1].map(()=>({gapMm:0,angleDeg:0,normalCurvatureDeltaPerMm:0}));
  for(const v of stations){
    let reference=null;
    for(let i=0;i<=80;i++){
      const u=i/80,row=read(patch,u,v);
      const normal=cross(row.d,row.dv),turn=cross(row.d,row.dd);
      const jac=norm(normal);
      need(jac>1e-10&&norm(row.d)>1e-10,'横截面局部退化，未创建过渡面。');
      minArea=Math.min(minArea,jac);
      if(!reference&&norm(turn)>1e-12)reference=turn;
      const bend=(reference&&dot(reference,turn)<0?-1:1)*norm(turn)/norm(row.d)**3;
      if(bend< -1e-8)negative++;
      if(bend<minBend){minBend=bend;worst={along:v,across:u,pointMm:row.p};}
      if(i!==0&&i!==80)continue;
      const side=supports[u],neighbor=read(side.surface,side.at,v);
      const a=unit(normal),b=unit(cross(neighbor.d,neighbor.dv));
      need(a&&b&&dot(row.d,neighbor.d)>0,'接界导数方向错误。');
      const stats=seams[u];
      stats.gapMm=Math.max(stats.gapMm,distance(row.p,neighbor.p));
      stats.angleDeg=Math.max(stats.angleDeg,Math.atan2(norm(cross(a,b)),dot(a,b))*180/Math.PI);
      const k=(q,n)=>dot(q.dd,n)/dot(q.d,q.d);
      stats.normalCurvatureDeltaPerMm=Math.max(stats.normalCurvatureDeltaPerMm,Math.abs(k(row,a)-k(neighbor,b)));
    }
  }
  need(seams.every(s=>s.gapMm<=tolerance&&s.angleDeg<=.02&&s.normalCurvatureDeltaPerMm<=.001),
    '过渡面接界的位置、法向或法曲率复核未通过。');
  if(negative)throw Object.assign(Error('过渡面横截面反弯，最低有符号曲率 '+minBend.toPrecision(4)+' /mm。请检查接界和切向。'),
    {code:'FREEFORM_BRIDGE',details:{minBendPerMm:minBend,worst,negativeSamples:negative}});
  return {method:'section-blend',stations:stations.length,samplesAcross:81,minBendPerMm:minBend,worst,
    minJacobian:minArea,negativeSamples:negative,seams};
}

export function buildSectionBlend(inputs,params,cad,oc,hold) {
  const options=params.sectionBlend;
  need(params.tension===undefined,'单向圆收请使用入口和出口比例，不能同时指定张力。');
  need(inputs.every(x=>x.continuity==='G2')&&!params.match&&!params.sharedTrim,
    '单向圆收只支持两侧 G2 目标，不能同时匹配或退让。');
  const supports=inputs.map(({edge,face},i)=>chart(face,edge,i,cad,oc,hold));
  const [a,b]=supports;
  const A=a.surface,B=b.surface;
  if((a.edgeForward!==b.edgeForward)!==(params.pairing==='reverse'))B.VReverse();
  need([A,B].every(s=>s.NbVPoles()<=480&&s.VDegree()<=12),'接界控制点数或次数超限。');
  mergeBasis(A,B,oc,hold);
  need(A.NbVPoles()<=480,'接界统一后控制点过多。');
  const knots=Array.from({length:A.NbVKnots()},(_,i)=>A.VKnot(i+1));
  const mult=knots.map((_,i)=>A.VMultiplicity(i+1));
  need(knots.every((x,i)=>Math.abs(x-B.VKnot(i+1))<1e-12&&mult[i]===B.VMultiplicity(i+1)),'两侧接界参数无法统一。');
  const read=evaluator(oc,hold),memo=new Map();
  const at=v=>{
    if(!memo.has(v))memo.set(v,section(read(A,a.at,v),read(B,b.at,v),options));
    return memo.get(v);
  };
  const curve=hold(A.UIso(a.at));
  const inner=Array.from({length:4},(_,i)=>offsetSplineControls(curve,v=>[...at(v)[i]],()=>[0,0,0]));
  need(inner.every(Boolean),'接界插值不能稳定求解。');
  const row=(s,i)=>Array.from({length:s.NbVPoles()},(_,j)=>value(s.Pole(i,j+1)));
  const poles=[row(A,A.NbUPoles()),...inner,row(B,1)];
  const patch=hold(makeSurface(cad,{poles,uDegree:5,uKnotUnique:[0,1],uMult:[6,6],
    vDegree:A.VDegree(),vKnotUnique:knots,vMult:mult}));
  const stations=knots.slice(1).flatMap((end,i)=>Array.from({length:8},(_,j)=>knots[i]+(end-knots[i])*j/8));
  stations.push(1);
  const report=audit(supports,patch,read,stations,Math.min(params.toleranceMm??1e-6,1e-6));
  const builder=hold(new oc.BRepBuilderAPI_MakeFace(patch,1e-7));
  need(builder.IsDone(),'过渡面构造失败。');
  const face=cad.cast(builder.Face());
  const max=key=>Math.max(...report.seams.map(seam=>seam[key]));
  face.freeformReport={...report,kind:'section-blend',pairing:params.pairing,sectionBlend:options,
    seamQuality:{maxGapMm:max('gapMm'),maxAngleDeg:max('angleDeg'),
      maxCurvatureDeltaPerMm:max('normalCurvatureDeltaPerMm')}};
  return face;
}
