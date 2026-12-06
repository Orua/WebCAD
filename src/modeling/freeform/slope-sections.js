import {releaseNativeBoolean} from '../io/native-boolean-lifetime.js';
import {fail} from './exact-input.js';

export function shapeVerticalRange(shape) {
  const box = shape.boundingBox;
  try {
    const [min,max] = box.bounds;
    return [min[2]-1,max[2]+1];
  } finally {box.delete();}
}

export function verticalHits(shape, cad, x, y, [bottom,top]) {
  const oc = cad.getOC();
  const ray = cad.makeLine([x,y,top],[x,y,bottom]);
  let section, result;
  try {
    section = new oc.BRepAlgoAPI_Section(shape.wrapped,ray.wrapped,false);
    section.Build();
    if(!section.IsDone())fail('SLOPE_CONTINUE_FAILED','下降截面与曲面的精确相交未完成。');
    result = section.Shape();
    if(result.IsNull())return [];
    const heights = [];
    for(const vertex of cad.iterTopo(result,'vertex')){
      try {
        const point = oc.BRep_Tool.Pnt(vertex);
        try {heights.push(point.Z());} finally {point.delete();}
      } finally {vertex.delete();}
    }
    return heights;
  } finally {
    result?.delete();
    releaseNativeBoolean(section);
    ray.delete();
  }
}

export function sampleSlopeSection(shape, cad, {originMm,directionMm,lengthMm=2,samples=21}) {
  const length = Math.hypot(...directionMm);
  if(!(Math.hypot(directionMm[0],directionMm[1])>1e-9)) {
    fail('PARAM_SCHEMA_INVALID','下降方向须包含非零的 XY 分量。');
  }
  const range = shapeVerticalRange(shape);
  const heightsMm = [], points = [];
  for(let i=0;i<samples;i++){
    const t = lengthMm*i/Math.max(1,samples-1)/length;
    const x = originMm[0]+directionMm[0]*t, y = originMm[1]+directionMm[1]*t;
    const hits = verticalHits(shape,cad,x,y,range), z = hits.length?Math.max(...hits):null;
    heightsMm.push(z);
    points.push([x,y,z]);
  }
  let peakCount=0, ascentSteps=0, comparedSteps=0;
  for(let i=1;i<samples;i++){
    const a=heightsMm[i-1],b=heightsMm[i],c=heightsMm[i+1];
    if(a===null||b===null)continue;
    comparedSteps++;
    if(b>a+.001)ascentSteps++;
    if(Number.isFinite(c)&&b>a+.0001&&b>c+.0001)peakCount++;
  }
  const hitCount=heightsMm.filter(Number.isFinite).length;
  return {method:'exact-vertical-intersection',status:hitCount===samples?'measured':'incomplete',
    points,heightsMm,hitCount,sampleCount:samples,comparedSteps,peakCount,
    hasSecondPeak:peakCount>1?true:hitCount===samples?false:null,ascentSteps,
    monotoneDescent:ascentSteps>0?false:hitCount===samples?true:null};
}
