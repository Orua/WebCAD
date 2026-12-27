import {brushes} from './subd-brush-schema.js';
import {cageTemplates} from './subd-templates.js';

const p3={type:'array',items:{type:'number'},minItems:3,maxItems:3},positive={type:'number',exclusiveMinimum:0};
export const SUBD_EXAMPLE={cage:{vertices:[[-10,-10,-10],[10,-10,-10],[10,10,-10],[-10,10,-10],[-10,-10,10],[10,-10,10],[10,10,10],[-10,10,10]],faces:[[0,3,2,1],[4,5,6,7],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]]},sampleDepth:4,fitGrid:9,fittingTolerance:.03,sewingTolerance:.05};
const explicitCage={type:'object',additionalProperties:false,required:['vertices','faces'],properties:{
  vertices:{type:'array',items:p3,minItems:4,maxItems:256},
  faces:{type:'array',minItems:4,maxItems:64,items:{type:'array',items:{type:'integer',minimum:0,maximum:255},minItems:4,maxItems:4}},
  creases:{type:'array',maxItems:256,items:{type:'object',additionalProperties:false,required:['edge','sharpness'],properties:{
    edge:{type:'array',minItems:2,maxItems:2,items:{type:'integer',minimum:0,maximum:255}},sharpness:{type:'number',minimum:0,maximum:1}
  }}}
}};
const templates=Object.values(cageTemplates).map(({id,label,defaults,ranges,fields})=>{
  const properties={template:{const:id}};
  for(const [name,description] of fields){
    properties[name]={type:'number',description,default:defaults[name],...ranges[name]};
  }
  if(id==='naturalFlower')properties.shapeVersion={type:'integer',enum:[1,2],default:2,description:'1 reproduces the prototype rim. 2 places the pierced flower at the bore center.'};
  return {type:'object',description:label,additionalProperties:false,required:['template'],properties};
});
const cage={oneOf:[explicitCage,...templates]};
const coordinate={type:'number',enum:[0,.5,1]};
const bend={type:'number',minimum:-5,maximum:5};
const detailLayer={type:'object',additionalProperties:false,required:['enabled'],
  description:'One optional reversible level after base edits and brushes. Disable with enabled:false while retaining offsets. Inspect subdApproximation.detailLayer for movedCount. Stale references must be corrected before replay.',
  properties:{
    enabled:{type:'boolean'},
    petals:{type:'array',maxItems:4,description:'naturalFlower. Use exactRegular. Select each petal once; disabling retains its settings.',
      items:{type:'object',additionalProperties:false,required:['index'],properties:{
        index:{type:'integer',minimum:0,maximum:3,description:'0 +X, 1 +Y, 2 -X, 3 -Y in the cage frame.'},
        liftMm:{...bend,description:'Signed rise of the outer petal.'},
        curlMm:{...bend,description:'Signed upturn at the rim relative to the inner crown.'},
        deflectMm:{...bend,description:'Lateral bend and twist; protected outlines deflect the crown only.'},
        falloff:{type:'number',minimum:.25,maximum:4,description:'Angular smooth-weight exponent. Default 1; larger values narrow the bend.'}
      }}},
    protect:{type:'object',additionalProperties:false,description:'For smooth four-ring flowers and frames. Check the sewn surface against the brushed base in cage coordinates. Reject over 0.02 mm at sampled bands and protected extrema. Read detailLayer.protection.',
      properties:{centerHole:{type:'boolean',description:'Inner rim XYZ band.'},bottom:{type:'boolean',description:'Underside XYZ band and minimum Z.'},
        outline:{type:'boolean',description:'Outer rim XY band; all sectors also checks XY envelope. Z may rise.'},
        outlineSectors:{type:'array',minItems:1,maxItems:16,uniqueItems:true,items:{type:'integer',minimum:0,maximum:15},description:'Optional angular sectors of the projected rim to check, starting from +X.'}}},
    offsets:{type:'array',maxItems:256,items:{type:'object',additionalProperties:false,required:['parent','u','v','deltaMm'],properties:{
      parent:{type:'string',maxLength:15,description:'Ordered zero-based cage face vertex IDs joined with colons, e.g. 0:16:17:1. U follows the first edge, V the last edge in reverse.'},
      u:coordinate,v:coordinate,deltaMm:{...p3,description:'Displace a shared first-level handle once in cage-local XYZ millimeters. Duplicate aliases are rejected.'}
    }}}
  }};
export const SUBD_OPERATION={
  description:'细分曲面体 / Catmull–Clark cage to sewn B-spline solid',refs:0,
  paramsSchema:{type:'object',additionalProperties:false,required:['cage'],properties:{cage,brushes,detailLayer,
    conversionMode:{type:'string',enum:['fitted','exactRegular','adaptive','adaptiveSmooth','adaptiveStrict'],description:'For new smooth cages specify exactRegular and sampleDepth:4, as in the creation form. Omitting the mode preserves legacy behavior (explicit cage: fitted, template: exactRegular). fitted fits limit samples independently and refits shared boundaries if the first sewing leaves free or nonmanifold edges on a smooth cage. Read conversion.initialSewing and conversion.seams if refitting occurs. adaptive refines high-error spans once (up to 17 stations per axis) before applying the final volume gate. adaptiveSmooth also checks 51 stations per sewn edge, refining irregular spans with a normal jump over 0.30 degrees. Design creases are position-only. Read conversion.adaptive.normalTriggers, positionTriggered, warning, before.dense, after.dense and conversion.seams.dense. If refinement fails, only a valid initial result can be retained with a warning. adaptiveStrict rejects missed angle targets or failed refinements. The accepted result, including any fallback, must meet fittingTolerance and have less than 2% relative volume error. See conversion.adaptive before and after. exactRegular attempts direct bicubic conversion in smooth valence-four neighborhoods. Read subdApproximation.conversionSummary for actualMode (exactRegular, mixed or fitted), exactPatchCount and fittedPatchCount. conversion describes requested mode and fallbackReason when present. A direct fitted result has no conversion.'},
    sampleDepth:{type:'integer',minimum:3,maximum:6},fitGrid:{type:'integer',minimum:5,maximum:17},referenceGrid:{type:'integer',minimum:4,maximum:64},fittingTolerance:{...positive,maximum:.5},sewingTolerance:{...positive,maximum:.5}
  }},
  notes:'A rounded frame uses cage:{template:"irregularFrame",widthMm:35,lengthMm:25,thicknessMm:4,sectionWidthMm:4}. Thickness is local and excludes the centerline rise. Start with cage:{template:"naturalFlower",widthMm:25,lengthMm:25,thicknessMm:5.8} and conversionMode:"exactRegular", sampleDepth:4. A template stays parametric until replaced by explicit control points. Replays the original closed oriented quad cage and optional spatial brushes. mode:move drags cage points by deltaMm with the selected radial falloff; it can shift a pocket or a lobe sideways without using the local normal. The other modes use strength. All brushes operate on the cage before fitting; they do not deform unrelated imported solids or meshes. Persistent crease weight 1 keeps sharp edges. Catmull-Clark limit samples are fitted to real B-spline faces and sewn into a valid solid; extraordinary regions use bounded approximation, with convergence/volume evidence in subdApproximation. subdApproximation.brushReport returns brushIndex, affectedControlPoints and maxDisplacementMm. Optional protectVertexIds pins listed original cage vertex indices for that brush only; those control points do not move, and protectedInRange counts how many of them lay inside the radius. If every in-range handle is pinned, the solid can still be created unchanged and the receipt warning is SUBD_BRUSH_PROTECTED_ONLY, not SUBD_BRUSH_NO_HIT. Pinning cage handles does not lock the fitted or Catmull-Clark limit surface: neighboring unlisted handles may still move. Zero geometric hits emits SUBD_BRUSH_NO_HIT. Refined-face budget 200000 includes the extra convergence layer: cage.faces.length * 4 ** (sampleDepth + 1) <= 200000, volume deviation from independent refined reference must be <2%. For exactRegular, smooth irregular patches use symmetric interpolation with shared corner tangent planes. Read conversion.seams and fallbackReason. A vertex tangent constraint is not full seam continuity. Read subdApproximation.finalSurfaceDeviation for sampled distances in mm from limit witnesses to the corresponding sewn faces (maxDeviation, meanDeviation, rmsDeviation, sampleCount, failedSamples, fitGridOverlap, worstPoint). Missing samples are unknown. maxLimitSampleError measures refinement convergence only. No faceted mesh substitute or universal curvature guarantee.'
};
