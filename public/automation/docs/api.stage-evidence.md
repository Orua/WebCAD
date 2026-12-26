# api.stage-evidence

# 分体造型与分阶段验收

多部件最终接成一体、需要比较局部试接或要从阶段回执续作时，先读本章。先固定设计基准、保护点、预期接合位置和允许公差。单件直接检查或最终仍独立运动的装配可分别验收，无需为凑齐阶段强行合并。原始文件只读。

## 宿主与页面分工

集成版的 agent-kit.json 中 stageEvidence 指向已校验的 webcad-page-api/scripts/page-client.mjs。Node 宿主从该模块导入 stages、readStageChain 和 sealStage。源码仓库也可从 scripts/local-cad/stage-evidence.mjs 导入相同函数。仅在已授权文件目录和可调用页面 API 的宿主使用。纯文档版或仅有页面通道时，可以读取契约和实测，逐项说明尚未写盘、冷开或复查的部分。不要向 api.run 发送宿主函数名。

## 阶段与判据

|顺序|阶段|进入下一步前的检查|
|---|---|---|
|01 parts|独立起形|至少两个对象，每个恰好一个实体。检查各自截面和主轮廓，保留独立来源。|
|02 fit|干拼摆位|沿用相同对象 ID 集合，至少一件包围范围发生变化。核对穿插、遮挡、接触区和应留的间隙。|
|03 sharp|锐接对照|合成单实体，记录待处理交线与相邻截面。设计棱和待修硬折分开标注。|
|04 trial|局部试接|只改一处，沿同一测线比较法向、轮廓与主面保形。试接无改善就保留基准并检查原因。|
|05 plain|整件素面|逐处检查重复接界、端头及背面，确认轮廓、孔位和主峰仍在。|
|06 detail|细节完工|复核槽深、孔、最薄处及分界，重开最终 STEP 核对外形和剖面。|

03 至 06 每步均须单对象单实体。每一步都检查所有对象，包括隐藏对象。原网格与重建候选共存时，先明确要验收的工程范围，不能仅靠隐藏源件通过。不要从成品倒拆或只换名称、时间和视角来补阶段。

## 调用与复核

root 是一个案例独占的授权目录，caseId 全程一致。page 提供 evaluate(fn, arg)，绑定同一建模页面。revision 取 getState().context.revision，先确认 display.rendered.revision 与它一致。可选 jobId 仅用于核对原后台任务。回执未知先查询原任务，不能再次提交建模。parameters 只存必要尺寸和选择依据，勿写凭据或会话数据。

    const chain = await readStageChain(root);
    const stage = stages[chain.length];
    if (stage && stage === intendedStage) {
      const {dir, receipt} = await sealStage({
        root, page, caseId, stage, revision, parameters, readback, review, jobId
      });
    }

intendedStage 指本次实际完成的工序。调用方提供两个独立只读复核函数，必须检查本次文件后才可返回通过。

1. readback({dir, artifacts, snapshot}) 在另一个空白验收页打开 dir 下的 model.webcad，核对实体数、尺寸、位置及历史。计算文件 SHA-256，返回 {verified, projectSha256} 和实测值。保留原建模页及其未保存修改。
2. review({dir, live, cold, stepSha256}) 独立读取 model.step 并检查 view.png，重算摘要和实面截面，核查保护区域。返回 {verified, stepSha256, sections, protections, unresolved}。摘要为 64 位小写十六进制。sections 和 protections 应各有可复核的测量记录，unresolved 必须为空。脚本只验证回执结构和文件一致性，几何判据由复核函数落实。

通过后，编号目录包含 model.step、model.webcad、view.png 和 receipt.json。仅在 readStageChain(root) 校验文件、父回执、实例和递增修订后继续。六步齐全时停止。STAGE_RENDER_PENDING 等渲染完成再查，STAGE_REVISION_MISMATCH 重新读取当前模型，STAGE_INSTANCE_MISMATCH 保留旧链并为新实例另建目录。遇到 STAGE_CHAIN_INVALID、STAGE_ARTIFACT_INVALID 或 STAGE_REVIEW_UNVERIFIED 时停止推进并核查原始材料。失败候选可从异常的 candidateDirectory 查找，不能当作已通过的阶段。

## 工序回放与造型审稿

将一个案例的编号目录打包为 ZIP，保留原始工程、STEP、PNG 和回执。用“检查 → 工序回放”打开，或使用 files.register 登记 ZIP 后调用 inspectStages({context,resourceId})。逐步查看 timeline 的画面、截面与保护点。按同一工序检查正面、斜视、低角、薄壁、槽口和压住关系。用 note 记录测量依据和动作是否成立。拿到 chainHash 后再传 expectedChainHash、decision 和 note。decision="reject" 可以否决几何有效但动作错误的结果。只有六步完整、具备工程冷开和截面依据的新版链，才可经人工确认标作 reviewed。旧版 01–06.json 配套 STEP 与图片只供历史对照，不能升级为加工放行。用完释放 resourceId。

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
