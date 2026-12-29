import {rotateVector,worldPoint} from '../../work-frame.js';
import {pathPatternPlan} from './path-pattern.js';
import {patternOutput} from './pattern-output.js';

const dispose=value=>{try{value?.delete();}catch{}};
function invalid(message){
  throw Object.assign(new Error(message),{code:'GEOMETRY_INVALID'});
}

export function placedPathPattern(params,frame){
  return frame?pathPatternPlan(params,p=>worldPoint(frame,p),v=>rotateVector(frame.quaternion,v)):pathPatternPlan(params);
}

function checkSeed(shape,cad){
  const message='路径阵列要求来源为一个有效封闭实体。';
  if(!cad.isShape3D(shape)||shape.isNull)invalid(message);
  const oc=cad.getOC(),t=oc.TopAbs_ShapeEnum;
  const solids=shape.solids;
  try{
    if(solids.length!==1)invalid(message);
    if(!(shape instanceof cad.Solid)){
      for(const type of [t.TopAbs_SHELL,t.TopAbs_FACE,t.TopAbs_WIRE,t.TopAbs_EDGE,t.TopAbs_VERTEX]){
        const free=new oc.TopExp_Explorer(shape.wrapped,type,t.TopAbs_SOLID);
        try{if(free.More())invalid(message);}finally{free.delete();}
      }
    }
    const checker=new oc.BRepCheck_Analyzer(shape.wrapped,true,false,false);
    try{if(!checker.IsValid())invalid(message);}finally{checker.delete();}
    let shellCount=0;
    for(const shell of cad.iterTopo(shape.wrapped,'shell')){
      try{if(!oc.BRep_Tool.IsClosed(shell))invalid(message);shellCount++;}finally{shell.delete();}
    }
    if(!shellCount)invalid(message);
  }finally{solids.forEach(dispose);}
}

function attachReport(shape,report){
  const solids=shape.solids;
  try{
    const solidCount=solids.length;
    if(solidCount!==(report.outputMode==='compound'?report.count:1))invalid('路径阵列结果的实体数与输出模式不符。');
    shape.pathPatternReport={...report,solidCount};
  }finally{solids.forEach(dispose);}
}

export function restorePathPatternReport(shape,feature){
  attachReport(shape,placedPathPattern(feature.params,feature.placement?.frameSnapshot).report);
}

export function buildPathPattern(shape,params,cad,frame){
  const {axis,report}=placedPathPattern(params,frame);
  checkSeed(shape,cad);
  const origin=report.stations[0].pointMm,instances=[];
  let output;
  try{
    for(const {pointMm,angleDeg} of report.stations){
      let copy=shape.clone();
      try{
        if(angleDeg)copy=copy.rotate(angleDeg,origin,axis);
        copy=copy.translate(pointMm.map((x,i)=>x-origin[i]));
        instances.push(copy);
      }catch(error){dispose(copy);throw error;}
    }
    output=patternOutput(instances,report.outputMode,cad);
    attachReport(output,report);
    return output;
  }catch(error){dispose(output);throw error;}
  finally{instances.forEach(dispose);}
}
