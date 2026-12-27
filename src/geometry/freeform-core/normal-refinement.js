import {measureDenseSeams} from './dense-seams.js';

// Opt-in policy only. Other recipes, in particular historical 'adaptive',
// keep their original witnesses and position-driven acceptance rules.
export function measureNormalTrigger({solid,cad,cage,keys,conversion,inspection,sewingTolerance}) {
  const adaptive=conversion.adaptive;
  const intentionalEdgeIds=keys.flatMap((key,i)=>cage.sharpness.has(key)?[i]:[]);
  const {all,smooth,creases,edges}=measureDenseSeams(solid,cad,{continuity:'G1',intentionalEdgeIds});
  if(!all.measurementComplete||!(all.maxGapMm<=sewingTolerance))throw new Error('缝合后接缝缺样或间隙超出缝合公差。');
  conversion.seams.dense=smooth;
  if(creases.requestedSamples)conversion.seams.designCreases=creases;
  const exceed=edges.filter(e=>e.maxAngleDeg>adaptive.targetAngleDeg);
  if(inspection?.markNormal){
    adaptive.normalTriggers=exceed.map(({edgeId,worstAngle:{t,angleDeg}})=>{
      const key=keys[edgeId];
      inspection.markNormal(key,t);
      return {edgeId,cageEdge:key,t,angleDeg};
    });
  }else if(exceed.length&&!inspection?.refined){
    // A creased cage uses its original fitted faces, without an interpolation
    // plan. Only the smooth joins participate in the angular screen.
    const warning='光顺接缝超过目标夹角，当前控制笼没有可加密的非规则面。';
    if(adaptive.strict)throw new Error(warning);
    adaptive.warning=warning;
  }
}

export function checkNormalRefinement(adaptive) {
  const {before:{dense:a},after:{dense:b},targetAngleDeg,normalTriggers}=adaptive;
  if(!b.measurementComplete||b.requestedSamples!==a.requestedSamples||
      b.maxGapMm>Math.max(1e-9,a.maxGapMm)||b.maxAngleDeg>a.maxAngleDeg||
      (normalTriggers.length&&!(b.maxAngleDeg<a.maxAngleDeg))||b.maxAngleDeg>targetAngleDeg){
    throw new Error('加密后接缝密检未达目标，或角度、间隙劣化。');
  }
}
