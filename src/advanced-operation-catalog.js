const number={type:'number'};
const point2={type:'array',items:number,minItems:2,maxItems:2};
const point3={type:'array',items:number,minItems:3,maxItems:3};
const tolerance={type:'number',minimum:1e-5,maximum:.5,description:'Millimetres; default 0.01'};
const positive={type:'number',exclusiveMinimum:0};
const faceId={type:'integer',minimum:0};
const axisParameters={type:'array',minItems:3,maxItems:12,uniqueItems:true,items:{type:'number',minimum:0,maximum:1}};
const define=(description,refs,properties,required,notes)=>({description,refs,paramsSchema:{type:'object',additionalProperties:false,properties,required},notes});

export function advancedOperations(regions) {
  const cap={type:'object',additionalProperties:false,properties:{kind:{type:'string',enum:['flat','point','round']},pointMm:point3,lengthMm:positive},required:['kind']};
  const profile={oneOf:[
    {type:'object',additionalProperties:false,properties:{kind:{const:'ellipse'}}},
    {type:'object',additionalProperties:false,properties:{kind:{const:'superellipse'},exponent:{type:'number',minimum:2,maximum:8}},required:['kind','exponent']},
    {type:'object',additionalProperties:false,properties:{kind:{const:'asymmetric'},depthUpMm:positive,depthDownMm:positive,widthLeftMm:positive,widthRightMm:positive},required:['kind']},
    {type:'object',additionalProperties:false,properties:{kind:{const:'airfoil'},naca:{oneOf:[{type:'string',pattern:'^[0-9]{4}$'},{type:'object',additionalProperties:false,properties:{thicknessPct:{type:'number',exclusiveMinimum:0,maximum:40},camberPct:{type:'number',minimum:0,maximum:20},camberPosPct:{type:'number',minimum:0,maximum:100}},required:['thicknessPct']}]},chordAlong:{type:'string',const:'width'}},required:['kind','naca']},
    {type:'object',additionalProperties:false,properties:{kind:{const:'spline'},coordinateMode:{type:'string',enum:['millimeters','normalized'],description:'Default millimeters preserves points2d; normalized fits the profile bounds to station widthMm/depthMm.'},interpolation:{type:'string',enum:['polyline','periodicSpline'],description:'Explicit polyline preserves all ordered vertices and corners without perimeter resampling; a repeated closing vertex is ignored. Omission retains legacy 64-sample behavior. periodicSpline constructs a closed periodic interpolating B-spline.'},points2d:{type:'array',minItems:3,maxItems:128,items:point2},closed:{const:true}},required:['kind','points2d','closed']},
  ]};
  const law={oneOf:[number,{type:'object',additionalProperties:false,properties:{kind:{const:'spline'},samples:{type:'array',minItems:2,maxItems:64,items:{type:'array',minItems:2,maxItems:2,items:number}}},required:['kind','samples']}]};
  const operations = {
    curveSweep:define('Sweep a constant section along a curve, loft up to 64 ordered custom sections, or generate sections on a rotation-minimizing spine',0,{
      pathType:{type:'string',enum:['arc','spline','segments','sections','spine'],description:'Use one path only. arc and spline take points, segments takes segments. Constant sections do not accept loft or spine controls such as caps, guides, continuity, or laws. Check legacy warnings for ignored fields on reopen.'},points:{type:'array',items:point3,minItems:3,maxItems:30},
      stations:{oneOf:[{type:'array',minItems:2,maxItems:64,items:{type:'object',additionalProperties:false,required:['centerMm','normal','widthDirection','widthMm','depthMm'],properties:{centerMm:point3,normal:point3,widthDirection:point3,widthMm:positive,depthMm:positive,startAngleDeg:number,profile}}},{type:'object',additionalProperties:false,properties:{count:{type:'integer',minimum:2,maximum:64,default:32},distribution:{type:'string',enum:['uniform','curvature','arcLength'],default:'uniform',description:'Spine only. arcLength uses normalized distance s on the modeled path for station placement, width, depth, roll and nearest profile. preserveKnots reserves mandatory stations first. Omission, uniform and curvature keep their original parameterization.'}},required:['count']}]},
      loftDegree:{type:'integer',minimum:2,maximum:8,default:8,description:'Default 8. Open arcLength B-spline spines with at least three points and positive elliptical sections with flat caps check the fitted rail against the solid (loftReport.diagnostics.spineCovered). Eligible constant sections and roll with degree >=3 use spine-pipe. Read LOFT_VOLUME_MISMATCH in getState().bodies[].loftReport.warning and LOFT_ENVELOPE_EXCEEDED in getState().bodies[].loftReport.envelopeWarning for the matching body ID. Batch steps expose operation-scoped warnings in results[].result.warnings.'},
      seamAngleDeg:number,autoAlign:{type:'boolean',description:'Omit to keep the declared order for new all-ellipse spine features. For other new profiles or old recipes the existing compatibility rule applies. Explicit false disables native seam reordering.'},volumeCheck:{type:'string',enum:['error','warn','off'],default:'warn'},startCap:cap,endCap:cap,
      spine:{type:'object',additionalProperties:false,properties:{pointsMm:{type:'array',items:point3,minItems:2,maxItems:128},kind:{type:'string',enum:['polyline','bspline']}},required:['pointsMm']},widthLaw:law,depthLaw:law,rollLawDeg:law,lawSampling:{type:'string',enum:['stations','preserveKnots'],description:'Spine only. Omission/stations retains legacy station-only sampling. preserveKnots places widthLaw, depthLaw and rollLawDeg sample parameters on actual generated sections while retaining stations.count as a hard count/budget (2–64). If the union of knots plus endpoints needs more stations, increase count, simplify laws or split the shape. Does not interpolate categorical profileLaw or prevent geometric overshoot between sections.'},rollMode:{type:'string',enum:['absolute','incremental'],description:'Spine only. New features store absolute by default: the law is an angle about the local tangent relative to the unrolled rotation-minimizing frame. Incremental adds the value at each station, for compatibility with stored recipes lacking rollMode.'},profileLaw:{type:'array',minItems:2,maxItems:64,items:{type:'array',minItems:2,maxItems:2}},upHint:point3,
      guides:{type:'array',minItems:1,maxItems:2,items:{type:'object',additionalProperties:false,properties:{pointsMm:{type:'array',items:point3,minItems:2,maxItems:128},role:{type:'string',enum:['dorsal','ventral','lateral']}},required:['pointsMm']}},startCondition:{type:'string',enum:['G0','G1','G2'],default:'G0'},endCondition:{type:'string',enum:['G0','G1','G2'],default:'G0'},matchTo:{type:'object',additionalProperties:false,properties:{featureId:{type:'string'},end:{type:'string',enum:['start','end']}},required:['featureId','end']},
      segments:{type:'array',minItems:2,maxItems:64,items:{type:'object',additionalProperties:false,required:['type','points'],properties:{type:{type:'string',enum:['line','arc']},points:{type:'array',items:point3,minItems:2,maxItems:3}}}},
      radius:{...positive,description:'Required for a round section on arc/spline/segments; radius in mm, not diameter. sectionSize does not replace radius.'},section:{type:'string',enum:['round','chamferedSquare','ellipse','roundedRectangle']},sectionSize:{...positive,description:'Square side length for chamferedSquare only; round sections use radius.'},sectionChamfer:positive,
      planeNormal:{...point3,not:{const:[0,0,0],description:'路径平面法向不能为零。'},
        description:'Optional nonzero path plane normal before placement. Use only with coplanar arc, spline or segments and a non-round section. Maximum point deviation from the plane through the first point is 0.000001 mm. Omit to retain the original frame rules.'},
      sectionWidth:positive,sectionDepth:positive,sectionCornerRadius:positive,
      closed:{type:'boolean',description:'true 只用于 pathType:segments。sections 不接受 closed:true；伪闭用首尾重合且 closed:false。'},
      transitionMode:{type:'string',enum:['transformed','right','round'],description:'Corner transition. Open segment paths default to transformed. Closed paths default to right. A closed path with sharp corners rejects transformed and tells the caller to use right, round, or tangent arc segments.'},
      tolerance,
    },['pathType'],'Arc needs exactly 3 noncollinear points. Spline approximates 3–30 ordered points. Segments use line endpoints or arc start/middle/end, with exact shared endpoints. Sections mode accepts 2–64 explicit stations, custom ellipse/superellipse/asymmetric/NACA airfoil/closed spline profiles, seamAngleDeg and station startAngleDeg. Legacy profiles are sampled into 64 corresponding points. Explicit spline interpolation:polyline instead preserves each ordered input vertex and corner; use consistent vertex correspondence across stations. loftReport.stationsResolved reports profileSampleCount and preservesPolylineVertices. Section lofts check IsDone before Shape: LOFT_BUILD_FAILED means construction did not finish and no geometry was committed; LOFT_SHAPE_EMPTY means the returned shape was null. Error report.diagnostics exposes phase, stage timings, stationCount, profileKinds, degree, capKinds, buildElapsedMs and available nativeStatus. nativeStatusUnavailable is explicit when the shipped binding cannot marshal its enum; no numeric cause is inferred. Successful loftReport.diagnostics contains validity, solidCount and timing readback. Custom spline points2d default to literal millimetres and legacy polyline interpolation; station widthMm/depthMm do not rescale that mode. Set coordinateMode:normalized to fit the profile bounds to the station width/depth. Set interpolation:periodicSpline for a true smooth closed periodic B-spline; default polyline retains historical geometry. Normalized profiles must have nonzero extent on both axes. For homogeneous superellipse/asymmetric/airfoil polygon sections with matching actual edge counts, the fixed generated vertex order is retained without native splitting/remapping. Diagnostics correspondence, profileEdgeCounts and nativeCompatibility report the selected path; this is one deterministic build, not a retry. Other profiles retain native compatibility. autoAlign defaults true; false disables OCCT compatibility reordering. volumeCheck defaults warn and reports measured/estimated volume and suspect stations; error rejects ratios outside 0.85–1.15. Flat caps are the default; point caps use OCCT AddVertex; round caps insert three shrinking sections. Spine mode accepts pointsMm, count 2–64, uniform/curvature/arcLength distribution, spline width/depth/roll laws and upHint; it constructs a discrete rotation-minimizing frame. In arcLength mode read bodies[].loftReport.spineSampling.totalLengthMm and spineFrames[].distanceMm in the original modeling frame. For explicit planeNormal N and tangent T the radial direction is T cross N. roundedRectangle width is along N and depth is radial. ellipse width is radial and depth is along N. Current ThruSections OCCT build cannot constrain guide curves or G1/G2 continuity; those requests fail explicitly. Result must be one valid positive-volume solid. pathType:sections does not accept closed:true；开放 stations 可以，首尾重合且 closed:false 是伪闭，恒径闭环用 segments；开放变径用 spine；闭合变径可将两个开放 sections 求并，再实测接头。闭合非平面折线若在折角处切向不连续，会拒绝并说明分段扫掠拓扑无效；同一平面、对边整体抬起、以及圆滑非平面闭合可以。segments 至少需要 2 段。widthLaw、depthLaw、rollLawDeg、lawSampling 仅用于 spine。Round sections are centered on the path: before placement, a planar path at constant Z=z and radius r spans z±r. profileSweep does not move a saved section onto the path.'),
    advancedLoft:define('Solid or open shell through hand-defined XY sections',0,{
      sections:{type:'array',minItems:2,maxItems:12,items:{type:'object',additionalProperties:false,required:['z','points'],properties:{z:number,points:{type:'array',minItems:3,maxItems:64,items:point2}}}},
      ruled:{type:'boolean'},output:{type:'string',enum:['solid','shell']},
    },['sections'],'Z must increase. Same vertex count, winding and corresponding start vertex. Default smooth solid. Shell has no caps and is not a closed solid.'),
    fittedSurface:define('Fit a single B-spline face to a structured point grid',0,{
      points:{type:'array',minItems:3,maxItems:12,items:{type:'array',minItems:3,maxItems:12,items:point3},description:'矩形点阵 points[行 U][列 V] = [X,Y,Z]，放置前坐标，单位 mm。'},
      tolerance:{...tolerance,description:'公差 0.00001–0.5 mm，默认 0.01 mm。锁点修顺时限制最大对应点位移。'},
      interpolation:{type:'string',enum:['approximate','uniformCubic','parameterCubic','fairCubic'],default:'approximate',description:'默认弦长拟合。uniformCubic 等距插值，parameterCubic 指定参数插值，fairCubic 等距锁点修顺。'},
      uParameters:{...axisParameters,description:'仅 parameterCubic 必填。按行各一项，无单位，从 0 到 1 严格递增，包含两端。'},
      vParameters:{...axisParameters,description:'仅 parameterCubic 必填。按列各一项，无单位，从 0 到 1 严格递增，包含两端。'},
      fairness:{...positive,maximum:100,default:0.1,description:'仅 fairCubic，离散二阶差分权重，须大于 0 且不超过 100。'},
      lockedNodes:{type:'array',items:{type:'array',minItems:2,maxItems:2,items:{type:'integer',minimum:0,maximum:11}},maxItems:32,uniqueItems:true,default:[],
        description:'仅 fairCubic，零基 [行,列] 整数对，不重复、不越界。外圈四边始终锁定。'},
    },['points'],'矩形点阵各轴 3–12 点，行列对应。指定参数时两轴均必填，例如三行 [0,0.3,1]，重复或降序会拒绝。锁点修顺示例为 fairness=0.1、lockedNodes=[[1,1]]，3 行时行号 3 越界。切换模式请只提交目标模式的字段。两种新模式通过 freeformReport 回读放置前的对应误差和有限采样，离散能量不证明连续曲率。uniformCubic requires equally spaced source parameters and preserves polynomial coordinate fields of degree up to three with sufficient samples. No guarantee of prescribed boundary tangents, absence of overshoot or global error. Output is one face, zero solids; thicken a selected face to obtain a solid.'),
    thickenFace:define('Normal offset of one face into a new solid',1,{faceId,thickness:number},['faceId','thickness'],'Nonzero signed thickness. Replaces source object with the selected face thickness only. Not a whole-object shell operation. Invalid offsets fail. Planar faces require adaptive volume to match source area times absolute thickness (relative consistency allowance 1e-5, absolute floor 1e-7 mm^3); inconsistent trimming or footprint change rejects the operation without commit.'),
    curvedLogo:define('Legacy curved LOGO operation retained for historical project compatibility; use unified logo placementVersion 2 for new work',1,{
      faceId,point:point3,depth:positive,scale:positive,angle:number,offsetX:number,offsetY:number,mirrorX:{type:'boolean'},regions,
      mode:{type:'string',enum:['engrave']},draftAngle:{type:'number',const:0},source:{type:'object'},name:{type:'string'},sizeMm:{type:'array',items:number},areaMm2:number,
    },['faceId','point','depth','regions'],'Single closed solid. Pick a point on the face; tangent frame uses projected world X or Y. Orthographic projection of reviewed polygonal contours, then actual normal offset. Reject boundaries, holes, seams, grazing, invalid offsets and breakthrough. No emboss/draft/multi-face wrap. Imported contour approximation is retained.'),
  };
  const parameterMode={required:['interpolation'],properties:{interpolation:{const:'parameterCubic'}}};
  const fairMode={required:['interpolation'],properties:{interpolation:{const:'fairCubic'}}};
  const sample=[0,1,2].map(i=>[0,1,2].map(j=>[i,j,i===1&&j===1?0.2:0]));
  Object.assign(operations.fittedSurface.paramsSchema,{
    not:{description:'parameterCubic 必须同时提交 uParameters 和 vParameters，其他模式不可提交参数轴。fairness 和 lockedNodes 仅用于 fairCubic。',
      anyOf:[
        {...parameterMode,not:{required:['uParameters','vParameters']}},
        {not:parameterMode,anyOf:[{required:['uParameters']},{required:['vParameters']}]},
        {not:fairMode,anyOf:[{required:['fairness']},{required:['lockedNodes']}]},
      ]},
    examples:[
      {points:sample,interpolation:'parameterCubic',uParameters:[0,0.4,1],vParameters:[0,0.6,1]},
      {points:sample,interpolation:'fairCubic',fairness:0.1,lockedNodes:[[1,1]],tolerance:0.15},
    ],
  });
  operations.curveSweep.paramsSchema.not={
    description:'多截面模式不支持 closed:true。开放 stations 可以提交。近似闭环请让首尾截面重合且 closed:false（伪闭）。恒径闭环用 segments；开放变径用 spine；闭合变径可将两个开放 sections 求并，再实测接头。',
    required:['pathType','closed'],
    properties:{pathType:{const:'sections'},closed:{const:true}},
  };
  operations.curveSweep.paramsSchema.allOf=[{anyOf:[
    {properties:{pathType:{enum:['sections','spine']}}},
    {required:['section'],properties:{section:{enum:['chamferedSquare','ellipse','roundedRectangle']}}},
    {required:['radius']},
  ]},{
    anyOf:[
      {not:{required:['planeNormal']}},
      {required:['section'],properties:{
        pathType:{enum:['arc','spline','segments']},
        section:{enum:['ellipse','roundedRectangle','chamferedSquare']},
      }},
    ],
  },{
    anyOf:[
      {properties:{pathType:{const:'spine'},stations:{type:'object'}}},
      {properties:{pathType:{const:'sections'},stations:{type:'array'}}},
      {not:{required:['stations']}},
    ],
  }];
  return operations;
}

