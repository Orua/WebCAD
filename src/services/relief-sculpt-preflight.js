import {classifyComplexity} from './execution-router.js';
export function reliefSculptPreflight(feature,{source={}}={}){
 const complexity=classifyComplexity({operation:feature.op,params:feature.params,source});
 return {status:'prechecked',executor:'local',blockers:[],complexity,executionChecksPending:true};
}
