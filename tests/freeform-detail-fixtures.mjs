import {normalizeOperationParams} from '../src/operation-registry.js';
import {recordTimeline} from '../src/document-timeline.js';

export const mild={index:2,liftMm:.5,curlMm:.18,deflectMm:.12,falloff:1};
const protect={centerHole:true,bottom:true,outline:true};
const raised={enabled:true,protect,petals:[mild]};
const staggered={enabled:true,protect,petals:[
  {index:0,liftMm:-.22,curlMm:.14,deflectMm:-.2,falloff:.75},
  {index:1,liftMm:.12,curlMm:.1,deflectMm:.1,falloff:1.3},mild,
  {index:3,liftMm:-.33,curlMm:-.08,deflectMm:.2,falloff:1.4},
]};
const thickened={enabled:true,protect,offsets:[
  {parent:'3:19:20:4',u:0,v:.5,deltaMm:[0,0,.38]},
  {parent:'4:20:21:5',u:0,v:0,deltaMm:[0,0,.75]},
  {parent:'4:20:21:5',u:0,v:.5,deltaMm:[0,0,.38]},
]};
function part(id,cage,detailLayer,conversionMode='exactRegular'){
  const params=normalizeOperationParams('subdBody',{cage,conversionMode,sampleDepth:4,fitGrid:9,
    fittingTolerance:.02,sewingTolerance:.02,...(detailLayer?{detailLayer}:{})});
  return {version:4,documentId:id,imports:{},binaryAssets:{},features:[{id:'form',op:'subdBody',params,refs:[]}]};
}
function flower(widthMm,layer) {
  return part('detail-flower',{template:'naturalFlower',shapeVersion:2,widthMm,lengthMm:25,thicknessMm:5.8},layer);
}
function frame(layer){
  return part('detail-frame',{template:'irregularFrame',widthMm:35,lengthMm:25,sectionWidthMm:4,thicknessMm:4},layer);
}
function change(previous,next,label){
  return recordTimeline(previous,structuredClone(next),{label});
}

export function detailProducts(){
  const plain=flower(25);
  const light=change(plain,flower(25,raised),'单瓣轻卷');
  const varied=change(plain,flower(25,staggered),'四瓣错落');
  const wide=change(light,flower(28,raised),'基形改宽');
  const disabled=change(wide,flower(28,{...raised,enabled:false}),'关闭局部细节层');
  const thick=change(frame(),frame(thickened),'局部增厚');
  const drilled=structuredClone(thick);
  drilled.features.push({id:'bore',op:'hole',refs:['form'],params:normalizeOperationParams('hole',
    {radius:.6,depth:10,x:0,y:10.5,z:-2,axis:'Z',direction:1})});
  return {plain,light,varied,wide,wideBase:flower(28),disabled,frameBase:frame(),thick,
    bored:change(thick,drilled,'钻 Ø1.2 通孔'),
    moon:part('detail-moon',{template:'crescentMoon'},undefined,'adaptiveStrict')};
}
