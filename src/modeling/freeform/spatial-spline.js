import {curveReader,dot,tuple,unit,distance,fail,joinMm,maxDistance,resolvePoint,scope,splineEdge,validShape} from './exact-input.js';

export function buildSpatialSpline(sources,params,cad) {
  const {hold,close}=scope(), oc=cad.getOC();
  try {
    const {closed,method}=params, toleranceMm=params.toleranceMm??0.01, cache=new Map();
    const points=params.points.map(point=>resolvePoint(sources,point,oc,hold,cache));
    if (points.length<(closed?3:2) || points.some((p,i)=>points.slice(0,i).some(q=>distance(p,q)<=joinMm))) {
      fail('FREEFORM_CURVE','请输入有顺序且互不重复的点，闭合曲线请省略重复的首点。');
    }
    if (closed && method==='fit') fail('FREEFORM_CURVE','闭合样条请选择过点插值。');
    const endpointTangents=params.endpointTangents?.map(unit);
    if(endpointTangents?.length&&(closed||method!=='interpolate'||endpointTangents.length!==2||endpointTangents.some(t=>!t))){
      fail('FREEFORM_CURVE','首尾切向仅适用于开放插值样条，请提供两个非零向量。');
    }
    const edge=splineEdge(points,{closed,endpointTangents,fitTolerance:method==='fit'?toleranceMm/2:undefined},cad,hold);
    const deviationMm=maxDistance(points,edge,cad);
    if (!validShape(edge,oc) || !(deviationMm<=(method==='fit'?toleranceMm:joinMm))) {
      fail('FREEFORM_TOLERANCE','样条未通过有效性或距离检查。');
    }
    const tangentAnglesDeg=[];
    if(endpointTangents?.length){
      const r=curveReader(edge,oc,hold),p=hold(new oc.gp_Pnt()),d=hold(new oc.gp_Vec());
      endpointTangents.forEach((t,i)=>{
        r.curve.D1(i?r.last:r.first,p,d);
        const actual=unit(tuple(d)),cos=actual&&dot(actual,t);
        if(!(cos>=1-1e-8))fail('FREEFORM_TOLERANCE','生成样条的端点切向偏差过大。');
        tangentAnglesDeg.push(Math.acos(Math.min(1,cos))*180/Math.PI);
      });
    }
    const result=edge.clone();
    result.freeformReport={method,closed,pointCount:points.length,deviationMm,toleranceMm};
    if(tangentAnglesDeg.length)result.freeformReport.tangentAnglesDeg=tangentAnglesDeg;
    return result;
  } finally {close();}
}
