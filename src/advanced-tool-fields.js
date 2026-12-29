import {SUBD_EXAMPLE} from './subd-contract.js';
import {guidedLoftFiniteExample} from './guided-loft-contract.js';
export const advancedNames = { ellipsoid:'椭球',guidedLoft:'导向放样',bumpSet:'批量凸点',subdBody:'细分曲面体',autoRound:"整件圆边", smoothTransition: "平滑过渡", curveSweep: '曲线扫掠', advancedLoft: '高级放样', curvedLogo: '曲面 LOGO', fittedSurface: '拟合曲面', thickenFace:'选面增厚' };
export const advancedFields = {
  ellipsoid:[['radiiMm','X、Y、Z 半轴半径 mm','[2,3,4]','json']],
  guidedLoft:[['sections','有序截面（坐标系与轮廓）',JSON.stringify(guidedLoftFiniteExample.sections),'json'],['guides','边界导轨（角色与毫米坐标）',JSON.stringify(guidedLoftFiniteExample.guides),'json'],['startCondition','起点连续性','G0',['G0','G1','G2']],['endCondition','终点连续性','G0',['G0','G1','G2']],['matchTo','来源接缝（留空为新建）','','jsonObjectOptional'],['fitToleranceMm','拟合公差 mm',.01,'positive'],['guideToleranceMm','导轨公差 mm',.01,'positive'],['matchToleranceMm','接缝位置公差 mm',.01,'positive']],
  bumpSet:[['bumps','凸点中心与半径（毫米，世界坐标）','[{"centerMm":[0,0,0],"radiusMm":1}]','json'],['blendRadiusMm','接缝圆角半径 mm',.1,'positive']],
  subdBody:[['cage','控制笼（vertices 顶点、faces 四边面、creases 折痕）',JSON.stringify(SUBD_EXAMPLE.cage),'jsonObject'],['brushes','笔刷记录（推拉、膨胀、平滑、压平、收缩、移动）','[]','json'],['detailLayer','局部细节层','', 'jsonObjectOptional'],['conversionMode','曲面转换','exactRegular',['fitted','exactRegular','adaptive','adaptiveSmooth','adaptiveStrict']],['sampleDepth','细分层数（3–6）',4,'integer'],['fitGrid','面片采样点数（5–17）',9,'integer'],['fittingTolerance','面片拟合公差 mm',.03,'positive'],['sewingTolerance','缝合公差 mm',.05,'positive']],
  autoRound:[['radius','圆边半径',0.1,'positive']],
  smoothTransition:[['radius','过渡半径',0.1,'positive']],
  // Keep the default arc recipe usable on its own. Mode-specific controls are mounted in path-tools.js.
  curveSweep:[
    ['pathType','路径类型','arc',['arc','spline','segments','spine','sections']],
    ['points','路径点 X,Y,Z（mm）','10,0,0\n7.0710678118654755,7.0710678118654755,0\n0,10,0','points3'],
    ['section','截面类型','round',['round','chamferedSquare','ellipse','roundedRectangle']],
    ['radius','圆截面半径 mm',1,'positive'],
  ],
  pathPattern:[
    ['count','数量（含原件，2–100）',5,'count'],
    ['orientation','副本方向','fixed',['fixed','tangent']],
    ['segments','连续线弧段（1–64 段，JSON）','[{"type":"line","points":[[0,0,0],[12,0,0]]},{"type":"arc","points":[[12,0,0],[26.14213562373095,5.85786437626905,0],[32,20,0]]}]','json'],
    ['closed','首尾闭合，不重复末件',false,'boolean'],
    ['outputMode','阵列结果','compound',['compound','fuse']],
  ],
  advancedLoft: [['sections','截面 JSON','[{"z":0,"points":[[0,0],[10,0],[10,10],[0,10]]},{"z":10,"points":[[0,0],[8,0],[8,8],[0,8]]},{"z":20,"points":[[0,0],[6,0],[6,6],[0,6]]}]','json'],['ruled','直纹放样',false,'boolean'],['output','输出类型','solid',['solid','shell']]],
  curvedLogo: [['pointX','点击点 X（全局）',''],['pointY','点击点 Y（全局）',''],['pointZ','点击点 Z（全局）',''],['depth','加工深度',0.3,'positive'],['scale','LOGO 比例',1,'positive'],['angle','LOGO 旋转角',0],['offsetX','局部 X 偏移',0],['offsetY','局部 Y 偏移',0],['mirrorX','水平镜像',false,'boolean']]
  ,fittedSurface: [['points','点阵 JSON · [行 U][列 V]，XYZ（mm）','[[[0,0,0],[1,0,0],[2,0,0]],[[0,1,0],[1,1,0.2],[2,1,0]],[[0,2,0],[1,2,0],[2,2,0]]]','json'],['tolerance','公差（mm）',0.01,'positive'],['interpolation','点阵求解','approximate',['approximate','uniformCubic','parameterCubic','fairCubic']]]
  ,thickenFace:[['thickness','法向厚度（正向或负向）',1,'nonzero']]
};
export const fittedModeFields={
  parameterCubic:[
    ['uParameters','U 行参数 JSON · 每行一个','[]','json'],
    ['vParameters','V 列参数 JSON · 每列一个','[]','json'],
  ],
  fairCubic:[
    ['fairness','修顺权重（0 ＜ 值 ≤ 100）',0.1,'positive'],
    ['lockedNodes','额外锁点 JSON · 零基 [行,列]，最多 32 个','[]','json'],
  ],
};
export const advancedNotes = {
  ellipsoid:'三个半轴半径均须大于零。以八片精确有理二次曲面生成封闭实体，体积对照 4/3 × π × a × b × c；中心通过参考锚点定位。可用于后续布尔和圆角，不使用网格替代。',
  guidedLoft:'截面给出 frame:{centerMm,normal,widthDirection} 与 profile 椭圆或四边曲线；1–2 条导轨必须逐站经过对应轮廓边界。新建时两端 G0、来源留空。接续时只选一个端为 G1/G2，来源填 {featureId:"当前来源ID",end:"start"或"end"}；end 指来源端。读取来源当前 B 样条导数，原段保留，不会为自动避让移动连接段。接续双方使用冻结坐标原点锚点。',
  bumpSet:'先选择来源实体，再填写1–64个世界坐标凸点。球使用 centerMm:[x,y,z]、radiusMm；椭球使用 centerMm 和 radiiMm:[a,b,c]。所有凸点一次融合，每个凸点须有外露面，批次须实际增料，再联动处理来源交线；失败时保留布尔结果并报告实际半径或跳过原因，不处理无关锐边。',
  subdBody:'细节层在基形和笔刷之后求值。按原笼面的有序顶点选择父面，U 沿首边、V 沿末边反向，0.5 为中点。共享控制点只需编辑一次。关闭图层会保留记录。四瓣花可分别调整高低、外翻和偏转。衰减越大影响越集中。平滑四环模板可保护孔沿、底带或选定外廓，从 +X 方向起按 0 至 15 编号。先预览后应用，检查实体回执 detailLayer.protection 的抽样偏移。新建时优先精确转换规则面，非规则面按采样拟合。含折痕时沿用拟合。偏差加密按位置误差触发。光顺加密还会对缝合后夹角超过 0.30° 的非规则区间加密一次，每轴最多 17 点。未达目标时提示并保留经检查的初始曲面，严格模式拒绝结果，最终采样偏差须满足面片拟合公差，超限保留原模型。规则面精确转换适用于光滑四价邻域，回退原因见实体属性。建成后在属性中点「编辑控制笼」，调整原始点位并保留笔刷回放。编辑封闭、绕向一致的四边控制笼。顶点为毫米 XYZ，面是四个顶点序号；creases 使用 edge:[起点,终点]、sharpness:0–1，1 保留尖边。笔刷是按顺序保存的 {mode:"push"/"inflate"/"smooth"/"move"/"flatten"/"pinch",centerMm,radiusMm,falloff,strength 或 move 的 deltaMm}。可选 protectVertexIds 钉住本笔中列出的原始控制笼顶点序号；未列出的相邻顶点仍可移动，因此不会锁定拟合或极限曲面。先预览再应用，之后可在历史参数中继续编辑。结果为拟合并缝合的 B 样条实体，极点区域使用有误差检测的近似。',
  autoRound:'选一个实体，自动检测全部尖锐边，包括孔和文字边，统一倒圆。已相切接缝会跳过。半径过大或某条边无法处理时整步拒绝，不默默跳过。完成后在属性或建模历史中修改半径，可更圆或退回；0.1 mm 为示例。',
  smoothTransition:'按 Ctrl 选择相交的多个面，将这些面之间的尖锐接缝联动倒圆；交汇处也一起求解。选择整个外壳的面可处理外缘，文字面须另选。半径过大、自交或目标接缝仍尖锐时拒绝。与未选面的结束边界仍可能锐利，将单独报告。完成后可在属性修改原步骤半径，不重复叠加加工。默认 0.1 mm 是示例；预览后确认。',
  curveSweep:'按行进方向输入路径，单位 mm。变宽或扭转选脊线，逐个指定截面选有序截面。',
  pathPattern:'首件保留原位，按弧长等距复制。路径起点是旋转基准，原件偏移会保留。开路包含两端，融合须连成一个实体。',
  advancedLoft:'2–12 个 XY 多边形截面，每项包含 z 与 points。z 递增、相同点数及绕序，并保持对应起点；取消直纹可生成平滑过渡。shell 是未封口曲面壳，不是实体。',
  fittedSurface:'输入 3–12 行 × 3–12 列矩形点阵。U 沿行号递增，V 沿列号递增。坐标按放置前的原点填写，公差 0.00001–0.5 mm。生成单张曲面，可再选面增厚。',
  curvedLogo:'先选择单一封闭实体的一张曲面并点击中心（显示网格点在 0.1 mm 内吸附到精确面）。轮廓正交投影，再沿局部法向等深凹刻；不跨面、接缝，不允许穿壁，不支持凸字或拔模。',
  thickenFace:'将所选的一张面沿法向增厚成独立实体；正负控制方向。会替换原对象，仅保留选中面的增厚结果。偏移自交或过厚可能失败。平面另校验结果体积与面积×厚度一致；源面边界不一致或偏移改变轮廓时拒绝提交，不自动放宽公差。'
};


