# api.workbench

脚本工作台页面 API（AI 主入口）。workbench.status({context,workbenchId?}) 读最近运行、runId 及 active。仅当前成功预览可 apply。取消返回 cancelled:true 才视为已取消，no_change 不代表已取消。相同幂等键重试须使用原参数和原始 context。在 cad.model 的 splineFace 参数中可选 checkSectionsZMm:[0,0.05] 预检直纹刀具。自交或未测完时通过 error.details.firstIssue 回读并停止，成功查 modelReport.checks[].sectionAudit。补片边缘贴合用 workbench.modelCapabilities 读取 replaceFaceRegion，可加 matchRims:{vMinEdge:0,vMaxEdge:2,maxPoleShiftMm:0.000012}。开口四段从零起，选择与单张矩形样条补片 V 两端对应的相对两段。按三维几何最近点对应开口。已经贴合的补片不插结或移动控制点。调整时保持支撑面、开口和公差，严格检查本步整件。控点调整后如需同步保留面开口裁线，从 modelReport.checks[].retainedPcurveRepairs 读取修复前后间隙和原边公差。preview、apply、read 的 outputs[].modelReport.checks 查 rimMatch.protectedV 和 rims[].beforeGapMm、afterGapMm、poleBoundMm，失败查 WORKBENCH_PATCH_INVALID 和 error.details。用 workbench.getExtension 读取 cad.makeFlatBackSolid，在 build 内用有序 4–81 行列空间点阵插值并封平背。闭合环形轮廓用 cad.makeRadialSolid，控制圈同向由内向外，首圈与中心等高；按实面复核轮廓。沿 U 方向相接的同序端行主面用 cad.makeBridgedSolid，每道 joins 给出 before、after 退让比例。按周向闭合时传 capCenter:[x,y,z] 和与面片等数的 joins，最后一项接回首片，第一列必须同高。capReliefs 可选，最多 16 个平台内的径向浮面，每个用 center、rings 描述，最外两圈与平台同高，界线不得重叠。continuity 默认 G1，相切接续；改为 G2 时用五次过渡匹配两端曲率，谷深可能变化。从 workbench.preview、apply、read 的 outputs[].modelReport.checks 查 op=makeBridgedSolid。seams 每道 joinIndex（从零起）分 before/after，按构造坐标在缝合实面含端点采样 stations=501 站。maxGapMm、maxNormalAngleDeg、maxCurvatureJumpPerMm 分别对应 gapV、angleV、curvatureV（0–1），法曲率方向垂直接界。G2 可在 joins 单项设 preserveCenter:true（默认 false），两端以五次曲面接续，U=0.35–0.65 保留相同张力和退让的 G1 原形。内置双瓣接谷从版本 2 起可选「G2 保留中段」。profiles 按 joinIndex 报告中段相对 G1 同参数 13×61 点最大距离 maxCenterDriftMm、最小有符号高度差 minCenterDeltaZMm 和位置 worstUV、lowestDeltaUV。该差值不能代替固定位置的截面。每道 joins 可传 sections:{angleDeg:126,offsetsMm:[3.5,5,6.5]}，以镜像和放置前的局部坐标 x cosθ+y sinθ=偏距截过渡面，角度单位度，1–5 个偏距须严格递增。profiles[].sections 按 V 控制网单调性确定共同范围 rangeMm。cuts[].current 和 reference（同张力 G1）分别返回 80 段抽样与谷底细分的 valleys、peaks、最低点 minPointMm、minUV 及平面残差 residualMm。deltaZMm 为当前最低 Z 减 G1 最低 Z，负值表示下陷。最低点可在端部，不能据此认定存在谷底。状态 sampled、partial 或 unavailable；原因 V_NOT_MONOTONE、NO_COMMON_RANGE、OUTSIDE_COMMON_RANGE 或 SECTION_SOLVE_FAILED，缺测不按零处理。示例双瓣和自由五瓣花版本 3 已附截面，整花偏距按跨度与 30 mm 之比缩放。整张过渡面按 41×61 点取垂直等 U 线的法曲率绝对峰值 maxAbsCurvaturePerMm 和 peakUV。保形可能提高峰值，应结合斜光检查。protectedRegions 每片 gridIndex 在保留 uRange 取 10×21 点，maxDriftMm 和 worstUV 对照本次未裁主面。直接输出有上次同键接面时，sameSourceAsPrevious 表示同位、同网且旧保留区覆盖本次区域，不等于两次成品实测。未涵盖平台、封底、后续加工或全域连续性。采样只报告，不自动判定合格。旧工程缺报告可重新预览。定位失败或导数退化返回 GEOMETRY_INVALID。固定半径加工另用圆角工具。周缘按弧段分接用 cad.makeRimSolid，part 可独立出件，trim=0 检查锐接，非零试接。preview 回读体积、范围和实体数。折回、穿底和缝合失败均不提交。先 connect() 取 catalogHash 与知识包，再 searchTools({query:'workbench'}) / getTools({ids:['workbench.putScript','workbench.setParameters','workbench.preview','workbench.apply',...]}) 读取完整卡片。闭环：putScript → setParameters → preview → apply；溯源用 resolveSelection/locateSource/locateParameters；脚本库用 listDefinitions/readDefinition 检索版本。两步均传 library:"builtin" 查询内置示例（双瓣接谷、自由五瓣花、周期边局部修正、裁线同参修正），省略时只查工程定义。用 importDefinition({context,pack,idempotencyKey}) 新建独立实例，read 读回 definitionId、definitionVersion、definitionSourceHash。预览成功后再应用，exportDefinition/importDefinition 交换已校验定义，用 previewUpgrade/applyUpgrade 检查差异再更新。动态扩展：listExtensions / getExtension 列出平台 cad.*（仅 build 内）与脚本 defineWorkbench.extensions 声明的函数；可调用脚本扩展走 invokeExtension（隔离解释器，只返回 JSON 值）。脚本的 fields、build 和扩展都在单独的 QuickJS/WASM 上下文运行。cad.* 返回仅在本次 build 有效的句柄。预览用 runId 提交或取消，脚本和参数草稿分别记历史。改稿时源码输出保留 ID 和顺序，重建有依赖的当前实体；需要重开后再改则 files.save({mode:"editable"}) 保留源与加工配方。卡片由 src/workbench/contracts.js 生成。apiVersion=1。

## 用工程来源组合精确建模

连接当前工程，先用 `workbench.modelCapabilities({context})` 读取操作的 `paramsSchema` 和输入数量。用 `getState()` 获取精确实体、曲面或曲线的 ID。脚本用 `ui.body` 声明来源字段，用 `cad.input(values.字段名)` 引用。已有输出保持原特征位置，所以新增来源必须在被更新特征之前。

`cad.model(op, params, inputs)` 返回本次构建使用的形状句柄。`inputs` 按操作顺序填写，坐标为世界 XYZ 毫米，旋转用度。空间样条可作为扫掠路径，轮廓可旋转、扫掠或放样。`surfaceFill` 接收独立边，`surfaceTrim` 接收独立面和实体刀具，`sewFaces` 可缝合当前多个中间面。一个 `cad.output` 提交一个有效正体积单实体。组合配方最多 48 步，同一次预览合计 120 步，每个输出最多引用 16 个工程来源。

`union` 接收两个已相接实体；`seamRadiusMm` 用当前布尔生成的交线构造恒 R 过渡。内核拒绝传播到其他边，检查有效性、材料变化和两侧接缝。`modelReport.checks` 回读交叠体积、过渡面、接缝角和实际圆截面拟合。`radiusSamples` 中的空值表示对应面没有通过该采样方法的圆截面拟合。`cut` 和 `intersect` 使用有序目标与刀具。`checkClearance` 把第二实体当孔规或保护体，测正体积干涉；通过后保留第一实体的几何。

### 局部接补、半径规律和保形裁剪

- `splineFace` 用实际控制点、阶数、节点与重数建独立曲面，允许权重和周期轴。`sphericalPatch` 创建有界解析球面片。两者均可作为中间几何。splineFace 可传 checkSectionsZMm 指定 1–5 个不同的水平截面高度，检查 V 向两列一次、两端各自等高的非有理非周期直纹样条。发现横穿自交或未完成时停止并回报 error.details.firstIssue，未采到不能证明无自交。
- 切割旋转曲面时直接核对布尔差集的拓扑和体积，保留周期接缝与切孔边界。刀具完全切光原坯时回报切割后无剩余实体。
- `sewFaces({makeSolid:true})` 支持一张能独立闭合的面，例如完整球面。半球需要底盖，只有一个完整闭合壳才能转实体。
- `cut` 对新建样条原坯连续用 cylinder 切孔或切拱时检查闭环和开放交线。同中心等高径向内刀穿过原坯中心却无材料变化时，用同一周期控制圈换起点复核，仍无切除则拒绝，回读 removedVolumeMm3 和 seamShift。严格检查不通过时，仅尝试在原支撑面上重算闭合孔口的空间边和两侧裁线，若拟合未通过，仅当原切孔结果为单个闭合实体且常规检查通过时保留原结果，strictValid=false、refinementApplied=false 和 reviewReason 提示复核。未通过常规检查的结果仍拒绝。modelReport.checks[].rims 报告本步边号、原公差 edgeToleranceMm、8193 站偏差 beforeGapMm / afterGapMm 和最大空间边修正量 maxCorrectionMm。不会自动修改导入件。
- `replaceFaceRegion` 在当前精确实体的一个支撑面上按闭合 UV 样条开口，再缝回一张或多张作者提供的曲面。用同一个 `support` 内的世界点和原面 UV 验证面身份。开口线须按内环方向且完全位于支撑面内。回读接缝实测间隙、法向差、接补面数和开口面积。可选 matchRims:{vMinEdge:0,vMaxEdge:2,maxPoleShiftMm:0.000012} 仅适用于四段开口和单张完整矩形补片。两个编号从零起，按开口顺序选相对两段，分别对应补片 V 下限和上限，端点自动判向。固定支撑面和开口，按三维几何最近点对齐。边界已贴合时保留补片原控制网，需修正时沿 U 插结，仅调整补片两侧各三列控制点。U 两端不动。只接受未放置的非周期非有理夹持样条，两向至少三次且中段保护区非空。位移限值单位 mm，须大于 0 且不超过 0.00005。控点微调后，缝合生成的开口共边若有严格边面超差，仅在原边公差内同步保留面的裁线，回读 retainedPcurveRepairs。本步整件须通过严格检查，后续步骤需重新核验。检查 modelReport.checks[].rimMatch 的 protectedV、refinedUPoles 和 rims 的 beforeGapMm、afterGapMm、poleBoundMm、worstU、samples。WORKBENCH_PATCH_INVALID 时查 error.details 的 edgeIndex 和 requiredMm，未提交候选。
- `replaceCutWindow` 接收原实体、实体刀具和一张接补面。对每张参与切口的刀具面提供点和 UV 见证，以及两行 `toPatchUv` 系数 `[a,b,c]`，将当前切线的参数 `(u,v)` 映射到接补面参数 `a*u+b*v+c`。使用实际布尔裁线求局部对齐。当前只接受一个闭合开口。超出 `toleranceMm` 的投影、缝合或严格边面检查失败时，保留已提交实体。
- `filletLaw` 按共属一条真实边的唯一世界端点匹配，`s` 表示从 `fromMm` 到 `toMm` 的归一化弧长。站点覆盖 0 至 1，相邻站点最小间隔 0.0001。相同相邻半径定义恒半径段，其余按平滑曲线过渡。回读法截面的 `radiusMm`、`radiusErrorMm` 和拟合残差。默认截面半径容差 0.001 mm。接合链扩展到未指定的相切边时拒绝。
- `cad.model("matchPeriodicBoundary",{expectedEdges:1,halfWidthU:0.5,maxShiftMm:0.000008},[cad.input(stock)])` 仅修正单实体上严格检查失败、沿固定 U 的全周 V 周期样条边。expectedEdges 指 1–8 个失败面，每面恰有一条同域超差边。仅支持无定位变换的非有理样条，U 至少五次，V 至少三次。halfWidthU 是支撑面 U 参数半宽。maxShiftMm 是控制点最大位移，正数且不超过 0.00001 mm。固定空间边和原边公差，在副本内移动局部支撑面，预览读取 repairs 的 faceId、edgeId、uRange、beforeGapMm、afterGapMm、edgeToleranceMm 和 maxPoleShiftMm。仅当本步整件严格检查通过才返回候选。失败码 WORKBENCH_PCURVE_REPAIR_FAILED，后续加工仍需重新严格检查。
- `cad.model("repairTrimParameters",{maxEdgeShiftMm:0},[cad.input(stock)])` 在单实体副本中修正二维裁线与空间边的同参误差。默认 0 锁定空间边。显式允许微调时上限不超过 0.00001 mm，且每边控制点位移还受原边公差限制。保留原支撑面。多段拟合会考虑二维和三维结点，候选须通过整件严格边面检查。读回 strictFailuresBefore、correctedFaceUses（含重复修正）、adjustedEdgeCount、maxPoleShiftMm、maxEdgeMovementMm（采样）、strictValid。失败码 WORKBENCH_PCURVE_REPAIR_FAILED。严格通过不代表没有局部折返。
- `clipFlatBack` 沿世界 X 或 Y 在原曲面参数域保形裁切。原件须有一张非周期、非有理的 B 样条顶面和一张水平平背，顶面 X、Y 分别按 U、V 仿射变化。支持原平面轮廓含内环，以及 `makeFlatBackSolid` 仿射点阵围成的轴向竖直侧壁。裁切保留原顶面支撑及同侧原壁，并在裁线处精确封口。回读实际平背面积、体积、原边复用和轮廓环数。

失败预览的 `error.details` 在可用时给出超限测值、裁线见证点或传播边数。`preview.outputs[].modelReport.checks` 记录成功步骤的实测结果。

下面是一段通用练习。数值需换成实际工程坐标，`setParameters` 传入当前精确来源 ID。

```js
defineWorkbench({apiVersion: 1, title: "接合与通孔检查",
  fields(values, ui) {
    return [ui.body("stock", {label: "来源实体"}),
      ui.number("sectionHalfWidth", {label: "截面半宽 mm", default: 1.4, min: 1.1, max: 1.9})];
  },
  build(values, cad) {
    const stock = cad.input(values.stock);
    const section = cad.model("ellipse", {center: [0, 0, 18], normal: [1, 0, 0],
      xDirection: [0, 1, 0], majorRadius: values.sectionHalfWidth ?? 1.4, minorRadius: 1});
    const ring = cad.model("profileRevolve", {axisPoint: [0, 0, 12],
      axisDirection: [0, 1, 0], angleDeg: 360}, [section]);
    const united = cad.model("union", {seamRadiusMm: 0.2}, [stock, ring]);
    const gauge = cad.model("cylinder", {center: [0, -8, 12], direction: [0, 1, 0], radius: 4.9, height: 16});
    const checked = cad.model("checkClearance", {}, [united, gauge]);
    cad.output({key: "joined", shape: checked, replaceInputs: [values.stock]});
  }
});
```

省略 `replaceInputs` 会保留来源的独立显示。指定后，应用结果接管这些来源在最终画布上的位置，原来源和依赖仍在历史中。同一输出键的特征 ID 不变。修改后，用新 `preview.runId` 和源码、参数哈希应用。会重建受影响的下游特征，旧面边序号无法可靠映射时会拒绝并要求重选。预览失败保留当前已提交几何，可用 `status` 回查原运行和提交回执。

局部改动可从 modelReport.reusedSteps 读取本次配方执行复用的前序步骤数。仅在来源 BRep 快照与前序操作一致时复用，末尾摆放和孔规仍重新计算。此缓存只在当前 Worker 保留一份，与可保存的工程检查点独立。
用原 `runId`、应用键和哈希可回读同次 `apply` 的回执。之后从 `getState()` 取新修订再继续操作。可重算工程保存脚本、输入和配方。默认最终态以最终几何打开，工作台记录可供溯源。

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
