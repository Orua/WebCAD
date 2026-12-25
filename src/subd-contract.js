const p3={type:'array',items:{type:'number'},minItems:3,maxItems:3},positive={type:'number',exclusiveMinimum:0};
export const SUBD_EXAMPLE={cage:{vertices:[[-10,-10,-10],[10,-10,-10],[10,10,-10],[-10,10,-10],[-10,-10,10],[10,-10,10],[10,10,10],[-10,10,10]],faces:[[0,3,2,1],[4,5,6,7],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]]},sampleDepth:4,fitGrid:9,fittingTolerance:.03,sewingTolerance:.05};
const explicitCage={type:'object',additionalProperties:false,required:['vertices','faces'],properties:{
  vertices:{type:'array',items:p3,minItems:4,maxItems:256},
  faces:{type:'array',minItems:4,maxItems:64,items:{type:'array',items:{type:'integer',minimum:0,maximum:255},minItems:4,maxItems:4}},
  creases:{type:'array',maxItems:256,items:{type:'object',additionalProperties:false,required:['edge','sharpness'],properties:{
    edge:{type:'array',minItems:2,maxItems:2,items:{type:'integer',minimum:0,maximum:255}},sharpness:{type:'number',minimum:0,maximum:1}
  }}}
}};
const unitInterval={type:'number',minimum:0,maximum:1};
const templateSize={widthMm:positive,lengthMm:positive,thicknessMm:positive};
const templateSpec=(name,fields)=>({
  type:'object',additionalProperties:false,required:['template'],properties:{template:{const:name},...templateSize,...fields}
});
const cage={oneOf:[explicitCage,
  templateSpec('waterdrop',{taper:unitInterval,fullness:unitInterval}),
  templateSpec('pebble',{irregularity:unitInterval,crown:unitInterval}),
  templateSpec('crescentMoon',{bendDeg:{type:'number',minimum:195,maximum:260},tipTaper:unitInterval}),
{
  type:'object',additionalProperties:false,required:['template'],properties:{
    template:{const:'irregularFrame'},...templateSize,sectionWidthMm:positive,
    irregularity:unitInterval,heightVariationMm:{type:'number',minimum:0}
  }
},{
  type:'object',additionalProperties:false,required:['template'],properties:{
    template:{const:'naturalFlower'},...templateSize,holeRatio:{type:'number',minimum:.05,maximum:.4},
    petalSpread:unitInterval,heightVariation:unitInterval,grooveDepth:unitInterval
  }
}]};
const brushes={type:'array',maxItems:64,items:{
  type:'object',additionalProperties:false,required:['centerMm','radiusMm'],properties:{
    centerMm:p3,radiusMm:positive,
    strength:{type:'number',description:'push/inflate: signed maximum displacement in mm; smooth, flatten and pinch: dimensionless factor in [0,1].'},
    mode:{type:'string',enum:['push','smooth','inflate','move','flatten','pinch']},
    planeNormal:{...p3,description:'Nonzero normal to a flatten plane through centerMm.'},
    mirror:{type:'object',additionalProperties:false,required:['axis'],properties:{
      axis:{enum:['x','y','z']},offsetMm:{type:'number',default:0}
    }},
    protectCreaseVertices:{type:'boolean',description:'Exclude endpoints of all positive creases.'},
    deltaMm:{...p3,description:'Maximum displacement vector for mode:move, in the same coordinate frame as the cage. Distance falloff multiplies the entire vector.'},
    falloff:{type:'string',enum:['smooth','linear']},
    protectVertexIds:{type:'array',maxItems:256,uniqueItems:true,items:{type:'integer',minimum:0,maximum:255},description:'Original cage vertex indices held fixed for this brush only. Adjacent unlisted handles may still move, so the fitted or limit surface around a pinned handle can change. This is not a surface lock or a face-region mask.'}
  },oneOf:[
    {required:['mode','deltaMm'],properties:{mode:{const:'move'}},not:{anyOf:[{required:['strength']},{required:['planeNormal']}]}},
    {required:['strength'],properties:{mode:{enum:['push','smooth','inflate']}},not:{anyOf:[{required:['deltaMm']},{required:['planeNormal']}]}},
    {required:['mode','strength'],properties:{mode:{const:'pinch'},strength:{minimum:0,maximum:1}},not:{anyOf:[{required:['deltaMm']},{required:['planeNormal']}]}},
    {required:['mode','strength','planeNormal'],properties:{mode:{const:'flatten'},strength:{minimum:0,maximum:1}},not:{required:['deltaMm']}}
  ]
}};
export const SUBD_OPERATION={
  description:'细分曲面体 / Catmull–Clark cage to sewn B-spline solid',refs:0,
  paramsSchema:{type:'object',additionalProperties:false,required:['cage'],properties:{cage,brushes,
    conversionMode:{type:'string',enum:['fitted','exactRegular'],description:'Omit for legacy fitting. exactRegular attempts direct bicubic conversion in smooth valence-four neighborhoods. Inspect conversion.exactPatchCount, fittedPatchCount and fallbackReason.'},
    sampleDepth:{type:'integer',minimum:3,maximum:6},fitGrid:{type:'integer',minimum:5,maximum:17},referenceGrid:{type:'integer',minimum:4,maximum:64},fittingTolerance:{...positive,maximum:.5},sewingTolerance:{...positive,maximum:.5}
  }},
  notes:'A rounded frame uses cage:{template:"irregularFrame",widthMm:35,lengthMm:25,thicknessMm:4,sectionWidthMm:4}. Thickness is local and excludes the centerline rise. Start with cage:{template:"naturalFlower",widthMm:25,lengthMm:25,thicknessMm:5.8} and conversionMode:"exactRegular", sampleDepth:4. A template stays parametric until replaced by explicit control points. Replays the original closed oriented quad cage and optional spatial brushes. mode:move drags cage points by deltaMm with the selected radial falloff; it can shift a pocket or a lobe sideways without using the local normal. The other modes use strength. All brushes operate on the cage before fitting; they do not deform unrelated imported solids or meshes. Persistent crease weight 1 keeps sharp edges. Catmull-Clark limit samples are fitted to real B-spline faces and sewn into a valid solid; extraordinary regions use bounded approximation, with convergence/volume evidence in subdApproximation. subdApproximation.brushReport returns brushIndex, affectedControlPoints and maxDisplacementMm. Optional protectVertexIds pins listed original cage vertex indices for that brush only; those control points do not move, and protectedInRange counts how many of them lay inside the radius. If every in-range handle is pinned, the solid can still be created unchanged and the receipt warning is SUBD_BRUSH_PROTECTED_ONLY, not SUBD_BRUSH_NO_HIT. Pinning cage handles does not lock the fitted or Catmull-Clark limit surface: neighboring unlisted handles may still move. Zero geometric hits emits SUBD_BRUSH_NO_HIT. Refined-face budget 200000 includes the extra convergence layer: cage.faces.length * 4 ** (sampleDepth + 1) <= 200000, volume deviation from independent refined reference must be <2%. For exactRegular, smooth irregular patches use symmetric interpolation with shared corner tangent planes. Read conversion.seams and fallbackReason. A vertex tangent constraint is not full seam continuity. Read subdApproximation.finalSurfaceDeviation for sampled distances in mm from limit witnesses to the corresponding sewn faces (maxDeviation, meanDeviation, rmsDeviation, sampleCount, failedSamples, fitGridOverlap, worstPoint). Missing samples are unknown. maxLimitSampleError measures refinement convergence only. No faceted mesh substitute or universal curvature guarantee.'
};
