import {add,sub,scale,unit,dot,norm,distance,tuple,curveReader} from './exact-input.js';
import {inspectCut,overlapLength} from './curve-diagnostics.js';
import {edgeOf,need,joinSplines,uniqueEdges} from './construction.js';

function jet(edge,side,{oc,hold}){
  const r=curveReader(edge,oc,hold),p=hold(new oc.gp_Pnt()),v=hold(new oc.gp_Vec()),a=hold(new oc.gp_Vec());
  r.curve.D2(side==='start'?r.first:r.last,p,v,a);
  const t=unit(tuple(v)),acc=tuple(a);
  need(t&&distance(r.at(0),r.at(1))>1e-6,'请选择切向明确的开放边。');
  return {p:tuple(p),t:scale(t,side==='start'?-1:1),k:scale(sub(acc,scale(t,dot(t,acc))),1/v.SquareMagnitude())};
}
function blendCurve(p,ctx){
  const edges=[ctx.edge(p.a),ctx.edge(p.b)];uniqueEdges(edges);
  const a=jet(edges[0],p.endA,ctx),b=jet(edges[1],p.endB,ctx);
  const width=distance(a.p,b.p);
  need(width>1e-6,'两端已重合，请直接拼接或先修剪。');
  function controls(j,other,tension,order){
    const speed=width*tension;
    const d=scale(order==='G0'?unit(sub(other.p,j.p)):j.t,speed);
    const dd=order==='G2'?scale(j.k,speed*speed):[0,0,0];
    return [j.p,add(j.p,scale(d,.2)),add(j.p,add(scale(d,.4),scale(dd,.05)))];
  }
  const curve=ctx.hold(ctx.cad.makeBezierCurve([...controls(a,b,p.scaleA,p.orderA),...controls(b,a,p.scaleB,p.orderB).reverse()]));
  const angles=[],errors=[];
  for(const [side,source,order] of [['start',a,p.orderA],['end',b,p.orderB]]){
    const j=jet(curve,side,ctx);
    const angle=Math.acos(Math.max(-1,Math.min(1,-dot(j.t,source.t))))*180/Math.PI;
    const error=distance(j.k,source.k);
    need((order==='G0'||angle<=.001)&&(order!=='G2'||error<=1e-5),'接点切向或曲率复核失败。','FREEFORM_TOLERANCE');
    angles.push(angle);errors.push(error);
  }
  return {shapes:[curve],report:{lengthMm:curve.length,anglesDeg:angles,curvatureErrorsPerMm:errors}};
}
function extendCurve(p,ctx){
  const edge=ctx.edge(p.source),j=jet(edge,p.end,ctx);
  const k=norm(j.k),length=p.lengthMm;
  let extra;
  if(p.mode==='G2'&&k*length>1e-5){
    need(k*length<2*Math.PI-1e-5,'延伸超过一个密切圆周，请减小长度。');
    const at=t=>add(j.p,add(scale(j.t,Math.sin(t*k)/k),scale(j.k,(1-Math.cos(t*k))/(k*k))));
    extra=ctx.hold(ctx.cad.makeThreePointArc(j.p,at(length/2),at(length)));
  }else{
    need(p.mode!=='G2'||k<=1e-6,'曲率弧过短，无法保证 G2，请增加延伸量。');
    extra=ctx.hold(ctx.cad.makeLine(j.p,add(j.p,scale(j.t,length))));
  }
  const error=Math.abs(length-extra.length);
  need(error<=Math.max(1e-5,length*1e-6),'延伸长度复核失败。','FREEFORM_TOLERANCE');
  const result=p.output==='extension'?{shapes:[extra],report:{lengthMm:extra.length}}:
    joinSplines(p.end==='start'?[extra,edge]:[edge,extra],ctx,'strict');
  Object.assign(result.report,{extensionMm:extra.length,mode:p.mode});
  return result;
}

function splitCurve(p,ctx){
  const {oc,hold,cad}=ctx,edge=ctx.edge(p.source),r=curveReader(edge,oc,hold);
  const raw=oc.BRep_Tool.Curve(edge.wrapped);
  try{
    function parameter(length){
      need(length>1e-6&&length<edge.length-1e-6,'分割位置须位于曲线内部。');
      let lo=r.first,hi=r.last;
      for(let i=0;i<45;i++){
        const mid=(lo+hi)/2,b=new oc.BRepBuilderAPI_MakeEdge(raw.returnValue,r.first,mid);
        try{
          need(b.IsDone(),'无法定位弧长。');
          const part=cad.cast(b.Edge());
          try{if(part.length<length)lo=mid;else hi=mid;}finally{part.delete();}
        }finally{b.delete();}
      }
      return (lo+hi)/2;
    }
    const cuts=(p.positions??[]).map(v=>parameter(p.unit==='fraction'?v*edge.length:v));
    const intersections=[];
    for(const [index,cutter] of (p.cutters??[]).entries()){
      const other=ctx.edge(cutter);uniqueEdges([edge,other]);
      if(p.check==='strict'){
        const overlap=overlapLength(edge,other,ctx);
        const full=Math.abs(overlap-edge.length)<=1e-6&&Math.abs(overlap-other.length)<=1e-6;
        need(overlap<=1e-6,`第 ${index+1} 条分割边与来源${full?'完全重合':'区间重叠'} ${overlap.toPrecision(6)} mm，不能作为离散交点。`);
      }
      const q=hold(new oc.BRepExtrema_DistShapeShape());
      q.LoadS1(edge.wrapped);q.LoadS2(other.wrapped);q.Perform();
      need(q.IsDone()&&q.Value()<1e-6,'分割边未与目标曲线相交。');
      let found=false;
      for(let i=1;i<=q.NbSolution();i++){
        const point=tuple(hold(q.PointOnShape1(i)));
        if(Math.min(distance(point,r.at(0)),distance(point,r.at(1)))<=1e-6)continue;
        const parameter=q.ParOnEdgeS1(i).t;
        if(p.check==='strict')intersections.push({cutterIndex:index,...inspectCut(r,parameter,other,q,i,ctx)});
        cuts.push(parameter);found=true;
      }
      need(found,'分割边未命中曲线内部。');
    }
    need(cuts.length&&cuts.length<=48,'请提供 1–48 个有效的分割位置。');
    cuts.sort((a,b)=>a-b);
    const ts=[r.first,...cuts,r.last];
    const pieces=ts.slice(1).map((t,i)=>{
      need(t-ts[i]>1e-12&&distance(r.atParameter(ts[i]),r.atParameter(t))>1e-6,'分割位置重复或距离过近。');
      return edgeOf(raw.returnValue,ctx,ts[i],t);
    });
    const lengthsMm=pieces.map(q=>q.length),lengthMm=lengthsMm.reduce((a,b)=>a+b,0);
    need(Math.abs(lengthMm-edge.length)<Math.max(1e-5,edge.length*1e-5),'切分总长复核失败。','FREEFORM_TOLERANCE');
    return {shapes:pieces,report:{lengthsMm,lengthMm,edgeCount:pieces.length,...(p.check==='strict'?{intersections}:{})}};
  }finally{raw[Symbol.dispose]();}
}
export const curveOps={blendCurve,extendCurve,splitCurve,joinCurves:(p,ctx)=>joinSplines(p.curves.map(ctx.edge),ctx,p.check)};
