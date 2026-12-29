# api.freeform-modeling

# 异形件建模与验收

## 入口和顺序

先打开当前工程，调用 connect 发现工具，确认 canExecute 与 blockers。读取本版本完整工具卡和 api.run 或 feature.add。所有坐标、位置容差和厚度用毫米。数字型 edgeId、faceId 由 queryGeometry 当前读回；每次换面、修面、撤销、开档或改上游后重新读取。refs 是有序的当前对象 ID，refIndex 从 0 开始。空间操作使用世界坐标。

| 工作 | 工具 | 输入与实际结果 |
| --- | --- | --- |
| 按测量行程拟面 | fittedSurface | refs=[]，points 为 3–12 行、3–12 列的矩形 XYZ 点阵，单位 mm，使用放置前坐标。interpolation=parameterCubic 时 uParameters 对应行，vParameters 对应列。每轴长度匹配且从 0 到 1 严格递增，含两端。回读对应 UV 的 maxCorrespondenceErrorMm、nodeCount、sampleCount 和 minNormalizedJacobian。省略 interpolation 沿用 approximate，等距逐点插值用 uniformCubic。 |
| 保住边界和校准点，消除点阵噪声 | fittedSurface | interpolation=fairCubic 采用等距参数。外圈固定，lockedNodes 另给最多 32 对零基 [行,列]，不可重复或越界。fairness 默认 0.1，范围 (0,100]。tolerance 限制成品对原始点阵的最大对应位移，默认 0.01 mm，范围 0.00001–0.5 mm。检查 lockedNodeCount、maxLockedErrorMm、energyBefore、energyAfter。二阶差分能量只量度离散点阵。 |
| 实体光顺连接 | blendSolid | 在两个实体上各选一张平行相向的无孔端面。支持同轴整圆或边数相同的凸直边轮廓，邻面须为直壁。移除端盖，新建五次过渡壁并缝成独立闭合体，核对各接缝角差、间隙和增料体积。seamQuality.edges 回读两端的真实接点与闭合边标记。 |
| 变张力过渡面 | variableBridge | 两侧各选一条开放边和该边所属的支撑面。maxAngleDeg 只统计要求切向的边，G0 单侧和双侧 G0 的汇总均返回 null。G0 默认同向配对时会对齐反向的平行直边，pairing 回读第二侧方向和是否自动对齐。按第一边参数顺序为两侧分别填 1–9 个等距站位的张力（0.1 至 2）。自动模式比较三个整体倍率后保留评分最低的结果。可选 localWeights 每行输入中心参数、半宽、第一侧及第二侧倍率，最多 8 行。半宽至少 1/16，区间须在 0–1 内，倍率及加权后张力均为 0.1–2。startGuideMm 和 endGuideMm 分别固定第一边起点、终点所在横截面在参数 0.5 的世界坐标，可单独输入。midGuides 每行 [t,X,Y,Z] 固定跨向 v=0.5 的世界坐标（mm），最多 8 行。t 沿第一边从起点到终点严格递增，须在 0 与 1 之间，例如 0.237,9.156,4,0.85。重复 t 拒绝，留空维持原行为。controls.midGuides 回读实际点与误差。所有模式均按采样检查截面折返和内部退化，controls 回读采样数、推进、按边界速度归一化的最小雅可比及端部定位误差。输入局部倍率或定位点时，成品接界也须达到请求等级。seamQuality 含两条真实裁剪边的四个端点及横向法曲率采样。 |
| 提取视向轮廓 | reflectLines | 选一张面，按世界视向提取所选面或所在对象的可见光滑轮廓线，保留三维坐标。仅返回视向相切轮廓，不包含全部锐边或镜面光带。 |
| Gordon 控制网曲面 | gordonSurface | 依次选 U、V 两组各 2–8 条精确边，跨组每对只交一次。weightMode 默认 compatible，同组对应权重须兼容。闭合方向选周期边，另一组至少三条，按周向顺序选取。异权 homogeneous 仅限双开放，可选三条拱高 1、2、3 mm 的圆弧和两条连接左右端点的直线。缺交点、交点权重无法统一或控制权重非正会拒绝。freeformReport 回读权重模式、网格和采样偏差。闭合不保证接缝高阶光顺。 |
| 绕心旋转扫掠 | rotationSweep | 路径沿底层参数方向，第一截面端点须在路径起点，可加第二截面在终点。由中心、参考轴与当前路径点建立局部标架。保持径向长度或随半径缩放。路径不能触轴。输出独立面。 |
| 等参分面 | splitSurface | 选一张面，在参数范围内固定 U 或 V 沿等参线切分。位置须介于 0 和 1。开放样条面沿原有 UV 裁剪环分割，并在原曲面支撑上生成子面。保留内孔的裁剪边界，回读面数与总面积。每段裁剪后的等参线须形成独立、完整的分界。切线被内核合并或仅部分切开时拒绝结果。 |
| 合并样条面 | joinSurfaces | 按相邻顺序选完整矩形平面或非周期非有理样条面。要求完整等参共边与匹配的参数。统一节点并保留真实折痕，不填孔。 |
| 面上参数曲线 | curveOnSurface | 按顺序给出目标面参数范围内的比例坐标 U,V。默认按输入参数直接连线。shortestU=true 时仅对完整一周的圆柱面开放线，逐段选择最近的周期副本跨接缝，不允许退化为零长。曲线须完整落在实际面域内，避开孔洞。闭合线至少需要三个不同的面上点，其 UV 参数点不能全部共线，首尾点不重复。 |
| 等高线组 | waterlines | 按世界坐标原点、截面法向与各层有符号距离（mm）求交。读取各层段数，未命中层为 0。 |
| 柱锥面展开 | flattenFace | 完整无孔的圆柱或圆锥参数面展开到 XY 平面，核对母线长、边弧长与面积，保留来源面。 |
| 空间曲线接顺 | blendCurve | 选择两条开放边及各自接点，按底层参数区分起终点。两侧可独立指定 G0/G1/G2 与张力。生成独立过渡线，核对两侧切向角与曲率差。 |
| 拼接空间曲线 | joinCurves | 依次选 2–16 条首尾相接的边，自动对向，保留原有拐角和有理权重，生成一条样条边。大于 0.000001 mm 的间隙请先接顺。check=strict 拒绝接点折返与任意两条来源边的区间重叠，report 仅报告相邻接点。junctions 按接点回读间隙、夹角、曲率向量差、连续性与重叠长度。省略 check 维持旧版行为。 |
| 延伸空间曲线 | extendCurve | 选一条开放边，按参数首端或末端沿切线或密切圆延伸。G2 模式零曲率处沿直线。可保留整条或仅取新增段。 |
| 分割空间曲线 | splitCurve | 沿原边参数方向按弧长比例或毫米切分。可选相交边，清空位置只按交点切。回读各段长度和总长。check=strict 拒绝重叠区间，intersections 区分 crossing 横交和 tangent 相切。省略 check 或 legacy 保留旧版行为。 |
| 画瓣脊、截面与空间边界 | spatialSpline | points 按曲线行进顺序输入 XYZ 或 {refIndex,edgeId,nearMm}。顶点吸附到一条精确边的端点。开放曲线可选择 interpolate 或 fit，闭合曲线使用 interpolate，首点只输入一次。controlled 模式支持 pointTangents、linearSegments 及 weights，序号从 0 起。点可绑定边参数 parameter 或裁剪面 uv 位置。开放插值可指定 endpointTangents，两向量都沿行进方向。回读 tangentAnglesDeg。编辑时传 [] 解除切向。 |
| 俯视和正视合成一条空间线 | mixedCurve | a、b 分别是各视图中同一个部位的精确边。directionA=[0,0,1]、directionB=[0,1,0] 为示例。branch=0 先取全部，按 branches 的 midMm 核对交线，从 1 选单条，读取 projectionDeviationMm。来源变化时重新预览。 |
| 提取曲面参数线 | isoCurve | target 选精确面，axis=U 或 V 表示固定的参数。positions=[0.25,0.5,0.75] 按裁剪面参数范围取线，实际距离可能不等。segments 按输入顺序给出各位置的分段数。 |
| 图案包覆 | wrapCurveOnFace | curves 为共面精确边，plane 选 XY、XZ 或 YZ。整体外框按 uvBox=[0.1,0.1,0.9,0.9] 映射到 target。先 swapUV 后 reverseU、reverseV，长度比例看 lengths[].ratio。只输出面上曲线。碰到孔洞或边界缺失，请调整范围。 |
| 按纵横多条线建面 | networkSurface | 各组 2–6 条开放精确边，strategy=adaptive 时自动排 uEdges 和 vEdges，排序后各边对应的原始下标见 uOrder、vOrder。省略或 ordered 时保持输入顺序，需要按位置排列。跨组各有一个交点，首尾交点到达所选边端点。计算双向插值和交点修正，回读 uDeviationMm、vDeviationMm。 |
| 按外圈和导向建面 | surfaceFill | 单闭环由空间坐标、顶点或精确边确定。points 控制内点，guideEdges 可直接选 spatialSpline 结果。G1/G2 边绑定所属邻面。输出独立曲面或带符号厚度的实体。 |
| 局部调整已生成的面 | surfaceSculpt | 在当前 B 样条面按住拖动预估局部起伏，或指定一个点或闭合区域、方向、位移和影响范围。预览和应用时核对精确位移。锁定完整剪裁边界及孔圈。scope.kind=point 可在 pointMm 外传 pickRay={originMm,direction} 精确求选定裁剪面与相机射线的唯一正向交点，距显示点不超过 0.5 mm。核对 sourcePointMm 与 pick.correctionMm。修顺用 strategy=fair 和 fairing 选项，amountMm 正值限定毫米位移。复核 surfaceSculptReport.quality 的 improved、before/after.meanSquaredCurvaturePerMm2、maxDeviationMm 与 protectedBoundary 各孔漂移。 |
| 在面上敷线和分区 | projectCurveOnFace | target 指定当前精确面，curves 指定 1–8 条精确边。direction 给世界方向，reach=forward 或 both，output=curves 或 faces。分面结果覆盖原目标面，源保留；可用 extractFaces 提取所需面片。 |
| 接顺边链 | surfaceBridge | 每侧同一邻面上依次取边，a/b 给 refIndex、faceId、edgeIds 和 continuity。每侧 1–16 段，按弧长对齐。两侧都开放或都为光顺闭环，闭环自动找起点。pairing=auto 自动配对，reverse 反转第二侧。G0 仅验位置，G1 加验法向，G2 另验跨缝曲率差，支持平面、圆柱面和 B 样条面。每段在支撑面副本和过渡面的试缝上实测 51 点。核对 freeformReport.seamQuality 和各段 source，试缝边号不能作工程选边号。 |
| 接顺两张面 | surfaceBridge | a/b 指定开放边及其同对象邻面，给定 G0、G1 或 G2。单向圆收用 sectionBlend，先卷面后主面，设厚度轴和两端接入比例。两侧均为 G2 目标，不传 tension。采样出现反弯则拒绝。pairing=direct 连接同参数端点，reverse 连接相反端点。tension 控制侧边接入尺度。回读最终接缝的法向和曲率采样误差。普通双来源桥按原对象、邻面和方向恢复边引用，支持直边、开放圆弧和非周期 B 样条边。曲线重编号或来源平移后须唯一匹配，方向改变或存在多个对应边时停止重建。match 可匹配带孔单跨四边面上的一条单调参数裁剪弧，保留影响带外的内环，其余三边须为等参边，复合次数最多 12。平背直壁件可选 sharedTrim，在同一体的同一共边处绑定两张完整等参 B 样条面并指定 G1。beforeMm/afterMm 以实面中站弧长标定，回执含沿轨范围及实际接界误差。共边方式输出独立闭合体，保留来源。穿越孔、周期面、超宽或不完整边界明确拒绝。 |
| 单独修回旧件 | replaceSurfacePatch | refs[0] 是要换面的单一实体，其余 refs 是已做好的新面来源。removeFaceIds 与 patches 分别指定旧面和新面，核对外缘和全部自由边界后缝合为一个闭合 BRep。结果单独生成，原实体可用于比较。 |
| 修顺原 STEP 的高频起伏 | surfaceFairing | 使用原坐标导入且身份匹配的 STEP 和绑定的高度位移场。保留外轮廓、共边、孔圈与来源的附属结构。 |
| 成体 | thickenFace / sewFaces | 已有一张有效面时可沿法向增厚。有完整封闭外壳时用 sewFaces 且 makeSolid=true。检查实际 solidCount、封闭结果与版本。 |

## 曲率、接缝和壁厚回读

surfaceAnalysis({context,mode,bodyId,...}) 使用当前修订号。zebra 在视图中按法向生成反光条纹，zebraDirection 为 vertical 或 horizontal，stripes 为 6–36。comb 指定 edgeId，可用 8–64 点取样，返回实际采样位置、曲率和曲率向量。thickness 指定 1–4 张当前 faceIds、每方向采样数 grid 及可选的 thresholdMm 和世界方向 direction；总候选点不超过 100。使用每个点首次离开连续材料的厚度，回读 thinnest、belowThreshold、outside 和 unresolved。按已测出的点着色，最薄值以实际测点为范围。showInView:false 仅返回数据，mode=clear 清除临时覆盖。进入预览或更新几何后重新检查。

draft 拔模色图、rainbow 彩虹角度、isophote 等倾角纹传世界方向 direction。draft 的 thresholdDeg 为临界角，红负、绿正、黄临界。isophote 的 stripes 指条纹数。按渲染法向显示，不证明整件能脱模。可传 probe={faceId,pointMm} 定位实面内一点，读取有符号 draftDeg、angleDeg 及投影残差。

用 surfaceAnalysis({context,mode:"ruledSections",bodyId,faceIds:[0],zLevelsMm:[0,0.05]}) 检查选中直纹样条面的水平截线。V 向两列一次，端边各自等高，非周期非有理，每次 1–5 个 Z 高度。每个 U 结点区间取 16 段寻找相交种子，再用原生 D1 双参数求交。sections[].status 分 crossing、outside、incomplete、none-sampled。每层最多列 16 处，limited 或 unresolved 需复查。未采到不能排除相切、重合或更小的回环。

使用 surfaceAnalysis({context,mode:"edgeAudit",bodyId}) 对整个精确对象做严格有效性检查。未选边时只在失败面定位超差；传 edgeId 则只测该边在各面的使用，strictValid 仍指整件。samples 指每处的采样数，范围 33 至 4097，默认 1201。采样总预算 500000 点，最多 512 处。overruns 给出三维边和面上裁线按相同参数回算的最大采样偏差与位置。红点标示这些位置。退化、不同参数、未覆盖边界等未测情况见 unresolved。omittedUses 为超过预算未检查的处数。unlocatedFaceIds 表示严格检查失败但未定位超差见证点的面。未采到超差不能代替严格结论。只读检查不提高边公差、不修改模型。

pathNormals 传 faceIds、pathMm（世界坐标）和可选 direction，沿指定方向投影到实际裁剪面。均匀按测线弧长采样，返回法向、相邻变化、最差位置和未解站位。seams 传 edgeId/edgeIds，可给 faceIds 限定正面及 intentionalEdgeIds 标注设计棱。faceRoles 可标注已确认为 front、side、back 或 detail 的面；每条边仍输出实测夹角及未解点。用实面 pcurve 与 D1 量两侧法向、间隙、端点，保留范围外边与失解报告。两张不同邻面另读 edges[].sideCheck，默认选法向夹角最大的有效内部采样站，sideAt 可指定复查位置（0–1 开区间归一化曲线参数，不是弧长比例，指定时 distanceMm 为 null）。沿两侧 UV 裁线横向以 0.0002 mm 名义步长探测。用原生面内判定选出各自的内向，再扣除共边切向，得到 inward 和横向点积 transverseDot。点积 ≥0.999 为 same（同侧，检查折返），≤−0.999 为 opposite（异侧），中间为 angled，不同参、该站边面超差或无法唯一判定为 unresolved 并给 reason。位置 t、distanceMm、pointMm 和该站 angleDeg 单独回传。单站不能证明整段无折返，不改变设计棱排除或原 G0/G1/G2 筛查。

## 半坡续面分析

analyzeSlopeContinue({context,bodyId,seamAnchorMm,maxAnchorDistanceMm?,...}) 用世界锚点定位接缝；超过匹配上限时 matched:false（裁样边不得冒充）。用 slopeContinue 预览并提交闭合实体替换原件。回执含连续下降截面、缝合和贯通孔探测。需要独立曲面时显式传 output:"surface"。

## 提交、故障和示例

预览和应用使用当前工具卡的 opVersion/schemaHash、明确 refs 与 params。预览只产生当前候选几何。复核 preview.scope 的拟合偏差或接缝数据后，用返回的 previewId 和 generation 提交。getState 可读回 bodies[].freeformReport、surfaceFillReport 或 surfaceSculptReport。用 measure、queryGeometry 和 surfaceAnalysis 对已提交的几何独立复核。指定公差、自由边或连续性失败时，当前工程保持原提交版本。检查断口、端点对应、来源面和冲突约束，再调整候选。

fittedSurface 的 shapingExamples 给出两种新模式的独立创建输入。feature.edit 和 preview.update 显式切换 interpolation 时只传目标模式的参数。原模式的专属字段会清除，同一模式下省略的字段沿用原值。数组整项替换。参数轴与锁点不可混传。

gordonSurface 的异权模式按 uStations、vStations 核对成品等参线。U 向导线固定 V 站位，V 向导线固定 U 站位。读 uWorst、vWorst 和控制权重 minWeight、maxWeight。variableBridge 的 midGuides 以第一边曲线参数定位过渡方向 v=0.5 的世界坐标点。读 controls.midGuides、controls.maxMidGuideErrorMm 和 seamQuality。用空表解除内点。三种工具生成单张独立面，均保留来源。有限采样不能证明全域无自交。

例如先用 spatialSpline 画瓣脊，在 surfaceFill.guideEdges 指向该边，生成瓣面并预览，再用 surfaceSculpt 在瓣腹推抬，查询新的周边与孔圈。已有花瓣轮廓时，可用两组曲线做 networkSurface，再用 projectCurveOnFace 把叶脉投影到瓣面。旧件需要换面时先核对原剪裁环，新面在这些边界验收通过后缝回。最后用斑马纹看光顺，增厚后用壁厚色图查瓣尖及孔柱附近。


细分曲面体 subdBody。新建光滑控制笼建议 conversionMode="exactRegular"、sampleDepth=4。需要兼顾偏差和接缝法向时用 adaptiveSmooth，按每条缝合边 51 点检查，超出目标时检查 conversion.adaptive.warning。adaptiveStrict 要求加密达标。设计折痕只检查位置，读取 subdApproximation.conversion.seams.dense 与 designCreases。检查最大偏差用 finalSurfaceDeviation，缺样不能判定为通过。
单瓣卷起示例参数 {cage:{template:"naturalFlower",shapeVersion:2,widthMm:25,lengthMm:25,thicknessMm:5.8},conversionMode:"exactRegular",sampleDepth:4,detailLayer:{enabled:true,petals:[{index:2,liftMm:0.5,curlMm:0.18,deflectMm:0.12,falloff:1}],protect:{centerHole:true,bottom:true,outline:true}}}。0–3 按 +X、+Y、−X、−Y 选瓣。自由细节用 detailLayer.offsets，父面按有序顶点编号定位，局部 u、v 取 0、0.5 或 1，共享点只移动一次。先预览再提交。修改宽度时保留原笼参数及局部记录；关闭只改 detailLayer.enabled，feature.edit 时传完整层对象。保护区量测基准为笔刷后的基形，孔沿比 XYZ，外廓比 XY。protect.bottom 只保护截面参数 1.75–2.25 的底面接触带（同参数 XYZ 抽检）和最低 Z。其余下侧见 remainingUnderside，带外偏移可能超过 0.02 mm，不能据此判定整底合格。读 subdApproximation.detailLayer.protection 的 samples、regions 和 maxOffsetMm。保护控制点的固定状态与成品曲面测量分别核对。

交付前先用 inspectDraft 的 curveSamples 读取拉出方向下的局部倾角及坐标，负角只标疑似倒扣，缺样和未测面需复核。不要把离散法向当作整件脱模验证。surfaceSculpt 的 quality.before / after 中 meanSquaredCurvaturePerMm2 表示按原面面积加权的两主曲率平方和均值。核对 improved、maxDeviationMm 与 protectedBoundary.holeCount、maxDriftMm；无变化和未验证单列。

固定半径与分段立壁。用 fillet 的 edgeIds、radius 和 radiusFallback="none"。对自由曲面滚动圆角，在实际接触线两端和中段检查法截面半径及相切情况。平背无孔件的凹立壁可用 wallRadiiMm 逐边给半径，按 edgeIds 顺序一一对应，首项等于 radius。仅适用 Z=0 平背、竖直内角及支持的样条上缘。核对 blendReport.wallSegments，复查立壁与顶部补口的法向差和邻近保护位。固定 R 不足时保留基准，勿自行减小半径。多部位分阶段验收见 api.stage-evidence。

Context policy: none = no document context; identity = sessionId/documentId/documentInstanceId (revision ignored); revision = sessionId/documentId/documentInstanceId plus current expectedRevision. For writes use api.createRequestContext(), connect().requestContext or the last successful receipt nextContext/requestContext. getState().context contains revision; do not pass it unchanged as a revision-protected write context.
inspectStages: contextPolicy=identity
inspectMeshReconstruction: contextPolicy=identity
reliefWizard: contextPolicy=identity
prepareToolCall: contextPolicy=identity
prepareOperation: contextPolicy=identity
applyPreparedOperation: contextPolicy=identity
getDebugReport: contextPolicy=none
setDebugPanel: contextPolicy=identity
getMetalMaterials: contextPolicy=none
setMetalMaterials: contextPolicy=identity
getMaterials: contextPolicy=none
measureMass: contextPolicy=identity
reliefDesignFit: contextPolicy=revision
prepareReliefDesignRelief: contextPolicy=revision
reliefDesignReference: contextPolicy=revision
reliefDesignField: contextPolicy=revision
readLogo: contextPolicy=identity
reviewLogo: contextPolicy=identity
logoWizard: contextPolicy=identity
getBatchReceipt: contextPolicy=none
probeBlendRadius: contextPolicy=identity
recoverUnsaved: contextPolicy=revision
recoverKernel: contextPolicy=revision
sampleMeshRelief: contextPolicy=identity
getModelLibrary: contextPolicy=none
updateModelLibrary: contextPolicy=revision
resolveModelLibrary: contextPolicy=identity
planPatternMachining: contextPolicy=identity
prepareReliefTopologyUpgrade: contextPolicy=identity
sampleReliefHeight: contextPolicy=identity
prepareReliefSculpt: contextPolicy=identity
readRelief: contextPolicy=identity
getHistory: contextPolicy=none
planAlignment: contextPolicy=identity
selectRectangle: contextPolicy=identity
createDrawing: contextPolicy=revision
exportDrawing: contextPolicy=revision
getQuickModelUsage: contextPolicy=none
copySelection: contextPolicy=revision
pasteSelection: contextPolicy=revision
createRequestContext: contextPolicy=none
getUILayout: contextPolicy=none
setRenderQuality: contextPolicy=identity
invoke: contextPolicy=none
submit: contextPolicy=none
getJob: contextPolicy=none
cancelJob: contextPolicy=none
waitFor: contextPolicy=none
awaitJob: contextPolicy=revision
connect: contextPolicy=none
info: contextPolicy=none
getState: contextPolicy=none
searchTools: contextPolicy=none
getTools: contextPolicy=none
getTool: contextPolicy=none
readDocs: contextPolicy=none
queryGeometry: contextPolicy=identity
queryReferences: contextPolicy=identity
resolvePlacement: contextPolicy=identity
execute: contextPolicy=revision
measure: contextPolicy=identity
measureRelation: contextPolicy=identity
inspectDesign: contextPolicy=identity
inspectPrintability: contextPolicy=identity
inspectProfile: contextPolicy=identity
prepareCageEdit: contextPolicy=revision
prepareProfileEdit: contextPolicy=identity
inspectConstraints: contextPolicy=identity
projectProfile: contextPolicy=identity
inspectFit: contextPolicy=identity
surfaceAnalysis: contextPolicy=revision
analyzeSlopeContinue: contextPolicy=revision
inspectThickness: contextPolicy=identity
inspectDraft: contextPolicy=identity
inspectRound: contextPolicy=identity
readVector: contextPolicy=identity
connectVector: contextPolicy=none
fitProfile: contextPolicy=identity
traceTwinWindow: contextPolicy=identity
executeText: contextPolicy=revision
setDisplayPreferences: contextPolicy=identity
getAgentPanel: contextPolicy=none
configureAgentPanel: contextPolicy=revision
setAgentPanel: contextPolicy=revision
markLocation: contextPolicy=revision
getLocalCalculation: contextPolicy=none
setLocalCalculation: contextPolicy=revision
getLogoConverter: contextPolicy=none
setLogoConverter: contextPolicy=revision
convertLogoPdf: contextPolicy=revision
setView: contextPolicy=identity
redraw: contextPolicy=identity
capture: contextPolicy=identity
getEvidenceImage: contextPolicy=revision
run: contextPolicy=revision
getPerformanceState: contextPolicy=none
configurePerformance: contextPolicy=identity
acknowledgePerformanceAdvisory: contextPolicy=identity
files.capabilities: contextPolicy=none
files.register: contextPolicy=none
files.new: contextPolicy=revision
files.open: contextPolicy=revision
files.import: contextPolicy=revision
files.inspectInsert: contextPolicy=none
files.save: contextPolicy=revision
files.export: contextPolicy=revision
files.reattach: contextPolicy=none
files.read: contextPolicy=none
files.download: contextPolicy=none
files.write: contextPolicy=none
files.confirmWritten: contextPolicy=none
files.release: contextPolicy=none
workbench.modelCapabilities: contextPolicy=identity
workbench.list: contextPolicy=identity
workbench.read: contextPolicy=identity
workbench.putScript: contextPolicy=revision
workbench.setParameters: contextPolicy=revision
workbench.preview: contextPolicy=revision
workbench.status: contextPolicy=identity
workbench.cancel: contextPolicy=revision
workbench.apply: contextPolicy=revision
workbench.resolveSelection: contextPolicy=identity
workbench.locateSource: contextPolicy=identity
workbench.locateParameters: contextPolicy=identity
workbench.listDefinitions: contextPolicy=identity
workbench.readDefinition: contextPolicy=identity
workbench.exportDefinition: contextPolicy=identity
workbench.importDefinition: contextPolicy=revision
workbench.previewUpgrade: contextPolicy=identity
workbench.applyUpgrade: contextPolicy=revision
workbench.listExtensions: contextPolicy=identity
workbench.getExtension: contextPolicy=identity
workbench.invokeExtension: contextPolicy=revision
