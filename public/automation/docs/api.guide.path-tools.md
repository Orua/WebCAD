# api.guide.path-tools

# 弯带、路径阵列与到面拉伸
先用 getTools 读取当前完整卡。用 run 的 add 步骤提交 op、refs 与 params。以下坐标单位为 mm，角度为度。核对工作基准，避免重复应用 placement。

## 按弧长指定变宽位置
curveSweep 用空 refs。pathType 为 spine 时，stations 是对象，sections 模式则用有序截面数组。
示例参数 {"pathType":"spine","spine":{"kind":"polyline","pointsMm":[[0,0,0],[3,0,0],[30,0,0]]},"stations":{"count":5,"distribution":"arcLength"},"widthLaw":{"kind":"spline","samples":[[0,2],[0.5,4],[1,2]]},"depthLaw":1,"loftDegree":2,"rollMode":"absolute","lawSampling":"preserveKnots"}。
arcLength 用造型曲线的行程比例 s 控制宽、厚、滚转和最近剖面。此例半程在 X=15。省略分布、uniform 或 curvature 保持原参数意义。preserveKnots 先保留三条数值规律的节点及端点，剩余位置可能不等距。所需站数超过 count 时拒绝，预算 2–64。检查 bodies[].loftReport 的 spineSampling、spineFrames 中的 t、distanceMm、中心和方向。零径端点看 tipPoints。用 measureRelation 的 planeSample 实测截面。

若按弧长保留关键站，直线折线上的无扭转平端椭圆可用两侧恒定、中央单次窄过渡的尺寸规律。过渡短于相邻两跨时，loftReport.diagnostics.construction 为 spine-plateau。此时按两处关键站分面，旧面号可能变化。其他曲线或多次过渡仍须实测站间宽厚。读取单体 loftReport.warning 和 envelopeWarning，批次警告见 results[].result.warnings。

## 分段路径的折角
恒截面扫掠只给一条路径。arc、spline 用 points，segments 用 segments。请勿混入放样的端帽、导轨、连续性或脊线规律。旧档若有未参与建模的字段，检查 CURVE_SWEEP_LEGACY_LAW_IGNORED 及 fields。分段开放路径默认 transformed，闭合默认 right。遇折角时，在表单“折角过渡”中选择直角相交 right 或圆滑过渡 round，也可用相切圆弧连接。核对接头、自交与最小弯曲半径。

## 斜平面非圆截面
curveSweep 的 arc、spline 或 segments 可在 placement 前给出非零 planeNormal。所有点相对首点的离面量不得超过 0.000001 mm。round、spine 与 sections 禁传此字段。沿单位法向 N 和单位切向 T 构造截面，径向为 T×N。roundedRectangle 沿 N 取宽，沿径向取厚。ellipse 沿径向取宽，沿 N 取深。chamferedSquare 用 sectionSize 和 sectionChamfer。首、中、尾均要核对方向与尺寸。

## 沿弯边排布
pathPattern 的 refs 只给一个精确单实体。segments 为 1–64 段，line 给首尾，arc 给首、中、尾，接点误差不超过 0.000001 mm。可复用扁带的路径和工作基准。count 为 2–100 的整数，含原件。开路含两端，节距 L/(count−1)。闭环须设 closed=true，节距 L/count，不重复放置末件。
默认 fixed 只平移，可走空间路径，禁传法向。tangent 须给路径平面法向，平面误差同上，所有接头含闭合处的切向偏角须 ≤0.001°。从首点旋转原件偏移再平移到各站。默认 compound 保留独立实体，fuse 必须得到单一实体。活动来源由结果替代，原件保留在历史。核对 bodies[].pathPatternReport 的世界坐标站点、角度、弧长与节距，再用实际几何核对偏心量、长边方向及总量。站点不代表质心。

有下游钻孔、倒角或圆角时，改路径或数量后同时量测原址和目标位置。若原成员被删除或旧记录缺少可辨认的来源，收到 STALE_REFERENCE 后重新选取。仅凭等体积无法证明加工位置正确。

## 带孔轮廓到目标斜面
profileExtrude 的 refs[0] 为定位轮廓。newBody 仅引用轮廓。join、cut、intersect 还需 refs[1] 指定加工目标。extent=toPlane 使用世界坐标 planePoint 和非零 planeNormal，目标平面无限延伸。direction 为 1 或 -1，allowanceMm 沿拉伸方向增加行程。近乎平行于拉伸方向的目标面、外环或孔环任一处行程无效均拒绝。检查两侧高度、端面法向和通孔。平顶与斜顶可能等体积。

## 编辑与失败
用 feature.edit 修改原特征。替换嵌套对象或数组时给完整值，切换模式须移除不适用字段。先读取错误 code、path 和 message。核对 getState().context.revision、当前实体与 display.rendered.revision，失败步骤不应改动模型。批次中先前成功的步骤仍保留。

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
