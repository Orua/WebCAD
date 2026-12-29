---
name: webcad-page-api
description: Operate an open WebCAD browser CAD page to create, edit, measure or export models through its public frontend API. Use for WebCAD modeling requests, including short drawing requests on a selected WebCAD tab.
---

For Codex local Python, build123d, CadQuery, OCP or text-to-cad geometry exchange (本地建模直传、取回几何), read onboarding.localCad and api.local-cad on the live page. Only a local authorized host targeting the chosen localhost WebCAD tab can use Workspace.show / pull_shape. The integrated kit exports localCadSources from scripts/page-client.mjs. Verify the kit first. Python is never executed by the page.

Use the current WebCAD page's public API and modeling history. Respect the user's chosen browser and target tab; do not reload an existing document to discover tools.

For threaded/interlocked rings, buckles, chains or key rings (穿接、穿串、相扣、内口贴紧、不要悬空), follow the live handshake's `onboarding.knowledge.assemblyDocId` and route to `modeling.interlocked-assembly`. Read that full chapter from the current verified knowledge package before positioning: it defines actual threading, first inner-surface contact under tension, non-penetration, separate solids and measurements. A separated collision-free arrangement is insufficient. This instruction is WebCAD-delivered knowledge after handshake, not a rule to hardcode in the Agent program; no preinstalled skill is required.

On the first handshake, follow `connect().onboarding.knowledge`. Download `automation/agent-knowledge.json` and its `agent-bundle.zip` to authorized host storage. Verify the ZIP and every listed member by SHA-256 and size, including `index.json`, `agent-routing.json` and `routes.json`. Reuse a verified cache only for the matching page base URL, build and catalog/docs hashes. Refresh changed or damaged files. Read bootstrap docs once, then only selected workflows and complete tool cards. Report unavailable storage or downloads. Downloading the package does not authorize running host code.

## Native MCP host

When the current Agent exposes webcad_* MCP tools, use that inventory and the actual host capability receipt. The host downloads and verifies the published package; follow its knowledgeReceipt rather than downloading it again. Unknown capabilities: webcad_docs(method="route",args={"query":"本次任务","limit":2}); known IDs: webcad_docs(method="getTools",args={"ids":["transform"]}). Read a selected chapter with webcad_docs(method="readDocs",args={"docId":"api.modeling.methods.execution-strategy"}), following nextCursor for needed content. Candidates are alternatives, not a full reading checklist. Use each card's mcpCall/methodTools/contextPolicies; getState does not accept context. Submit structured batches through webcad_submit(method="run",args={context,idempotencyKey,steps},requestKey). No Node is required for run. Inspect the current feature.addMany card for its separate feature limit and atomic semantics.

MCP route accepts query/limit, not scope. planLayout is a published fixed numeric planner exposed by webcad_docs; planSource and readLocal below belong to the optional page client, not this MCP host. Local Python/JS may calculate bounded parameters only when the interpreter is actually verified; script success is not CAD commit. Do not obtain grants/cookies or call internal APIs from scripts. Use current task temp/output and authorized inputs. Canvas outages do not disable independent company knowledge, conversation files or local calculations.

## Optional authorized page API / CDP host

The following page/client examples require an explicitly provided authorized send channel. They are not native MCP examples.

Route task descriptions through `agent-routing.json` (source reconstruction, templates, profiles, machining, rounding, Logo/relief, inspection, editing, files); exact menu actions still use `routes.json`. For new/reconstructed/modified models read `api.modeling.start` and `api.modeling.guide`, then route with `route(query,{scope:"modeling"})` to one `modeling.*` workflow. Compare construction and datums before selecting a branch; only then fetch that branch’s complete cards. On failure read `api.modeling.problems.diagnosis` and select the relevant diagnostics, reconciling unknown outcomes first. Related methods are optional references; never bulk-load all workflows/branches. Use a single `template.*` card for a template, not the master `quickModel` catalog. The optional host helper supports `createPageClient({send,knowledge:{baseUrl,directory?}})`, automatic download in `connect()`, `route(query)` and `readLocal({docIds,toolIds})`; see `api.knowledge-cache`. Live context/IDs never come from cached files.

For unfamiliar products, read `api.product-source` and use host `planSource(brief,{includeKnowledge:true,maxChars:32000})` to select a structural family and its complete cards from one verified snapshot. Record target parts, roles, source version, section evidence and unknowns. TypeID is a candidate hint; a reviewed family can cross categories. Photographs alone or unresolved source conflicts keep `canPlan:false`. Planning is caller-asserted, read-only, and cannot certify dimensions. Exact closed wire paths now use `profileSweep` when the saved section is already normal to the path start; preserve source curves rather than fitting a convenient oval template. Source operations are separate run steps when the current `addMany` allowlist does not include them.

For an installed package, read local `routes.json` when the user names a menu action: it maps the actual UI action to public tool IDs, methods and usage. Search the file or use `findLocalRoutes` in [scripts/page-client.mjs](scripts/page-client.mjs); return only matching entries to context. It is a build-time index, not current document state. Check the live page's hashes before using cached contracts. The browser entry is `automation/agent-start.html`; its machine entry is `automation/agent-start.json` relative to the deployed page base.

Bind the tab using the browser tool's current instructions. Inspect the host's actual capabilities. If an authorized script capability such as CDP is available, read its documentation before calling the page API. Do not infer script support from API visibility, use read-only evaluation for writes, or install a bridge/service to bypass a host limitation. Report a genuinely unavailable channel.

In that channel, check for `window.webcad.api.connect`. If missing, report an older page version; do not assume old `window.webcad.action/execute/ready` examples apply. Read `automation/quickstart.md` relative to the target page's base URL when needed. Current page contracts take precedence over local repository files or old manuals.

For discovery, call `api.connect({queries:["本次能力"],limit:2,includeContracts:true})`. When IDs are already known, use `api.connect({toolIds:["advancedLoft","transform"]})`. Read `api.readDocs({docId:"api.workflow"})` on first use, and `api.run` documentation for the batch envelope. Do not read the whole catalog or source tree. Full cards already returned by connect need not be fetched again.

On Page API 1.93.0 and later, a property draft appears as a manualTask blocker in connect and in getState. Read getState({compact:true,fields:["inspection","manualTask"]}) for inspection.propertyDraft and the current quickDrawing, fit, layoutCheck and printability panels. Keep the human draft intact until the designer applies or cancels it. Read the current panel result before deciding whether a new calculation is needed.

Check `canExecute`, `blockers`, `buildId`, and hashes. Wait for a busy kernel; do not commit/cancel the user's preview without task authorization. Search returns candidates, not a geometry plan. `template.*` cards describe a single template; execute their `minimalExample` with `op:"quickModel"` and `params.kind`, never with the discovery ID. Distinguish a 2D circle, solid ring and circular extrusion; clarify materially different intent when context does not resolve it.

Compose `api.run({context:connection.requestContext,idempotencyKey,steps})` within the live handshake limits.batch.maxSteps and host safety limit. Use `add` for geometry and `execute` for edit/delete/history commands. Link actual results with `{$ref:"part.createdBodyIds.0"}`; transformations may replace body IDs. Split complex models into meaningful stages, check state between batches, and retain named editable parts. In CDP, wrap asynchronous expressions in an async IIFE with `awaitPromise:true` and inspect exceptions.

Measure key dimensions and inspect the matching rendered frame. Report committed geometry, visible result, and generated/exported files separately. Do not export or save merely to finish a drawing request. For partial failure inspect `progress`, `recovery` and raw errors; earlier commits remain. Read current state before planning only the remainder with a new key. Unknown/timeout outcomes require inspection before retry; an identical request/key returns the old receipt, not a continuation.

For source-drawing reconstruction, read `api.reconstruction` once and `api.design-checks` when checking material. Set expectations from the latest drawing/user requirements, including section, bars, joints and openings. `inspectDesign` batches source-labelled bounds, solid counts and world material samples; use `requirePass:true` before an authorized export to stop on mismatches or unverified assumptions. Boundary samples remain unverified. Correct dimensions and one solid cannot prove section shape, fillet continuity or the entire product; inspect the actual section/fit where those are required. Build principal parts, machining and rounding first, then Logo. Reuse templates only when their section and path prerequisites match.

Optional persistent cache: download the target page's `automation/index.json` and `automation/tool-library.mjs` using an authorized host tool, keyed by source and catalog/docs hashes. Search the snapshot programmatically and return only needed cards to context. Never cache document state, entity IDs or topology tokens as reusable knowledge. Refresh on hash mismatch; downloading a manual is not an installation or an execution channel.

Read [references/connection.md](references/connection.md) for installation/update commands, host adapter requirements and a short client example. The optional `scripts/page-client.mjs` accepts an already authorized CDP `send` adapter, reads a fresh context for each batch, generates a unique key, awaits page promises and reports uncertain outcomes without replay. It does not open a browser, grant permissions, install dependencies or start a service.

## 准备单简化入口

明确的建模操作（含advisory）优先读prepareOperation/applyPreparedOperation短卡：准备返回prepared或needs_input。按questions.answerPath或answerPaths补答同一preparationId；只有缺少真实设计意图才问用户。prepared后按nextCall应用编号，不重拼refs/版本/hash。其余工具先用prepareToolCall({context,toolId,args})，用callPreparationId/answers续接；prepared后按原工具nextCall执行，blocked不绕过宿主管理或伪装成功。全部卡均有preparation入口，示例见api.prepare-tools。浮雕readRelief返回reliefId，页面复用真实高度/分层/轮廓/孔洞/来源，尺寸、凹凸、实际高度须明确，曲面落点不猜。文件导入仍用宿主已登记的附件resourceId。

## 确定参数后的快速提交

源图/尺寸已确认且无需中间面边查询时，读取 api.feature-plan 与 feature.addMany 卡；在run中用method:addMany一次提交主体、刀具、定位、布尔。每项使用key，refs用当前ID或{feature:"earlierKey"}。计划保留每个可编辑特征，一次重建/一个撤销步骤；失败全部不提交。Logo、选择性圆角与需要当前拓扑的加工分段执行。不要把未确认源参数变成模板假设。结果steps的elapsedMs用于区分建模、检查、导出；整件用宿主计时，不将内核时间称为端到端。


## LOGO直连与阶段约定

先读当前api.logo和readLogo卡。原生宿主优先readLogo({context,sessionFileId,allowUpload:true,targetWidthMm,reviewPolicy})，宿主直接Services并验证/本地保存矢量，只把矢量送入页面。不得取Cookie/服务密钥、伪造Origin或自行调用内部接口。没有此能力就明确报告，不谎称已走直连。
默认automatic接受已验证稿并输出“已完成矢量化”等真实进度，再用logo.params.logoId继续雕刻。只有用户要求先看/调整才preview，logoWizard action open打开大窗并结束本阶段等待确认。继续时读取当前wizard.logoId，保留用户编辑；不重复转换、不把整个轮廓数组交给模型。点数/精度由发布适配器自动处理。图像35mm默认是可缩放放置稿，不是源尺寸实测。目标面/深度/定位和最终几何仍由当前卡及页面内核验证。

工作台先取 `workbench.putScript`、`workbench.setParameters`、`workbench.preview` 和 `workbench.apply` 的卡片。用当前源码和参数哈希应用最新 `runId`。半坡续面先用 `analyzeSlopeContinue` 定位接缝，按 `slopeContinue` 实体模式预览，并回读闭合状态、下降截面及指定孔区探测。

## 弯带、路径阵列与斜面支座
先读 api.guide.path-tools 和当前工具卡。curveSweep 的脊线可按弧长布站，非圆恒截面可指定造型坐标路径平面法向。pathPattern 沿线弧排布单一精确来源，以首个路径点为旋转基准。profileExtrude 到面拉伸使用世界平面，沿拉伸方向加余量。用 getState 核对当前修订、报告与画面，再实测截面、位置和材料。

分段扫掠只给 segments。尖角可选 transitionMode 为 right 或 round。恒截面勿传导轨或端帽。单体警告见 bodies[].loftReport.warning 和 envelopeWarning，批次见 results[].result.warnings。改阵列和刀具位置后同时检查旧址、目标孔口和被加工成员，失去唯一引用时重选。

## 本地编程模型
通过获授权的浏览器通道将本地 STEP/BRep 字节 files.register 后 files.import。首次插入按世界原点定位。更新前检查 files.capabilities().replaceExactSource 和当前工程实例，传 replaceFeatureId、当前 context、唯一 idempotencyKey，省略 placement。核对 inserted.replacedFeatureId 和渲染修订。有关联加工时停止替换，保留旧模型。getState().selection 读取当前选择。files.export 指定 ids 后 files.read 取回精确几何，使用后 files.release。

## 点阵封平背
需要单片卷边、折面或浮雕时，通过 workbench.getExtension 读取 cad.makeFlatBackSolid 的契约。脚本 build 内调用 cad.makeFlatBackSolid({points,baseZ:0})，points 是按均匀参数采样的 4–81 行、4–81 列空间点阵，投影不得自交或折回。用 cad.output 输出后预览，检查体积、包围范围、截面与壁面，再应用。需要真实主面拼接时分别建体，勿用点阵替代独立部位的接面。

环向轮廓使用 cad.makeRadialSolid({center,rings,baseZ:0})。控制圈从内向外排序，第一圈与中心等高，第一列选在计划径向接线。每圈不重复首点。环向为光滑闭合的三次控制曲线，尺寸以实面为准，不按控制点极值验收。

按独立部位起形、干拼和定界后，同序端行接触且列数一致的平背主面可用 cad.makeBridgedSolid({grids,joins,baseZ:0})。每个 joins[i] 用 before、after 两个 U 参数比例退让，tension 指定切向长度系数。先对一处试接，检查交界外主面是否保持和交界处是否相切，再推广。不能表示固定 R 或任意导入面。

沿环形主面周缘接合用 cad.makeRimSolid。用 part=0 和 1 起各索引独立出体，干拼后只选一个周缘弧段，trim=0 保留锐接，再局部试接、核对切向和保形后逐处推广。控制行不含共边，环向接合区不重叠。详见 workbench.getExtension。

改稿应用保留既有输出 ID，并重新计算引用它的下游特征。需要重开后继续修改时使用 files.save({context,mode:'editable'})。见 workbench.preview 的 rebuiltBodyIds。缺少可重算输出的旧快照需回原可编辑工程；不要重复追加同一脚本输出。

## 复用脚本定义

先用 `workbench.listDefinitions({context,query})` 核对名称、definitionId、version 和 apiVersion。用 `workbench.readDefinition({context,definitionId,version})` 读取指定版本的 pack。复用前核实单位、输出和参数含义。升级现有实例时先用 `workbench.previewUpgrade` 看 diff、parametersPreview、canApply 和目标版本。参数重命名或单位变化须明确映射，确认后用同一 pack、当前 workbenchId 和新幂等键调用 `workbench.applyUpgrade`。核对 definitionVersion、输出 ID 和下游加工，再保存可编辑工程。

## 从网格或源参数恢复曲面

先读 `api.mesh-reconstruction`。有 .sculta 源参数时，先用 files.register 登记原件，files.inspectInsert 核对单位和零件名，再用 files.import 的 partIds 选件。保留源坐标和声明单位。scultaPart 支持受限字面参数，勿执行宏或从三角网格猜造参数。

只有 STL 时，明确 units，导入后用 `inspectMeshReconstruction({context,bodyId})` 取得当前 geometryHash 和组件编号。检查开放边及接触壳。必要时指定 componentIndex 和 section 的 axis、positionMm 查看截线。用 `meshReconstruct` 预览，refs 引用原网格，传 geometryHash 和 fitToleranceMm。光洁过渡用 surfaceGoal="fair"，核对 construction.joins 和 maxStationMoveMm。贴合网格用 "mesh"。尺寸验收另给 deviationToleranceMm、按需指定 rmsToleranceMm 并启用 strictDeviation。识别容差不能代替双向偏差。

对照请求数、完成数、未重建位置、未采样面及 assessment.reasons。只在用户明确接受待验结果时使用 acceptCandidate。单独显示重建体检查反光，避免原网格重叠造成斑纹。files.export 的 ids 只列已核实的精确结果，省略会包含隐藏对象。重开 STEP 核对实体数、外廓、体积和关键截面。抽样达标不能证明整面误差上限。

## 空间曲线与曲面建线

3–12 行、3–12 列的规则点阵用 fittedSurface。非均匀采样选 parameterCubic，uParameters 对应行、vParameters 对应列，均从 0 到 1 严格递增。等距点阵锁边修顺选 fairCubic，lockedNodes 是零基 [行,列]，fairness 默认 0.1，tolerance 以 mm 限制最大对应位移。切换 interpolation 时仅传新模式字段。读 freeformReport 核对放置前参数误差、锁点与离散二阶差分能量。

两体直壁相向端面用 blendSolid。两侧张力随位置改变用 variableBridge。midGuides 最多 8 行 [t,x,y,z]，t 沿第一边从起点到终点严格递增，排除端点。XYZ 为跨向中点的世界坐标 mm。复核 controls.midGuides 和 seamQuality。reflectLines 提取可见视向轮廓。surfaceAnalysis 的 draft、rainbow、isophote 以世界方向显示角度，probe 读取实面角度，不能直接判定能否脱模。

gordonSurface 依次选两组成网边，闭合方向须为周期边。两组均开放且圆弧拱高不同时可指定 weightMode=homogeneous。每组 2–8 条、跨组每对仅一个交点。查 freeformReport 的正权重、站位和双向采样偏差。省略 weightMode 保持原兼容规则。rotationSweep 的截面与路径端点相接。spatialSpline 的 controlled 模式支持点切向、直段、手柄权重及边面参数定位。

用 splitSurface 沿等参线切分。joinSurfaces 仅合并完整兼容的非有理样条面或矩形面。curveOnSurface 按 UV 点建线，waterlines 批量截线。flattenFace 展开无孔完整柱锥面。

选边后按参数首尾用 blendCurve 接顺，joinCurves 顺序拼接，extendCurve 延长，splitCurve 按长度或交点分割。核对 freeformReport 中的长度与接续误差。

读 `api.freeform-modeling`。mixedCurve 用两视图边求交，先预览 branch=0 再按中点选择交线。spatialSpline 开放插值支持首尾切向。networkSurface 新建时可用 strategy=adaptive，核对排序与双向偏差。isoCurve 按裁剪面取等参线。wrapCurveOnFace 用 UV 比例包覆共面边，检查长度变化，不能当作等深刻字。

## 修顺、接面与固定半径

先用 queryGeometry 定位当前边和邻面。读 `api.freeform-modeling`，用 surfaceAnalysis 的 pathNormals 沿世界坐标 pathMm 检查实际裁剪面，用 seams 核对共边两侧间隙、法向差、端点和失解站位。保留设计棱，修前修后用同一条测线和视角比较。

- 局部波纹按 `api.surface-sculpt` 使用 surfaceSculpt。strategy="fair" 时可省略 amountMm 或传 0 按光顺设置修顺，正值用于限幅。用 lockPointsMm 保护关键位置，限制 scope 和 influenceMm，复测峰谷与边界。整体降峰不能代替局部修顺。
- 平背直壁件上两张适用的完整等参样条面共享一条边时，用 surfaceBridge 的 sharedTrim。a、b 引用同一共边和不同邻面，continuity 均为 G1，beforeMm、afterMm 指两侧退让量。只试一处，核实新接线和主面保形，再推广到同类位置。
- 指定固定 R 时用 fillet，显式给 edgeIds、radius 和 radiusFallback="none"。滚动圆角要在接触线中段及两端取真实法截面。平背无孔件分段凹立壁补口可按选边顺序传 wallRadiiMm，长度与 edgeIds 相同，首项等于 radius，回读 blendReport.wallSegments。余量不足时保留原件，不能自动减 R。
- 旧工程因球面修正出现 UNSAFE_LEGACY_REFERENCE 时，保留原文件，从源 STEP 重新识别几何位置。只自动恢复能唯一匹配的直接直边圆角或倒角。已损坏的复导件须追溯初始原件。重开时检查局部外缘和保护点，闭合单体仍可能丢失局部形状。

## 干拼、搭接和局部加工

先读 `api.precise-details`。用同一修订的 measure 取实面 bounds，避免把显示估算值写进尺寸。对每一对实体指定 inspectFit 的 expectation，分别检查留缝、接触、允许搭接或前后遮挡。inFront 必须传 probeXY，按世界 +Z 观察，未命中不得判通过。不能用投影重叠替代三维相交。

悬起部位用 raisedSpan，先明确根区和允许交叠体积，再给出有序截面、保护区及覆盖测点。按肩根和前端实际接合关系复核倒扣。限界圆角 boundedFillet 默认整条直边。单条曲锐边可给 segments，按原参数域归一化给 1–4 个严格分离的内部区间，核对平面止口、截面实测半径、段外锐边和保护面。按净空预选用 autoRange:true，省略 segments，查 rangePlan.windows 中 verified 区间。单段显式变径用 endMode taper 或 smooth 加 transitionFraction，核对中段与两端实际半径。多片时另核对 segments[0].joints 和 endpoints，内部圆弧不能作为收尖端。多站变径用单个直边区间及 radiusStations，按段内弧长比例指定半径，首尾归零，radius 等于峰值。多棱交汇选择同一顶点的完整锐边组，junction:true，核对中心接缝和未选棱。要求恒球半径时使用 radiusMode rolling 和 segments，并检查轨迹法面和主曲率。固定止口截面定 R，另读 maxPrincipalRadiusDeviationMm，勿假定整面等主曲率。任一段失败整批不应用。patchOpening 的 bridge 默认 G0，G1 或 G2 用 continuity 选择，divisions 省略时自动分界。多边闭环用 mode polygon 和来源边表 boundary，缺省输出独立 G0 壳，layout single 按外轮廓裁一张面，核对外边与指定中心。多边外围过渡带用 layout collar、supportFaceId、bandFraction 和 continuity，必须分别读取 networkCheck 的外圈与内部结果。需要内外缝同级时指定 layout network，确认 interiorPassed。仅明确允许退让才用 layout setback、setbackMm 和 centerMm，报告保留段与替换角，输出独立壳。联合网络可用 fairing audit 审查或在明确 maxDriftMm 后用 optimize，检查 repaired、panels 和所有接缝。双面封底的整体光顺用 fairing audit，明确最大漂移后才用 optimize 与 maxDriftMm。核对 applied、reason、前后曲率、接缝与位移上界。空间面选 mode spatial，以三维间距和 G1 或 G2 验证，output shell 含原面，patch 仅补片。均无底、非实体，不复用受检壳边号。自适应独立建片用 pairing 为 adaptive，matches 可指定原边和定向后第二边的内点参数对。核对 continuityCheck.joins 中的原面接缝和新增分界，G2 另验法曲率差，不静默降级。分组减料 groupedCut 按主体、刀具顺序给 refs，检查每组减料和验证耗时。trimAirFraction 默认 0，仅在已确认两端空行程时按明确比例使用。所有操作先读 preview.scope，提交后取 detailReport，失败保留原件。

“检查 → 工序回放”读取单案例 ZIP。脚本用 files.register 登记后按 inspectStages 的 chainHash 核对版本，逐工序审阅形体、净空、薄壁和动作。动作不成立时显式 reject 并附 note。旧链只用于对照。回执齐全不能替代视觉审稿，禁止推断加工放行。

## 网格曲面重建

只用 STL 时读 `api.mesh-reconstruction`。用 `inspectMeshReconstruction` 核对来源指纹、可选数量和 `componentsTruncated`。单批最多 256 个组件，单个网格最多分析 120000 个三角面。按实测闭壳数和未建部位报告结果，保留源网格。多分支已经合成单壳时优先找分件网格或按部位取截线。

## 分体造型与阶段回执

多个独立部位最终接成一件时，起形前读 `connect().onboarding.knowledge.stageEvidenceDocId` 指向的 `api.stage-evidence`。按 parts 独立体、fit 干拼、sharp 锐接、trial 局部试接、plain 整件素面、detail 细节依次记录。干拼先看穿插与遮挡，试接先比同位置截面。保留主轮廓、孔和保护点，勿从成品倒拆阶段。

在有权限的 Node 宿主中，从已核验的集成版安装包 `scripts/page-client.mjs` 导入 `stages`、`readStageChain` 和 `sealStage`。先读取已有链，确认下一阶段、同一页面实例和已渲染修订。按章节实现独立冷开 readback 和实面复核 review 两个回调。每次只封存当前阶段，核查 model.step、model.webcad、view.png 和 receipt.json。故障或回执不明先对账，保留未决问题。仅在全部复测通过后推进。宿主能力不足时明确未完成项，不把这些函数作为页面命令发送。
