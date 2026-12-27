import {constructionContracts,mapTools,examples} from './construction-specs.js';
export const xyz={type:'array',items:{type:'number',minimum:-10000,maximum:10000},minItems:3,maxItems:3};
export const index={type:'integer',minimum:0};
const refIndex={...index,maximum:15};
export const list=(items,minItems,maxItems)=>({type:'array',items,minItems,maxItems});
export const object=(properties,required=Object.keys(properties))=>({type:'object',additionalProperties:false,properties,required});
export const edge=object({refIndex,edgeId:index});
export const face=object({refIndex,faceId:index});
const fraction={type:'number',minimum:0,maximum:1};
const point={oneOf:[xyz,object({...edge.properties,nearMm:xyz}),object({...edge.properties,parameter:fraction}),
  object({...face.properties,uv:list(fraction,2,2)})]};
const tolerance={type:'number',minimum:0.001,maximum:0.05,default:0.01};
const seam=object({...edge.properties,faceId:index,continuity:{enum:['G0','G1','G2']}});
const bridgeSide={oneOf:[seam,object({refIndex,faceId:index,edgeIds:list(index,1,16),continuity:{enum:['G0','G1','G2']}})]};
const refLimits={min:1,max:16};

export const freeformOperations={
  ...constructionContracts,
  mixedCurve:{
    description:'双视图空间曲线 / Intersect two directional projections of exact edges',
    refs:refLimits,
    paramsSchema:object({a:edge,b:edge,directionA:xyz,directionB:xyz,
      branch:{type:'integer',minimum:0,maximum:32,default:0},toleranceMm:tolerance},['a','b','directionA','directionB']),
    notes:'两条来源边按不同的世界方向双向拉伸求交。俯视用 [0,0,1]，正视用 [0,1,0]。branch=0 输出全部交线，按中点 XYZ 排序，从 1 起可选单边。预览回读 branches 和 projectionDeviationMm。多边结果先核对分支再扫掠。',
  },
  isoCurve:{
    description:'曲面等参线 / Extract U or V isocurves inside a trimmed face',
    refs:refLimits,
    paramsSchema:object({target:face,axis:{enum:['U','V']},
      positions:list({type:'number',exclusiveMinimum:0,exclusiveMaximum:1},1,12)}),
    notes:'在裁剪面的参数范围内固定 U 或 V。positions 为 1–12 个不重复的比例值，严格介于 0 与 1。按实面边界断开，孔内不留线。回读 segments、lengthMm 和 faceDeviationMm。',
  },
  wrapCurveOnFace:{
    description:'曲面包覆线 / Map planar edges to a trimmed face in normalized UV',
    refs:refLimits,
    paramsSchema:object({target:face,curves:list(edge,1,16),plane:{enum:['XY','XZ','YZ']},
      uvBox:list({type:'number',minimum:0,maximum:1},4,4),
      reverseU:{type:'boolean'},reverseV:{type:'boolean'},swapUV:{type:'boolean'}},['target','curves','plane','uvBox']),
    notes:'1–16 条共面图案边的整体外框映射到目标面的 [U起,V起,U止,V止] 比例范围，先交换坐标再反向。零宽方向居中。仅输出面上线，长度可能改变，读取 lengths 中各边的源长、结果长度和比例。穿孔、超过裁剪范围时拒绝。',
  },
  spatialSpline:{
    description:'空间样条曲线 / Interpolate ordered 3D points or fit them to tolerance',
    refs:{min:0,max:16},
    paramsSchema:object({points:list(point,2,64),closed:{type:'boolean'},method:{enum:['interpolate','fit','controlled']},
      pointTangents:list(list({type:'number',minimum:-10000,maximum:10000},4,4),0,64),
      linearSegments:list(index,0,64),weights:list({type:'number',minimum:.05,maximum:20},0,64),endpointTangents:{oneOf:[list(xyz,2,2),list(xyz,0,0)]},toleranceMm:tolerance},['points','closed','method']),
    notes:'世界 XYZ 毫米，有序点可为坐标或边端点、边上 parameter 比例或面上 uv 比例点。controlled 为分段有理三次插值，pointTangents 每项是 [点序号,X,Y,Z]，linearSegments 填直线段起点序号，均从 0 起。weights 每点一个正手柄权重。闭合插值至少三个不同的点，自动闭合。公差拟合用开放样条。仅开放插值可以给 endpointTangents 两个沿行进方向的首尾非零切向，回读 tangentAnglesDeg。结果是一条独立精确边，供填充、曲线网格和扫掠引用。',
  },
  networkSurface:{
    description:'双向曲线网格曲面 / B-spline surface constrained by two crossing families of exact curves',
    refs:refLimits,
    paramsSchema:object({uEdges:list(edge,2,6),vEdges:list(edge,2,6),strategy:{enum:['ordered','adaptive']},toleranceMm:tolerance},['uEdges','vEdges']),
    notes:'strategy=adaptive 自动整理两组边，按实际交点分布分配参数并在需要时加密，回读 uOrder/vOrder 原始下标、grid 和采样偏差。省略或 ordered 按旧算法，两组边各按横向位置排序。每对纵横曲线要有唯一交点，首尾交点应在边的两端。通过两组曲线插值和交点修正生成真样条面，回读两组边的采样偏差。首版使用两端分开的开放边，并输出独立曲面。',
  },
  projectCurveOnFace:{
    description:'曲线投影与分面 / Directional projection onto a selected exact face',
    refs:refLimits,
    paramsSchema:object({target:face,curves:list(edge,1,8),direction:xyz,reach:{enum:['forward','both']},
      output:{enum:['curves','faces']}},['target','curves','direction','reach','output']),
    notes:'选单张精确目标面及来源边，使用世界方向向量投影。forward 从边出发沿正向，both 向双侧投影。曲线模式输出实际交线；分面模式输出独立的精确面片集合并核对覆盖面积。保留来源。',
  },
  surfaceBridge:{
    description:'双边光顺过渡面 / Bridge two supported edges or ordered boundary chains',
    refs:refLimits,
    paramsSchema:object({a:bridgeSide,b:bridgeSide,pairing:{enum:['direct','reverse','auto']},
      tension:{type:'number',minimum:0.25,maximum:1.5,default:0.6},toleranceMm:tolerance,
      sectionBlend:object({axis:{enum:['X','Y','Z']},entry:{type:'number',minimum:.05,maximum:.6},
        exit:{type:'number',minimum:.05,maximum:.6},carry:{type:'number',minimum:.2,maximum:1.8}}),
      match:object({strength:{type:'number',minimum:.01,maximum:1},influenceMm:{type:'number',minimum:.05,maximum:60},
        opposite:object({edgeId:index,target:seam,pairing:{enum:['direct','reverse']}})},['strength','influenceMm']),
      sharedTrim:object({beforeMm:{type:'number',minimum:.05,maximum:15},afterMm:{type:'number',minimum:.05,maximum:15},
        baseZ:{type:'number',minimum:-1000,maximum:1000}},['beforeMm','afterMm'])},['a','b','pairing']),
    notes:'多段过渡用 a、b 各自的 refIndex、faceId、continuity 和按走向排列的 edgeIds，每侧 1–16 条同面边，允许一侧仍用 edgeId。两侧都开放或都为光顺闭环。闭环以第一侧为锚自动对齐起点。可指定 G0/G1/G2，pairing=auto 自动选方向，direct 沿所列方向，reverse 反转第二侧；单条和两段闭环的首边按曲线参数递增。按折角与弧长配对，断链、歧义、扭转、缺测和超差拒绝。折角仅支持两侧均 G0，不可与 match、sharedTrim 或 sectionBlend 混用。输出独立面或壳，保护源面。freeformReport.kind=chain-bridge 的 seamQuality 按原邻面副本与过渡面的试缝结果逐段测 51 点，edgeId、faceIds 为试缝编号，source 为原引用。间隙上限 0.001 mm，G1 夹角上限 0.1°，G2 另限跨缝曲率差 0.001/mm。G2 边链支持平面、圆柱面、B 样条面，张力 1 的等径同轴圆弧优先用解析柱面。仅限单边的旧调用在两条分开的开放边之间新建曲面，每条边选择所属的邻面和连续性。direct 连接同参数方向的两端，reverse 交叉指定对应端。张力控制两端接入侧曲线的尺度。张力为1且两侧均为G1或G2时，沿柱轴平移配对的等半径圆弧优先精确延拓圆柱面，仍核对成品双侧裁边。对最后生成的面核对接缝偏差、法向和曲率。sectionBlend 用于卷面到主面的单向圆收，指定厚度轴 axis、入口比例 entry、出口比例 exit 和入口延伸系数 carry。两侧均用 G2 目标，只接受完整非周期非有理 B 样条等参边，不与普通张力、匹配或退让混用。freeformReport 给出横截面弯曲与两侧接缝抽样，不承诺全域连续。分离边过渡的 seamQuality 另按成品修剪边采样，edges 给出四个端部与各侧位置/法向、曲率覆盖率。以 seamQuality.reached 判断此次采样是否达到请求等级。为 false 时独立面仍可留作修整，需复核超差或缺测的接界。顶层填面误差用于求解诊断，成品预览以 seamQuality 为准。sharedTrim 在同一平背直壁件的两张完整等参 B 样条面间裁出 G1 过渡，退让按支撑面中站弧长标定并回读全带范围，输出独立闭合体。match 模式只调整第一张面，保留参考面与影响带外的原面。在独立非周期 B 样条面上各选一条完整外环边，连续性等级相同。等参匹配允许裁剪参考面，修改面须保留矩形参数外环，最多 16 个内孔，内孔控制范围须完全避开影响带。第一条匹配边还支持单跨四边面的一条非等参裁剪弧，另三边须为等参边。修改面最多 16 个内孔、64 条孔边，孔圈必须位于影响带外。回映孔圈后沿原边和结果边双向采样核验，误差超过 0.000001 mm 则拒绝。trim.loops 回读各孔偏差。裁剪弧的参数曲线须为单跨且沿对边方向严格单调，复合次数最多 12。参数转换偏差与孔圈漂移见 trim。允许有理样条，匹配后控制点权重必须仍为正。指定 influenceMm 为第一面中站影响宽度，strength 为匹配修正比例，完全匹配用 1。可选 match.opposite 追加第一张面的对边 edgeId、第三张参考面及边 target 和方向 pairing。两侧使用同一宽度、强度和连续性，影响带不能重叠，分别回读 boundaries。非等参修改面须先选择裁剪弧，再选其等参对边。第二侧单跨参考边须可按同参数平移对应，偏差上界见 trim.oppositeChart.parameterBoundMm。不可同时指定 sharedTrim 或 tension。按 toleranceMm、0.1° 和 0.001/mm 分级复核，未达到指定等级返回实测数据并拒绝结果。',
  },
  slopeContinue:{
    description:'半坡续面 / Refit and close a descending seam in an exact solid',
    refs:1,
    paramsSchema:object({
      seamAnchorMm:xyz,
      descentOriginMm:xyz,
      descentDirectionMm:xyz,
      sectionLengthMm:{type:'number',minimum:0.05,maximum:50,default:2},
      maxAnchorDistanceMm:{type:'number',minimum:0.01,maximum:5,default:0.35},
      neighborAnchorMm:xyz,
      output:{enum:['solid','surface'],default:'solid'},
      reservedHoleCentersMm:list(xyz,0,8),
      reservedHoleRadiusMm:{type:'number',minimum:0,maximum:50,default:0},
    },['seamAnchorMm','descentDirectionMm']),
    notes:'用世界锚点定位共边。实体模式沿原边界闭合拟合、核对精确下降截面及保留孔，再以一个闭合体替换原实体。surface 模式输出独立曲面，保留来源。锚点超过 maxAnchorDistanceMm 时回读无匹配。',
  },
  replaceSurfacePatch:{
    description:'局部换面并缝回实体 / Replace selected solid faces with exact compatible patches',
    refs:{min:2,max:16},
    paramsSchema:object({removeFaceIds:list(index,1,12),patches:list(face,1,12),toleranceMm:tolerance},['removeFaceIds','patches']),
    notes:'refs 第一项为单一原实体，removeFaceIds 取该实体的当前面编号。替换面选自其余来源。先验证原面片与替换面片的自由边界（含内孔）相配，再与保留的面缝回唯一有效闭合实体。保留源实体。',
  },
};

export const freeformNames={
  ...mapTools(s=>s.name),
  mixedCurve:'双视图空间曲线',isoCurve:'曲面等参线',wrapCurveOnFace:'曲面包覆线',
  spatialSpline:'空间样条曲线',networkSurface:'双向曲线网格曲面',
  projectCurveOnFace:'曲线投影与分面',surfaceBridge:'双边光顺过渡面',slopeContinue:'半坡续面',replaceSurfacePatch:'局部换面',
};
export const freeformExamples={
  ...examples,
  mixedCurve:{a:{refIndex:0,edgeId:0},b:{refIndex:1,edgeId:0},directionA:[0,0,1],directionB:[0,1,0],branch:0},
  isoCurve:{target:{refIndex:0,faceId:0},axis:'U',positions:[.25,.5,.75]},
  wrapCurveOnFace:{target:{refIndex:0,faceId:0},curves:[{refIndex:1,edgeId:0}],plane:'XY',uvBox:[.1,.1,.9,.9]},
  spatialSpline:{points:[[0,0,0],[7,2,3],[15,5,1]],closed:false,method:'interpolate'},
  networkSurface:{strategy:'adaptive',uEdges:[{refIndex:0,edgeId:0},{refIndex:0,edgeId:1}],vEdges:[{refIndex:0,edgeId:2},{refIndex:0,edgeId:3}]},
  projectCurveOnFace:{target:{refIndex:0,faceId:0},curves:[{refIndex:0,edgeId:0}],direction:[0,0,-1],reach:'both',output:'curves'},
  surfaceBridge:{a:{refIndex:0,edgeId:0,faceId:0,continuity:'G1'},b:{refIndex:0,edgeId:1,faceId:1,continuity:'G2'},pairing:'reverse'},
  slopeContinue:{seamAnchorMm:[0,0,2.65],descentDirectionMm:[0,1,-0.35],sectionLengthMm:2,maxAnchorDistanceMm:0.35,output:'solid',reservedHoleCentersMm:[],reservedHoleRadiusMm:0},
  replaceSurfacePatch:{removeFaceIds:[0],patches:[{refIndex:1,faceId:0}]},
};
export const freeformResultTypes={
  ...mapTools(s=>[s.result]),
  splitSurface:['compound of faces'],splitCurve:['compound of edges'],
  reflectLines:['edge','compound of edges'],waterlines:['edge','compound of edges'],
  mixedCurve:['edge','compound of edges'],isoCurve:['edge','compound of edges'],wrapCurveOnFace:['edge','compound of edges'],
  spatialSpline:['edge'],networkSurface:['face'],projectCurveOnFace:['wire','face'],
  surfaceBridge:['face','shell','solid'],slopeContinue:['solid','face'],replaceSurfacePatch:['solid'],
};
export const freeformIds=Object.freeze(Object.keys(freeformOperations));
export const freeformErrors={
  ...mapTools(()=>['FREEFORM_REFERENCE','FREEFORM_CURVE','FREEFORM_TOLERANCE','FREEFORM_NETWORK','FREEFORM_PROJECTION','FREEFORM_BRIDGE']),
  mixedCurve:['FREEFORM_REFERENCE','FREEFORM_PROJECTION','FREEFORM_TOLERANCE'],
  isoCurve:['FREEFORM_REFERENCE','FREEFORM_PROJECTION','FREEFORM_TOLERANCE'],
  wrapCurveOnFace:['FREEFORM_REFERENCE','FREEFORM_PROJECTION','FREEFORM_TOLERANCE'],
  spatialSpline:['FREEFORM_REFERENCE','FREEFORM_CURVE','FREEFORM_TOLERANCE'],
  networkSurface:['FREEFORM_REFERENCE','FREEFORM_NETWORK','FREEFORM_TOLERANCE'],
  projectCurveOnFace:['FREEFORM_REFERENCE','FREEFORM_PROJECTION'],
  surfaceBridge:['FREEFORM_REFERENCE','FREEFORM_BRIDGE','FREEFORM_TOLERANCE','FREEFORM_NETWORK','SURFACE_FILL_BOUNDARY','SURFACE_FILL_SOLVER','SURFACE_FILL_TOLERANCE'],
  slopeContinue:['FREEFORM_REFERENCE','SLOPE_SEAM_NO_MATCH','SLOPE_CONTINUE_FAILED','SLOPE_HOLE_CHANGED',
    'SURFACE_FILL_BOUNDARY','SURFACE_FILL_SOLVER','SURFACE_FILL_TOLERANCE','PARAM_SCHEMA_INVALID'],
  replaceSurfacePatch:['FREEFORM_REFERENCE','FREEFORM_REPLACE','FREEFORM_TOLERANCE'],
};

export const analysisKeys=['context','mode','bodyId','edgeId','faceIds','direction','grid','thresholdMm','thresholdDeg','probe',
  'samples','zebraDirection','stripes','showInView','pathMm','edgeIds','intentionalEdgeIds','faceRoles','sideAt','zLevelsMm'];

export const slopeContinueKeys=['context','bodyId','seamAnchorMm','descentOriginMm','descentDirectionMm','sectionLengthMm','maxAnchorDistanceMm','neighborAnchorMm','reservedHoleCentersMm','reservedHoleRadiusMm'];
