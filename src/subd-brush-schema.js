const p3={type:'array',items:{type:'number'},minItems:3,maxItems:3},positive={type:'number',exclusiveMinimum:0};
export const brushes={type:'array',maxItems:64,items:{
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
