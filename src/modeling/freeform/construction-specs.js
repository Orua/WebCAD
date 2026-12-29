// One set of field definitions feeds both the public schemas and pick forms.
const scalar={type:'number',minimum:-10000,maximum:10000};
const vector={type:'array',items:scalar,minItems:3,maxItems:3};
const list=(items,minItems,maxItems)=>({type:'array',items,minItems,maxItems});
function pick(label,kind,index=0,min=1,max=1){
  const id=kind+'Id',properties={refIndex:{type:'integer',minimum:0,maximum:15},[id]:{type:'integer',minimum:0}};
  const schema={type:'object',additionalProperties:false,properties,required:['refIndex',id]};
  const ref=i=>({refIndex:i,[id]:0});
  return {label,kind,min,max,schema:max>1?list(schema,min,max):schema,
    value:max>1?Array.from({length:min},(_,i)=>ref(i+index)):ref(index)};
}
const edge=(...args)=>pick(args[0],'edge',...args.slice(1));
const face=(...args)=>pick(args[0],'face',...args.slice(1));
function number(label,value,min=-10000,max=10000,integer=false){
  return {kind:'number',label,value,schema:{type:integer?'integer':'number',minimum:min,maximum:max}};
}
function choice(label,options){
  return {kind:'choice',label,options,value:Object.keys(options)[0],schema:{enum:Object.keys(options)}};
}
const end=(label,start=false)=>choice(label,start?{start:'起点',end:'终点'}:{end:'终点',start:'起点'});
const order=label=>choice(label,{G2:'G2 曲率',G1:'G1 相切',G0:'G0 接点'});
const tension=label=>number(label,1,.05,3);
const values=(label,value,min=0,max=32)=>({label,kind:'values',value,schema:list(scalar,min,max)});
const xyz=(label,value)=>({label,kind:'xyz',value,schema:vector});
const points=(label,value,min=2,max=64)=>({label,kind:'points',value,schema:list(vector,min,max)});
const tolerance=()=>number('允许偏差（mm）',.01,.0001,.1);
const guide=label=>({kind:'values',label,min:0,value:[],schema:{oneOf:[vector,list(scalar,0,0)]}});
export const specs={
  blendSolid:{
    name:'实体光顺连接',result:'solid',aliases:['两体过渡','blend solid'],minRefs:2,
    notes:'在两个实体上各选一张平行相向的无孔端面。支持同轴整圆或边数相同的凸直边轮廓，邻面须为直壁。移除端盖，新建五次过渡壁并缝成独立闭合体，核对各接缝角差、间隙和增料体积。seamQuality.edges 回读两端的真实接点与闭合边标记。',
    fields:{a:face('选第一端面'),b:face('选第二端面',1),tensionA:number('第一端张力',.8,.1,1.2),tensionB:number('第二端张力',.8,.1,1.2)}
  },
  variableBridge:{
    name:'变张力过渡面',result:'face',aliases:['分段控制过渡','过渡面内点','中段定位','variable tension bridge'],
    notes:'两侧各选一条开放边和该边所属的支撑面。maxAngleDeg 只统计要求切向的边，G0 单侧和双侧 G0 的汇总均返回 null。G0 默认同向配对时会对齐反向的平行直边，pairing 回读第二侧方向和是否自动对齐。按第一边参数顺序为两侧分别填 1–9 个等距站位的张力（0.1 至 2）。自动模式比较三个整体倍率后保留评分最低的结果。可选 localWeights 每行输入中心参数、半宽、第一侧及第二侧倍率，最多 8 行。半宽至少 1/16，区间须在 0–1 内，倍率及加权后张力均为 0.1–2。startGuideMm 和 endGuideMm 分别固定第一边起点、终点所在横截面在参数 0.5 的世界坐标，可单独输入。midGuides 每行 [t,X,Y,Z] 固定跨向 v=0.5 的世界坐标（mm），最多 8 行。t 沿第一边从起点到终点严格递增，须在 0 与 1 之间，例如 0.237,9.156,4,0.85。重复 t 拒绝，留空维持原行为。controls.midGuides 回读实际点与误差。所有模式均按采样检查截面折返和内部退化，controls 回读采样数、推进、按边界速度归一化的最小雅可比及端部定位误差。输入局部倍率或定位点时，成品接界也须达到请求等级。seamQuality 含两条真实裁剪边的四个端点及横向法曲率采样。',
    fields:{edgeA:edge('第一侧边'),faceA:face('第一支撑面'),edgeB:edge('第二侧边',1),faceB:face('第二支撑面',1),
      reverse:{kind:'choice',label:'端点对应',options:{false:'同向',true:'反向'},value:false,schema:{type:'boolean'}},
      orderA:order('第一侧连续性'),orderB:order('第二侧连续性'),tensionsA:values('第一侧张力，逗号分隔',[.8,1,.8],1,9),
      tensionsB:values('第二侧张力，逗号分隔',[.8,.8,.8],1,9),
      localWeights:{kind:'points',label:'局部权重（可选，每行填中心、半宽、两侧倍率）',min:0,value:[],schema:list(list(scalar,4,4),0,8)},
      startGuideMm:guide('起点截面中点 XYZ（可选，mm）'),endGuideMm:guide('终点截面中点 XYZ（可选，mm）'),
      midGuides:{kind:'points',label:'中段定位（可选，最多 8 行）每行 t, X, Y, Z，世界坐标 mm',min:0,value:[],
        schema:{...list(list(scalar,4,4),0,8),examples:[[[0.237,9.156,4,0.85],[0.537,5.556,4,1.1],[0.811,2.268,4,0.35]]]}},
      optimize:choice('优化方式',{manual:'按给定张力',regular:'均匀控制点间距',curvature:'减小曲率变化'}),toleranceMm:tolerance()}
  },
  reflectLines:{
    name:'提取视向轮廓',result:'wire',aliases:['反射轮廓线','reflect lines'],
    notes:'选一张面，按世界视向提取所选面或所在对象的可见光滑轮廓线，保留三维坐标。仅返回视向相切轮廓，不包含全部锐边或镜面光带。',
    fields:{target:face('选来源面'),scope:choice('分析范围',{body:'所在对象',face:'仅所选面'}),direction:xyz('观察方向 XYZ',[1,1,.2])}
  },
  gordonSurface:{
    name:'Gordon 控制网曲面',result:'face',aliases:['周期曲面','闭合网格','异权 Gordon','异权圆弧','Gordon surface'],
    notes:'依次选 U、V 两组各 2–8 条精确边，跨组每对只交一次。weightMode 默认 compatible，同组对应权重须兼容。闭合方向选周期边，另一组至少三条，按周向顺序选取。异权 homogeneous 仅限双开放，可选三条拱高 1、2、3 mm 的圆弧和两条连接左右端点的直线。缺交点、交点权重无法统一或控制权重非正会拒绝。freeformReport 回读权重模式、网格和采样偏差。闭合不保证接缝高阶光顺。',
    constraint:{not:{required:['weightMode'],properties:{weightMode:{const:'homogeneous'}},
      anyOf:[{required:['closedU'],properties:{closedU:{const:true}}},{required:['closedV'],properties:{closedV:{const:true}}}],
      description:'weightMode=homogeneous 要求 closedU、closedV 均为 false。'}},
    fields:{uEdges:edge('沿 U 的边',0,2,8),vEdges:edge('沿 V 的边',2,2,8),
      weightMode:{...choice('有理权重',{compatible:'兼容权重（默认）',homogeneous:'异权（双开放）'}),min:0},
      closedU:{label:'U 方向',kind:'choice',options:{false:'开放',true:'闭合'},value:false,schema:{type:'boolean'}},
      closedV:{label:'V 方向',kind:'choice',options:{false:'开放',true:'闭合'},value:false,schema:{type:'boolean'}},toleranceMm:tolerance()}
  },
  rotationSweep:{
    name:'绕心旋转扫掠',result:'face',aliases:['径向扫掠','rotation sweep'],
    notes:'路径沿底层参数方向，第一截面端点须在路径起点，可加第二截面在终点。由中心、参考轴与当前路径点建立局部标架。保持径向长度或随半径缩放。路径不能触轴。输出独立面。',
    fields:{path:edge('选路径边'),profiles:edge('选起点截面及可选终点截面',1,1,2),
      pivot:xyz('中心 XYZ（mm）',[0,0,0]),axis:xyz('参考轴向',[0,0,1]),
      radialScale:{label:'径向尺寸',kind:'choice',options:{false:'保持',true:'按半径缩放'},value:false,schema:{type:'boolean'}},toleranceMm:tolerance()}
  },
  splitSurface:{
    name:'等参分面',result:'face',aliases:['分割曲面','split surface'],
    notes:'选一张面，在参数范围内固定 U 或 V 沿等参线切分。位置须介于 0 和 1。开放样条面沿原有 UV 裁剪环分割，并在原曲面支撑上生成子面。保留内孔的裁剪边界，回读面数与总面积。每段裁剪后的等参线须形成独立、完整的分界。切线被内核合并或仅部分切开时拒绝结果。',
    fields:{target:face('选目标面'),axis:choice('固定方向',{U:'U',V:'V'}),positions:values('参数比例，逗号分隔',[.5],1,12)}
  },
  joinSurfaces:{
    name:'合并样条面',result:'face',aliases:['曲面合面','join surfaces'],
    notes:'按相邻顺序选完整矩形平面或非周期非有理样条面。要求完整等参共边与匹配的参数。统一节点并保留真实折痕，不填孔。',
    fields:{faces:face('按相邻顺序选择面',0,2,8)}
  },
  curveOnSurface:{
    name:'面上参数曲线',result:'edge',aliases:['UV 画线','curve on surface'],
    notes:'按顺序给出目标面参数范围内的比例坐标 U,V。默认按输入参数直接连线。shortestU=true 时仅对完整一周的圆柱面开放线，逐段选择最近的周期副本跨接缝，不允许退化为零长。曲线须完整落在实际面域内，避开孔洞。闭合线至少需要三个不同的面上点，其 UV 参数点不能全部共线，首尾点不重复。',
    constraint:{not:{properties:{closed:{const:true},uvPoints:{maxItems:2}},
      description:'闭合面上曲线至少需要三个不同的点。'}},
    fields:{target:face('选目标面'),
      shortestU:{kind:'choice',label:'圆柱 U 跨缝',min:0,options:{false:'按原参数',true:'短向跨缝'},value:false,schema:{type:'boolean'}},
      uvPoints:{label:'U, V 比例，每行一点',kind:'points',value:[[.1,.2],[.5,.8],[.9,.2]],schema:list(list({type:'number',minimum:0,maximum:1},2,2),2,64)},
      closed:{kind:'choice',label:'曲线形态',options:{false:'开放',true:'闭合'},value:false,schema:{type:'boolean'}}}
  },
  waterlines:{
    name:'等高线组',result:'wire',aliases:['多层截面','waterlines'],
    notes:'按世界坐标原点、截面法向与各层有符号距离（mm）求交。读取各层段数，未命中层为 0。',
    fields:{target:face('选目标面'),origin:xyz('原点 XYZ（mm）',[0,0,0]),direction:xyz('截面法向 XYZ',[0,0,1]),offsetsMm:values('各层偏移（mm），逗号分隔',[1,2,3],1,32)}
  },
  flattenFace:{
    name:'柱锥面展开',result:'face',aliases:['圆柱展开','圆锥展开','flatten face'],
    notes:'完整无孔的圆柱或圆锥参数面展开到 XY 平面，核对母线长、边弧长与面积，保留来源面。',
    fields:{target:face('选圆柱或圆锥面')}
  },
  blendCurve:{
    name:'空间曲线接顺',result:'edge',aliases:['曲线过渡','blend curve','曲线相接'],
    notes:'选择两条开放边及各自接点，按底层参数区分起终点。两侧可独立指定 G0/G1/G2 与张力。生成独立过渡线，核对两侧切向角与曲率差。',
    fields:{a:edge('选第一条边'),b:edge('选第二条边',1),endA:end('第一接点'),endB:end('第二接点',true),
      orderA:order('第一侧接续'),orderB:order('第二侧接续'),scaleA:tension('第一侧张力'),scaleB:tension('第二侧张力')}
  },
  joinCurves:{
    name:'拼接空间曲线',result:'edge',aliases:['合并曲线','join curves'],
    notes:'依次选 2–16 条首尾相接的边，自动对向，保留原有拐角和有理权重，生成一条样条边。大于 0.000001 mm 的间隙请先接顺。check=strict 拒绝接点折返与任意两条来源边的区间重叠，report 仅报告相邻接点。junctions 按接点回读间隙、夹角、曲率向量差、连续性与重叠长度。省略 check 维持旧版行为。',
    fields:{curves:edge('按顺序选边',0,2,16),check:{...choice('接点检查',{strict:'拒绝折返与重叠',report:'仅报告'}),min:0}}
  },
  extendCurve:{
    name:'延伸空间曲线',result:'edge',aliases:['空间延长','extend curve'],
    notes:'选一条开放边，按参数首端或末端沿切线或密切圆延伸。G2 模式零曲率处沿直线。可保留整条或仅取新增段。',
    fields:{source:edge('选来源边'),end:end('延伸端'),mode:choice('延伸方式',{G2:'G2 保持端点曲率',line:'沿切线'}),
      lengthMm:number('弧长（mm）',2,.0001),output:choice('结果',{joined:'整条曲线',extension:'仅新增段'})}
  },
  splitCurve:{
    name:'分割空间曲线',result:'wire',aliases:['按长度分段','曲线打断','split curve'],
    notes:'沿原边参数方向按弧长比例或毫米切分。可选相交边，清空位置只按交点切。回读各段长度和总长。check=strict 拒绝重叠区间，intersections 区分 crossing 横交和 tangent 相切。省略 check 或 legacy 保留旧版行为。',
    fields:{source:edge('选被分割边'),cutters:edge('可选相交边',1,0,8),unit:choice('位置单位',{fraction:'弧长比例（0–1）',mm:'距起点（mm）'}),positions:values('分割位置，逗号分隔',[.5]),check:{...choice('交点检查',{strict:'拒绝重叠区间',legacy:'兼容旧工程'}),min:0}}
  },
};
export const entries=Object.entries(specs);
export const mapTools=fn=>Object.fromEntries(entries.map(([id,spec])=>[id,fn(spec,id)]));
export const constructionContracts=mapTools(s=>{
  const fields=Object.entries(s.fields);
  const properties=Object.fromEntries(fields.map(([name,field])=>[name,{...field.schema,description:field.label}]));
  return {description:s.name+' / '+s.aliases.at(-1),refs:{min:s.minRefs??1,max:16},notes:s.notes,
    paramsSchema:{type:'object',additionalProperties:false,properties,required:fields.filter(([,f])=>f.min!==0).map(([key])=>key),...s.constraint}};
});
export const examples=mapTools(s=>Object.fromEntries(Object.entries(s.fields).map(([k,f])=>[k,f.value])));
export const constructionRoutes=mapTools((s,id)=>({tools:[id,'queryGeometry','preview.start','preview.commit'],method:'execute',usage:s.notes}));
