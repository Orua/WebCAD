const xyz={type:'array',items:{type:'number',minimum:-10000,maximum:10000},minItems:3,maxItems:3};
const mode=(kind,properties={},required=[])=>({type:'object',additionalProperties:false,
  properties:{kind:{const:kind},...properties},required:['kind',...required]});

export const surfaceSculptOperation={
  description:'局部曲面变形 / Local soft deformation of a B-spline face',refs:1,
  paramsSchema:{type:'object',additionalProperties:false,required:['faceId','scope','direction','influenceMm'],properties:{
    strategy:{enum:['displace','fair'],description:'Default displace requires signed movement. Fair smooths local control heights with an optional positive displacement limit.'},
    fairing:{type:'object',additionalProperties:false,description:'Optional controls for strategy=fair. Returns paired D2 quality samples and signed volume change on solids.',properties:{
      strength:{type:'number',minimum:.01,maximum:1,default:.65},
      iterations:{type:'integer',minimum:1,maximum:32,default:12},
      wholeFace:{type:'boolean',default:false,description:'Requires point scope for direction. Smooth all eligible poles. influenceMm sets the refinement scale.'},
      lockRings:{type:'integer',minimum:0,maximum:8,default:0,description:'Extra protected control-net rings around lockPointsMm. Positive values require at least one lock.'}
    }},
    lockPointsMm:{type:'array',items:xyz,minItems:1,maxItems:16,description:'Keep selected points on this face exactly fixed by locking their supporting basis functions.'},
    faceId:{type:'integer',minimum:0,description:'Zero-based ID of the current exact B-spline face'},
    scope:{oneOf:[mode('point',{pointMm:xyz,pickRay:{type:'object',additionalProperties:false,
      description:'Optional world-space camera ray through the display pick. Requires a unique forward hit within 0.5 mm on this trimmed face.',
      required:['originMm','direction'],properties:{originMm:{...xyz,items:{type:'number',minimum:-1e7,maximum:1e7}},direction:xyz}}},['pointMm']),mode('region',{
      pointsMm:{type:'array',items:xyz,minItems:3,maxItems:32,description:'Ordered vertices picked on the same face; the loop closes automatically'}
    },['pointsMm'])]},
    direction:{oneOf:[mode('normal'),mode('angled',{
      tiltDeg:{type:'number',minimum:0,maximum:90,description:'Tilt away from the outward face normal'},
      azimuthDeg:{type:'number',minimum:-360,maximum:360,description:'Azimuth from the U tangent towards normal cross U'}
    },['tiltDeg','azimuthDeg']),mode('vector',{vector:xyz},['vector'])]},
    amountMm:{type:'number',minimum:-20,maximum:20,description:'Signed displacement for displace. In fair mode, omit or use 0 for strength-based smoothing, or pass a positive value to limit the displacement in mm.'},
    influenceMm:{type:'number',minimum:0.15,maximum:60,description:'Distance from the point, or decay width outside the selected region, in mm'}
  },anyOf:[
    {required:['strategy'],properties:{strategy:{const:'fair'},amountMm:{minimum:0}}},
    {required:['amountMm'],properties:{strategy:{const:'displace'},amountMm:{not:{const:0}}}}
  ]},
  notes:'编辑单个实体或曲面件中的 B 样条面，支持等参分面后对其中一张面独立变形。可在视口拖动预估位移，预览后按实测结果应用。历史属性可继续修改位移和影响半径。点或有序闭合区域用世界坐标毫米输入。取点优先使用 queryGeometry 的 pointOnFace；单点输入也可传同一面返回的 center，由工具投影到选面。视口单点可附 scope.pickRay={originMm,direction}，均为世界坐标。射线须正向穿过 pointMm，在该点前后各 0.5 mm 内与指定面有唯一交点，重叠、相切、穿孔或歧义均拒绝。surfaceSculptReport.pick 回读修正量，sourcePointMm 为实际精确点。不传射线保留原 0.08 mm 点选公差。沿法线、带倾角与方位角或显式世界向量推压，位移在影响范围内向外平滑衰减。面外轮廓、所有内环、共边及邻面锁定。使用孤立样条控制点局部形变，保留真曲面与 STEP 导出。strategy=fair 沿给定方向修顺局部控制网。省略 amountMm 或传 0 时按光顺设置修顺，正值用于限制最大改变量。可用 lockPointsMm 固定实际保护位置。可选 fairing 指定强度 strength 和次数 iterations。wholeFace=true 以单点定位方向，按 influenceMm 细化整个选面。lockRings 以控制网圈数扩大锁点保护区。启用后 surfaceSculptReport.quality 回读同参数采样偏差、主曲率、法向与指定方向的反射变化，以及实体有向体积变化。before/after.meanSquaredCurvaturePerMm2 为同一批采样点的两主曲率平方和均值，按原面面积元加权。improved 表示该指标下降，缺样时为 null。protectedBoundary 给出内环数和各环按每边 51 点实测的位置与法向漂移。解析面、无法保留原参数位置的周期面、含共享支撑的周期接缝和超出容量的范围会明确拒绝。'
};
export const surfaceSculptExample={faceId:0,scope:{kind:'point',pointMm:[12,5,3]},
  direction:{kind:'angled',tiltDeg:30,azimuthDeg:0},amountMm:0.8,influenceMm:4};
export const surfaceSculptErrors=['SCULPT_UNSUPPORTED_FACE','SCULPT_OUTSIDE_FACE','SCULPT_INVALID_REGION',
  'SCULPT_CAPACITY','SCULPT_BOUNDARY_CHANGED','SCULPT_FOLD','SCULPT_DISPLACEMENT_UNMET'];
