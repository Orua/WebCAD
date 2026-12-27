import {patternComplexity} from './execution-context.js';
import policy from '../../contracts/services/v1/execution-routing.json' with {type:'json'};
const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
export const EXECUTION_POLICY=freeze(policy);
const finite=value=>Number.isFinite(value)&&value>=0;
const known=value=>finite(value)?value:null;
const count=value=>finite(value)?value:0;
const length=value=>Array.isArray(value)?value.length:0;
export function classifyComplexity({operation,source={},pattern={},params={}}={}){
 const observed=patternComplexity({params}),t=policy.thresholds;
 const metric=name=>Math.max(count(pattern[name]),observed[name]);
 const input={operation,sourceComplexityUnavailable:source.complexityUnavailable===true,preexistingBoundaryRound:source.preexistingBoundaryRound===true,sourceCount:known(source.sourceCount),sourceBytes:known(source.bytes),sourceFaces:known(source.faces),sourceEdges:known(source.edges),sourceHoles:known(source.holes),
  aggregateRegions:Math.max(metric('regions'),count(pattern.aggregateRegions)),patternHoles:metric('holes'),layers:metric('layers'),contourVertices:metric('vertices'),strokes:metric('strokes'),gridPoints:metric('gridPoints'),
  machiningItems:Math.max(length(params.points),length(params.pockets)),patternInstances:count(params.count),selectedEdges:length(params.edgeIds),selectedFaces:length(params.faceIds)};
 // Mesh relief has its own strict facet, vertex, layer and validation budgets.
 if(policy.boundedMeshOperations.includes(operation))return {complex:false,reasons:[],score:0,input:{...input,capacityGate:'bounded-local-mesh-contract'}};
 const reasons=[];let score=0;
 const threshold=(value,limit,reason)=>{score=Math.max(score,count(value)/limit);if(count(value)>=limit)reasons.push(reason);};
 threshold(input.sourceFaces,t.sourceFaces,'source-faces');
 threshold(input.sourceEdges,t.sourceEdges,'source-edges');
 threshold(input.sourceBytes,t.sourceBytes,'source-bytes');
 if(operation==='relief'){
  threshold(input.aggregateRegions,t.aggregateRegions,'pattern-regions');
  threshold(input.patternHoles,t.patternHoles,'pattern-holes');
  threshold(input.contourVertices,t.vertices,'pattern-vertices');
  threshold(input.strokes,t.strokes,'pattern-strokes');
  threshold(input.gridPoints,t.gridPoints,'large-surface-grid');
 }
 if(policy.booleanOperations.includes(operation))threshold(input.sourceCount,t.booleanInputs,'many-boolean-inputs');
 if(operation==='round'&&input.preexistingBoundaryRound){reasons.push('preexisting-round-face-boundary');score=Math.max(score,1);}
 if(policy.unmeasuredSourceOperations.includes(operation)&&input.sourceComplexityUnavailable){reasons.push('changed-or-unmeasured-source');score=Math.max(score,1);}
 if(operation==='relief'){
  const ratio=Math.min(input.layers/t.layers,input.contourVertices/t.layerVertices);score=Math.max(score,ratio);
  if(ratio>=1)reasons.push('relief-layered-contours');
 }
 if(policy.denseMachiningOperations.includes(operation))threshold(input.machiningItems,t.machiningItems,'dense-machining');
 if(policy.patternOperations.includes(operation)){
  threshold(input.patternInstances,t.patternInstances,'large-instance-pattern');
  if(params.outputMode==='fuse')threshold(input.patternInstances,t.fusedInstances,'dense-fused-pattern');
 }
 if(policy.edgeTreatmentOperations.includes(operation)){
  threshold(input.selectedEdges,t.selectedEdges,'dense-edge-treatment');
  threshold(input.selectedFaces,t.selectedFaces,'dense-face-treatment');
  if(params.allEdges===true){reasons.push('whole-body-edge-treatment');score=Math.max(score,1);}
 }
 // This Native relief operation is a multi-stage exact surface reconstruction.
 if(operation==='reliefShoulder'){reasons.push('relief-shoulder');score=Math.max(score,1);}
 return {complex:reasons.length>0,reasons,score,input};
}
