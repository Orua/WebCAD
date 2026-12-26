import {IDENTITY_CONTEXT_SCHEMA} from './page-input-contracts.js';
import {brushes} from './subd-brush-schema.js';

const number={type:'number'};
const index={type:'integer',minimum:0,maximum:255};
const vector={type:'array',minItems:3,maxItems:3,items:number};
const ids={type:'array',uniqueItems:true,maxItems:256,items:index};
const object=(properties,required=[])=>({type:'object',additionalProperties:false,properties,required});
const soft=object({radiusMm:{...number,exclusiveMinimum:0},strength:{...number,minimum:0,maximum:1},
  falloff:{enum:['linear','smooth']},alongNormals:{type:'boolean'}},['radiusMm']);
const axis={enum:['x','y','z']};
const kind=(id,params,required=Object.keys(params))=>object({kind:{const:id},...params},['kind',...required]);
const edit={oneOf:[
  kind('move',{deltaMm:vector,soft},['deltaMm']),
  kind('rotate',{axis:vector,angleDeg:number,pivotMm:vector},['axis','angleDeg']),
  kind('scale',{factors:vector,pivotMm:vector},['factors']),
  ...['insert','slide','subdivide','extrude','crease','weld'].map(id=>kind(id,{amount:number})),
  kind('boundary',{amount:number,axis}),
  kind('symmetry',{amount:number,axis,offsetMm:number},['amount','axis']),
  kind('brush',{stroke:brushes.items})
]};
export const CAGE_EDIT_SCHEMA=object({
  context:{...IDENTITY_CONTEXT_SCHEMA,required:[...IDENTITY_CONTEXT_SCHEMA.required,'expectedRevision']},featureId:{type:'string',minLength:1},pinnedVertexIds:ids,
  selection:object({vertexIds:ids,faceIds:ids,edges:{type:'array',maxItems:256,items:{...ids,minItems:2,maxItems:2}}}),
  edit
},['context','featureId']);
