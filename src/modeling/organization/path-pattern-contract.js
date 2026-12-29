const triple=unit=>({type:'array',minItems:3,maxItems:3,items:{type:'number',unit}});
const segment=(type,size)=>({
  type:'object',required:['type','points'],additionalProperties:false,
  properties:{type:{const:type},points:{type:'array',minItems:size,maxItems:size,items:triple('mm')}}
});

export const pathPatternSchema={
  type:'object',required:['segments','count'],additionalProperties:false,
  properties:{
    segments:{type:'array',minItems:1,maxItems:64,items:{oneOf:[segment('line',2),segment('arc',3)]},
      description:'按顺序给出相接的直线（首尾）或经过中间点的三点圆弧（首、中、尾），坐标为放置前的 XYZ，单位 mm。'},
    count:{type:'integer',minimum:2,maximum:100,description:'总件数，含起点原件。'},
    closed:{type:'boolean',default:false,description:'开路含两端，闭环首尾须相接且不重复末件。'},
    orientation:{type:'string',enum:['fixed','tangent'],default:'fixed',description:'fixed 只平移，tangent 使起点切向转到各站切向。'},
    planeNormal:{...triple('1'),description:'仅 tangent 必填，放置前的非零路径平面法向。'},
    outputMode:{type:'string',enum:['compound','fuse'],default:'compound',description:'compound 保持各件独立，fuse 须融合成一个实体。'}
  },
  not:{
    description:'tangent 必须给出 planeNormal，fixed 禁止给出 planeNormal。',
    anyOf:[
      {required:['planeNormal'],properties:{orientation:{const:'fixed'}}},
      {required:['orientation'],properties:{orientation:{const:'tangent'}},not:{required:['planeNormal']}}
    ]
  }
};

export const pathPatternReportSchema={
  type:'object',description:'getState().bodies[].pathPatternReport，站点是世界路径基准点，非副本质心。',
  required:['totalLengthMm','pitchMm','count','orientation','outputMode','solidCount','coordinateSpace','stations'],
  properties:{
    totalLengthMm:{type:'number',unit:'mm'},pitchMm:{type:'number',unit:'mm'},count:{type:'integer'},
    orientation:{enum:['fixed','tangent']},outputMode:{enum:['compound','fuse']},solidCount:{type:'integer'},
    coordinateSpace:{const:'world'},stations:{type:'array',items:{
      type:'object',required:['index','distanceMm','pointMm','angleDeg'],
      properties:{index:{type:'integer',minimum:0},distanceMm:{type:'number',unit:'mm'},pointMm:triple('mm'),
        angleDeg:{type:'number',unit:'deg',description:'相对首件绕路径法向的有符号转角，fixed 恒为 0。'}}
    }}
  }
};
