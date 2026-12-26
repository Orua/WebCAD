
import {scope,tuple,add,sub,scale,lerp,dot,cross,norm,unit,distance} from '../modeling/freeform/exact-input.js';
import {buildSplineFace,makeParameterSpline,parameterWire,precisionFailure,sewLocalSolid} from './local-region.js';
import {fitCubicSpans} from './precision-fit.js';
import {alignEdgePcurve,edgeSupportSampler} from './repair-pcurve.js';
import {withCutWindow} from './surface-window.js';
import {assembleWindowTopology} from './window-topology.js';

const fail=(message,details)=>precisionFailure('WORKBENCH_WINDOW_CONTACT_FAILED',message,details);
const angle=(a,b)=>a&&b?Math.atan2(norm(cross(a,b)),Math.abs(dot(a,b)))*180/Math.PI:Infinity;
const project=(v,n)=>sub(v,scale(n,dot(v,n)));
const blend=t=>t*t*(3-2*t);

function nativeSurface(surface,oc,hold){
  const p=hold(new oc.gp_Pnt()),du=hold(new oc.gp_Vec()),dv=hold(new oc.gp_Vec());
  return uv=>{
    surface.D1(...uv,p,du,dv);
    const a=tuple(du),b=tuple(dv);
    return {point:tuple(p),normal:unit(cross(a,b)),direction:([u,v])=>add(scale(a,u),scale(b,v))};
  };
}

function apertureTrack(entry,limits,oc,hold){
  const {edge,carrier,retained,map}=entry;
  const reader=edgeSupportSampler(edge,retained,oc,hold);
  const actualSupport=nativeSurface(hold(oc.BRep_Tool.Surface(retained.wrapped)),oc,hold);
  const tool=hold(new oc.BRepAdaptor_Curve2d(edge.wrapped,carrier.wrapped));
  const q=hold(new oc.gp_Pnt2d()),d1=hold(new oc.gp_Vec2d());
  const a=tool.FirstParameter(),b=tool.LastParameter();
  const fixed=map.findIndex(([u,v])=>u===0&&v===0);
  if(fixed<0||map.filter(([u,v])=>u===0&&v===0).length!==1)fail('修边带需要定位在补面参数矩形的实际边界上。');
  const clamped=map[fixed][2];
  if(limits[fixed].every(x=>Math.abs(clamped-x)>1e-9))fail('裁线定位不在当前补面边界。');
  const uv=t=>{
    tool.D0(a+(b-a)*t,q);
    return map.map(([x,y,z],i)=>{
      const p=x*q.X()+y*q.Y()+z;
      if(p<limits[i][0]-1e-7||p>limits[i][1]+1e-7)fail('实际裁线越过补面参数域。',{axis:i,parameter:p});
      return Math.max(limits[i][0],Math.min(limits[i][1],p));
    });
  };
  const path=t=>{
    const parameter=reader.from+(reader.to-reader.from)*t;
    const sample=reader.solve(parameter),normal=unit(cross(sample.du,sample.dv));
    if(!normal||!sample.dUv)fail('裁线上的实际支撑面或同参切向无定义。',{parameter});
    // A Boolean section spline can have an accurate position and a measurable
    // out-of-surface tangent. Read both position and tangent on the retained support.
    const edgeTangent=add(scale(sample.du,sample.dUv[0]),scale(sample.dv,sample.dUv[1]));
    return {uv:uv(t),point:sample.point,normal,supportGapMm:sample.gap,parameter,edgeTangent,supportUv:sample.uv,dSupportUv:sample.dUv};
  };
  const p0=path(0),p1=path(1);
  const varying=1-fixed, count=64;
  const direction=Math.sign(p1.uv[varying]-p0.uv[varying]),samples=Array.from({length:count+1},(_,i)=>direction*uv(i/count)[varying]);
  if(!direction||samples.slice(1).some((v,i)=>v<samples[i]-1e-9))fail('裁线的有向参数在补面边界上发生折回。');
  // The cutter has a useful monotone chart even when the generated section
  // curve moves almost discontinuously in its own BRep parameter.
  const qSpeed=p1.uv[varying]-p0.uv[varying];
  const withVelocity=(at,t)=>{
    tool.D1(a+(b-a)*t,q,d1);
    const [x,y]=map[varying],speed=(x*d1.X()+y*d1.Y())*(b-a);
    const tau=(reader.to-reader.from)*qSpeed/speed;
    const velocity=Number.isFinite(tau)&&Math.abs(tau)<1e7?scale(at.edgeTangent,tau):undefined;
    return {...at,velocity,supportVelocity:velocity&&scale(at.dSupportUv,tau),uvVelocity:varying===0?[qSpeed,0]:[0,qSpeed]};
  };
  const physical=t=>{
    if(t===0)return withVelocity(p0,0);
    if(t===1)return withVelocity(p1,1);
    const target=samples[0]+t*(samples.at(-1)-samples[0]);
    const index=samples.findIndex(value=>value>=target);
    let a=(index-1)/count,b=index/count;
    for(let i=0;i<45;i++){
      const m=(a+b)/2;
      if(direction*uv(m)[varying]<target)a=m;
      else b=m;
    }
    const at=path((a+b)/2);
    if(Math.abs(direction*at.uv[varying]-target)>1e-8)fail('实际裁线的有向参数无法连续逆解。',{target,parameter:at.parameter});
    at.uv[varying]=target*direction;
    return withVelocity(at,(a+b)/2);
  };
  return {...entry,path:physical,fixed,p0,p1,actualSupport};
}

function reverseTrack(row){
  return {...row,p0:row.p1,p1:row.p0,path:t=>{
    const at=row.path(1-t);
    return {...at,velocity:at.velocity&&scale(at.velocity,-1),supportVelocity:at.supportVelocity&&scale(at.supportVelocity,-1),uvVelocity:scale(at.uvVelocity,-1)};
  }};
}

function orderedTracks(tracks,tol){
  const remaining=tracks.slice(1),ordered=[tracks[0]];
  while(remaining.length){
    const last=ordered.at(-1).p1;
    const next=remaining.findIndex(row=>distance(row.p0.point,last.point)<=tol||distance(row.p1.point,last.point)<=tol);
    if(next<0)fail('真实裁线无法排成一个闭合且有向的边界环。');
    const [row]=remaining.splice(next,1);
    const forward=distance(row.p0.point,last.point)<=tol;
    ordered.push(forward?row:reverseTrack(row));
  }
  if(distance(ordered[0].p0.point,ordered.at(-1).p1.point)>tol)fail('真实裁线的端点未闭合。');
  const area=ordered.reduce((value,{p0:{uv:a},p1:{uv:b}})=>value+a[0]*b[1]-a[1]*b[0],0);
  if(Math.abs(area)<1e-10)fail('参数边界没有可定向的开口。');
  return area>0?ordered:ordered.reverse().map(reverseTrack);
}


function finishCorner(left,right,inside,seed,maxAngle){
  const outerPoint=lerp(left.point,right.point,.5),outerUv=lerp(left.uv,right.uv,.5);
  const innerUv=inside(outerUv),original=seed(outerUv);
  const reference=original.direction(sub(innerUv,outerUv));
  const supportAngleDeg=angle(left.normal,right.normal);
  let outer=project(reference,left.normal);
  if(supportAngleDeg>maxAngle){
    const direction=unit(cross(left.normal,right.normal));
    if(!direction)fail('支撑折线未能确定共同的端点切向。',{uv:outerUv,supportAngleDeg});
    outer=scale(direction,dot(direction,reference));
    if(norm(outer)<norm(reference)*.02)fail('边带的参数方向无法延续真实支撑折线。',{
      uv:outerUv,pointMm:outerPoint,supportAngleDeg,projection:norm(outer)/norm(reference)});
  }
  return {outerPoint,outerUv,innerUv,outer,supportAngleDeg};
}

const widthSpans=4;
const widthKnots=Array.from({length:widthSpans+1},(_,i)=>i/widthSpans);
const count=3*widthSpans+1,lastRow=(count-1)*3,supportCol=count*3;

function bandEvaluator(rail,corners,inside,seed,{toleranceMm:tolerance,maxNormalAngleDeg,widthFitToleranceMm}){
  const get=t=>{
    const at=rail.path(t),outerUv=at.uv,innerUv=inside(outerUv),target=seed(outerUv);
    if(at.supportGapMm>tolerance/4)fail('真实裁线与保留支撑面无法在原几何位置对齐。',{
      parameter:at.parameter,pointMm:at.point,projectedGapMm:at.supportGapMm,toleranceMm:tolerance});
    return {p:at.point,outerUv,innerUv,outer:project(target.direction(sub(innerUv,outerUv)),at.normal),
      normal:at.normal,supportGapMm:at.supportGapMm,velocity:at.velocity,uvVelocity:at.uvVelocity,
      supportUv:at.supportUv,supportVelocity:at.supportVelocity};
  };
  const ends=[get(0),get(1)],memo=new Map();
  function sample(t){
    if(memo.has(t))return memo.get(t);
    const base=get(t);
    for(const [i,end] of ends.entries()){
      const d=i?1-t:t;
      if(d<.18)base.outer=add(base.outer,scale(project(sub(corners[i].outer,end.outer),base.normal),blend(1-d/.18)));
    }
    if(t===0||t===1){
      const k=corners[t];
      Object.assign(base,{p:k.outerPoint,outerUv:k.outerUv,innerUv:k.innerUv,outer:k.outer});
    }
    const dir=sub(base.innerUv,base.outerUv);
    const initial=seed(base.outerUv),target=seed(base.innerUv);
    if(!target.normal||norm(base.outer)<1e-8)fail('边带或内引导面的过渡切向不成立。',{parameter:t});
    const shift=sub(base.p,initial.point),velocity=sub(base.outer,initial.direction(dir));
    const across=r=>{
      const r2=r*r,r3=r2*r,r4=r3*r,r5=r4*r;
      const guide=seed(lerp(base.outerUv,base.innerUv,r));
      const f=1-10*r3+15*r4-6*r5,g=r-6*r3+8*r4-3*r5;
      const df=-30*r2+60*r3-30*r4,dg=1-18*r2+32*r3-15*r4;
      return {
        point:add(guide.point,add(scale(shift,f),scale(velocity,g))),
        direction:add(guide.direction(dir),add(scale(shift,df),scale(velocity,dg))),
      };
    };
    const controls=[];
    const nodes=widthKnots.map(across);
    nodes.slice(1).forEach((item,i)=>{
      const before=nodes[i],h=1/(3*widthSpans);
      if(!i)controls.push(...before.point);
      controls.push(...add(before.point,scale(before.direction,h)),...sub(item.point,scale(item.direction,h)),...item.point);
    });
    const chartVelocity=sub(inside(base.uvVelocity),inside([0,0]));
    controls.push(...base.supportUv);
    const cached={...base,q:target.point,innerNormal:target.normal,innerVelocity:target.direction(chartVelocity),controls};
    memo.set(t,cached);
    return cached;
  }
  const evaluate=t=>sample(t).controls;
  const derivative=t=>{
    const h=1e-5;
    let derivative;
    if(t>h&&t<1-h)derivative=scale(sub(evaluate(t+h),evaluate(t-h)),.5/h);
    else {
      const sign=t<=h?1:-1,w=[-25,48,-36,16,-3];
      derivative=scale(w.reduce((v,a,i)=>add(v,scale(evaluate(t+sign*h*i),a)),Array(supportCol+2).fill(0)),sign/(12*h));
    }
    const exact=sample(t);
    if(exact.velocity)derivative.splice(0,3,...exact.velocity);
    derivative.splice(lastRow,3,...exact.innerVelocity);
    if(exact.supportVelocity)derivative.splice(supportCol,2,...exact.supportVelocity);
    return derivative;
  };
  const error=(t,poles,along)=>{
    const r=sample(t),p=poles.slice(0,3),q=poles.slice(lastRow,supportCol);
    const normal0=unit(cross(along.slice(0,3),sub(poles.slice(3,6),p)));
    const normal1=unit(cross(along.slice(lastRow,supportCol),sub(q,poles.slice(lastRow-3,lastRow))));
    const contactError=Math.max(distance(r.p,p),distance(r.q,q));
    const angularError=Math.max(angle(normal0,r.normal),angle(normal1,r.innerNormal));
    const widthError=Math.max(...widthKnots.slice(1,-1).map((_,i)=>{
      const index=9*(i+1);
      return distance(poles.slice(index,index+3),r.controls.slice(index,index+3));
    }));
    const bindingError=distance(rail.actualSupport(poles.slice(supportCol)).point,p);
    return Math.max(contactError/(tolerance/10),bindingError/(tolerance/5),widthError/widthFitToleranceMm,angularError/maxNormalAngleDeg);
  };
  return {evaluate,derivative,error,sample};
}

function fitBand(rail,corners,inside,seed,params,oc,cad,hold){
  const evaluator=bandEvaluator(rail,corners,inside,seed,params);
  const checks=[.01,.025,.12,.25,.5,.75,.88,.975,.99];
  const result=fitCubicSpans({from:0,to:1,evaluate:evaluator.evaluate,derivative:evaluator.derivative,error:evaluator.error,
    tolerance:1,maxSpans:230,checks});
  if(result.failure)fail('受约束边带在给定预算内未收敛。',result.failure);
  const {axis,poles}=result;
  const ribbon=hold(buildSplineFace(cad,{u:axis,v:{knots:widthKnots,multiplicities:[4,...widthKnots.slice(2).map(()=>3),4],degree:3},
    poles:poles.map(row=>Array.from({length:count},(_,i)=>row.slice(3*i,3*i+3)))}));
  const surface=hold(oc.BRep_Tool.Surface(ribbon.wrapped)),read=nativeSurface(surface,oc,hold);
  const stations=axis.knots.slice(1).flatMap((b,i)=>[.015,.05,.205,.37,.62,.81,.94,.985].map(x=>axis.knots[i]+x*(b-axis.knots[i])));
  let maxGapMm=0,maxContactAngleDeg=0,maxGuideAngleDeg=0,maxGuideGapMm=0,maxShiftMm=0,maxRawSectionGapMm=0;
  for(const t of stations){
    const at=evaluator.sample(t),outer=read([t,0]),inner=read([t,1]);
    maxGapMm=Math.max(maxGapMm,distance(outer.point,at.p));
    maxRawSectionGapMm=Math.max(maxRawSectionGapMm,at.supportGapMm);
    maxContactAngleDeg=Math.max(maxContactAngleDeg,angle(outer.normal,at.normal));
    maxGuideGapMm=Math.max(maxGuideGapMm,distance(inner.point,at.q));
    maxGuideAngleDeg=Math.max(maxGuideAngleDeg,angle(inner.normal,at.innerNormal));
    for(const v of [.125,.25,.375,.5,.625,.75,.875]){
      maxShiftMm=Math.max(maxShiftMm,distance(read([t,v]).point,seed(lerp(at.outerUv,at.innerUv,v)).point));
    }
  }
  const report={maxGapMm,maxRawSectionGapMm,maxContactAngleDeg,maxGuideGapMm,maxGuideAngleDeg,maxShiftMm,spans:axis.knots.length-1,samples:stations.length};
  const supportCurve={poles:poles.map(row=>row.slice(supportCol)),axis};
  return {ribbon,surface,report,supportCurve};
}

function copy(cad,shape,oc,hold){
  const transform=hold(new oc.BRepBuilderAPI_Transform(shape.wrapped,hold(new oc.gp_Trsf()),true,false));
  return hold(cad.cast(hold(transform.Shape())));
}

export function fitCutWindow(cad,[source,tool,patch],params){
  const oc=cad.getOC(), scopeLocal=scope(), hold=scopeLocal.hold;
  const maxNormalAngleDeg=params.maxNormalAngleDeg??.1;
  if(!(patch instanceof cad.Face))fail('受约束开窗需要一张独立引导曲面。');
  try{
    const stock=copy(cad,source,oc,hold),cutter=copy(cad,tool,oc,hold);
    return withCutWindow(cad,[stock,cutter],params,({aperture,retained,findOrigins,toleranceMm})=>{
      const u=oc.BRepTools.UVBounds(patch.wrapped),limits=[[u.UMin,u.UMax],[u.VMin,u.VMax]];
      const surface=hold(oc.BRep_Tool.Surface(patch.wrapped)),seed=nativeSurface(surface,oc,hold);
      const inside=uv=>uv.map((t,i)=>{
        const [a,b]=limits[i],inset=(b-a)*params.insetFractions[i];
        return a+inset+(t-a)*(b-a-2*inset)/(b-a);
      });
      if(aperture.length>40)fail('真实开口的分段数超出边界约束预算。',{segments:aperture.length});
      const rails=orderedTracks(aperture.map(row=>apertureTrack(row,limits,oc,hold)),toleranceMm/2);
      const corners=rails.map((row,i)=>finishCorner(rails[(i+rails.length-1)%rails.length].p1,row.p0,inside,seed,maxNormalAngleDeg));
      const bands=rails.map((row,i)=>{
        try{return fitBand(row,[corners[i],corners[(i+1)%corners.length]],inside,seed,{toleranceMm,maxNormalAngleDeg,widthFitToleranceMm:params.widthFitToleranceMm},oc,cad,hold);}
        catch(error){fail(error.message,{segment:i,uvFrom:row.p0.uv,uvTo:row.p1.uv,...error.details});}
      });
      const report={segmentCount:bands.length,maxSourceCreaseAngleDeg:Math.max(...corners.map(c=>c.supportAngleDeg)),
        segments:bands.map(b=>b.report),
        maxContactGapMm:Math.max(...bands.map(b=>b.report.maxGapMm)),
        maxContactAngleDeg:Math.max(...bands.map(b=>b.report.maxContactAngleDeg)),
        maxGuideGapMm:Math.max(...bands.map(b=>b.report.maxGuideGapMm)),
        maxGuideAngleDeg:Math.max(...bands.map(b=>b.report.maxGuideAngleDeg)),
        maxBandShiftMm:Math.max(...bands.map(b=>b.report.maxShiftMm))};
      if(Math.max(report.maxContactGapMm,report.maxGuideGapMm)>toleranceMm ||
          Math.max(report.maxContactAngleDeg,report.maxGuideAngleDeg)>maxNormalAngleDeg){
        fail('实际分段接缝未达到位置或法向验收限值。',report);
      }
      const guideCurves=corners.map((corner,i)=>makeParameterSpline({
        poles:[corner.innerUv,corners[(i+1)%corners.length].innerUv],
        axis:{knots:[0,1],multiplicities:[2,2],degree:1},
      },oc,hold));
      const wire=parameterWire(guideCurves,surface,oc,hold),make=hold(new oc.BRepBuilderAPI_MakeFace(surface,wire,true));
      if(!make.IsDone())fail('无法从原引导面精确重裁受保护内核。',report);
      const core=hold(cad.cast(hold(make.Face())));
      const patches=[...bands.map(b=>b.ribbon),core];
      let outcome;
      try{
        if(params.sharedTopology){
          outcome=assembleWindowTopology({rails,bands,corners,retained,guide:surface,origin:findOrigins(),toleranceMm,maxNormalAngleDeg,cad,oc,hold});
          return {...outcome,report:{...outcome.report,...report,strictValid:true}};
        }
        for(const {edge,retained} of rails){
          alignEdgePcurve(edge,retained,Math.min(toleranceMm,oc.BRep_Tool.Tolerance(edge.wrapped)),cad,hold);
        }
        outcome=sewLocalSolid(cad,[...retained,...patches],patches,{toleranceMm,maxNormalAngleDeg,strict:true,checkSpaceCurve:true},hold);
      }catch(error){
        fail('边带已拟合，整体接缝或严格边面复验未通过。',{...report,stage:'closed-solid',cause:error.message??String(error),causeDetails:error.details,causeAt:error.stack?.split('\n').slice(0,3)});
      }
      return {...outcome,report:{...outcome.report,...report,strictValid:true}};
    });
  }finally{scopeLocal.close();}
}
