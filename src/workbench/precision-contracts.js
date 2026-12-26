import {list, object, xyz} from '../modeling/freeform/freeform-contracts.js';

const param = {type:'number', minimum:-1000000, maximum:1000000};
const degree = {type:'integer', minimum:1, maximum:8};
const knotMult = {type:'integer', minimum:1, maximum:9};
const fraction = {type:'number', minimum:0, maximum:1};
const radius = {type:'number', exclusiveMinimum:0, maximum:10000};
const uv = list(param,2,2);
const weights = list({type:'number', exclusiveMinimum:0, maximum:10000},2,256);
const tolerance = {type:'number', minimum:1e-7, maximum:5e-5};
const knotAxis = object({knots:list(param,2,257),multiplicities:list(knotMult,2,257),degree,periodic:{type:'boolean'}},
  ['knots','multiplicities','degree']);
const apertureEdge = object({poles:list(uv,2,256),axis:knotAxis,weights,reversed:{type:'boolean'}},['poles','axis']);
const radiusStation = object({s:fraction,radiusMm:radius});
const radiusEdge = object({fromMm:xyz,toMm:xyz,stations:list(radiusStation,2,32)});

const op = (schema,min,max=min) => Object.freeze({schema,min,max});
export const PRECISION_MODEL_OPERATIONS = Object.freeze({
  splineFace: op(object({poles:list(list(xyz,2,256),2,256),u:knotAxis,v:knotAxis,weights:list(weights,2,256),
    checkSectionsZMm:{...list(param,1,5),uniqueItems:true}},['poles','u','v']),0),
  sphericalPatch: op(object({center:xyz,axis:xyz,xDirection:xyz,radius,latitudeMinDeg:{type:'number',minimum:-90,maximum:90},
    latitudeMaxDeg:{type:'number',minimum:-90,maximum:90}}),0),
  replaceFaceRegion: op(object({support:object({uv,pointMm:xyz}),aperture:list(apertureEdge,1,12),toleranceMm:tolerance,
    matchRims:object({vMinEdge:{type:'integer',minimum:0,maximum:3},vMaxEdge:{type:'integer',minimum:0,maximum:3},
      maxPoleShiftMm:{type:'number',exclusiveMinimum:0,maximum:.00005}}),
    maxNormalAngleDeg:{type:'number',exclusiveMinimum:0,maximum:1}},['support','aperture']),2,7),
  filletLaw: op(object({edges:list(radiusEdge,1,16),pickToleranceMm:{type:'number',minimum:1e-7,maximum:.25},
    radiusToleranceMm:{type:'number',minimum:1e-5,maximum:.02}},['edges']),1),
  replaceCutWindow: op(object({carriers:list(object({support:object({uv,pointMm:xyz}),toPatchUv:list(xyz,2,2)}),1,12),
    toleranceMm:tolerance,maxNormalAngleDeg:{type:'number',exclusiveMinimum:0,maximum:1}},['carriers']),3),
  repairTrimParameters: op(object({maxEdgeShiftMm:{type:'number',minimum:0,maximum:1e-5}},[]),1),
  matchPeriodicBoundary: op(object({halfWidthU:{type:'number',exclusiveMinimum:0,maximum:1e6},
    maxShiftMm:{type:'number',exclusiveMinimum:0,maximum:1e-5},expectedEdges:{type:'integer',minimum:1,maximum:8}}),1),
  clipFlatBack: op(object({axis:{enum:['X','Y']},coordinateMm:param,keep:{enum:['lower','upper']}}),1),
});
