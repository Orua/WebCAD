# api.precise-details

干拼和精确加工。长度 mm，世界 +Z 为正面。新操作只在本地 Worker 执行。getTool 读取参数契约，queryGeometry 取得本修订的面边。preview.start 后读 preview.scope，核对实面和保护区，再用同一 previewId 和 expectedGeneration 提交或取消。getState().bodies[].detailReport 返回已提交报告。
干拼预检选择 1–8 个单体，逐对调用 inspectFit。expectation 取 clearance、contact、allowOverlap、inFront。allowOverlap 允许重叠而不要求一定交叠。inFront 在指定 probeXY 检查 A 位于 B 上方，未命中为未确认。minGapMm 是所要求的净距。还要检验全局体积碰撞及其是否在允许区内。位置可用 setView 定位。尺寸输入和导出核查用 measure({bodyId,context}) 的 bounds，保守显示框仅用于适配。按多体取各轴最小和最大，对相邻体读最小间隙及见证点。
raisedSpan 保留 1–8 个候选参照并新增独立体。stations 给 3–12 个有序截面中心 centerMm、全宽 widthMm、全厚 thicknessMm 和可选 rollDeg。rootLengthMm、tipLengthMm 控制圆头延伸。root.sourceIndex 按 refs 从 0 起，zone 的 minMm/maxMm 是允许肩根交叠的三维盒，给出 minOverlapMm3、maxOverlapMm3。coverage 逐点绑定参照序号、xyMm、minGapMm、maxGapMm。protectedXY 是禁止侵入的平面框。回读 relations、coverage 和 demold，检查倒扣风险。先保留原件，不把独立搭接误判成熔合。
groupedCut 依次引用一个主体和 1–32 个闭合刀具。按包围盒相交连通分组，用真实分块核对各刀新增减料。sweepSpansPerPatch 控制高密度扫掠面的分段。trimAirFraction 默认 0；显式给 0–0.2 时，仅在两端原端盖、所去侧面和新截面都与主体分离时，裁去对应参数比例的两端空行程，记录 airClearanceMm。检查 tools、groups、booleanMs、validationMs 和实际减料。任一组失败则整步拒绝，使用保留刀具修正。结果未知查询原 getJob，不能重发；未提交组不能作为已完成的加工。
boundedFillet 缺省固定 radius，不扩链。省略 segments、autoRange 和 junction 时仅限平面支承的 1–16 条不共端点直锐边 edgeIds，保护面要求拓扑不变。
分段模式仅选一条可隔离的凸锐边，可为样条、圆弧或直线。例 {"edgeIds":[22],"radius":0.35,"segments":[{"from":0.15,"to":0.37},{"from":0.58,"to":0.82}]}。原边原生参数域按起点到终点归一化，非弧长比例。给 1–4 个 0 < from < to < 1 的递增分离区间。默认逐段法平面切开、定 R 再合回。默认每端留一个平面止口，有硬接缝。保护面 protectedFaceIds 不可选两侧支承面，拼合后按来源追踪、面积、周长与双向边界采样复核。
核查 preview.scope 的 segments[].endpoints、resultEdgeIds、sectionMetrics、seams、retainedSharpEdge，及 passes、expandedEdgeIds、affectedFaces、protectedFaces。radiusBasis 为 circular-section。各段五个截面拟合半径误差 maxSectionRadiusErrorMm 至多 0.00001 mm，纵缝法向差至多 0.1°。另报各点较接近所需 R 的主曲率半径最大偏差 maxPrincipalRadiusDeviationMm，供参考。弯曲段截面可能斜交法向，不能据此保证处处等主曲率或滚珠加工精度。任一段失败整批不提交，可单独预览明确的可行段。禁止改 R 或越过指定范围。
多站变径用一条直边、两个平面支承和一个内部 segments 区间。radiusStations 为 3–12 对 [区间弧长比例,半径毫米]，首末为 [0,0]、[1,0]，站距至少 0.01，内部半径至少 0.01，最大值等于 radius。不与其他模式混用。例如 [[0,0],[0.2,0.35],[0.8,0.35],[1,0]]。相邻站用五次平滑过渡，同值两站之间恒 R。检查 joints 和各段 sectionMetrics，以轴向法截面验收。
交汇圆角指定 junction:true、同一顶点交汇的完整锐边组 edgeIds 和统一 radius，可选 protectedFaceIds。最少三边，不得混入分段、变径、滚动球或自动选段参数。核对 blendFaces、centerTransition.faces、centerTransition.seamEdgeIds、seamValidation、retainedUnselectedEdges。中心切缝按间隙 0.00001 mm 和法向差 0.1° 采样验收。远端截边可为 G0，不允许扩链或默改 R。
要求恒定滚动球包络时传 radiusMode:"rolling"，一个 edgeIds、原边 segments 和 radius，不可混用 autoRange、endMode 或 transitionFraction。以两个支承面内偏置交线求球心，沿轨迹法面验证实际截面，主曲率半径偏差及截面误差都须在 0.00001 mm 内。看 trajectory、maxPrincipalRadiusDeviationMm、maxNormalSeamErrorDeg、retainedSharpEdge 和保护面。复杂样条需能沿两面外轮廓独立修剪；偏置奇异或接触分支无法唯一确定时拒绝。
显式变半径收尾只用于单边、单个内部 segments 区间。endMode 为 taper 渐消或 smooth 光顺收尾，必须同时给出 transitionFraction，例如 0.2 表示两端各用 20% 的轮廓长度退至锐边、中间 60% 保持所给半径。两种规律的变径分布不同，均无平面止口。多片收尾可在可重建的平面支承上按真实接触线恢复，读 segments[0].blendFaceIds、joints、endpoints 验证片序、内缝半径和实际尖端。无法唯一恢复则拒绝。核对端点、sectionMetrics.maxMainRadiusErrorMm 和 maxRampRadiusErrorMm，禁止在固定 R 失败时擅自改用变径。
自动选段时只传一个元素的 edgeIds、radius、autoRange:true 及可选保护面，不传 segments。先按支承面夹角、曲率和邻边距离筛查，细分区间边界，再用实际倒圆及拼合验证。rangePlan.windows 给出原曲线参数 from/to、估计 lengthMm、state 和 reason。仅 verified 表示实际通过。reserved 为预留，uncertain 为含风险区域，rejected 表示求解拒绝。预览候选最多四段，整批失败不写入。不可据此宣称已求出最大可行范围。
patchOpening 的 rim 模式需要一个三面闭合平背样条件，选择顶面 topFace、直壁 wallFace，中心 centerXY，指定归一化 startU 和每段 fromV、toV、outwardMm、liftMm。bridge 引用两张独立面，传各自边号 edges、reverseSecond、minGapMm 与 maxGapMm，沿 Z 直投封底。两种方式都要给 baseZ 和 preserveMm，核对 maxWitnessDriftMm、wallCount 和 freeEdges。旧面边编号不得跨修订沿用。
多边补面用 mode:"polygon"，传 1–8 个来源，boundary 为 3–8 个 {sourceIndex,edgeId}，均从 0 开始。每个来源必须使用，边自动排序成单一闭环。centerMm 可指定能看见整圈边界的分区中心。遇到交叉、重边、断口或无法验证的投影折叠会拒绝。输出独立 G0 曲面壳，不自动并回原实体，空间内缝可能有折角。来源保留在特征历史，作为当前结果的是补片壳。核查 partition、boundary、divisions、seamValidation 和 areaMm2。
polygon 选 layout:"single" 可输出单张裁剪面，无内部折线。空间边须为能稳定投影成凸多边形的直线段。centerMm 是必须经过的内部点。无指定中心的共面闭环也支持平面曲边。核对 seamValidation.maxBoundaryGapMm。此方式对外圈只要求位置连续。
polygon 用 layout:"collar" 构造外围过渡带，另传 continuity G1 或 G2、bandFraction 0.05–0.95。boundary 每项增加 supportFaceId，只有共边邻面唯一才可省略。规则直线边需可向中心投影且支承面在顶点相容。按中心向内收缩生成内圈，centerMm 控制平面核心位置。networkCheck.outer 核验最终外缘与支承面的实测法向及曲率差，interior 另验内缝。collar 只承诺外圈指定等级，内部仅保证 G0。尖角冲突按 E_ENDS 拒绝。
polygon 的 layout:"network" 与 collar 采用相同输入，共享每条径向分界的物理切向、曲率及端部导数约束。指定 G1 或 G2 时内外所有接缝都要达到所选等级，逐条核对 networkCheck.outer、interior 及 interiorPassed。沿每缝实测 49 点，位置差上限 0.00001 mm，法向差上限 0.05°，G2 曲率差上限 0.001 /mm。遇到角点冲突不降级。
polygon 选 layout:"setback" 时须明确允许改动补片外缘。给定 continuity、bandFraction、正数 setbackMm 和 centerMm。只适用于凸直边环及有共同延伸方向的平面侧壁。中心在投影内部，高度必须在所有顶点同一侧。每端按 3D 边长退让，保留段接原支承面，角区以过渡曲线替代。检查 setback.corners、retained 和 networkCheck。请求等级适用于保留段与所有内部接缝，不对新曲边与原尖角宣称连续。输出独立壳，原壁没有裁剪或自动缝合。禁止自行退让或更改中心高度。
polygon 联合建面可另传 fairing:"audit" 检查分片曲率，或 fairing:"optimize" 和明确的 maxDriftMm 做局部修整。按生成补片曲率变化的中位数筛选，限制内部控制点改动并重新核对所有接缝。fairing.panels 逐片报告前后指标、原因及结果面号，repaired 是修整片的零基序号。整体指标是各片 RMS 的均方根。共面凸直边环优先用单调五次函数构造。平行四边形采用双向可分离曲面，其余按各边距离分区，外侧一条原边可能对应多条结果边。此类单调场只审查，不再单片移动。看 partition.strategy、monotonicitySamples 及逐片回执。未选优化时不改变原求解策略。
双面跨接的整体光顺用于 mode:"bridge" 的 G1/G2。fairing:"audit" 只检查本次构造的补面网。fairing:"optimize" 必须同时设置 maxDriftMm，明确允许的位移上限。保护原面和补片边界二阶约束，联合优化曲率变化。查 fairing.applied、reason、before 和 after 的 curvatureVariationRmsPerMm2、maxAbsPrincipalCurvaturePerMm、sharedSeams、selfIntersection，以及 sampledDriftMm 和 driftUpperBoundMm。若无净收益或越界，保留未优化的补面，应用后仍会创建补面特征。检查整张补面网，不把局部采样推为全域无交叠。斑马纹可用 surfaceAnalysis 复核。
空间补口单独使用 mode:"spatial"。传两张独立面或单面壳、edges、reverseSecond、minGapMm、maxGapMm、continuity 为 G1 或 G2、preserveMm 和 output，不传 baseZ、pairing 或 matches。间距按三维对应点测量。divisions 省略时依局部标架转角分段，开边可传 [] 建一片。output:"shell" 将两张来源面和补片缝成壳，output:"patch" 单独返回补片。两者均无底无体积，原面保护点在受检组合壳上检查。continuityCheck 中边号和面号均属于完整受检壳，不能作独立补片的选边编号。查 totalFrameTurnDeg、interferenceCheck、maxSourceSurfaceDriftMm 和每缝 samples。旧 bridge 仍按 XY 投影间距验收。
bridge 可用平面或样条面，允许独立的单面壳。两侧须在 XY 上可单值投影。continuity 缺省 G0 仅位置直纹连接。选 G1 相切或 G2 曲率连续时，自动按两边转向和间距规划 2–8 片，或用 divisions 给出 1–7 个归一化的内部对应参数，如 [0.22,0.7]。递增且与相邻分界和端点至少相差 0.01。分界与实际拼合过程见 divisions[].endsMm 和 passes。
bridge 的 G1/G2 可加 pairing:"adaptive"，按弧长、转向和间距找顺序对应，独立建立每块补片并共用分界处的导数。matches 可选，传入按顺序递增的内部成对参数，例如 [[0.42,0.5]]，第二个参数按 reverseSecond 后的方向给出。读 divisions 中的两侧参数和 endsMm，核对配对、间距与补片。
提交前检查 continuityCheck.joins 中原面接缝 source 和内部分界 division。bridge 最终封闭体每缝采样 33 点，位置差至多 0.00001 mm，法向差至多 0.05°。G2 另验法曲率差至多 0.001 /mm。G1 仅记录曲率差。只验桥面接缝，不含直壁和封底，采样不证明全域光顺。超差拒绝，不降级。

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
decideServicesWait: contextPolicy=none
recoverServicesJob: contextPolicy=none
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
getServices: contextPolicy=none
setServices: contextPolicy=revision
getServicesCapabilities: contextPolicy=none
getServicesRouting: contextPolicy=none
clearServicesCredential: contextPolicy=revision
getServicesJob: contextPolicy=none
getServicesRequest: contextPolicy=none
cancelServicesJob: contextPolicy=revision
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
