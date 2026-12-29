# WebCAD 页面 API

本机 Codex、Python 或 build123d 已算好形状时，可按[本地直连示例](../scripts/local-cad/README.md)将 OCP 形状直接送到已指定的 WebCAD 页，调用页面加工并取回精确实体。网页端使用现有公开 API，无须中间 STEP 文件。

WebCAD 面向小五金作图，可独立人工使用；Agent 和 Services 均为可选扩展。以下历史配方保留参数意义、量测差异和未验收结论，去标识不等于自主源几何。真实公司图纸、货号、原图句柄、私有工具路径不在公开说明中分发。旧 `recipes.pg` 前缀的 docId 仅作兼容别名，不表示业务身份；复用时需读取当前工具卡，并由用户授权资料重新确认来源。

## 宿主控制与默认新建定位（2026-10-10）

同源宿主调用 `iframe.contentWindow.webcad.hostControl.set({locked:true,connected:true})`；部分字段可省略。`get()` 与 `set()` 同步返回 `{version:1,locked,connected,mouseMode:'view'|'editable',pageApiWritable:true}`，重复设置相同值不触发 UI 变化。释放控制用 `set({locked:false})`。此状态不写工程、不改变 revision；页面重载后宿主须重新设置，跨源页面不能直接调用。

控制期间人工操作仅保留视口鼠标旋转、缩放、平移。菜单、属性、快捷键、文件拖入、锚点和实体手柄暂停，顶栏右侧显示连接/控制状态。`window.webcad.api` 的工程写入和查询继续工作；`getState().hostControl` 读回状态。启动默认编辑菜单、查看鼠标模式、透视投影；释放后保持查看模式。

Agent 与 UI 创建均遵守冻结定位，不再向已有模型右侧隐式排布。工作基准的 Z 避让仍独立生效；精确组合建模请归零后锁定基准，或显式指定 world/snapshot。工具卡 experimental 是成熟度，不能据此判定不可执行；须检查 canExecute/blockers。自定义截面 points2d 默认保留毫米坐标及旧折线，coordinateMode:normalized 按站点宽深缩放，interpolation:periodicSpline 使用真正的周期样条。

新追加的独立创建特征（工具卡 `placementPolicy.mode='creation-frame'`）省略 `placement` 时冻结当前工作锚点，包括单项创建、创建预览、`addMany` 和模型导入。`addMany` 共用事务开始的工作锚点。长方体以底面中心插入，其余默认模型原点；需要源世界坐标时显式传 `placement:{version:1,frame:{kind:'world'},sourceAnchor:{kind:'model-origin'}}`。既有无定位历史、旧工程重建及编辑不会应用新默认值，已定位历史使用原快照。

金属显示新默认与 CADViewer 使用同一 HDR、线性颜色、参考输出曲线及基色补光；已保存的个人渲染设置优先。Three PMREM、BRDF 和 CAD 相机仍独立，因此不保证逐像素相同。此改动只影响显示，不改变精确几何。

`inspectRound({context,bodyId,params})` 只读复用 `round` 规划器；参数、选区与限制见 `readDocs({topic:'api.round-preflight'})`。返回 `attemptCount:0`、实际范围与支撑面，推荐值不代表圆角可行。

源曲线与转换回执见 `api.source-curves`；局部精确截面旋转配方见 `recipes.analytic-root-revolve`。前者明确区分完整样条参数和拟合点，当前没有原始 NURBS 构造入口；后者仅证明已核对的圆柱/平面凹根局部，不是一般曲面圆角。

分层工程的属性面板可点击“选择图层并精修…”，或使用现有浮雕精修入口。初次无高度网格的层明确选择 4–65 控制网格，默认 33；已有网格不隐式重采样。各层草稿独立，应用只修改当前层，工程保存保留层 `values/sculpt`。预览只显示当前层控制高度，不表示全部层间台阶已经消失。

## 局部选边、失败诊断与分层精修

`queryGeometry` 可传 `expectedCount`（正整数）保护宿主的选择预期；0 匹配返回 `NO_MATCH`，数量改变返回 `SELECTION_COUNT_CHANGED`，不生成选择令牌。`filter.bounds:{min:[x,y,z],max:[x,y,z],mode:'contained'|'intersects',toleranceMm:0.000001}` 筛选世界坐标 BRep 包围盒，不能作为材料相交证明。边的 `adjacentSurfaceTypes:['plane','cylinder']` 匹配实际邻面类型；`onFaceToken` 绑定当前面后可用 `loopIndex`，结果给出当前 `boundaryLoopIndices`。改模型后重新查询，环号和旧令牌不复用。柱面候选返回 `cylinder:{radiusMm,origin,axis}`。

普通 `fillet/chamfer` 的失败 `error.report` 区分 `selection/construction/validation`，含 `attemptCount/elapsedMs/requestedAmountMm`、确认失败边与候选边、支撑面类型及附近小折角。没有确证时 `cause:'unknown'`。默认只尝试请求尺寸，不扫描较小半径。超过 4096 字符的报告提供明确 `truncated/originalChars/omittedPaths`，不静默丢弃；该报告不等于一般曲面圆角可行性证明。

分层精修示例：

```js
const draft = await api.prepareReliefSculpt({
  context, featureId, layerIndex: 1, samples: 33,
  strokes: [{mode:'raise',radiusMm:3,amountMm:0.1,points:[[0.06,-0.03]]}]
});
// samples 仅用于还没有 values/sculpt 的等高层，已有网格不重采样。
// 先检查 changedControls、canCommit、blockers，再用当前契约提交 draft.params。
await api.execute({context,idempotencyKey:crypto.randomUUID(),action:'feature.edit',
  args:{featureId,opVersion:card.version,schemaHash:card.schemaHash,params:draft.params}});
```

`layerIndex` 为当前历史参数的零起始层索引。返回完整 `params.layers`，仅所选层增加独立 `sculpt`；其他层、源轮廓与孔保持。采样 `sampleReliefHeight` 也须指定该索引。草稿增加网格时，未提交采样须给同一 `samples`；提交后直接沿保存网格读取。精修低于本层 `startHeightMm` 时拒绝。笔刷是局部高度曲面，不能作为精确 R 或全部层间接缝已消失的证明。

浮雕 `timingsMs` 与实时进度区分刀具/轮廓裁切、边界检查、`relief-boolean-build`、`relief-result-validation`；后两者现在独立计时。分层只复用刚刚验证通过的中间体，保留每层最终单实体有效性检查。柱面布尔使用锁定内核的 OBB 候选剪枝，公差仍为 `1e-7 mm`，不改变轮廓精度。

`body.align` 的完整参数例为 `{bodyIds:[movingId],target:{kind:'body',bodyId:referenceId},axes:['Y'],sourceSide:'center',targetSide:'center',group:true,gapMm:[0,0,0]}`。`gapMm` 是 XYZ 数组。成功后用 `replacements:[{before,after}]` 或 `createdBodyIds` 绑定测量；旧移动实体 ID 可能已失效。

## 分层浮雕与轮廓清理

`relief.params.layers` 按原始底面保存各层的 `heightMm`、可选 `startHeightMm`、`mode`、`regions`/`strokes`。浅细节使用完整低层加带细节孔的高层；空白区域保持原面。UI 图案文件入口接受 `.relief.json`，各层参数可在属性面板修改；AI 用同一 `relief` 和 `feature.edit`。

`contourSnapMm` 是显式二维清理网格，默认 0 关闭，每轴最多移动半个网格。小于精度的缝隙或孔可能合并，应先对照原图选取精度；复杂 DWG 微小碎边可从 0.005 mm 试起。`curveToleranceMm` 单独控制线弧拟合。相交开放刻线先二维合并，再生成实体刀具。

`getJob.progress` / `getState.kernelProgress` 返回实际层号、轮廓完成数及合成阶段，不是时间百分比。真实进度刷新三分钟停滞时限，总计算最多十分钟。分层回执的材料增减体积为 null，避免对每层反复积分整件；最终实体仍提供正常测量。

## 源图要求核对（页面 API 1.19.0）

`inspectDesign({context,requirements,requirePass?:false})` 在一次只读调用中比较精确 BRep 的世界XYZ包围尺寸、实体数和指定材料/留空点。每项要求携带 `evidence:{kind:'drawing'|'user'|'assumption',reference}`，期望来自最新图纸或用户要求，不从生成模型反推。假设及边界样点返回 `unverified`；`requirePass:true` 在未通过时返回失败及完整诊断，可停止批次后续导出。它只证明列出的检查，来源标签由调用者提供，`sourceEvidenceVerified=false`，不能代替完整连接、截面、圆角或产品验收。

完整字段、限制及批次示例：`readDocs({docId:'api.design-checks'})`。快速重建流程：`readDocs({docId:'api.reconstruction'})`，按一次取证、来源简表、主体/加工/圆角、关键核对、Logo的顺序执行。`inspectDesign` 可通过直接方法、`invoke`、`run` 与 `submit` 调用；当前上下文及读前读后修订校验一致。

### 常用工具补强（契约 1.1.0）

`mirror`、`linearPattern`、`circularPattern`、`chamfer`、`holeWizard`、`profileConstraints` 使用严格参数契约。`mirror` 当前为 `1.2.0`。执行前从当前页面读取各工具的版本和哈希；`api.run` 的 `add` 自动携带当前契约。旧工程省略新增字段时保留原有几何语义。

- `mirror` 的 `offsetMm` 为镜像平面的有符号坐标，XY 对应 Z、XZ 对应 Y、YZ 对应 X，默认 0。新建镜像省略 `keepOriginal` 时以镜像件替换活动原件。需要保留一对时显式传 `keepOriginal:true`。显式 placement 使用保存的局部平面。
- 线性、圆周与路径阵列都可指定 `outputMode:'compound'|'fuse'`，默认 compound。fuse 精确融合副本，结果必须为单实体。不连通报 `GEOMETRY_INVALID`，不提交。线性步进至少一个分量非零。数量 2–100，包含原件。
- `pathPattern` 是严格参数操作。只传一个精确单实体 ID 作为 `refs[0]`。给定 `count` 及 1–64 个依次相接的 `segments`，每段为 `{type:'line',points:[A,B]}` 或 `{type:'arc',points:[A,M,B]}`。开路径含两端，按 L/(count−1) 布置。闭环传 `closed:true`，节距为 L/count。接点容差 0.000001 mm。
- `orientation:'fixed'` 只平移，禁止指定法向。`orientation:'tangent'` 需给出非零 `planeNormal`，共面误差不得超过 0.000001 mm，所有接头切向夹角不超过 0.001°。placement 同时变换路径点和方向。相对起点的偏移随切向旋转。用 `getState().bodies[].pathPatternReport` 核对总长、节距和每站的世界基准点、弧长与转角。另测实际副本的质心和方向。
- `chamfer`: `mode:'equalDistance'|'twoDistances'|'distanceAngle'`，省略为等距离。双距离要求 `distance2`；距离加角度要求 `angleDeg` 在 (0,90) 内。`distance` 是支撑面上的距离。非对称模式可用 `referenceFaceId` 指定与所有目标边相邻的当前面，省略时按当前拓扑选择第一个邻面；`flipDirection:true` 交换两侧。`bodies[].blendReport.supportFaces` 返回实际支撑面。换模式的 `feature.edit` 自动清理旧模式字段，显式提交互相矛盾的字段仍拒绝。
- `holeWizard`: `drillPoint:'flat'|'angled'`，省略为平底。angled 的 `drillPointAngleDeg` 默认 118°；`depthReference:'cylindricalLength'|'tipDepth'` 默认圆柱段长度。钻尖高度为 `diameterMm/(2*tan(angle/2))`；tipDepth 包含钻尖并须留下正的圆柱段。检查完整钻尖不穿透第一段连续材料；沉孔/沉头须落在圆柱段内。贯穿孔拒绝 angled。切换为 flat/through 时自动清理旧钻尖字段。
- `profileConstraints.constraints`: 新增 `{type:'concentric',firstId,secondId}`、`{type:'pointOnLine',point:{entityId,point:'start'|'end'|'center'},entityId}` 和 pointOnCircle 同型。目标分别为不同的圆、直线或圆；pointOnLine 包含延长线，同心不绑定半径。仍为有界局部求解，圆弧/样条不参与。

所有失败保持最后有效历史和 revision；单位、未知字段、选择范围和模式参数由界面与公开 API 共用校验。圆角自动打磨及旧 variable-radius 限制不因本轮升级而扩大。

### 数值输入与历史修改保护

显式人工/API/表达式数值按原值建模，预览与提交不因显示或鼠标步长隐式舍入。工具卡 `numericInputPolicy` 和已标注字段的 `unit/quantityKind/quantizationPolicy` 是带哈希的数值契约；`numericInput` 回执返回请求参数及实际使用值。`dimensionPrecisionMm/anglePrecisionDeg` 只控制鼠标交互步长，内核容差独立。

人工属性、API `feature.edit`、命名参数与定位改参共享依赖检查。无关零件的后续圆角不会阻塞本件；真实依赖链中的面/边编号无法证明稳定时返回 `UNSAFE_LEGACY_REFERENCE`、`featureId`、`changedFeatureIds` 和 `affectedFeatureIds`。失败保持最后有效工程与 revision。数值编号尚非持久拓扑引用，不承诺自动重新绑定。

支持持久拓扑引用的工具会在提交时保存面、边及必要的保护面证据，包括抽壳、选面增厚、提取指定面、偏置面、等参线、柱锥面展开、实体修剪面、浮雕、圆润和单面加工。重建优先使用精确匹配，再尝试同一拓扑中的唯一几何对应。并集后的面钻孔还可匹配同一有向平面，并检查孔心仍在修剪面内。矩形边界的单面桥接可按边界方向与所在侧重新定位，求解仍使用现有连续性约束。旧工程使用原输入重建，或同时恢复原来的源几何与下游检查点时，可以补记引用。缺少对应证据时，按回执重新选择几何。

拓扑结构保持一致时，分面可继续引用唯一的单边界样条面，指定了完整边集的恒定半径圆角或恒定距离倒角也可继续加工完整边集。局部选边仍按每条边的证据重新定位。

选面或选边的自动圆润会记录首次提交采用的边缘或端头模式。尺寸联动时按同一模式重算目标和几何，编辑中明确切换模式会重新确定用法。

保存来源的拉伸/旋转/扫掠/放样加料接受共享面融合；结果须是有效、正体积、单一封闭实体且实际增加材料。分离、仅边/点接触、无材料变化拒绝，不通过移位或加长制造重叠。Worker 几何失败的 `featureId` 保留到命令及批次最终回执。

### 解析轮廓编辑方案

`prepareProfileEdit({context,bodyId,mode,entityId,targetId,...})` 从已提交的 `sketchProfile` 读取稳定图元 ID，与人工编辑器共用解析算法，不接收屏幕坐标。`mode` 为 `intersections`、`trim`、`extend`、`trimCircle` 或 `fillet`。缺少指定交点时返回候选和 `selectionRequired:true`，不自动取第一个交点。端点用 `endpoint:'start'|'end'`；修剪/延伸用明确的 `candidateId`；整圆转弧用 `startCandidateId/endCandidateId/keepSide`；两线圆角用 `radiusMm` 和唯一 `arcId`。开放结果须明确 `output:'wire'`。

方案中的 `profile` 是通过校验的完整轮廓参数。确认后，用当前 `sketchProfile` 工具卡的版本和哈希，通过 `feature.edit` 提交这些参数，形成一次撤销事务。方案读取不改模型、revision 或用户草稿；提交仍会拒绝过期上下文和人工未提交草稿。此方法也可经 `invoke`、`run` 和页面任务队列调用。

## 基础实体的严格参数契约

基础实体 `cylinder/sphere/cone/torus` 当前工具版本为 `1.0.0`，支持严格参数归一化。圆柱和球输入半径；圆锥的 `radius1/radius2` 分别位于本地 Z=0/Z=height，省略时保留10/0 mm默认值，等半径仍生成圆柱。圆环 `majorRadius` 是管中心线半径，`minorRadius` 是管半径，前者须大于后者。非法组合在进入内核之前失败，不增加修订；旧工程的有效几何与精确尺寸保持。用 `getTools` 获取当前版本/哈希和完整错误示例。

## 工作基准与来源基点（v1.8）

当前用户界面将 `referenceSystem.workFrame` 呈现为唯一“参考锚点”：可见小号呼吸球可隐藏，编辑时先预览草稿，再点击“应用锚点”提交一次正式 `reference.setWorkFrame`。原始世界坐标系不提供可见编辑入口，现有 API 坐标语义保持兼容。新增模型仅在占用当前锚点位置时使其沿 Z 向上自动避让；单纯在旁边增加高度不会挪动锚点。显隐属于本地 UI 偏好，不改变工程 revision。

连接后先读 `connect({queries:["基准 放置"],includeContracts:true})` 的 `requestContext` 和工具卡；工具卡 `placementPolicy` 说明当前操作能否放置、旧世界坐标与新局部坐标的区别。新建板件的最小例子在 [frame-placement.js](examples/frame-placement.js)。`reference.setWorkFrame` 使用最新 revision 和幂等键；`feature.add` 的 `placement:{version:1,frame:{kind:"work",expectedFrameVersion},sourceAnchor:{kind:"bottom-center"}}` 冻结当前工作基准。`queryReferences` 返回精确/派生类型、几何指纹与 `referenceId`，最近边点或修剪面点必须提供 `near`；跨 revision、工程实例或几何修改后重新查询。`reference.setBodyAnchor` 只能用当前对象的精确点 `referenceId`。`transform`/`copy` 的 `align` 必须给足源点/轴/面内方向、目标点/轴/面内方向及方向关系；欠约束明确失败。

普通预览 `preview.start` 后按 `previewId` 和 `generation` 调用 `preview.update`、`preview.commit` 或 `preview.cancel`。文件预览使用 `fileImport:{resourceId,placement}`，只能更新 placement；旧代次不能提交。批次 `run` 的 `execute` 步骤透传动作和参数，但不是全有全无事务。`files.save` 只生成资源，必须经下载或校验写入后才算落盘。未知 placement 字段、非有限坐标及混用旧新定位都应拒绝。

首次入口是页面 `automation/agent-start.html` / `agent-start.json`。先绑定目标标签页、检查宿主实际能力并读通道文档，再调用 `window.webcad.api.connect({queries:[能力关键词],limit:2,includeContracts:true})`。API v1.11.0 的握手返回 `onboarding`：步骤、本地技能安装器、连接助手及真实操作路由 URL，均相对页面部署根地址。已有完整卡无需重复读取；缺卡使用 `getTools({ids})`。安装包由有磁盘权限的宿主查看脚本后安装，页面不自动写盘或增加服务。按需说明、离线工具库和缓存失效规则见 [AI 工具发现](AI-DISCOVERY.zh-CN.md)。本页后续为详细配方和接口参考，不需要首次连接全文读取。

## 从 DXF 正视与侧视校验圆线圈

对用户授权图纸，先通过当前 `readVector` 或受支持的解析器取得正视内外 `CIRCLE` 和侧视圆截面。核对前视同心、径向材料宽与侧视圆直径一致，再计算 `quickModel.ring` 参数。不发布历史原图句柄，不要求私有脚本；读取与参数换算不能自动判定接头和制造细节。将核对后的数据作为 `exported.params`，不得把历史来源当作自主源几何。

JSON 中 `params` 可直接传给页面 `quickModel`；页面工具卡来自 `getTool({id:'quickModel'})`，历史参数可 `feature.edit`：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),steps:[
  {id:'ring',method:'add',args:{op:'quickModel',refs:[],params:exported.params}},
  {id:'size',method:'measure',args:{bodyId:{$ref:'ring.createdBodyIds.0'}}}
]});
```

检查 `result.status`、单实体、体积、尺寸和显示 revision。历史厚圆线圈 的源前视内 R12.5、外 R19.5、侧截面 R3.5；实测模型约 39×39×7 mm、3868.884925 mm³。另一历史圆线圈案例以其独立图纸复核，导出内径34.9、圆线径6.4；页面实测单实体约47.7×47.7×6.4 mm、4173.974136 mm³，模型/渲染 revision 均为2。若前视有开缝、侧视截面不是圆或尺寸不一致，此脚本拒绝或不适用，不能把平垫圈 `washer` 混作圆线圈。

## 双孔葫芦形圆线组合

对两个同尺寸、上下并列、材料在中腰相交的长圆孔，复用 `quickModel.capsuleWire`、`transform` 和 `union`。AI 先读这三张 `getTool` 参数卡及 `readDocs({docId:'recipes.figure-eight-capsule'})`。输入每孔内宽 `innerWidth`、内高 `innerHoleHeight`、圆线直径 `wireDiameter` 和两孔中心距 `centerSpacing`；需 `innerWidth>innerHoleHeight>0`、`wireDiameter>0` 且 `innerHoleHeight<centerSpacing<innerHoleHeight+2*wireDiameter`。最后一个条件使两孔不交叉、两圈材料实际相交。通用页面调用（此例使用 历史双孔圆线案例 源线中心距）：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const p={kind:'capsuleWire',innerWidth:34.7,innerHeight:8.3,sectionSize:5.5};
const centerSpacing=11.4;
const result=await api.run({context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),steps:[
  {id:'top',method:'add',args:{op:'quickModel',refs:[],params:p}},
  {id:'topMove',method:'add',args:{op:'transform',refs:[{$ref:'top.createdBodyIds.0'}],params:{y:centerSpacing/2}}},
  {id:'bottom',method:'add',args:{op:'quickModel',refs:[],params:p}},
  {id:'bottomMove',method:'add',args:{op:'transform',refs:[{$ref:'bottom.createdBodyIds.0'}],params:{y:-centerSpacing/2}}},
  {id:'joined',method:'add',args:{op:'union',refs:[{$ref:'topMove.createdBodyIds.0'},{$ref:'bottomMove.createdBodyIds.0'}],params:{}}},
  {id:'size',method:'measure',args:{bodyId:{$ref:'joined.createdBodyIds.0'}}}
]});
```

核对每步回执、`size.result.solidCount===1`、精确体积、包围及 `getState().display.rendered.revision`。包围名义宽=`innerWidth+2×wireDiameter`，高=`innerHoleHeight+2×wireDiameter+centerSpacing`，厚=`wireDiameter`。历史双孔圆线案例 源图内/外端 R4.15/R9.65、中心距11.4；此组合在页面形成可辨认的双孔圆线单实体 **45.7×30.7×5.5 mm、4037.572771 mm³**。源图标注外高30.6，比源弧推得及模型高少0.1 mm；源中腰 R0.6 圆滑连接也尚未复刻。本配方留下两圈、两次位移、一次合并共五个可编辑历史特征，修改尺寸时须同步更新两圈和对称位移；若多款产品复用并确认相同接头规则，再考虑合并为一个快捷模型。

## 从 DXF 解析线弧生成精确实体

`arcProfile` 将有序、闭合的二维 `LINE`/`ARC` 轮廓直接做成面并沿 Z 拉伸，圆弧侧面保持解析曲面。AI 先读 `getTool({id:'arcProfile'})` 和 `readDocs({docId:'recipes.analytic-arc-profile'})`。`outer` 和 `holes` 中的每段是 `{type:'line',points:[[x,y],[x,y]]}` 或 `{type:'arc',points:[[起点],[弧中],[终点]]}`；相邻端点及闭环误差须小于 0.000001 mm。`height` 是有符号等深厚度（mm）。历史可用 `feature.edit` 修改轮廓或厚度。脚本不自动判断源图哪条线属于产品，不支持样条、变深截面或曲面投影。

单个 `CIRCLE` 可作为完整外轮廓或孔，也可表达为两条精确半圆弧。历史带孔弧槽平板候选厚度5 mm，外环与孔环必须从本次授权文件取得，不照抄原图句柄；见 `readDocs({docId:'recipes.pg8091-analytic-profile'})`。图面标外宽40.6 mm，与解析源线约41.208906 mm有约0.608906 mm差，暂不强制缩放。

闭合 `LWPOLYLINE` 可形成一个轮廓，正负 bulge 应精确转为三点圆弧。源实体必须处于 XY 平面，非零 Z 或非默认挤出方向不能被错误投影。历史圆线方框的正视外包围 33×23 mm 仅作历史交叉核验；通过本次 `readVector` 结果确认外环和孔环，不提供公司原图句柄或私有导出脚本。

`arcProfile` 生成等深平板，历史圆线方框案例 侧视却给出 Ø4 圆线，故该正视校验**不能**代替该件已有的 `quickModel.rectBuckle` 圆截面模型。适用判断与页面脚本见 `readDocs({docId:'recipes.dxf-bulge-analytic-profile'})`；实物建模必须继续对照侧视。

历史平板双窗案例适合解析轮廓加圆边：在授权图纸的有效正视中，分别核对外环和上下孔环的直线/圆弧。候选侧厚3.5 mm、前后边 R0.5。使用当前 `readVector`、`connectVector` 或已有授权解析器准备轮廓，不公开原图句柄或依赖私有脚本。沿用的尺寸和历史测量不代表自主源几何或本轮验收。

将已核对 JSON 作为页面变量 `data`，读取两张工具卡 `getTool({id:'arcProfile'})`、`getTool({id:'autoRound'})`，再执行：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),steps:[
  {id:'profile',method:'add',args:{op:'arcProfile',refs:[],params:data.params}},
  {id:'rounded',method:'add',args:{op:'autoRound',refs:[{$ref:'profile.createdBodyIds.0'}],params:{radius:0.5}}},
  {id:'size',method:'measure',args:{bodyId:{$ref:'rounded.createdBodyIds.0'}}}
]});
```

检查逐步回执、单实体和渲染修订。源画线高度 26.646181 mm，比名义标注26.6高约0.046181 mm，不强改源线；浏览器试件为44.8×26.646181×3.5 mm、1995.497578 mm³。圆边失败时复核局部空间，不能无声减小源 R。完整 AI 配方见 `readDocs({docId:'recipes.source-analytic-round'})`。

历史双孔弧带板的 B 件展示源 DXF **小缺口**的处理：外弧 R20、内弧 R15、两条端线、两通孔 R1.15，侧厚5 mm。原内弧与端线约有0.040002 mm 接缝，0.01 mm 接合容差应拒绝。核对图面且获得修缝授权后才明确使用0.05 mm，保持 ARC 三点与半径，仅移动相接 LINE 端点，并在 JSON 及 `params.source` 记录真实修缝量和方法。不发布公司原图句柄，也不把修缝后的历史案例声称为自主源几何或制造级复刻。

把 JSON 放进页面变量 `data` 后，用本节 `arcProfile` 的 `api.run(add + measure)` 调用。读 `readDocs({docId:'recipes.source-arc-band-profile'})` 获取完整护栏。两只 R1.65 同心大圆的沉孔深度未标，不能从正视圆环自动生成沉孔；A 件也不包含在 B 件中。

双件案例的 A 件需从授权 DXF 单独确认外环与两孔，等深候选5 mm、接合容差0.01 mm，输出与 B 件分开；不得照抄其他来源句柄。源图的两个小圆 R0.85 标为 2-M2；解析圆孔模型不表示螺纹。页面分别载入 A/B JSON 为 `dataA`、`dataB`，先查 `arcProfile`、`transform` 工具卡，再逐步建模与测量：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),steps:[
  {id:'a',method:'add',args:{op:'arcProfile',refs:[],params:dataA.params}},
  {id:'b',method:'add',args:{op:'arcProfile',refs:[],params:dataB.params}},
  {id:'bDisplay',method:'add',args:{op:'transform',refs:[{$ref:'b.createdBodyIds.0'}],params:{x:60}}},
  {id:'aSize',method:'measure',args:{bodyId:{$ref:'a.createdBodyIds.0'}}},
  {id:'bSize',method:'measure',args:{bodyId:{$ref:'bDisplay.createdBodyIds.0'}}}
]});
```

检查每步回执、两个实体及渲染修订。实测 A 为 40×35.725769605×5 mm、2156.407441 mm³；B 为 33.020453×11.534217×5 mm、808.171586 mm³。`x:60` 只用于同屏看外形，未表示装配关系或配合位置。完整源件使用说明见 `readDocs({docId:'recipes.pg5752-two-source-parts'})`。

倒置 D 框历史来源案例：从只读授权图纸取得已核对的外环、孔环、单位与侧视厚度，通过实际支持的矢量解析准备 `params`。等深候选3.5 mm、接合容差0.01 mm；这些是历史试拟条件，不是通用默认或自主源几何。私有转换目录和原图句柄不在公开文档中分发。

授权解析结果应保留源坐标包围、局部原点、实际最大接缝和源图元标识，并将已核对轮廓整理为 `params`。厚度3.5 mm 仅为侧视 3.4/3.7 mm 之间的等深候选；页面不自动生成这些来源证据。把已复核 JSON 传入页面变量 `data`：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),steps:[
  {id:'part',method:'add',args:{op:'arcProfile',refs:[],params:data.params}},
  {id:'size',method:'measure',args:{bodyId:{$ref:'part.createdBodyIds.0'}}}
]});
```

检查 `result.status`、单实体、尺寸、体积和 `getState().display.rendered.revision`。完整实图说明见 `readDocs({docId:'recipes.pg11419-analytic-profile'})`。

## 从 DXF 直线、圆弧和样条导出闭合轮廓

有效视图的外环与孔环须由人工核对。当前 `readVector` 能解析的直线、圆弧和圆优先保留解析几何；样条采样使用用户授权且实际可用的解析器，不依赖特定私有技能或目录。以下历史采样条件为展平距离0.01 mm、端点接合容差0.01 mm，数据作为 `sampled`；不是新生成的自主源几何。

历史离线导出流程以 `--outer` 指定外轮廓的 LINE/ARC 标识，每个 `--hole` 指定独立孔的图元列表，单个 CIRCLE 也可作为一孔。该流程按端点连接并必要时反向边，拒绝断链、分叉、非闭合或重复图元；`--distance` 表示圆弧折线的最大弦高，`--join` 表示原端点接合容差。以上是历史数据准备语义，不是当前页面方法或必须安装的脚本。当前授权解析器应提供经复核、已居中的 `regions`，保留源坐标包围、图元标识、点数和实际最大接缝；不能自动判断哪组实体才是产品，也不能据此证明原样条、截面或利角处理。

AI 将复核后的 JSON 数据作为 `sampled` 传到页面脚本，经已有的 `vectorProfile` 工具生成实体：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),steps:[
  {id:'profile',method:'add',args:{op:'vectorProfile',refs:[],params:{
    regions:sampled.regions,output:'solid',height:5,
    source:{kind:'dxf-arc-profile',outerHandles:sampled.outer_handles,
      holeHandles:sampled.hole_handles,distanceMm:sampled.distance_mm}
  }}},{id:'size',method:'measure',args:{bodyId:{$ref:'profile.createdBodyIds.0'}}}
]});
```

历史圆孔弧槽板案例 的外轮廓与两孔得到 112/87/60 个折线点，端点最大接缝约 0.000001 mm。以侧视 5 mm 拉伸得到单实体约 41.202×52.181×5 mm、4146.667412 mm³；图面外宽标 40.6、高标 52.2 mm，宽度比采样外形少约 0.602 mm。差值来源未确认前，只作为源线外观候选。完整调用及限制见 `readDocs({docId:'recipes.dxf-arc-profile'})`。

历史双窗源线案例由两条直线和两条 SPLINE 组成外环，采样 146 点，得到 24.006007×21 mm 外轮廓，最大接缝约 0.0000000023 mm。`--distance` 对圆弧是弦高，对样条是 ezdxf 展平距离。历史样条双窗案例 的内轮廓样条端点与图中邻近直线并不直接重合，不能用放大 `--join` 强制闭合；双窗内孔继续用 `traceTwinWindow` 的图纸专用拼接流程。开放圆线中心路径也不属于本闭合轮廓导出器的适用范围。

## 连续线弧圆线扫掠

成对 DXF 内外 LINE/ARC 可以按几何关系推导中心路径。先确认有效视图、内外边界行进顺序，并由侧视确认圆截面直径；不能自动选择产品或推断截面。历史开口圆线案例使用直径5 mm、接合容差0.05 mm；原图句柄和私有脚本不公开。通过当前受支持的矢量读取或授权解析器核对每对边界，再准备 `curveSweep` 参数。

历史离线导出器验证每对同类、同向、恒定 5 mm 间隔的线或同心等角弧，拒绝重复图元、断链、闭链及超出接合容差的接缝；输出的 `params` 已居中，并明确记录接缝端点取平均的修正。其历史默认线/半径差容差为 0.02 mm、弧圆心容差为 0.01 mm，可调上限 0.1 mm；这些不是当前页面参数或通用默认。当前数据准备须核对同样的几何条件，修缝需用户授权，并保留源图元标识、原点、原始最大接缝和实际移动量。历史开口线弧件案例 最大接缝约 0.017787 mm；内核生成有效单实体约 28.029784×23.373244×5 mm、1187.871376 mm³。该提取只适用于可验证的平面等宽圆线，不能复原局部端头或三维折弯。

变截面按行程布站用 `curveSweep` 的 `pathType:'spine'` 和 `stations:{count:5,distribution:'arcLength'}`。宽厚、滚转和最近剖面以行程比例取值。`lawSampling:'preserveKnots'` 优先保留关键站，总数不得超过 64。省略分布时保留原参数域。回读 `bodies[].loftReport.spineSampling.totalLengthMm` 和 `spineFrames[].distanceMm`。手工多截面用 `pathType:'sections'` 及 `stations` 数组。

恒截面的 `arc`、`spline` 或 `segments` 搭配椭圆、圆角扁带或倒角方线时，可传放置前的 `planeNormal`。各点相对于过首点的路径平面偏差须 ≤0.000001 mm。圆角扁带的宽沿法向、厚沿径向。椭圆宽沿径向、深沿法向。完整用法见 `readDocs({docId:'api.guide.path-tools'})`。

分段扫掠只传 `segments`，请勿再传 `points` 或放样端帽、导轨、连续性参数。折角过渡 `transitionMode` 默认在开放路径用 `transformed`，闭环用 `right`。有尖角时在新建或编辑表单选直角相交 `right` 或圆滑过渡 `round`。旧工程保留过去未参与求解的字段，并在 `CURVE_SWEEP_LEGACY_LAW_IGNORED` 中列出。检查单体 `loftReport.warning`、`loftReport.envelopeWarning` 和批次 `results[].result.warnings`。

AI 读取 `getTool({id:'curveSweep'})` 和 `readDocs({docId:'recipes.segmented-curve-sweep'})`。`pathType:'segments'` 允许 2–64 个连续段，默认开放；显式 `closed:true` 时首尾也须相接。直线用起终两点，圆弧用起点、弧中点、终点，坐标均为 XYZ 毫米。相邻端点必须在 0.000001 mm 内重合，圆截面半径独立指定。页面调用：

```js
const api=window.webcad.api;
const segments=[
  {type:'line',points:[[0,0,0],[1,0,0]]},
  {type:'arc',points:[[1,0,0],[2,1,0],[1,2,0]]},
  {type:'line',points:[[1,2,0],[0,2,0]]}
];
const {revision,...identity}=api.getState().context;
const result=await api.run({context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),steps:[
  {id:'wire',method:'add',args:{op:'curveSweep',refs:[],params:{pathType:'segments',segments,radius:0.2}}},
  {id:'size',method:'measure',args:{bodyId:{$ref:'wire.createdBodyIds.0'}}}
]});
```

实际 DXF 数据可先读取导出 JSON 为 `exported`，把上例的 `params:{pathType:'segments',segments,radius:0.2}` 换成 `params:exported.params`。检查 `result.status`、`size.result.solidCount`、体积及 `getState().display.rendered.revision`。分段模式使用内核的 transformed 过渡并检查拓扑；`right` 模式在 历史开口线弧件案例 的近相切复合弧上生成了无效实体，不能仅凭 `solidCount:1` 放行。源 历史开口线弧件案例 同心内外弧可计算开口圆线中心路径，圆截面扫掠已形成有效实体；端部 R0.8 的平面收口和侧视细节仍需另验，不能把此脚本直接视作完整产品复刻。参数可经 `feature.edit` 修改整段路径或半径。

## DWG 样条双窗扣闭合轮廓

`traceTwinWindow` 是只读计算端口。输入可靠 CAD 解析器采样出的四条侧边曲线，每条按 Y 从上到下排列；同时明确横条的上下 Y 坐标。工具用源侧曲线和直线闭合一个外轮廓、两个窗孔，返回以外轮廓中心为原点的 `vectorProfile.regions`。先读取 `getTool({id:'traceTwinWindow'})` 和 `readDocs({docId:'api.dwg-spline-twin-window'})`：

由宿主实际提供且用户授权的 CAD 解析器读取四条源样条；保留单位、图框、修订、源哈希和采样距离。这里不提供公司源图元句柄或私有采样脚本路径。页面端口只接收已核对的数据，不代表具备任意 DWG 样条构造能力。

授权解析器可用 `splines` 数组记录源图元标识和 `points`；AI 按已核对的四条曲线分配 `outerLeft`、`outerRight`、`innerLeft`、`innerRight`，并将来源、原 DWG 哈希、采样距离写入下步 `source`。页面计算端口接收核对后的坐标数组，不要求特定本机采样脚本；解析器是否支持该来源格式须单独确认。

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const traced=await api.traceTwinWindow({context:{...identity,expectedRevision:revision},
  outerLeft,outerRight,innerLeft,innerRight,barTopY,barBottomY,
  simplifyToleranceMm:0.01});
if(traced.status!=='read')throw new Error(traced.error?.message);
const built=await api.run({context:{...identity,expectedRevision:revision},
  idempotencyKey:crypto.randomUUID(),steps:[
    {id:'source',method:'add',args:{op:'vectorProfile',refs:[],params:{
      regions:traced.regions,output:'solid',height:3.5,
      source:{kind:'dwg-spline-samples',product:'历史样条双窗案例',distanceMm:0.01}}}},
    {id:'size',method:'measure',args:{bodyId:{$ref:'source.createdBodyIds.0'}}}
  ]});
```

历史样条双窗案例 的原 DWG 经过 LibreDWG 转 DXF，再由 `ezdxf` 对四条样条以 `flattening(distance=0.01,segments=8)` 采样；横条边界须从本次来源核对，并与侧曲线使用同一基准；不照抄历史图纸世界坐标。完整采样路径得到正面约 24.006×21 mm、厚 3.5 mm、983.047 mm³ 的单实体。可选 `simplifyToleranceMm:0.01` 把四条侧曲线总点数从 628 降至 162，实测相对**采样折线**最大偏差 0.00963 mm，实体体积约 983.074 mm³；外尺寸保持不变。相比固定圆角矩形候选的 1025.376 mm³，这两种源线近似更有依据。采样参数和简化偏差都不能证明对原始连续样条的总误差上界；应回读源图、检查曲线闭合与 STEP。四条曲线每条 3–2000 点，必须严格递减 Y、左右端高差≤0.01 mm、内外和横条边界有真实间隔。简化容差限 0..0.2 mm，省略或设0表示保留全部采样点。工具不会自己打开 DWG，也不会猜截面或倒边；失败不提交。

## 小双窗扣外观候选

历史样条双窗案例 用现有“快捷模型 → 平板双窗扣”建立可编辑的名义外观。AI 先读取 `getTool({id:'quickModel'})`，再调用：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({context:{...identity,expectedRevision:revision},
  idempotencyKey:crypto.randomUUID(),steps:[
    {id:'plate',method:'add',args:{op:'quickModel',refs:[],params:{
      kind:'twinWindowPlate',outerWidth:24,outerHeight:21,outerRadius:6,
      windowWidth:17,totalInnerHeight:14,windowRadius:2,barWidth:3,
      thickness:3.5,edgeRadius:0}}},
    {id:'size',method:'measure',args:{bodyId:{$ref:'plate.createdBodyIds.0'}}}
  ]});
```

源图标外廓 24×21、横条 3、侧厚 3.5 mm；产品栏的 17×14 用作名义内孔总范围。外 R6 和窗 R2 是外观拟合参数。源 DWG 含 `SPLINE` 轮廓，圆角矩形不能证明与它逐线重合；提高保真度需要源样条闭合轮廓及偏差校验。未见明确边缘倒圆时，`edgeRadius:0`。结果应为 24×21×3.5 mm 单实体；查 `status`、`measure`、渲染修订，历史可用 `feature.edit` 调参。完整脚本卡：`readDocs({docId:'recipes.small-twin-window'})`。

## 圆弧拱弯平板双窗扣

“快捷模型 → 圆弧拱弯平板双窗扣”使用 `quickModel` 的 `archedTwinWindowPlate`。AI 从 `getTool({id:'quickModel'})` 读取当前参数卡；下面是历史薄条拱弯双窗案例的**外观试建**：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({
  context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),
  steps:[{id:'arch',method:'add',args:{op:'quickModel',refs:[],params:{
    kind:'archedTwinWindowPlate',outerWidth:32.9,outerHeight:25.5,outerRadius:3,
    windowWidth:25.4,totalInnerHeight:18.5,windowRadius:0.5,barWidth:3.5,
    bendRadius:43.90964782342324,radialThickness:2.3
  }}},{id:'size',method:'measure',args:{bodyId:{$ref:'arch.createdBodyIds.0'}}}]
});
```

正视圆角双窗轮廓裁切同轴圆筒薄壁，外弧半径 `bendRadius`，径向厚度 `radialThickness`；弯曲沿 Y，圆筒轴沿 X。历史薄条拱弯双窗案例 的模型约 **32.9×25.5×4.302 mm**，图面侧深 **4.2 mm**，尚未通过源截面及未知边缘过渡验收。输入要求内弧半径大于外高一半，双孔完全在外轮廓内；失败整步回滚。读 `status`、`measure`、渲染修订，历史可用 `feature.edit` 调参。本工具只适用于薄条一体双窗。历史变截面圆线双窗框 侧视有两端 Ø5 圆截面和中部 Ø4 圆杆，属于弯曲圆线框加横杆，不能套平板工具。详见 `readDocs({docId:'recipes.arched-twin-window'})`。

## 鼓侧边平板双窗扣

“快捷模型 → 鼓侧边平板双窗扣”使用 `quickModel` 的 `bowedTwinWindowPlate`。先读 `getTool({id:'quickModel'})` 的当前参数卡，再执行：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({
  context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),
  steps:[{id:'plate',method:'add',args:{op:'quickModel',refs:[],params:{
    kind:'bowedTwinWindowPlate',outerHeight:24.5,topStraightWidth:30.2527,
    sideRadius:35.688467,cornerRadius:6,windowWidth:32,windowHeight:6.55,
    windowSpacing:10.35,thickness:3.7,edgeRadius:0.8
  }}},{id:'size',method:'measure',args:{bodyId:{$ref:'plate.createdBodyIds.0'}}}]
});
```

上下直段、四角小 R 与两侧大 R 相切；两孔各有两个半圆端，`windowSpacing` 是孔中心距，`edgeRadius` 是实体前后边的三维倒 R。名义参数得到约 **43.58336×24.5×3.7 mm、2204.792137 mm³**；历史鼓侧非对称双窗案例 已核源圆弧 STEP 为 **43.597847×24.5×3.7 mm、2206.094501 mm³**。源外圆弧及四角存在微小非对称；此工具是可编辑的镜像对称近似，不能称为源弧完全重合。参数要求侧 R 大于角 R 且可相切、两孔分离并完全位于板内、边 R 小于板厚和最窄壁厚的一半。检查批次状态、`measure` 和渲染修订；失败整步回滚，历史可用 `feature.edit` 改参数。详见 `readDocs({docId:'recipes.bowed-twin-window'})`。

## 平垫圈

“快捷模型 → 平垫圈”使用 `quickModel` 的 `washer`。AI 先读 `getTool({id:'quickModel'})` 的参数卡，再用页面脚本创建并测量：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({
  context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),
  steps:[{id:'washer',method:'add',args:{op:'quickModel',refs:[],params:{
    kind:'washer',innerDiameter:36.2,sectionSize:7,innerHeight:3.2
  }}},{id:'size',method:'measure',args:{bodyId:{$ref:'washer.createdBodyIds.0'}}}]
});
```

`sectionSize` 在此是**径向壁宽**，`innerHeight` 是**轴向厚度**；外径=内径+2×径向壁宽。历史宽环垫圈 得外 Ø50.2、内 Ø36.2、厚 3.2 mm，体积约 3040.056379 mm³；历史窄环垫圈 改为内 Ø25、壁宽 4.4、厚 3.8，得外 Ø33.8、体积约 1544.306418 mm³。三项必须大于 0。原图均未标边 R/C，因此名义模型保持锐边；如有倒边标注，须再依据标注建特征。检查批次状态、`measure`、渲染修订；失败整步回滚，历史参数可用 `feature.edit` 改。详见 `readDocs({docId:'recipes.flat-washer'})`。

## 圆周重复孔位

沿圆周排列的孔位直接组合 `quickModel` 的 `washer` 与 `multiHole`，AI 先分别读取两张工具卡。历史周向圆位环 的主视源图给出内 R10、外 R14.5、16 个 R1.5 圆位，圆位中心半径 12.25，首孔在 90°，侧厚 3.6 mm。计算孔心后在同一批次建模：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const points=Array.from({length:16},(_,i)=>{
  const angle=(90+i*360/16)*Math.PI/180;
  return [12.25*Math.cos(angle),12.25*Math.sin(angle),1.8];
});
const result=await api.run({context:{...identity,expectedRevision:revision},
  idempotencyKey:crypto.randomUUID(),steps:[
    {id:'ring',method:'add',args:{op:'quickModel',refs:[],params:{
      kind:'washer',innerDiameter:20,sectionSize:4.5,innerHeight:3.6}}},
    {id:'holes',method:'add',args:{op:'multiHole',refs:[{$ref:'ring.createdBodyIds.0'}],params:{
      radius:1.5,depth:0.5,axis:'Z',direction:-1,points}}},
    {id:'size',method:'measure',args:{bodyId:{$ref:'holes.createdBodyIds.0'}}}
  ]});
```

名义实体为 29×29×3.6 mm，浅圆座试建的体积为 `π(14.5²−10²)×3.6−16π1.5²×0.5`。原图注为镶钻；圆位只证明平面位置，**没有给出石座深度或宝石形状**；0.5 mm 浅圆座仅是可编辑试拟。这个模型用于正面可见轮廓试建。复用时调整孔数、角度、中心半径和孔半径，保持圆位完全落在环带内并互不相交。读回批次状态、尺寸和渲染修订；历史用 `feature.edit` 修改完整 `points` 数组。页面脚本卡：`readDocs({docId:'recipes.polar-hole-ring'})`。

## 椭圆截面圆角方框

“快捷模型 → 椭圆截面圆角方框”对应 `quickModel` 的 `ellipseSectionRectFrame`。AI 先 `getTool({id:'quickModel'})` 读参数卡，再按当前工程身份调用：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({
  context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),
  steps:[{id:'frame',method:'add',args:{op:'quickModel',refs:[],params:{
    kind:'ellipseSectionRectFrame',innerWidth:25,innerHeight:19,innerRadius:2.5,
    sectionWidth:5.5,sectionDepth:6
  }}},{id:'size',method:'measure',args:{bodyId:{$ref:'frame.createdBodyIds.0'}}}]
});
```

沿圆角矩形中心线扫掠椭圆截面。`sectionWidth` 决定正面带宽与内外宽高差；`sectionDepth` 独立决定侧深。历史椭圆截面宽框 的图面给出内 25×19、外 36×30、侧视 Ø6，因此此例得到 36×30×6 mm 的外观候选；内 R2.5 与椭圆截面是试拟，原图未证实，不能把模型体积当源件体积。历史椭圆截面窄框 的另一方向示例可输入内宽17.7、内高19.7、正面料宽5.25、侧深4、试拟内R2.5，形成28.2×30.2×4 mm候选；来源未证实截面必为椭圆。圆截面方框用 `rectBuckle`。查看批次状态、精确测量和渲染修订；失败整步回滚，调参用 `feature.edit`。完整限制见 `readDocs({docId:'recipes.ellipse-section-rect'})`。

## 开口 U 形椭圆截面线

`curveSweep` 接受 `section:'ellipse'`、`sectionWidth`（正面料宽）和 `sectionDepth`（侧面深度）。椭圆宽深须为不相等的正数。省略路径平面法向时，非圆截面路径仍须同处 XY 平面。由源图明确的外宽、内宽、外高及外冠 R 计算五段中心路径，脚本范例与 历史开口椭圆截面 U 件 的尺寸推导见 `readDocs({docId:'recipes.ellipse-u-wire'})`。AI 先 `getTool({id:'curveSweep'})`，再以当前 `context` 用 `api.run` 提交 `{op:'curveSweep',refs:[],params:{pathType:'segments',segments,section:'ellipse',sectionWidth:2.9,sectionDepth:4.3}}`，随后 `measure` 并读回渲染 revision。历史开口椭圆截面 U 件 的外26.8、内21、外高36、侧深4.3 可产生开口 U 外观候选；内冠计算 R8.1 与图面 R8 相差0.1，椭圆截面和端部 M2.5 的实际几何未证实。该工具不生成螺纹、局部打磨或可直接生产的成品。

## 半圆冠双端孔 U 板

“快捷模型 → 半圆冠双端孔 U 板”对应 `quickModel.kind='uEndHolePlate'`。外宽、内宽、总高、平板厚度、两端通孔直径和孔心距端面的距离均可编辑；两个孔沿板厚贯穿。AI 可用 `getTool({id:'quickModel'})` 发现参数，在空白工程执行：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({
  context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),
  steps:[{id:'partA',method:'add',args:{op:'quickModel',refs:[],params:{
    kind:'uEndHolePlate',outerWidth:22,innerWidth:10,totalHeight:31.7,
    thickness:3,holeDiameter:3.3,holeInset:2.7
  }}},{id:'size',method:'measure',args:{bodyId:{$ref:'partA.createdBodyIds.0'}}}]
});
```

历史双端孔 U 板 A 件源图支持外宽22、内宽10、总高31.7、侧深3 mm，孔位文字标 2-Ø3.3，另有 2-M2 标注；`holeInset:2.7` 为位置试拟，通孔不代表真实攻牙。B 件、装配关系和局部圆润截面未建，不能用 A 件试算代替完整产品。工具要求孔完整落在直腿内、与端面和冠有净距；失败整步回滚。读 `status`、精确 `measure` 与渲染版本，修改历史可用 `feature.edit`。详见 `readDocs({docId:'recipes.u-end-hole-plate'})`。

## 斜肩开口框

“快捷模型 → 斜肩开口框”对应 `quickModel` 的 `gableOpenFrame`。AI 可先 `getTool({id:'quickModel'})` 取当前参数，再在空白工程中调用：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({
  context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),
  steps:[{id:'gable',method:'add',args:{op:'quickModel',refs:[],params:{
    kind:'gableOpenFrame',outerWidth:25,innerWidth:20,
    outerPeakHeight:16,outerShoulderHeight:12.4,
    innerPeakHeight:13.5,innerShoulderHeight:10.5,
    thickness:4,endRadius:1
  }}},{id:'size',method:'measure',args:{bodyId:{$ref:'gable.createdBodyIds.0'}}}]
});
```

两只直腿上接斜肩屋顶，脚端用真实圆弧和短平底保持外高，生成 25×16×4 mm 的单实体。历史斜肩开口框 的内峰 13.5 和内肩 10.5 是按图面轮廓试拟；未逐边回读源曲线，也未构造侧视全部圆端截面。不能把外廓尺寸吻合当成完整复刻。读批次 `status`、`measure` 和渲染修订；失败整步回滚，参数可用 `feature.edit` 调整。约束详见 `readDocs({docId:'recipes.gable-open-frame'})`。

## 倒角方线恒截面框

“快捷模型”的 D 扣、方扣、日字扣、圆圈、大开口 C 环和四圆弧旦扣可选 `section:'chamferedSquare'`。`sectionSize` 是正面宽和侧面总深，`sectionChamfer` 是四角各自沿相邻边退入的 45° 平倒角尺寸，须满足 `0<sectionChamfer<sectionSize/2`；此截面有八条直边，不能用 `section:'square'` 的圆角 R 代替。AI 先读 `getTool({id:'quickModel'})` 的当前参数卡，再使用当前页面上下文：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({context:{...identity,expectedRevision:revision},
  idempotencyKey:crypto.randomUUID(),steps:[
    {id:'frame',method:'add',args:{op:'quickModel',refs:[],params:{
      kind:'dBuckle',section:'chamferedSquare',sectionSize:6,sectionChamfer:1.5,
      innerWidth:25,innerHeight:16.5,innerRadius:2,gapWidth:0
    }}},
    {id:'size',method:'measure',args:{bodyId:{$ref:'frame.createdBodyIds.0'}}}
  ]});
```

历史多弧冠倒角线框案例 的正视标外 37×28.5、内 25×16.5，侧剖总深 6、顶面平段 3；平倒角截面对应边长 6、单边倒角 1.5 mm。该例的 `innerRadius:2` 和半圆冠中心路径是可编辑外观试拟，源图冠部由多段不同 R 圆弧组成，不能凭包围尺寸认定逐线复刻。检查返回 `status`、单实体、精确测量和渲染修订；非法倒角或内核无效会拒绝提交。完整脚本与其它框类适用边界见 `readDocs({docId:'recipes.chamfered-wire-frame'})`。

## 独立底角 R 平板 D 框

“快捷模型 → 独立底角 R 平板 D 框”对应 `quickModel` 的 `dFlatFrame`。先用 `getTool({id:'quickModel'})` 读取实时参数卡，再按当前工程上下文调用：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({
  context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),
  steps:[{id:'d',method:'add',args:{op:'quickModel',refs:[],params:{
    kind:'dFlatFrame',outerWidth:28,outerHeight:25,innerWidth:20,innerHeight:17,
    outerBottomRadius:3.5,innerBottomRadius:2,thickness:4,gapWidth:1
  }}},{id:'size',method:'measure',args:{bodyId:{$ref:'d.createdBodyIds.0'}}}]
});
```

半圆冠、直腿和底部圆角各自由参数确定。内外底角 R 独立，`thickness` 是平板深度；`gapWidth:0` 保持闭合，正数在底中切出平行缝。上述 1 mm 缝宽仅演示工具：历史独立底角 D 框 原图没有确认此数值，不能据试算宣称复刻。检查 `status`、测量结果和渲染修订；失败整步回滚，历史调整用 `feature.edit`。完整限制见 `readDocs({docId:'recipes.d-flat-frame'})`。

## 圆线直段长圈

“快捷模型 → 圆线直段长圈”使用 `quickModel` 的 `capsuleWire`。AI 读取 `getTool({id:'quickModel'})` 的当前参数卡，然后按当前工程身份调用：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({
  context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),
  steps:[{id:'loop',method:'add',args:{op:'quickModel',refs:[],params:{
    kind:'capsuleWire',innerWidth:34.9,innerHeight:13.9,sectionSize:6.1
  }}},{id:'size',method:'measure',args:{bodyId:{$ref:'loop.createdBodyIds.0'}}}]
});
```

两端精确半圆、上下直段，圆截面直径为 `sectionSize`；要求内宽>内高>0、线径>0。闭合模型没有猜测的缝。外宽=内宽+2×线径，外高=内高+2×线径。历史大圆线长圈 名义参数得到 **47.1×26.1×6.1 mm、约 3063.675857 mm³**；历史小圆线长圈 用内 12.3×8.4、Ø3 得 **18.3×14.4×3 mm、约 308.290304 mm³**。两款都与原 text-to-cad STEP 的体积回读一致，但 历史小圆线长圈 孤立无标注轮廓的语义未定，当前只表示有完整尺寸的主侧视主体。历史底缝未定长圈 的接缝语义未定，不能借用闭合结果断言无缝。`rectBuckle` 的内角 R 不能取短边一半；该工具直接构造半圆端部。读 `status`、`measure` 与 `renderedRevision`；失败整步回滚，历史调参用 `feature.edit`。详见 `readDocs({docId:'recipes.capsule-wire'})`。

## 椭圆截面圆环

“快捷模型 → 椭圆截面圆环”使用 `quickModel.kind='ellipseSectionRing'`。AI 先 `getTool({id:'quickModel'})` 查参数卡，再按当前工程身份调用：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({
  context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),
  steps:[{id:'ring',method:'add',args:{op:'quickModel',refs:[],params:{
    kind:'ellipseSectionRing',innerDiameter:37.4,sectionWidth:4.1,sectionDepth:5
  }}},{id:'size',method:'measure',args:{bodyId:{$ref:'ring.createdBodyIds.0'}}}]
});
```

沿圆形中心线扫掠精确椭圆截面，正面内径、正面带宽、侧深分别输入，外径=内径+2×带宽。要求内径≥2.5×带宽、宽深均正且不等。历史椭圆截面圆环 原 DWG 的同心圆内 Ø37.4、外 Ø45.6，侧深 5 mm；若误用 Ø5 圆线，外径会错成 47.4 mm。椭圆截面是符合两投影的试拟，不等于源曲面已证实。名义候选为 45.6×45.6×5 mm 单实体。读 `status`、`measure`、`renderedRevision`；失败回滚，历史可 `feature.edit`。详见 `readDocs({docId:'recipes.ellipse-section-ring'})`。

## 双孔弧形带板

“快捷模型 → 双孔弧形带板”使用 `quickModel.kind='arcBandPlate'`。AI 先 `getTool({id:'quickModel'})` 查参数卡，用当前工程身份调用：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({
  context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),
  steps:[{id:'band',method:'add',args:{op:'quickModel',refs:[],params:{
    kind:'arcBandPlate',outerRadius:20,innerRadius:15,centerAngle:270,
    spanAngle:111.2807337553,thickness:5,holeInsetAngle:8.4521160504,
    holeDiameter:2.3,recessDiameter:3.3,recessDepth:0.7
  }}},{id:'size',method:'measure',args:{bodyId:{$ref:'band.createdBodyIds.0'}}}]
});
```

同心弧间形成恒宽平板；两孔在中半径上，按 `holeInsetAngle` 从两弧端对称退让。角度单位为度，尺寸为 mm；`recessDepth:0` 不切沉孔。要求外 R>内 R>0、0<弧跨度<350°、两孔及沉孔完整落在带板上且不相交、0≤沉孔深<板厚。历史双件弧带板案例 的 B 件源几何回读 R20/R15、弧跨度 111.2807338°、两孔中心距约25.6757 mm，Ø2.3 和 Ø3.3 两级轮廓；示例沉孔深 0.7 mm 是试拟，图纸尚未证实此深度。螺纹、A 件和完整装配另行建模。检查批次 `status`、测量与 `renderedRevision`，失败回滚；`feature.edit` 可改历史参数。完整限制见 `readDocs({docId:'recipes.arc-band-plate'})`。

## 圆角扁方截面直段长圈

“快捷模型 → 圆角扁方截面直段长圈”使用 `quickModel` 的 `profileLoop`。AI 从 `getTool({id:'quickModel'})` 读取实时参数卡后，使用页面当前工程身份：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({
  context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),
  steps:[{id:'loop',method:'add',args:{op:'quickModel',refs:[],params:{
    kind:'profileLoop',innerWidth:35.2,innerHeight:14.6,
    sectionWidth:5.5,sectionDepth:6,sectionRadius:2.5
  }}},{id:'size',method:'measure',args:{bodyId:{$ref:'loop.createdBodyIds.0'}}}]
});
```

两端半圆、上下直段为中心路径，扫掠独立的圆角矩形截面。`sectionWidth` 是正面料宽，`sectionDepth` 是侧面厚度，`sectionRadius` 是截面 R；内宽须大于内高且均为正，截面宽厚须为正，`0<R≤min(宽,厚)/2`。R 等于短边一半时截面为精确的两半圆加直段，不使用会在此边界退化的圆角矩形草图。输出外宽=内宽+2×料宽、外高=内高+2×料宽。历史扁方截面长圈 名义尺寸得到单实体 **46.2×25.6×6 mm**、约 **2883.597260 mm³**，与解析体积和原 text-to-cad STEP 约 2883.597257 mm³ 一致。历史窄厚截面长圈 可输入 `innerWidth:51,innerHeight:15,sectionWidth:4,sectionDepth:8,sectionRadius:2`，得到名义 **59×23×8 mm** 单实体；其细部及源件逐线一致性仍待核对。原 DWG 画线与标注可能有偏差，名义几何不能冒充全部源曲面验收。不能把侧厚 6 当作 Ø6 圆线，也不能把直段长圈套入真椭圆或四圆弧旦扣工具。检查 `status`、`measure`、`renderedRevision`；失败整步回滚，同一历史特征可用 `feature.edit` 调参。详见 `readDocs({docId:'recipes.profile-loop'})`。

## 内真椭圆开缝圆线圈

“快捷模型 → 内真椭圆开缝圆线圈”使用 `quickModel` 的 `ellipseOpenWire`。AI 先用 `getTool({id:'quickModel'})` 读取参数卡，再按页面工程的当前身份和版本调用：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({
  context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),
  steps:[{id:'loop',method:'add',args:{op:'quickModel',refs:[],params:{
    kind:'ellipseOpenWire',innerWidth:15,innerHeight:20,sectionSize:3.5,gapWidth:0.2
  }}},{id:'size',method:'measure',args:{bodyId:{$ref:'loop.createdBodyIds.0'}}}]
});
```

输入的是**内孔**真椭圆宽、高，外轮廓由半线径等距偏移产生，不能用 历史外椭圆基准环 那类**外轮廓**真椭圆图纸的外宽高代填。两轴须不等，短轴至少为线径四倍，`0<gapWidth<sectionSize`；缝在底部中心，两端为 X=±缝宽/2 的平行平切面。历史内椭圆开缝环 名义尺寸的内核验证为单实体、约 22×26.999563×3.5 mm、两端面实际距离 0.2 mm；切缝后总高会比闭环名义 27 mm 稍短。回执还须核 `status`、逐步测量与当前 `renderedRevision`。失败整步回滚，历史修改用 `feature.edit`。目前 历史外椭圆基准环 外真椭圆基准的切口会得到无效拓扑，已拒绝纳入此工具。完整说明见 `readDocs({docId:'recipes.ellipse-open-wire'})`。

实体体积由 OCCT 自适应 Gauss–Kronrod 积分测量。历史内椭圆开缝环 这组 WebCAD 几何约 635.523 mm³；独立 text-to-cad STEP 为约 635.514 mm³。两者接近仍不能代替与原 DWG 的完整曲面和轮廓验收。旧的普通非自适应体积值约 634.399 mm³，会误导尺寸核对，已从实体元数据及 `measure` 中替换。

## 椭圆圈固定横杆

“快捷模型 → 椭圆圈固定横杆”使用 `quickModel` 的 `ellipseBar`。AI 先从 `getTool({id:'quickModel'})` 读取当前参数卡，再按页面工程的当前身份和版本调用：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({
  context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),
  steps:[{id:'oval',method:'add',args:{op:'quickModel',refs:[],params:{
    kind:'ellipseBar',innerWidth:35,innerHeight:25,sectionSize:5,
    barDiameter:5,barDepthOffset:0
  }}},{id:'size',method:'measure',args:{bodyId:{$ref:'oval.createdBodyIds.0'}}}]
});
```

内轮廓是真椭圆；中心路径由其向外偏置半线径，扫掠圆线后与沿 X 的固定圆杆融合。`barDepthOffset` 沿 Z 调整杆轴。尺寸须满足长径>短径≥4×线径、杆径不大于线径，且错层保持实体交叠；失败整步不提交，历史修改用 `feature.edit`。历史真椭圆固定横杆环 图面的内椭圆 35×25 和 Ø5 侧截面可作候选输入，但当前内核回读包围为约 **45.058424×35×5 mm**，X 比名义 45 多 0.058424 mm；源 DWG 外样条与杆端过渡尚未逐曲面对照。以实际 `measure` 和渲染修订为准，不能把候选写成精确产品验收。完整说明见 `readDocs({docId:'recipes.ellipse-bar'})`。

## 平板双窗扣

“快捷模型 → 平板双窗扣”是一个可编辑的 `quickModel` 历史特征。AI 先读 `getTool({id:'quickModel'})` 中 `twinWindowPlate` 的参数卡，再以当前工程上下文运行：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({
  context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),
  steps:[{id:'plate',method:'add',args:{op:'quickModel',refs:[],params:{
    kind:'twinWindowPlate',outerWidth:44.8,outerHeight:26.6,outerRadius:3.5,
    windowWidth:37.8,totalInnerHeight:19.6,windowRadius:2,
    barWidth:3.5,thickness:3.5,edgeRadius:0.5
  }}},{id:'size',method:'measure',args:{bodyId:{$ref:'plate.createdBodyIds.0'}}}]
});
```

单孔净高 `(totalInnerHeight-barWidth)/2`，孔中心 Y 为 `±(totalInnerHeight+barWidth)/4`；中横条属于整板。`outerRadius`、`windowRadius` 为平面角 R，`edgeRadius` 为前后截面 R。尺寸不合法或任一切孔、倒圆失败时整步不提交；R 不会被自动缩小。用回执、精确测量与显示修订号核对结果，历史修改用 `feature.edit`。完整限制见 `readDocs({docId:'recipes.twin-window-plate'})`。示例取自 历史等厚双窗板案例 DWG 名义尺寸，官方照片的外角与该图 R3.5 外观有差异，产品版本尚待确认。

## 紧凑圆线方扣

“快捷模型 → 方扣”的 `rectBuckle` 和闭合圆线“日字扣” `sliderBuckle` 支持内短边为线径 2.5 倍以上的紧凑框；开缝圆框和方线框仍须至少 4 倍。日字扣的中杆须接在两侧直腿区域，并保留上下各至少一倍框线径的净孔高。AI 先读 `getTool({id:'quickModel'})` 的当前参数卡，再用当前页面上下文调用 `api.run`：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({
  context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),
  steps:[{id:'frame',method:'add',args:{op:'quickModel',refs:[],params:{
    kind:'rectBuckle',section:'round',innerWidth:10,innerHeight:25,
    sectionSize:3.5,innerRadius:0.9,gapWidth:0
  }}},{id:'size',method:'measure',args:{bodyId:{$ref:'frame.createdBodyIds.0'}}}]
});
```

这个 历史紧凑圆线方扣 图面参数候选得到外 17×32 mm、深 3.5 mm 的单实体；原图只有回退预览可用，尚未完成其它表面特征核验。读取回执、精确测量与显示修订，失败则保留旧模型。完整约束及历史修改方法见 `readDocs({docId:'recipes.compact-rect-buckle'})`。

历史圆线方框案例 提供了一种更严格的源图选择法：原 DXF 的两条闭合多段线直接给出外 33×23、内 25×15，四个外角 R4.5、四个内角 R0.5；侧视两端圆弧 R2。宽高各相差 8 mm、角 R 相差 4 mm，与 Ø4 圆线的统一偏置吻合。AI 先核这些关系，再把上方 `params` 换成 `{kind:'rectBuckle',section:'round',innerWidth:25,innerHeight:15,innerRadius:0.5,sectionSize:4,gapWidth:0}`。浏览器得到单实体 33×23×4 mm、1152.436255 mm³；这验证了正视理想轮廓和圆截面候选，不推断图面未说明的接缝或局部表面。完整页面脚本及适用条件见 `readDocs({docId:'recipes.source-round-rect'})`。

历史紧凑日字扣 的紧凑圆线日字扣使用同一个 `quickModel`，`kind:'sliderBuckle'`，取图面内宽 19.9、内高 20.5、框线 Ø5.8、中杆 Ø3.5 mm；`innerRadius:3` 和 `barOffset:0` 是试拟。把上面 `params` 换为 `{kind:'sliderBuckle',section:'round',innerWidth:19.9,innerHeight:20.5,innerRadius:3,sectionSize:5.8,barDiameter:3.5,barOffset:0,gapWidth:0}` 即可经相同的 `api.run` 建模并测量。内核外廓 31.5×32.1×5.8 mm，比原图标注外廓 31.7×32.3 mm 各少 0.2 mm；不要擅自改 Ø5.8 消除这个差值。图上的局部细节仍待核验。完整脚本和限制见 `readDocs({docId:'recipes.compact-slider-buckle'})`。

历史鼓弧日字扣 经正视和侧视核对属于圆线外框加中横杆，不是平板双窗。继续复用同一 `sliderBuckle` 页面工具：`{kind:'sliderBuckle',section:'round',innerWidth:45,innerHeight:20,innerRadius:7,sectionSize:5,barDiameter:5,barOffset:0,gapWidth:0}`。浏览器试建得到一个有效实体，精确包围 55×30×5 mm、体积 3523.416492 mm³，渲染修订与模型修订一致。源图标出内 45×20、外 55×30、框 Ø5，但 `innerRadius:7` 仅是可见外形的试拟；源图上下边略鼓，中杆侧视的 4.3 标注尚需解释，当前恒截面圆线和圆杆未逐线复原。把内 R 提到 8 会让横杆接在弯角区，工具按几何约束拒绝且保留旧模型。完整可调用脚本见 `readDocs({docId:'recipes.round-wire-slider'})`。

## 圆边独立 R 平面框

“快捷模型”中的 `roundedFlatFrame` 把独立内外轮廓和整件圆边放在一个可编辑的历史特征内。AI 先读 `getTool({id:'quickModel'})` 中该 kind 的参数卡，再按当前 `getState().context` 发 `api.run` 的 `add`：

```js
const api=window.webcad.api;
const {revision,...identity}=api.getState().context;
const result=await api.run({
  context:{...identity,expectedRevision:revision},idempotencyKey:crypto.randomUUID(),
  steps:[{id:'frame',method:'add',args:{op:'quickModel',refs:[],params:{
    kind:'roundedFlatFrame',outerWidth:48,outerHeight:28,
    innerWidth:40,innerHeight:20,outerRadius:5,innerRadius:1.5,
    thickness:4,edgeRadius:1.9
  }}}]
});
```

整件尖边须全部按指定 R 成功；失败则此步骤不提交，也不会自动缩小 R。示例 R1.9 mm 对同类两张源图的参数试算通过，R2 mm 失败，所以这不是精确半圆截面的证明。读取精确测量、画面修订和限制见 `readDocs({docId:'recipes.rounded-flat-frame'})`。

历史厚框参考 同类迁移可输入 `outerWidth:42,outerHeight:23,innerWidth:30,innerHeight:11,outerRadius:6,innerRadius:1.5,thickness:6,edgeRadius:2.9`：一个封闭实体，实测 42×23×6 mm、2923.414344 mm³。源图侧视写 Ø6，但精确半厚圆边 R3 被当前内核拒绝，R2.9 只提供相近外观。这里直边料宽 `(42−30)/2=6`，而外角 R6 与内角 R1.5 相差 4.5；角部不是恒定圆截面扫掠的同心偏置，不能改用 `ellipseSectionRectFrame` 来保持全部源尺寸。若要精确源角部及截面，需变量截面或源面重建。

## 圆环内接横杆快捷模型

界面从“快捷模型”选择“圆环内接横杆”；脚本先读 `getTool({id:'quickModel'})` 中的 `ringBar` 参数卡，再用当前 `getState().context` 调用 `api.run`：

```js
const api=window.webcad.api; const {revision,...identity}=api.getState().context;
const result=await api.run({
  context:{...identity,expectedRevision:revision},
  idempotencyKey:crypto.randomUUID(),
  steps:[{id:'ring',method:'add',args:{op:'quickModel',refs:[],params:{
    kind:'ringBar',section:'round',innerDiameter:20,sectionSize:3,
    barDiameter:2,barOffset:0,barDepthOffset:0
  }}}]
});
```

成功后读回新实体、精确测量值和显示修订号。`innerDiameter` 是孔径，外径为 `innerDiameter+2*sectionSize`；横杆沿 X，`barOffset` 沿 Y，`barDepthOffset` 沿 Z 相对环中面错层，默认 0。要求 `abs(barDepthOffset)<(sectionSize+barDiameter)/2`，保证横杆与环有实体交叠。历史错层横杆环两款参考 的 Ø5 环和 Ø5 杆按侧视错层 4 mm 可形成 31/36 mm 外径、9 mm 总深的单实体候选；接头 R1.5 和端部曲线尚未复刻，不能当成原件通过。只适合固定单横杆，源图没有给出的尺寸不要猜成产品规格。完整约束和修改方法见 `readDocs({docId:'recipes.ring-bar'})`。

## 竖向底部开口四圆弧圈

先用 `quickModel` 的 `ovalBuckle` 创建横向、右端开口圈，再在同一页面批次中对实际新实体执行 `transform` 的 `rz:-90`。第二步的 `refs` 使用 `[{$ref:'oval.createdBodyIds.0'}]`，由第一步回执解析；完整参数与回读方法见 `readDocs({docId:'recipes.open-oval'})`。该组合支持调整开口宽度与截面，但四圆弧轮廓的半径需要从图纸或拟合取得，不能把示例半径当成源件尺寸。

## 批量圆柱凸台

“加工 → 孔与槽 → 批量圆柱凸台”对应严格 v2 `multiBoss`。AI 先用 `getState()` 取得当前上下文和真实实体 ID，`getTool({id:'multiBoss'})` 取得版本及 schemaHash，再经 `execute` 的 `feature.add` 或 `api.run` 的 `add` 提交。对已有 40×20×3 mm 板件：

```js
{op:'multiBoss',refs:[bodyId],params:{
  radius:2,height:3,axis:'Z',direction:1,
  points:[[10,10,3],[30,10,3]]
}}
```

每个 XYZ 是全局凸台底面圆心；最多 64 个。圆柱沿有符号的 X/Y/Z 轴生成，每一个必须增加材料并与主体连成单一实体，失败则整步不提交。示例理论体积为 `2400 + 2 * Math.PI * 2**2 * 3` mm³。用 `getState()` 和 `measure` 读回实际结果；可用 `feature.edit` 修改原历史特征并重建。通孔另用 `multiHole`。页面内完整说明：`readDocs({docId:'recipes.multi-boss'})`。

## 批量矩形凹槽

工具栏“加工 → 孔与槽 → 批量矩形凹槽”与页面脚本共用 `multiPocket` 严格 v2 工具。先读取当前 `getState()` 的上下文及实体 ID，再调用 `getTool({id:'multiPocket'})` 取得实际 `version/schemaHash`。用 `api.run` 的 `add` 步骤传入：

```js
{op:'multiPocket',refs:[bodyId],params:{depth:0.5,axis:'Z',direction:-1,pockets:[
  {x:10,y:10,z:3,width:6,height:4},
  {x:25,y:10,z:3,width:6,height:4,cornerRadius:0.5}
]}}
```

这里假设目标为高 3 mm 的板件。每个 XYZ 是世界坐标的刀具入口中心；切入轴为 Z 时，宽沿 X、高沿 Y，`direction:-1` 沿负 Z 切入，统一切深 0.5 mm。切入轴为 X 时宽/高沿 Y/Z，轴为 Y 时沿 Z/X，可加工对应的侧面。`cornerRadius` 可省略或为 0，非零时必须小于宽高短边的一半。支持 1–64 个凹槽，每个必须实际去除材料；任何一个失败，整步不提交。提交后读回 revision、特征和实体，再用 `measure` 核对体积。用 `feature.edit` 修改该历史特征的参数可从源几何重新计算。页面脚本详细用法可直接读 `readDocs({docId:'recipes.multi-pocket'})`；圆孔用 `multiHole`。

在空白工程中，可直接由页面脚本调用同一个命令队列：

```js
const api = window.webcad.api;
const {revision, ...identity} = api.getState().context;
const result = await api.run({
  context:{...identity, expectedRevision:revision},
  idempotencyKey:crypto.randomUUID(),
  steps:[
    {id:'plate',method:'add',args:{op:'box',params:{width:40,depth:20,height:3},refs:[],
      placement:{version:1,frame:{kind:'world'},sourceAnchor:{kind:'model-origin'}}}},
    {id:'recess',method:'add',args:{op:'multiPocket',refs:[{$ref:'plate.createdBodyIds.0'}],params:{
      depth:0.5,axis:'Z',direction:-1,pockets:[
        {x:10,y:10,z:3,width:6,height:4},
        {x:25,y:10,z:3,width:6,height:4,cornerRadius:0.5}
      ]}}},
    {id:'size',method:'measure',args:{bodyId:{$ref:'recess.createdBodyIds.0'}}}
  ]
});
console.log(result, api.getState().context);
```

此例显式将板件左下底角放在世界原点，两个凹槽中心均在板件范围内。`api.run` 逐步提交，如果第二步失败，第一步板件仍保留。已有实体时传 `refs:[bodyId]`，按该实体的实际世界坐标填写凹槽中心。

完整操作说明：[整件圆边、选面过渡、参数重调与全局显示](ROUNDING-AND-DISPLAY.zh-CN.md)。全局设置用 setDisplayPreferences，默认颜色/材质和灯光保存在 Cookie，单体覆盖保留在属性中。

## 平滑过渡与接缝定位

`smoothTransition` 是严格 v2 工具，参数 `{radius:0.1,faceIds:[当前面序号,...]}`，`refs:[当前实体ID]`。UI 在“加工 → 曲面处理 → 平滑过渡”：切到面模式、Ctrl 多选至少两个相邻面，再预览/确认。只处理所选面相互之间的尖锐接缝，多条接缝联动求解；不会把文字孔边或与未选面的所有边界一起纳入。半径不自动缩小。

`queryGeometry` 的边结果新增 `startPoint/endPoint/midpoint/bounds/adjacentFaceIds/normalAngleDeg/sharp/degenerate`，面结果含 `edgeIds`。法向夹角取精确面在边上 20%、50%、80% 三点的最大值；超过 1° 标为尖锐，无法测量为 null，退化极点单独标记。可通过空间坐标和相邻面直接找接缝，不需要模拟鼠标或猜索引。

成功后 `getState().bodies[].transitionReport` 返回源面组、处理的源边、半径以及结果中其余尖锐边的当前序号。结果必须是有效封闭实体；抽样检查拒绝保留下来的所选尖缝或无法归属的新尖缝；局部过渡止于未选面的锐利边界通过 boundarySharpEdges 单列报告。该检查不是连续曲率证明、所有顶点证明或整件安全认证；未选的原有锐边仍会保留并报告。`TEST.stp` 的外围面组已用 R0.1 实测；字槽原有边仍需按产品要求另行处理。新旧面/边序号不可跨修订混用。

## 1.2 编辑接口与文档下载

AI 可用 `execute` 调用 `document.rename`、`feature.rename`、`body.visibility`、`body.appearance`、`document.appearance`、`body.explode`、`preview.start/commit/cancel`。先 `getTool({id:动作名})` 读取字段与示例；UI 对应表为 `readDocs({docId:'api.ui-coverage'})`。`getState()` 读回 `hidden/colors/appearance/renderFinish/view`。

`body.appearance` 的参数是 `{bodyIds:[实际ID],color:'#ff8844',finish:'design'}`。颜色与材质独立；`color:null` 重置默认色，`finish:null` 跟随工程。`document.appearance` 使用 `{finish:'nickel'}`，只影响没有材质覆盖的实体。二者均保存到工程，并支持撤销。

`setView` 还支持 `display:solid|edges|wire`、`grid/snap:布尔值`、`gizmo:off|translate|rotate`、`selectionMode:body|face|edge`、`camera:{position:[x,y,z],target:[x,y,z]}` 和 `language:zh|en`。`measure({context,points:[XYZ,XYZ]})` 测输入坐标间距，结果来源为 provided-coordinates；不会冒称自动吸附所得精确几何。

`setView({context,gizmo:"translate",translationAxes:"xy"})` 将该视口的鼠标移动限制在世界 XY 平面。手柄隐藏 Z 轴，拖动预览和提交均保持 Z 不变。`translationAxes:"xyz"` 恢复三轴移动，当前约束以 `getState().view.transform.translationAxes` 回读。约束仅用于平移手柄，旋转与显式 `transform` 参数遵循各自契约。

按需读取：[轻量目录](../public/automation/manifest.json)、`automation/tools/<id>.json` 与 `automation/docs/<id>.md`。全量知识库：[Markdown](../public/automation/knowledge.md) / [JSON](../public/automation/index.json)。网页 AI 面板提供下载按钮。所有说明与卡片完整分页导出；导入知识库后仍应比较 `info().catalogHash`，有变化重新读取当前卡片。

WebCAD 的页面自动化入口是 `window.webcad.api`。正常产品使用是通过 HTTPS 或本机 localhost 打开构建后的静态页面。建模计算在浏览器 Worker 中完成。客户端需要具备获授权的页面 JS 调用及返回能力；页面公开这个对象本身，不代表现有 ChatGPT 侧边栏已接通。此文档是接口目标和发现说明，实际可用性以当前构建的 `info()` 与真实调用结果为准。

产品目的和验收标准见 [PROJECT.md](../PROJECT.md)。AI 速读入口是发布页的 `llms.txt` 与 `automation/quickstart.md`，HTML 也提供 alternate 文档链接。无需使用终端 CLI。

## 批量调用与侧栏入口

具备授权页面脚本通道时，直接调用 `await window.webcad.api.run(request)`。本次 Chrome 开发环境的 CDP `Runtime.evaluate` 配合 `awaitPromise: true` 可使用此入口；不要据此假定所有侧栏都支持脚本。AI 通过宿主已授权的页面脚本通道后台调用公开 API；JSON 面板仅供用户明确要求时手工调试，不能作为 AI 自动回退入口。无脚本通道时报告实际限制。宿主通道发现见 `readDocs({docId:"api.connection"})`。

```js
const a = window.webcad.api;
const s = a.getState(); // 就绪：s.summary.kernelReady && !s.summary.busy
const {revision, ...context} = s.context;
await a.run({
  context: {...context, expectedRevision: revision},
  idempotencyKey: crypto.randomUUID(),
  steps: [
    {id:'ring', method:'add', args:{op:'torus',
      params:{majorRadius:15, minorRadius:2.5}, name:'线径5 内径25圆环'}},
    {id:'size', method:'measure', args:{bodyId:{$ref:'ring.createdBodyIds.0'}}},
    {id:'step', method:'files.export', args:{format:'step',
      ids:{$ref:'ring.createdBodyIds'}, name:'ring-25-5.step'}}
  ]
});
```

最大40步、3 MiB、JSON深度32，以当前工具卡上限为准。`context` 使用 `createRequestContext()` 或刚成功回执的 `requestContext/nextContext`，须含 `expectedRevision`；不要直接传只有 `revision` 的 `getState().context`。`add` 自动取得当前工具版本/hash，参数和引用仍按工具卡填写；不会把 advisory 卡升级成严格契约。批次自动推进本批回执中的 revision，遇外部修改即停止。

`completed` 表示步骤已完成；`displayMatchesContext` 才表示回执时的画面对应当前模型版本。需要可见结果时加入 `setView` 或 `redraw` 步骤，并检查该字段；画面呈现可能晚于几何提交。

用 `{$ref:'步骤ID.返回字段.数组序号'}` 引用前步真实结果。批次不是原子事务：`atomic:false`；`partial` 时先前成功步骤保留，可逐步撤销。相同文档实例内、完全相同 key/请求重发返回原回执，修改请求需新 key。key 最多 80 字符，每实例最多 100 份批次回执，跨页面重载无保证。失败回执不能当成全部成功。`elapsedMs` 是页面内批次耗时。

可用方法、参数与错误处理详见 `readDocs({docId:'api.run'})`。`files.register` 在批次中接收 `{name,base64,mime?}`；统一 LOGO 的面、放置点、平面/曲面限制和 `placementVersion:2` 见 `readDocs({docId:'api.logo'})`。LOGO 可直接把已复核的闭合轮廓放入 `params.regions`，无需文件选择器；PDF/SVG 文件字节本身不等于已验证的轮廓。新建/打开、截图、读取完整文件字节继续使用专用页面 API。

面板的“下载”只表示发起下载。`files.save/export` 返回生成资源；脚本取字节使用 `files.read({resourceId,as:'bytes'})`，不能误传 `as:'base64'`。只有 `files.write` 对已授权句柄写入并回读匹配后才是 `write_verified`。


### 多实体 STL 与分面 STEP

`files.export({context,format,ids?,name?})` 与导出菜单共用同一个 Worker 实现。省略 `ids` 导出当前全部对象，包含隐藏对象。显式传入 ID 数组仅导出这些对象。空数组或失效 ID 会失败，错误回执指明原因，能定位至单件时提供 `featureId`。

STL 按各件当前世界坐标写入同一文件，保留独立壳。未变换的单件毫米 STL 保留原字节。网格变换后写出时每坐标最大量化误差为 0.005 mm，精确实体沿用原有离散设置。STEP/STP 保留精确件曲面，以原三角面、毫米坐标写出有效闭合、朝外的流形网格壳。混合选择同时保留两类几何。分面检查覆盖闭合拓扑、退化三角面和朝向，完整自交分析需由独立 CAD 检查。BREP 只接受精确件。

`meshBoolean` 的结果是可编辑三角网格，可导出 STL。符合上述壳体要求时，STEP 回执标记为 `faceted-brep`，工程对象仍为网格。含封闭内腔壳的网格导出分面 STEP 会返回 `MESH_FACETED_STEP_INVALID`，仍可导出 STL。

含网格的 STEP 限 300000 个网格三角面、文件 128 MiB。含网格的多件 STL 限 4000000 个三角面。超限时可分组选取。实际限制可从 `files.capabilities().limits.meshExport` 读取。失败保留工程和上次有效输出。

## 单步发现与调用

```js
const api = window.webcad.api;
const info = api.info();
const state = api.getState();
const tools = api.searchTools({ query: '安装板' });
const box = api.getTool({ id: 'box' });
const coordinates = api.readDocs({ docId: 'coordinates' });
```

`info()` 报告构建标识、`transport: "in-page"`、就绪状态、单位、目录哈希和能力限制。`getState(options)` 读取当前工程、特征、实体、revision、dirty、显示状态，以及已保存的 `parameters` 和计算后的 `parameterValues`；默认不返回导入源字节。`searchTools({query,category?,limit?,cursor?})` 从真实操作注册表查询。`getTool({id,version?})` 返回当前操作或页面方法的卡片；例如 `getTool({id:'setView'})`、`getTool({id:'measure'})`、`getTool({id:'files.save'})`。`readDocs({docId,version?,cursor?,limitChars?})` 只读白名单说明，不接收文件路径。可读 `start`、`coordinates`、`errors`、`api.execute`、`api.named-parameters`、`api.query-geometry`、`api.views`、`api.file-errors`、`recipes.mounting-plate` 和 `recipe.file-workflow`。操作工具说明可使用 `webcad://operations/<id>/<version>`，版本和哈希来自当前工具卡。

`queryGeometry(request)` 用当前 B-Rep 筛选面或边，处理零结果、歧义、分页及绑定当前几何快照的选择令牌。`execute(request)` 由同一 CommandService 提交建模、编辑、撤销等已注册命令。写入请求必须携带当前页面返回的完整上下文：

```js
{
  context: { sessionId, documentId, documentInstanceId, expectedRevision },
  idempotencyKey: '本次语义命令的唯一键',
  action: 'feature.add',
  args: {
    op: 'box',
    opVersion: box.version,
    schemaHash: box.schemaHash,
    params: { width: 50, depth: 30, height: 3 },
    refs: []
  }
}
```

示例中的上下文字段须取自当前 `getState()`，不得照抄或自行增加 revision。下一次修改读取本次真实提交结果或新状态。四孔板显式用 `placement:{version:1,frame:{kind:'world'},sourceAnchor:{kind:'model-origin'}}` 把 `box` 源原点放在世界原点，因此板件沿 +X/+Y/+Z 延伸。省略定位则以底面中心插入当前工作锚点。`hole` 和 `multiHole` 使用**半径**与世界 XYZ 刀具起点，不接受 `diameter` 或直接把二维 XY 点代入。工具卡的 `schemaHash` 必须与执行请求一致。严格 v2 参数契约还包括 `sketchProfile`、`profileOffset`、`profileExtrude`；具体清单以当前工具目录为准。可复现的四孔板脚本见 [页面 API 示例](examples/page-api-plate.js)，按实际提交结果取特征与实体 ID。

## 可编辑轮廓操作

`sketchProfile` 用解析 `line`、`arc3`、`circle` 实体和稳定 ID 定义轮廓。`line` 有 `startMm/endMm`，`arc3` 另有 `midMm`，`circle` 用 `centerMm/diameterMm`。`loops` 按顺序引用实体并注明 `reversed`；`regions` 说明每个外环及其孔环，最多 16 个分离区域；`output` 为 `face` 或 `wire`。闭合面可作为轮廓加工来源，开放线框可以保存但不能直接拉伸。通过 `feature.add` 的顶层 `placement` 冻结当前参考锚点；旧无 placement 调用保持世界坐标语义。历史编辑修改解析实体参数后，依赖的后续步骤按同一快照重建。

`profileOffset` 的 `refs` 为一个已放置的闭合面 ID，参数为 `distanceMm` 正数、`side:inside|outside`、`join:intersection|round`、`output:wire|face|band`。来源仍保留；崩塌或多结果会报错。`profileExtrude` 的 `refs[0]` 为已放置轮廓 ID；`operation:newBody` 只用一个引用，`join|cut|intersect` 还需明确 `refs[1]` 的实体目标。`extent:distance` 指定 `distanceMm`，`extent:throughSelected` 只以所选目标的实际边界决定贯穿距离。`direction:1|-1` 相对于轮廓保存的法向；不同外环方向可能改变法向，执行前应预览并核对目标。多区域轮廓可用于一步切多个孔，但分离区域不能作为单一新实体生成。每次使用当前 `getTool({id})` 的 `version/schemaHash`、当前 requestContext、全新幂等键和当前 body ID；提交后核对回执、体积与历史。

`inspectProfile({context,bodyId})` 对当前 `sketchProfile` 解析来源只读返回 `issues`、稳定 `issueId`、相关实体 ID、间隙距离与问题位置；不修复，也不增加历史。`inspectFit({context,bodyAId,bodyBId,toleranceMm?,volumeThresholdMm3?})` 接受两个当前单一封闭实体，按精确 B-Rep 公共材料体积及最短距离分类为 `overlap`、`contactWithinTolerance`、`separated`。求交在两个隔离BREP副本上执行，避免OCCT调整来源边面容差或参数曲线。返回公共体积 mm³、距离 mm、容差、体积阈值、可用的见证点与来源 context；结果仅对该修订有效。计算失败返回失败，不能当作“无干涉”。

`measure({context,bodyId,kind:'body'})` 返回包围范围、`volume`、`area`、实体数和壳数；总表面积也在 `getState().bodies[].area` 与属性区显示，单位mm²。工程打开后，BRep 对象可先以 metricsDeferred:true 和 area/volume:null 表示待计算。属性区计算按钮、measure(kind:body)、measureMass 和需要精确体积的成型检查按当前对象取精确值并回填。回填增加 stateSeq，工程修订和保存内容无变化。面积从BREP曲面计算，包含孔壁/内腔；组合件按组成面累加，不自动融合重叠体。纯曲线面积为0，无实体的形状体积为null。面/边测量必须明确有效`kind/topologyId`；整个实体测量不能夹带`topologyId`。两点输入的距离注明`provided-coordinates`来源，不与模型实测混淆。

`profileRepair` 严格操作的 `refs` 为一个保存的 `sketchProfile` 来源 ID。先用 `inspectProfile` 取得 `closure:<chainId>` 等实际 `issueId`，再以 `{issueId,maxEndpointMoveMm}` 执行 `feature.add`；只对指定端点做不超过该毫米上限的移动，闭合开放链时生成一个可加工的派生面。原来源保留，超限或其它问题仍阻碍成面时整步失败。其几何重建使用来源已保存的定位快照，不重新取当前锚点。

布尔 `union`、`cut`、`intersect` 的 `refs[0]` 始终为明确的保留主体，`refs[1..]` 为工具。可选 `params.keepTools:true` 保留工具原件；默认消耗。页面任务面板提供同一角色选择，API 仍需显式传当前 body ID。不要根据选择高亮颜色猜测目标与刀具。

`intersect` 每次两两求交后使用自适应精确 BRep 体积积分，结果不得超过任一输入体积；数值容差为 `1e-7 mm³ + 1e-8 × 较小输入体积`。即使内核实体有效性检查通过，违反这一材料约束仍返回 `GEOMETRY_INVALID`，该步骤保留原模型。工具不会自动改用另一种布尔构造；批次先前成功步骤仍按既有非原子语义保留。

圆角 `fillet` 与倒角 `chamfer` 都要求恰好一种明确范围：`allEdges:true` 表示当前实体全部边；`faceIds:[...]` 表示当前所选面的全部边界（包括孔边）；`edgeIds:[...]` 表示指定边。先对当前实体 `queryGeometry`，不能跨修订复用面/边序号。页面 UI 选体、选面、选边时分别显示并传入相应范围；AI 调用应直接传这三个字段之一。R 值或倒角距离过大、边界过密时内核会拒绝，保持原模型并返回可读错误，不会自动缩小尺寸。2 mm 厚板可先试 R0.3 mm；这只是操作示例，不是产品尺寸建议。

历史 `rounding` v1（当时名为“圆角／圆润”）采用独立严格契约。恒 R 示例：`refs:[当前实体ID]`，`params:{specVersion:1,mode:'constant',scope:{kind:'edges',edgeIds:[当前边序号]},propagation:'tangent-chain',radiusMm:1,boundaryRequirement:'standard',endpoints:{defaultMode:'natural'}}`。`scope.kind` 也可用 `face-boundaries` 配 `faceIds`、`shared-faces` 配不相交的 `faceAIds/faceBIds`，或 `body`；各范围均可指定 `excludeEdgeIds`，与所选边冲突或传播触及排除边时拒绝。旧 UI 会将当前体／面／边选择显式转换为该契约，API 须自行指定。`tangent-chain` 只授权与所选锐边连续、非分叉且在顶点 G1 相切的锐边链；预览高亮原选边和扩展边，`getState().previewScope`、预览回执 `preview.scope` 及提交后的 `roundingReport` 可读回实际范围。API 提交前需核对预览范围和修订；旧特征及明确指定的 `selected-only` 保持严格范围保护，越界返回 `SCOPE_EXPANSION_REQUIRED` 且不提交。取消预览也不增加修订。单一直边的线性变 R 已通过正式解析路线及真实 WASM 截面验收；多边链和原生 SetLaw 持久化仍未通过，详见下文。旧 `fillet` 维持旧契约以读取已有历史。新入口使用下文 v3 自动打磨。

宽圆润示例：`params:{specVersion:1,mode:'width',scope:{kind:'shared-faces',faceAIds:[当前 A 面序号],faceBIds:[当前 B 面序号]},propagation:'selected-only',widthAMm:1,widthBMm:2,boundaryRequirement:'standard',endpoints:{defaultMode:'natural'}}`。也可用 `scope:{kind:'edges',edgeIds:[当前单条公共边序号]}`，此时 A/B 分别对应 `queryGeometry` 返回的相邻面 ID 升序；使用有序面组可明确指定两侧。宽度是公共边法截面上沿两侧支撑面到接合轨线的距离，生成三次 Bézier 过渡而非圆弧；`roundingReport` 分别回读宽度、A/B 面 ID、构造策略、材料方向及验证状态。当前几何族为两平面公共直边，以及无孔平面与规则圆柱侧壁的闭合圆边，或端点落在径向平面上的开放圆弧；四边界有约束补面、其他曲线和非自然端点尚未完成。恒 R 原生构造失败时，先在 BREP 序列化重建的副本上试受控同域整理：只接受唯一映射原边、双向布尔差体积为零的候选；仍失败时，对已验证解析几何族试独立精确构造。两者均不改变旧 `fillet` 的语义。单直边线性变 R 已开放；多边链仍未开放。

恒 R 的各范围均可指定 `excludeEdgeIds:[当前来源边序号]`。先从当前实体的 `queryGeometry` 取得边序号；被排除的边保持未加工，`roundingReport.excludedEdgeIds` 与 `processedEdgeIds` 可用于读回核对。界面提供排除边输入框，历史编辑从该步骤的上游实体重建。排除边仅属于当前来源拓扑，来源改变后须重新查询；失效序号会拒绝，不会静默映射到其他边。

## 命名参数与尺寸联动

`getTool({id:'document.parameters'})` 描述 `execute` 的 `document.parameters` 动作。`args.parameters` 中的每个名称映射到 `{value,unit}`，其中 `value` 是数字或表达式字符串，`unit` 为 `mm` 或 `scalar`；`args.bindings` 以实际特征 ID 为键，将特征现有数值字段路径映射到表达式。定义和绑定与已有工程内容合并，一次更新作为一个可撤销的原子重建。示例：

```js
await api.execute({
  context: currentContext(),
  idempotencyKey: crypto.randomUUID(),
  action: 'document.parameters',
  args: {
    parameters: {
      length: { value: 50, unit: 'mm' },
      edgeMargin: { value: 5, unit: 'mm' }
    },
    bindings: {
      [plateFeatureId]: { width: 'length' },
      [holesFeatureId]: {
        'points.1.0': 'length-edgeMargin',
        'points.3.0': 'length-edgeMargin'
      }
    }
  }
});
```

`plateFeatureId`、`holesFeatureId` 和 `currentContext()` 由实际页面状态及操作结果取得；完整可运行写法在示例文件中。此后只提交 `args:{parameters:{length:{value:63,unit:'mm'}}}`，右孔 X 会按绑定计算。用户也可在“参数表”只改数值，不需要 AI 运行。已绑定字段的直接数值编辑返回 `PARAMETER_BOUND`。表达式不执行 JS；循环、缺失参数、单位不符、越界和不安全的后续拓扑索引都会拒绝并保持上一好模型。当前没有通用二维约束求解或角度/面积表达式绑定。

## 文本命令与数值拟合

`executeText({context,idempotencyKey,text,dryRun?})` 是纯输入命令入口。每行可写 `add <操作ID> key=value ...` 或 `measure <bodyId|$last>`，最多 20 行；例如 `add box width=30 depth=20 height=2.5` 后接 `measure $last`。复杂字段使用 JSON 值。`dryRun:true` 返回解析后的步骤，执行则交给已有 `run` 与 CommandService，回执标明每步结果；已提交步骤可撤销。此入口只解析白名单语法，不执行 JS、shell 或任意自然语言。用户明确要求手工调试时，可从“帮助 → 手工 JSON 调试”打开文本输入框。详见 `readDocs({docId:'api.text-command'})`。

`fitProfile({context,kind:'circle'|'line',plane?:'XY'|'XZ'|'YZ',points:[[u,v],...],maxResidualMm?})` 是只读计算入口，返回截面采样点的圆心/半径或直线方向，以及最大和 RMS 残差。`maxResidualMm` 是调用者输入的比较阈值，并非默认产品公差。它借鉴原 `text-to-cad` 截面圆候选计算；不自动认定源图为解析圆，也不生成实体。已有 `fittedSurface` 建模操作可将结构化点阵拟合为一张 B-spline 面；可通过文本 `add fittedSurface points=... tolerance=...` 调用。详见 `readDocs({docId:'api.profile-fitting'})`。

## 成型几何检查

从 text-to-cad 的 `dfam-check` 迁入的 `inspectPrintability({context,bodyId,angleLimitDeg?:45})` 可在“视图 → 成型检查”操作，也可通过页面 API 调用。它读取当前实体的显示网格，报告表面积、当前方向悬垂面积、六个轴向摆放方向的悬垂面积及成型高度，并给出支撑柱体粗估；包围尺寸和体积来自精确 B-Rep 元数据。角度阈值由调用者输入，范围为 0–90 度（不含端点）。这是几何事实，不包含材料和设备工艺限值，也未测最小壁厚、孔径或实际切片支撑；结果不改变工程 revision。完整限制见 `readDocs({docId:'api.printability'})`。

## 双边过渡的单向圆收

在双边光顺过渡面选择「卷面到主面 · 单向圆收」。第一侧的曲面沿厚度方向圆收，第二侧选连接的主面。两边均须是无内孔、非周期非有理 B 样条支撑面的完整等参边。保留两张来源面，新增一张五次过渡面。使用 surfaceBridge 的 a、b 选择和 pairing，双方 continuity 均设 G2。另传 `sectionBlend:{axis:"Y",entry:0.36,exit:0.245,carry:0.94}`，省略 tension、match 和 sharedTrim。axis 为世界厚度轴，entry 按厚度落差、exit 按垂直于厚度的投影跨度设置切向控制长度，carry 调整入口第二排控制点的切向延伸。

由 freeformReport 读取两侧 seams、minBendPerMm、worst、negativeSamples。每个横截面按首个非退化曲率方向判断后续有无反弯。接界采样上限为 0.000001 mm、0.02° 和 0.001 mm⁻¹。输入形状不支持、接界超限和反向弯曲时返回 FREEFORM_BRIDGE。采样通过不证明全域连续。此模式不适用于需要反弯的 S 形截面。

## 实测、视图与真实画面

使用 `surfaceAnalysis({context,mode:"edgeAudit",bodyId})` 对整个精确对象做严格有效性检查。未选边时只在失败面定位超差；传 edgeId 则只测该边在各面的使用，strictValid 仍指整件。samples 指每处的采样数，范围 33 至 4097，默认 1201。采样总预算 500000 点，最多 512 处。overruns 给出三维边和面上裁线按相同参数回算的最大采样偏差与位置。红点标示这些位置。退化、不同参数、未覆盖边界等未测情况见 unresolved。omittedUses 为超过预算未检查的处数。unlocatedFaceIds 表示严格检查失败但未定位超差见证点的面。未采到超差不能代替严格结论。只读检查不提高边公差、不修改模型。

在「检查 → 关系测量」里，峰谷高差检查单件，峰谷保形对比使用两件。两者均用 `measureRelation({context,mode:"reliefProfile",first,second,plane:"YZ",offset:0,peakRangeMm:[-6,-4],valleyRangeMm:[-4,-2],samples:257,side:"max",includePoints:true})`。单件省略 second。沿平面第一轴从两个区间的最低坐标等距采样到最高坐标。第二轴取最大或最小外廓，峰朝外、谷朝内。返回 baseline、candidate、lossMm（原高差减新高差）和 decision。minReliefMm 检查当前件最低高差，双件可用 maxLossMm 设置损失上限。不设限值时只报告读数。任一区间缺样、不足三站或极值在区间边缘均要求复核。仅检查取样位置，不能证明整个曲面。按世界坐标对齐后比较。

### 让 Agent 直接试算控制笼

Page API 1.90.0 提供 `webcad_read` 方法 `prepareCageEdit`。输入取已提交且未抑制的 subdBody 特征及原修订。位置、旋转轴和笔刷均为控制笼局部坐标。用 `frame` 换算世界坐标，`displayVerticesWorld` 是原控制点的位置，`previewVertices` 是候选笔刷重放后的局部点。未解出旧锚点时世界数据可为空。要读设计人员还没提交的草稿，使用 `getState({fields:["inspection"]}).inspection.cage`。

```js
const context = api.createRequestContext()
const result = await api.prepareCageEdit({
  context, featureId, selection: {vertexIds: [0]}, pinnedVertexIds: [1],
  edit: {kind: "move", deltaMm: [0, 0, 0.2], soft: {radiusMm: 5, falloff: "smooth"}}
})
if (result.status === "read" && result.featureEdit) {
  const receipt = await api.execute({context, action: "preview.start",
    args: {featureEdit: result.featureEdit}, idempotencyKey: crypto.randomUUID()})
  console.log(receipt.status, receipt.preview?.scope, receipt.error)
}
```

省略 edit 先读取控制笼、锐边、笔刷及边表。selection 可含 vertexIds、edges、faceIds。下标从 0 起，边传两个端点编号。move 可设置软选择，rotate 和 scale 可设 pivotMm。insert 与 slide 选一条边，subdivide 和 extrude 选一个面，crease 与 boundary 选控制边，weld 选两个点，symmetry 指定轴、配对容差及可选平面偏移，brush 传原 subdBody 的单笔 stroke。试算只校验控制笼。核对 preview.scope 的拟合质量和下游几何后，用同一个 previewId 与 generation 调用 preview.commit 或 preview.cancel。试算不改工程，不替用户关闭面板或提交草稿。

### Agent 读取扫光和同机位对比

通过 `webcad_view` 调用 `setView`。每次只传一条 experience 操作。先设定单视图和所需机位，再用 `{action:"lightSweep",operation:"set",settings:{azimuth:-65,elevation:23,width:0.11,strength:1.6,environmentRotation:0}}` 启动并设置。角度单位为度，方位与环境转角为 ±180，高度为 ±80，灯条宽 0.025–0.5，强度 0.1–4。可只调一个参数。单独的 start、play、pause、reverse、reset、stop 不带 settings。结束时用 stop 释放机位。用 `getState().view.experience.lightSweep` 核对。

`{action:"compareCapture",slot:"A"}` 保存 A，调整灯光再存 B。通过 `getState({compact:true,fields:["inspection"]}).inspection.comparison` 读取画面信息、对照方式 mode、分界百分比 splitPercent、显示侧 side、局部放大 zoom 和归一化中心 origin。通过 `capture({context,comparisonSlot:"A",maxWidth:1024})` 读取 A，B 同理。保存的画面不能与实时细节选项 detail 同用。检查 scope 为 saved-comparison，comparison.revision 是截图时的模型修订，camera 与 lighting 代表当时的机位和扫光。外层 context 表示当前工程。换工程或清空后旧图不可用。读取不改变当前视口或覆盖两张原图。

### Agent 读取设计人员当前的检查结果

通过 `webcad_read` 调用 `getState({compact:true,fields:["inspection"]})`。这是页面当前状态的按需查询。几何修订号相同的两次读取可能有不同的光标位置。不要用旧的几何摘要代替本次读取。当前工程的精确关系面板结果为 `inspection.relation`，包含此次 `input` 和 `status`，成功时带 `report` 和 `cursor`，失败时带 `error`。改输入、关面板或换工程后不返回原读数。无需打开面板即可直接用 `measureRelation` 计算。

两种剖面对比的 `includePoints:true` 回执直接带 `probe.rows[i]`，每行的 `station` 为剖面第一轴坐标，`first` 和 `second` 为第二轴外廓坐标，`delta` 为第二对象减第一对象，单位 mm。默认索引 `probe.initial` 和面板当前 `cursor.index` 从 0 起，面板显示为第 i+1 站。单件或缺样处差值为 null。有效数在 `probe.valid`，两件的最大绝对同位差为 `probe.maxAbsDeltaMm`。

通过 `getState({include:["features"],featureIds:[id],featureFields:["impact","suppressionState"]})` 按指定特征回读影响范围。impact.inputs 是直接输入，direct 是直接使用它的步骤，dependents 是所有下游步骤。它们是历史依赖，包含已抑制项。suppressionState.blockedBy 给出直接阻断来源。用 inspection.propertyImpact 核对当前属性区选中的特征，点开历史步骤后该特征可能与视口选择不同。

使用 `inspection.profile` 获取轮廓编辑器在当前修订的未提交草稿。params 含图元与路径，edit 提供源、目标、交点、选中交点和修剪参考，canvas.precision 包含吸附 snap、尺寸模式、当前输入和 line。line 以 mm 和度给出局部起终点、长度、角度、世界起终点与世界增量。无有效线段时 line 为空，不能当作零长度。指针变化不产生几何修订，需按需重读。关闭任务后 profile 为空。重叠选取和快捷菜单分别从 `inspection.candidates` 和 `inspection.commands` 读取，菜单只提供当前可用的操作与收藏标记。

细分控制笼的 `inspection.cage` 仅在本次编辑期间返回。它包含局部控制笼 `cage`、已加笔刷 `brushes`、选择与固定点、可撤销状态、软选择权重 `weights`、法向 `normalDirection`、放置变换 `frame` 及实际显示点 `displayVerticesWorld`。当前笔刷候选 `brushPreview` 提供局部笔触、影响报告和世界坐标预览点。读取不提交，正式编辑仍按当前特征的局部坐标写入。新计算的 `subdApproximation.finalSurfaceDeviation.worstPoint` 的 reference 和 nearest 均为世界坐标，确认 coordinateSystem 为 world 后才能用于视口定位。旧版缺少放置锚点的记录须重新计算。普通预览也通过 `preview.scope` 及 `getState().previewScope` 提供细分或保形修顺报告。

按需返回的 `inspection.instant` 是当前即时量测，`surface` 保留显示中的曲面检查输入和具体报告，`candidates` 为当前重叠选取列表及焦点下标，`spatialLine` 含空间直线的世界点、长度与角度试算，`framePerformance` 提供当前绘制读数，`lightSweep` 为扫光状态和参数。无活动结果时对应项可为空。通过 `getState({include:["bodies"],bodyFields:["id","workbenchReport","freeformReport","surfaceSculptReport","surfaceFillReport","surfaceFairingReport"]})` 读取工程实体的已有报告。旧文件中未保存的报告无法由空值推断通过。

在峰谷和保护区剖面图上单击、拖动，或用滑块和方向键逐站读取坐标。单件默认定位第一对象的峰，两件默认定位绝对同位差最大的有效站。差值沿剖面第二轴，按第二对象减第一对象计算。两件的峰、谷可能位于不同站，高差损失不能代替同位差。仅在有两件有效采样时显示差值。传 `includePoints:true` 后，保护区使用 `stations[i].deltaMm`，峰谷对比使用相同下标的 `baseline.stations[i].point` 与 `candidate.stations[i].point`。例如 YZ 剖面比较两个点的 Z 分量。空点保留为缺样。移动读数标记只读本次返回的采样，不新增模型特征。

对同一实体连续使用峰谷检查和保护区剖面对比时，内核保留最近四条实体剖切结果。平面和偏移量相同即可改变采样范围、点数、方向或阈值重新量测。内核每次都会重新采样和判断，实体改变后旧剖切结果失效。

在精确关系测量中选择「保护区剖面对比」。`measureRelation({context,mode:"sectionCompare",first,second,plane:"YZ",offset:0,startMm:4,endMm:14,samples:41,side:"max",includePoints:true})` 使用两个当前实体或面引用。如果对照两份直接导入的模型，先核对 importFrames.deltaMm、rotationDiffers 和 different。两件来源共用原点时，分别在 files.import 指定 placement:{version:1,frame:{kind:"world"},sourceAnchor:{kind:"model-origin"}}。默认工作基准会随已放入零件改变。对比只读取实际位置，未自动对齐。YZ 表示固定 X=offset，沿 Y 取站，比较 Z。XY 和 XZ 同理。side 取 max 或 min。先截取有限 B-Rep 曲线，再在相同世界坐标取外廓。stations 记录两侧坐标和第二对象减第一对象的差。缺样时 complete=false，missing 给出数量。比较区间有断口或多重交点时只能代表抽样的外廓，不能代替整个保护面的偏差上界。

「轮廓圆边检查」对应 `measureRelation({context,mode:"outlineRadius",first,plane:"XY",offset:0})`。first 仅支持一个实体引用。工具读取该平面内的解析圆边，按圆心和半径分组，回读各边编号、相接端点和无向切线角。complete=false 表示端点缺配或歧义。maxSupportDeviationMm 是每条边 301 个位置的三维边与支撑面回算偏差，无法核对时为 null。轮廓圆边半径不代表全部截面为恒定半径。


单实体精确量测 `measure({context,bodyId,kind:"body"})` 遇到超出原始 U 参数域的周期样条裁剪面时，会以 Z=0 为参考面，用实际边界和周期展开的结点分段复核有向体积。所有相关面收敛后才替换相同参考面的局部贡献。原始自适应读数见 `volumeCheck.rawVolumeMm3`，最终体积见 `volume`。复核结果保留 `volumeCheck.faces` 的 faceId、uRange、period、refinementDeltaMm3、rawFluxMm3 和 fluxMm3。只在当前修订内使用面编号。超出支持范围或积分未收敛时 `volume=null`，`volumeCheck.status="uncertain"`，另附 reason。一般实体不增加此字段。复核不写回原始几何或裁线，不用于区域布尔、网格、整套装配或建模过程的体积推断。


`measure({context,bodyId,kind?,topologyId?})` 从精确 B-Rep 读取当前实体的体积和包围尺寸，或面/边测量。面/边请求需 `kind:'face'|'edge'` 与非负整数 `topologyId`；返回单位、`source:'exact-brep'` 与实际内核结果。`setView({context,direction?,projection?,fit?,selectedIds?,section?})` 支持方向 `top/bottom/front/back/left/right/side/iso`、正交/透视、适配、当前实体选择和 `section:{axis:'X'|'Y'|'Z',position:有限数字,enabled:boolean}`。section 只是画面裁剪，不切割 B-Rep；相机/裁剪改变不增加建模 revision。显式相机可传 position、target、up 和正交模式下的 orthographicHeightMm。可见高度以毫米计，须为有限正数。省略高度时，新取景距离按 35° 视角换算，同距离换方向或平移保留滚轮缩放。getState().view.camera 返回当前位姿及正交有效高度，可把它传回 setView 复现取景。`redraw({context})` 重绘当前模型；`capture({context})` 等待画面版本与工程 revision 一致后返回 `image/png` 的真实 `dataUrl`、context 和 display，画面不匹配时返回 `DISPLAY_FAILED`。宿主若只能返回文本，需使用其已有的合法图像工具，不能声称 AI 已看到图片。

```js
const { revision, ...identity } = api.getState().context;
const context = { ...identity, expectedRevision: revision };
await api.setView({ context, direction: 'top', projection: 'orthographic', fit: true });
const picture = await api.capture({ context });
if (picture.status !== 'read') throw new Error(picture.error?.code || 'capture failed');
// picture.dataUrl is the actual PNG data URL for this rendered frame.
```

`measure`、`setView`、`redraw` 和 `capture` 的校验错误返回 `status:'failed'`、`commitState:'not_committed'`、错误代码及当前 context。`execute`、`queryGeometry` 返回 CommandService 的结构化状态；`files` 方法抛带 `code` 的 Error，调用方应捕获。详细边界由 `readDocs({docId:'api.views'})` 和 `readDocs({docId:'api.file-errors'})` 提供。

## 浏览器文件方法

`api.files` 提供 `capabilities`、`register`、`new`、`open`、`import`、`save`、`export`、`read`、`download`、`write`、`release`。`capabilities()` 返回当前浏览器限制和格式。`register({name,data,mime?})` 的 `data` 是实际 `File`、`Blob`、`ArrayBuffer` 或 `Uint8Array`，`name` 是安全文件名；不能用本机路径字符串或远端 URL 代替。它返回 `resourceId`、字节长度和 SHA-256。`new({context})`、`open({context,resourceId})`、`import({context,resourceId})`、`save({context,name?})`、`export({context,format,ids?,name?})` 使用当前完整上下文。页面 API 的新建/打开遇 dirty **一律拒绝** `UNSAVED_REPLACEMENT`；UI 的真实用户确认是另一条路径。坏文件或重建失败保留原几何、历史、身份和 dirty。原生 `.webcad` 默认仅包含最终对象的精确 BRep 或完整网格，不保存建模步骤和撤销时间线；保留对象 ID、显隐、外观和锚点。会话可继续编辑，重开后不能编辑保存前的历史参数，重开生成新的 `documentInstanceId`。

`save`/`export` 返回 `status: 'generated'` 的资源描述；`read({resourceId,as:'blob'|'bytes'})` 返回实际 Blob 或 `Uint8Array`。`download({resourceId})` 仅返回 `download_initiated`；`write({resourceId,handle})` 在已授权的 File System Access 句柄写入、关闭并校验回读大小和 SHA-256 后返回 `write_verified`。保存旧快照时若已有新 revision，dirty 仍为真。`release({resourceId})` 释放资源；已经启动的下载 Object URL 由定时器回收，不因 release 立即撤销。文件选择或授权可能需要真实用户操作，页面 API 不会伪造授权点击。跨插件 JSON 边界不能假设 Blob 会无损传递；客户端不能传真实字节时，可由用户在 WebCAD 页面选择文件。`files.capabilities()` 和文件工具卡提供实际输入与资源池限额。当前 STEP/STP/BREP/BRP/STL 各 256 MiB，`.mesh` 768 MiB，`.webcad` 1024 MiB。页面可保留 32 项资源，合计 1024 MiB，有效期 30 分钟。宿主普通图像/PDF/矢量附件20 MiB是独立限制，不得替代页面分类型容量。

运行工程最多 2000 个建模特征。v4 工程的 ZIP 容器最多 512 个条目，展开后最多 1024 MiB，JSON 元数据最多 20 MiB。目录、清单和字节限额由 `files.capabilities().projectContainerLimits` 回读。旧 JSON 与 v3 工程的文件限额为 20 MiB。默认保存最终精确BRep或完整网格及对象状态，不保存配方和撤销时间线；旧工程继续可读。会话撤销最多20次，时间线最多20状态/512 KiB。2000不是撤销步数。新增、预览、导入及批量操作计算前预检容量、提交前检查完整大小；超限返回 `SIZE_LIMIT` 并保留原工程、revision和撤销栈。具体按工具卡 `documentLimits` 与文件分类限额，不以原始导入文件大小代替最终容量。

静态版不含原有本机 IGES 转换器，也不含 DWG/DXF/矢量 PDF/AI 的服务端转换器。目录中相应卡片标为 `unavailable`，执行应返回 `CAPABILITY_UNAVAILABLE`。可先在现有 CAD 工具中离线转 STEP；这不算 WebCAD 的原生 IGES 支持。

## 运行与证据边界

应用不接收 `eval`、`new Function`、任意脚本源码、任意 URL 加载或任意文件系统路径。当前选择令牌只对其文档实例、revision 和 B-Rep 快照有效；旧令牌不得重定向到新拓扑。命令幂等回执只保证同一页面工程实例内的有限内存范围，重载后不保证。失败结果应区分未提交、已提交但显示或保存失败，以及无法确认的状态。

`src/page-api-docs.js` 从真实 `operation-registry.js` 生成操作目录。执行 `node scripts/generate-page-docs.mjs` 会更新 `public/automation/index.md` 和 `index.json`，构建时一并复制到静态包。模型可按版本和目录哈希缓存说明，不应把旧 session、revision、body ID 或拓扑编号当作永久事实。旧协议文档保留为开发历史，不用于正常页面调用。

静态包可部署在 HTTPS 或本机 localhost 的普通静态托管位置。打开页面后等待 `api.info().ready === true`，并核对 `info().page.url` 和 `getState().context` 指向目标标签页；然后调用白名单方法。静态索引位于部署目录的 `automation/index.md` 与 `automation/index.json`，可先阅读接口再操作模型。Node/Vite 是构建及测试工具，不是页面建模服务。代码示例仅展示调用方式，实际浏览器运行和 ChatGPT 侧边栏访问须分别验证。

## 就绪预览的批次控制

`api.run` 可在已有就绪预览时执行显式 `preview.update`、`preview.commit` 或 `preview.cancel`；预览身份与 generation 仍由命令服务校验。计算中和忙碌时不能确认，其他建模步骤仍被活动预览挡住。单步 `preview.start` 的批次可返回 `completed`，内部结果为 `previewing`，没有提交实体或增加模型 revision。
## 自动打磨与旧工程兼容

当前单一入口仍为 `rounding`，工具卡版本 `3.0.0`，UI 名称“自动打磨”。调用前通过 `connect({queries:['打磨','锐边']})` 与 `getTools({ids:['rounding','preview.start','preview.update','preview.commit','preview.cancel','feature.edit']})` 取得新鲜上下文和当前卡片；`opVersion` 与 `schemaHash` 必须来自当前卡片。输入为 `params:{specVersion:3,scope:{kind:'edges',edgeIds:[当前来源边号]}}`，`refs:[当前来源实体ID]`。`scope` 只接受当前来源实体的明确边号；不能使用 `allEdges`、当前 UI 隐式选择或加工后旧边号。

不要求 `sizeMm` 或固定 R。可选 `strength` 为无量纲比例，`0 < strength <= 1`，省略时为 `1`；它控制按来源几何确定的局部可行打磨效果比例，不是毫米长度或精确半径。可由多片相接弧面完成过渡，相关边与面允许在来源派生的局部范围内跟随。不得把原工程 v1/v2 的尺寸值转换成该比例。

先用 `preview.start`；参数变化后用 `preview.update`，核对同一预览回执中的 `roundingReport.region`：`sourceBodyId` 是当前上游来源实体，`requestedEdgeIds` 是本次原选边，`expandedEdgeIds` 是新增跟随边，`affectedFaceIds` 是实际影响的来源面。上述边与面号均属于同一上游实体；不能把结果体的拓扑号混入。原有 `requestedSelection`、`expandedSelection`、`processedEdgeIds` 保留，供现有预览高亮与范围读回使用。预览缺失完整范围或与锁定目标不一致时 UI 不允许确认。核对实际范围及新鲜预览身份后，`preview.commit` 提交同一份结果；`preview.cancel` 取消且不增加模型修订。

成功结果及 `getState().bodies[].roundingReport` 同样提供该 `region`、有效强度、实测局部尺寸与质量证据。接触缝、片间缝和所有端部边界仍须通过原有严格 G0/G1、材料变化与局部保留区检查；允许范围跟随不等于免检。`feature.edit` 对 v3 修改 `strength`，从保存的上游来源重新求解并重建后续历史。失败保持原工程；工具卡和参数文档不能证明任意曲边或原始 历史原始针尖案例 针尖已完成验收。

### 历史 specVersion:2：请求圆润大小

历史工具卡为 `rounding` 2.1.0，输入为 `params:{specVersion:2,sizeMm:0.5,scope:{kind:'edges',edgeIds:[当前边号]}}`。显式 v2 参数仍按原 schema 校验，旧历史继续执行原求解语义；调用 API 仍需使用当前工具卡的版本与哈希，不能复用旧卡缓存。旧步骤属性保留“圆润大小 · mm”，尺寸修改使用 `feature.edit` 的 `sizeMm`；旧 `fillet` 的明确 API 和历史继续按原契约执行。

正式调度先尝试精确恒 R 构造；失败后，只在实际支持的几何族上尝试真正的非恒 R 局部光顺构造。`sizeMm` 是保持不变的请求圆润尺度；恒 R 候选把它用作精确半径并做真实 BREP 圆截面量测，非恒 R 候选允许局部尺寸随几何变化，但必须量测并报告实际尺度范围，不能标成精确 R、默默缩小请求值或用近零效果替代。

`roundingReport` 区分实际构造类型、请求尺度、实测尺度范围及 `candidateAttempts`；同时提供全部接触缝、端部／片间缝、材料方向、局部影响区和保留区的检查证据。开口链也需要这些质量证据，不能因未自动扩边而免检；端点附近不能一概作为例外。凸圆润与凹圆润分别核对适用的减料／加料方向。仅有有效实体、内核完成或接触边中段采样不能替代完整结果验收；`not_yet_verified` 的接缝或端部不得视为通过。

未支持的边、支撑面或端部几何族，以及构造或质量门槛失败的结果会带尝试记录拒绝并保持来源与工程修订。版本 2.1.0 不承诺任意曲边和任意大小均可成功。旧局部裁剪／稀疏填面失败记录不构成通过证据；原始 历史原始针尖案例、独立案例和完整产品验收以本轮真实输入、输出、量测与截图报告为准，不能由工具卡版本或测试数量推断。

### 历史 specVersion:1：尺寸、模式与传播

以下为历史 `specVersion:1` 参数与已经验证的能力边界；显式 v1 参数和历史保留原语义，新入口使用上述 v3 自动打磨契约。

`rounding` 工具卡版本 1.2.0。当前 `mode:'variable'` 只开放一条两平面公共直边的 2–16 个有序线性站点：`scope:{kind:'edges',edgeIds:[当前边号]}`，`laws:[{chainId:'edge:<当前边号>',direction:'forward'|'reverse',interpolation:'linear',stations:[{s:0,radiusMm:起点R},...中间站点,{s:1,radiusMm:终点R}]}]`。`s` 是所选方向上的源边累计弧长比例；中间站点必须严格递增，`chainId` 和边号必须取自当前来源实体，不能复用加工后的拓扑编号。界面以每行 `s,R` 输入可选中间站点。此路线在原始输入上建立精确圆弧截面并构造逐段有界规则面，经真实 WASM 检查最终实体、各段内部截面半径、拟圆残差与两侧接缝切向。分段线性规律的斜率改变处可能存在站点分界线，报告为 C0 半径连续。`roundingReport.variable` 提供实际样本、最大误差、材料方向和构造版本；它没有调用原生自定义 law，原生 law 字段为 `null`。多段链、平滑插值和一般曲边变 R 仍待验收。

自动恒 R 候选各自通过有效实体与材料变化检查后才可返回；生成面的半径未测得时会拒绝该候选并尝试适用的备用构造。`roundingReport.candidateAttempts` 记录此前失败的策略和错误，全部失败时错误报告也包含该列表。体积回执使用 `BRepGProp.VolumePropertiesGK` 自适应积分。端部未完成独立检查时，`validation.endpoints` 为 `not_yet_verified`，不能据接触边 G1 或 `solid:'passed'` 推断端部合格。

预览计算中按 Esc 会中止该次 Worker 计算，从原工程重建内核；取消回执为 `no_change`、`validation.geometry:'cancelled'`。旧预览不能提交，重新预览应使用新鲜 context。180 秒真实超时后的恢复仍需专项验收。

## 轮廓、孔、拔模的新入口

新操作均走现有 `feature.add`、`preview.start`、`run` 与 Worker 队列，使用新鲜完整 context、幂等键及真实 `refs`；通过 `getTool({id})` 读取严格参数卡。`sketchProfile` 的线、圆和三点圆弧为解析几何；`profileOffset` 可以得到线框、面或等宽边框；`profileRepair` 从开放轮廓派生修复副本；`profileExtrude` 的 `refs[0]` 是已放置平面轮廓，非新建模式的 `refs[1]` 是明确的实体目标。`extent:'toPlane'` 还需 `planePoint:[x,y,z]`、`planeNormal:[nx,ny,nz]`、可选 `allowanceMm`，按固定世界无限平面求交。旧 `extent:'distance'`、`throughSelected` 语义不变。

参数基础轮廓在 `entities` 中可写 `{id,type:'rectangle'|'roundedRectangle'|'capsule',originMm:[x,y],widthMm,heightMm,cornerRadiusMm?}`，闭环引用这个稳定实体 ID。仅保存该参数定义，内核派生稳定线/弧，不额外保存一套可独立修改的边坐标。圆角矩形需 `0<R<短边/2`，长圆的 widthMm 为总长并须大于 heightMm 宽度；逐段编辑应显式展开为独立 line/arc3。解析展开后总实体上限仍为 500。`toPlane` 支持斜面。对于轮廓点 p、单位拉伸方向 d、目标平面点 q 和法向 n，行程为 n·(q−p)/(n·d)+allowanceMm。余量沿拉伸方向，绝对值不超过 10000 mm。外环、孔环和曲线内部极值处行程均须大于 0.0000001 mm 且不超过 1000000 mm。

`holeWizard` 的目标为 `refs:[bodyId]`。`params.kind` 为 `plain`、`counterbore` 或 `countersink`，小孔使用 `diameterMm`，入口点使用 `x/y/z`，轴与方向使用 `axis`、`direction`。盲孔用 `through:false,depthMm`，贯穿用 `through:true`；大孔使用 `recessDiameterMm`，圆柱沉孔另用 `recessDepthMm`，锥形沉头用 `includedAngleDeg`（锥体**包含角**）。入口必须在材料边界上，盲孔须停在沿中心线的首段材料内。一次操作返回一个新实体 ID；STEP 几何不含真实螺纹。

`draftFaces` 只支持六解析平面、十二直边的单一棱柱：`refs:[bodyId]`，`params:{faceIds:[四个当前侧面序号],neutralFaceId:固定底面序号,pullDirection:[0,0,1],angleDeg:2}`。侧面须与拉出方向平行，固定底面外法向须与其反向。该操作不会偷偷扩大面范围，不支持圆柱、曲面或圆角拓扑。先调用预览确认结果再提交；失败不改变来源实体。

只读 `inspectDraft({context,bodyId,pullDirection:[0,0,1],thresholdDeg:2})` 返回每个解析平面的 `signedAngleDeg`、`classification` 与来源 revision；非平面逐面标记 `unsupported`。这是法向倾角，不是倒扣或脱模可达性证明。`inspectFit`、`inspectThickness`、`measureRelation`、`inspectProfile`、`projectProfile` 的参数和返回范围见自动工具卡；所有检查结果在工程变更后过期。`projectProfile` 把精确线/圆/圆弧边投到给定任务平面并冻结来源快照，不自动修改文档。

新增只读检查也可经 `invoke`、`run` 和页面 `submit/getJob` 调用；这些入口返回原检查事实与 revision。`getState().bodies[].repairReport` 包含修复源 ID、指定端点、允许位移和实际位移。`setView({context,temporaryDisplay:'selectedOnly'|'transparentOthers'|'normal'})` 控制临时隔离/透明，持久隐藏列表不变。

## 统一圆润 round

`connect({toolIds:['round','preview.start','preview.update','preview.commit'],includeContracts:true})` 后，以当前 body ID 和真实 edge IDs 执行 `op:'round',refs:[bodyId],params:{edgeIds:[...]}`。默认 `mode:'auto',strength:0.5`。几何分析选择一次端头重建或普通边圆角，不做失败后兜底或半径扫描。端头分析仅量测一次实际截面，默认深度向上取到 0.01 mm；显式 depthMm/radiusMm 保留原数值。

文字、标志的平顶可用 `params:{faceIds:[当前顶面ID],radiusMm:0.2}` 一次圆润完整外边及孔边。`edgeIds` 与 `faceIds` 二选一；面最多16个，解析后的边最多1000条，只支持真实平面和边缘模式。自动大小由实测侧壁深度与实体尺寸推荐，不再受最短轮廓碎边压到近零；显式半径仍保留原值。`roundReport.scope` 返回来源 `faceIds/edgeIds`。界面“选取范围”可切换选边或选平面完整边界。工具不自动填孔、删轮廓点或扩大几何公差；来源折返或微孔应明确修正上游，失败保留原件。

覆盖参数：`mode:'edge'|'end'`，边缘 `strength:0.1..1` 或精确 `radiusMm`，端头 `depthMm`、`axis`、`direction`、`profileAxis`，以及同一来源轴向直边 `directionEdgeId`。世界主轴以外方向、复杂截面仍明确拒绝。预览回执 `preview.scope`、`getState().previewScope` 和提交后的 `bodies[].roundReport` 返回 `mode/resolved/control/scope/attemptCount/endRoundingReport/blendReport`。scope 给出世界轴、方向、端部坐标、截面中心和尺寸；control 的范围是操作建议，不保证区间内每个值均可构造。

UI 拖动范围手柄等价于 `preview.update` 修改 `params.depthMm`；必须使用当前预览身份和 generation。拖动中只更新草稿，松手后计算一次，最新预览成功才可提交。查看原形等价 `preview.cancel`，返回预览是新的 `preview.start`；所有操作维持同一来源 body/edge 引用。ROUND_SELECTION_AMBIGUOUS 表示需指定方式或方向；END_ROUNDING_UNSUPPORTED 表示截面/范围不适用；失败不提交。原 fillet/roundEnd/rounding API 与历史仍然可用。

## 端头圆润 roundEnd

先 `connect({toolIds:['roundEnd','preview.start','preview.commit','queryGeometry'],includeContracts:true})` 读取当前工具卡和执行条件。用当前拓扑查询所得边号执行 `op:'roundEnd',refs:[bodyId],params:{edgeIds:[当前端部边号],axis:'Y',direction:1,profileAxis:'Z',depthMm:1.5}`；轴、方向和深度均由来源几何决定，示例不是针扣专用参数。预览后核对整个端头再提交。

该工具旋转实际半截面 180° 并替换指定深度内的端头，支持沿世界主轴、对称且稳定的直线/圆弧截面。椭圆、样条、锥度、尖角、非对称、深度不足或目标未改变会失败，来源不变。`getState().bodies[].endRoundingReport` 和预览回执包含截面稳定性、源截面折痕、新接缝角度及间隙、选边位移、长度变化和分开的增料/减料体积。`rounded-with-inherited-creases` 表示保留了不超过 1° 的原截面微小折痕，不等于全局 G1/G2；新旧连接按 0.1° 抽样门槛验收。支持 `feature.edit`、撤销及重做，与 UI 共用内核。

直接 `execute` 调用 `preview.start` 时，args 还须带当前工具卡的 `opVersion:card.version,schemaHash:card.schemaHash`。回执的 `preview.previewId/generation` 或随后 `getState().previewInfo` 是提交身份；`getState().preview` 只表示 active/computing。不支持截面报 `END_ROUNDING_UNSUPPORTED`，内核组装失败报 `KERNEL_BUILD_FAILED`，目标没有实际变化报 `NO_CHANGE`。

## 快捷五金模型与面加工（页面 API 1.13.0）

快捷模型新增弹簧 `spring`、螺丝 `screw`、丝筒 `threadedSleeve`、半圆钉 `domedPin`。模型菜单显示本浏览器累计成功创建次数最多的 5 个，剩余模型用“快捷模型”打开；同次数按简单模型优先的目录顺序。面板列表固定最小 240px，窗口高度不足时下方内容纵向滚动。历史工程的原 kind 均保持可用。

螺丝四个几何参数为头宽、头厚、M 规格、牙长，另选平头/沉头、十字/一字/梅花/内六角。默认十字；沉头固定 0.20 mm 外缘直升位加圆锥过渡，头厚包含直升位。头的下端在参考位置，牙杆朝本地 +Z。丝筒底在上、面在下，从参考位置向本地 -Z 延伸、从下方面端向 +Z 攻牙；参数为底直径、面直径、名义牙径、总高、牙深。名义牙径须匹配支持的 M 粗牙直径。半圆钉用直径和高度控制光滑凸面，不限于球面。弹簧使用中心线半径、线径、螺距、圈数和左旋，螺距须大于线径。螺纹是实际 V 型切削几何，不声称标准公差等级。粗牙螺距参考 [ADS 制造商表](https://www.advancedynamicsolution.com/resources/metric-thread-data.html) 和 [Carmex 小规格刀具目录](https://carmexusa.com/contentonly.aspx?file=pdf/2019_Inch/261-276_mini_mill_thread.pdf)。

先 `api.connect({toolIds:['template.screw','faceGroove','innerTurn','outerTurn','getQuickModelUsage'],includeContracts:true})`，按需 `api.readDocs({docId:'api.quick-hardware'})`；template 卡用于发现，执行仍是 `op:'quickModel',params:{kind:'screw',...}`。使用当前 context 和唯一幂等键通过 `api.run` 提交，显式 placement 可指定冻结参考位置；修改历史参数用 feature.edit。只读 `api.getQuickModelUsage()` 返回 counts、topKinds、maxVisible 和 storage，可经 invoke/run 调用，预览期间也能读。成功提交新快捷模型才计数；预览、失败、取消、修改、撤销重做、打开工程均不增加。默认 localStorage 持久化；受限时回退当前页内存。

锣槽直接显示在“加工 → 槽与凸台”，内车/外车直接显示在“加工 → 车削”，不折叠进“更多”，也不进入快捷模型列表。锣槽 `faceGroove`：refs=[当前单实体]，params={faceId,lengthMm,widthMm,depthMm}。内车 `innerTurn` / 外车 `outerTurn`：params={faceId,diameterMm,depthMm}。先 queryGeometry 查询真实平面 faceId，三个工具均以面面积中心为轴心、沿反向外法线进入材料，不再次应用当前参考锚点。锣槽长边沿面内 X，取世界 X 在面上的归一化投影。当法向 X 分量的绝对值 ≥ 0.9 时改用世界 Y。短边沿面内 Y，由向内法线 × 面内 X 得到。`offsetXMm` 和 `offsetYMm` 从面面积中心沿这两个方向带符号偏移。外法线为 +Z 的顶面上，正 `offsetYMm` 朝世界 −Y。内车沿所选面向内切出指定直径和深度的圆柱。更细、更深的刀具可在现有盲孔底部继续去料，保留较大的孔口并形成台阶孔。若刀具全程位于已有空腔内，回执为 `NO_MATERIAL_REMOVED`。外车在指定深度内去除目标直径之外的材料，下方保持。非平面、未切到材料、空结果、剩余多实体会失败，原模型保留。参数严格校验，失败回执可见 NO_MATERIAL_REMOVED/GEOMETRY_INVALID；它们没有机床刀路或进给设置。检查回执、精确测量和 rendered revision 后再确认完成。


新建工程默认命名为 `新建工程YYYYMMDD-001`，使用本机日期与当天递增序号（至少三位）。UI 新建与 `files.new` 使用同一规则；序号保存在本浏览器的 localStorage，存储不可用时退回当前页面内计数。初始化只分配一次序号；打开已有工程与保存不重新命名，用户手动命名保留。

## AI 速读与实体整理（页面 API 1.15.0）

页面工具卡的 v2Executable 表示当前浏览器可执行；strictContract/validationMode 区分严格归一化与参数 schema 校验。不要把旧服务注册表的 strict-only 门槛解释成圆柱、布尔、阵列等页面工具不可用。几何前提仍需实际验收。编辑菜单提供直线阵列、环形阵列和路径阵列。


`connect` 按搜索结果自动附带的完整契约最多 64,000 字符、20 项；未附带项明确列在 `contractIdsOmitted` 和 `contractReadPolicy.omissions`，原因是 `CHAR_BUDGET` 或 `ITEM_LIMIT`。只对计划真正需要的项继续 `getTools({ids})`。显式 `toolIds` 保留完整契约，不受自动字符预算影响；缓存命中的卡仍返回 `not_modified`。快捷模型优先读取 `template.kind`，例如 `template.screw`，执行仍用 `op:'quickModel'`；不要为了一个螺丝读取全部模型总卡。

`refineShape` 清理同一平面或曲面的多余分割线：`run` 的 `add` 步骤传 `args:{op:'refineShape',refs:[当前实体ID],params:{}}`。仅一个封闭实体，最多 400 面/2000 边，无数值参数。可走 `preview.start → preview.commit`，错误 `NO_CHANGE` 表示无可清理内容且不提交。读取 `getState().bodies[].refineReport` 的面边数、体积、外廓及双向材料差；完成后重新查询拓扑编号。算法、固定公差与支持边界见 `readDocs({docId:'api.refine'})`。这不是去特征、删孔或圆角。

## 快速工作台（页面 API 1.14.0）

先 connect({queries:['三视图','对齐','历史','框选']})，再 getTools({ids:[...]}) 读取当前卡。新增方法为 selectRectangle、planAlignment、createDrawing、exportDrawing、getHistory；事务动作 body.align 和 history.restore 通过 execute 执行。全部使用当前 context，事务动作还需 idempotencyKey。

selectRectangle 使用视口归一化 [左,上,右,下]，mode 为 window/crossing，additive 明确追加语义；返回 selectedIds。按当前相机的对象投影包围框判断：window 要求完整包围且整个对象在近远深度范围内；crossing 将包围盒边裁到相机近远平面后投影，避免放大到近处时漏选可见部分。隐藏件不参与，孔洞/真实轮廓与对象间遮挡不在此筛选范围。鼠标 Escape 或丢失指针捕获取消拖框，恢复拖框前视角控制，不提交选中操作。planAlignment 按需读取所选移动件与基准件定位后的世界坐标范围，返回 boundsSource 和每个移动件的 delta。BRep 从精确几何取极值，网格使用完整顶点。body.align 按同一规则及参数计算位移，基准件保持固定。target.kind 为 body/origin/anchor/point，point 明确三维毫米坐标。

createDrawing 返回 drawingId、views、dimensions、limitations 及 SVG 预览。最多 40 个当前对象、1500 面、三个截面；仅缓存四份图纸，模型修订变化后不能导出过期图纸。exportDrawing 支持 pdf/jpg/dxf/svg，disabledDimensions 明确排除的尺寸 ID；返回标准生成文件资源，可 files.read/download/write。PDF 为矢量、JPG 为 300 DPI、DXF 为真实毫米 1:1。生成、发起下载、实际写盘分别核验。DWG 不支持。

getHistory 返回状态 ID、名称、时间、数量、字节数、合并数量和保留上限。history.restore 的 args 为 {stateId}，恢复全部工程数据并产生新的可撤销状态。旧工程磁盘timeline兼容基线/前向差量；新保存只含最终形态。当前会话会话默认 20 个状态/512 KiB，撤销最多 20 次；新保存文件不包含该时间线，超限把最早变更合入基线。bytes/maxBytes 只统计历史基线和差量，不包括共享导入源。只有当前工程和所有保留状态都不再引用某个导入源时，才从后续保存的资源池移除；不会改写已有内存撤销/重做快照。载入时发现任一保留状态缺少导入源，返回 HISTORY_INVALID，避免保留无法重建的回退入口。历史是原生工程的 timeline 扩展，兼容旧工程无 timeline 的打开方式；旧版本应用不保证保留新历史扩展。

`body.align`、`body.explode`、`history.restore` 经 Worker 重建后成功提交，回执为 `validation.geometry:'passed'`；没有提交的 `no_change` 则为 `unchanged`。外观、显隐、改名保持几何 `unchanged`。该字段不代替渲染修订或文件写入确认。

## 轮廓浮雕 relief（2026-10-08）

### 通用浮雕精修（2026-10-09）

人工入口为 **面加工 → 浮雕精修**，或历史浮雕步骤属性中的 **浮雕精修…**。先选图层，用展开画布涂刷，右侧显示高度草稿；笔画可撤销/重做、对照原形，点击应用才重建并提交一次历史事务。关闭不改变工程；未应用草稿按图层暂存在当前标签页，切层、关闭面板后可继续。应用当前图层后面板保持打开，其他图层草稿保留；重新打开来源已改变的图层时丢弃过期草稿。正式保存仍需先应用再保存工程。`.webcad` 保留原始 `values/depthMm/regions` 与独立 `sculpt:{deltaMm,mask}`，重开仍能继续修改或局部恢复来源。

AI 调用 `prepareReliefSculpt({context,featureId,strokes,draft?})`，每笔为 `{mode,radiusMm,strength:0.5,amountMm:0.15,targetMm:1,hardness:0,symmetry:"none",points:[[0,0],[0.1,0.1]]}`。`mode` 为 `raise/lower/smooth/flatten/fill/scrape/sharpen/restore/mask/unmask`；点坐标是图案局部归一化 `[-0.5,0.5]`、Y向上。每笔沿整条折线一次生效，不因鼠标采样密度累积。每次≤128笔/4096点，强度0–1，半径至少一个网格间距，最终控制高度/深度0–20mm。凸雕抬高增加高度；凹雕抬高变浅、压低加深，`targetMm` 表示深度。

填洼 `fill` 只向邻域均值抬高低处，削峰 `scrape` 只压低高处，凹雕中同样遵循物理表面方向；锐化 `sharpen` 增强局部高度对比，三者都保留保护区与轮廓。`hardness` 为0–1，控制软边到硬边；`symmetry` 为 `none/x/y/xy`，分别关闭、左右、上下、双向对称。可选 `draft:{deltaMm,mask}` 接续上一次只读准备结果；不传则从当前工程开始。

界面支持 Shift 临时平滑、Ctrl 临时反向抬高/压低或涂/擦保护区、Alt 点击吸取控制高度（凹雕为深度）并切换定高、`[ ]` 调半径、Ctrl+Z/Y 撤销重做。高度吸取使用独立接口 `sampleReliefHeight({context,featureId,point:[x,y],draft?})`，与 UI Alt 吸管共用函数。返回 `{status:"read",featureId,point,targetMm,quantity:"height"|"depth",units:"mm",source:"bilinear-height-controls",context}`，把 `targetMm` 直接传给 `flatten` 即可。坐标为图案局部归一化[-0.5,0.5]，Y向上；省略draft读取工程高度，传入 `{deltaMm,mask}` 则采样草稿。轮廓外/孔内返回 `RELIEF_SAMPLE_OUTSIDE`，越界/非有限坐标返回 `PARAM_RANGE_INVALID`。这是控制高度的双线性采样，非精确BRep测量；接口不修改工程或当前笔刷。支持直接调用、invoke及run步骤。拖笔增量处理新增线段，每帧最多更新一次；右侧三维草稿可旋转、缩放和归位。

返回 `status:'prepared'`、`params:{sculpt}`、`report`、`canCommit`、`blockers`。该方法只生成草稿；读取当前 relief 工具卡后，通过 `feature.edit` 提交返回的参数。存在下游面/边索引依赖时，先解决对应步骤，禁止忽略 blockers。UI 与 AI 使用同一笔刷算法、历史提交及几何内核。修改轮廓/孔边形状仍通过 `regions`，不会被平滑笔刷重新描边。

适用于所有现有 relief 模式：平面/外凸圆柱面、平顶/起伏、凸雕/凹雕、旧矩形高度场。不是任意 STEP 面的直接雕刻；无浮雕来源的导入件会明确提示。现有4–65控制网格限定最小笔刷，遮罩保护控制点而非曲面上的绝对硬边，B样条过渡影响邻域。高度草稿不代表完整主体曲率及精确 BRep。

新浮雕把轮廓与表面分开。轮廓外及内部孔洞保留原主体，结果必须融合为一个有效实体。`surfaceMode:'flat'` 产生解析平顶面，`smooth` 保留轮廓内的平滑三次 B 样条起伏。高度图不是照片真实深度。

1. `files.register` 登记图像，`readRelief({context,resourceId,name,style:'flat',samples:33,threshold:0.5})` 返回 `values/regions/surfaceMode/source/aspectRatio`。`flat` 适合文字标志，`rounded` 按到背景距离鼓起，`grayscale` 映射亮度。flat/rounded阈值须在0和1之间；grayscale轮廓阈值1/255。
2. `run` add 使用 `op:'relief', refs:[bodyId], params:{faceId,point:[x,y,z],widthMm:20,heightMm:20/aspectRatio,depthMm:1,mode:'emboss',values,regions,surfaceMode,source}`。平面可省point。必须把regions一起传入，避免恢复旧矩形模式。
3. `regions:[{outer:[[x,y],...],holes:[...]}]` 使用图像中心归一化坐标[-0.5,0.5]，Y朝上，按宽高缩放。最多1024区、每环2000点、合计64000点，拒绝自交、相触。图像轮廓独立按257采样，约0.2像素简化；精度仍受原图限制。准确CAD轮廓可直接提供。
4. 平面中心为面质心加偏移，X为世界X投影（近共线改Y），Y=外法向叉X，支持angleDeg。柱面须point，X为圆周弧长、Y沿轴，轮廓沿放置法向投影，angleDeg=0；仅外凸柱面，半径1–10000mm、角宽≤90°、总高度≤半径20%。提供regions时只有实际雕刻区域必须落在有限面内，背景和轮廓孔可跨主体孔洞；无regions旧模式仍检查完整矩形。球面及其他曲面不支持。
5. 平顶depthMm从放置中心的切平面计算，生成真正的平面；柱面平顶凹雕深度须超过图案范围弓高。smooth的values是4–65行列、0–1的控制网格，从下到上、左到右；平滑近似不保证穿过样点。新柱面轮廓模式内侧肩部默认0.005mm，外部背景不加工。旧工程无regions时保留原矩形高度场与显式baseMm=0.005–1mm，保证旧历史重建语义。
6. `preview.start/commit/cancel`、`feature.edit`、`history.undo` 与UI同路。工程保存轮廓、高度网格、来源哈希，不依赖原图。`reliefReport`返回surfaceMode、background、regionCount、smoothing、实际材料变化及限制。失败保留原件，不退回多实体贴层。连续雕刻目标可至20000面；等高或未精修平顶网格使用4×4内核控制点，原始控制数据保留，report.kernelGrid回读实际内核网格，rows/columns仍代表来源。

图片最多8MiB/1600万像素，长宽比≤64:1；SVG支持基本形状、路径与渐变，文字需转路径，拒绝外部资源。凹雕可能穿透，须核对预览。错误为RELIEF_IMAGE_INVALID、RELIEF_LIMIT、RELIEF_UNSUPPORTED、RELIEF_OUTSIDE_FACE、RELIEF_NO_CHANGE、RELIEF_INVALID；公开文档`api.relief`。

## 保留内腔的轮廓扫掠

`profileSweep` 接受单一平面 Face 的已定义内孔，或仅包含该 Face 的 Compound。`sketchProfile` 以 `regions.holeLoopIds` 声明孔；纯边或 Wire 中的多个独立环不自动推断内外。参数和引用顺序不变：`refs:[截面,路径]`，加工时最后再附目标，`params:{operation:'newBody',transitionMode:'transformed',frenet:false}`。

外环与各内孔沿相同精确路径、相同标架和拐角设置扫掠，再完整扣除内腔。开放路径端面保留通孔，闭环保留内部管腔。截面仍须位于路径起点平面且垂直起点切线。内腔越界、孔道交叠、无效或分裂实体以 `PROFILE_SWEEP_INVALID` 失败且不提交；不自动缩小孔径、改路径或放宽源端点公差。`newBody/join/cut/intersect` 继续保留截面与路径，仅加工模式替换明确目标。

读取当前工具卡与 `api.mechanical`，从 `measure` 检查尺寸、实体数和体积，必要时用 `inspectDesign` 检查孔道空点与管壁材料点。界面入口仍为创建→扫掠→保存来源模式；内孔随截面一起保留，无需新增开关。此能力不代表变截面放样、一般圆角或全部空心产品已通过。

## 一次提交多个特征（页面 API 1.21）

读取工具卡 feature.addMany 与 api.feature-plan。run 的 addMany 步骤接受1–64个有序特征，每项 key/op/params/refs；当前工具卡自动补版本与 schemaHash。前序特征用 {feature:"key"} 引用，当前实体用真实bodyId。主体、刀具、定位、布尔可一次重建，保留每个参数特征、一个revision与一个撤销步骤。单个计划失败全部不提交，run整体仍按步骤提交。

仅支持卡中列出的整实体操作；fillet/chamfer仅allEdges:true。中间面/边编号、Logo、导入和测量需要另一步。定位冻结到事务开始的参考锚点，独立创建建议显式world placement。完成后从回执featurePlan.featureIds取实际ID，检查尺寸、材料与显示修订。每步结果新增elapsedMs，标明该步骤页面内部耗时，不包含Agent读图/推理或宿主通信。

inspectDesign对同实体的材料点合并一次精确common，边界距离仍逐点核对；近邻不同点保留独立判定，假设与边界仍不能放行。检查前后来源BREP保持不变。

### 分层矢量浮雕与开放刻线

分层矢量：layers最多32层，明确name、heightMm、mode及regions或strokes，各层以原始选面为共同基准，整个操作一次预览、提交和撤销。凸层按实体并集合成（重叠处取更高层）；凹层从原主体面向内刻。浅层肌理用完整低凸层加带细节孔的高凸层，不能把肌理内线全部当穿到底的孔。每层可选values，否则为等高4×4网格。strokes包含points（归一化局部坐标，至少2点）与widthMm，形成圆端开放刻线，方向与深度由mode/heightMm决定。curveToleranceMm为显式曲线拟合公差0–0.05mm，0保留折线，推荐0.005mm；不推断CAD内线用途。UI和readRelief均可读取version:1、widthMm、heightMm、layers的.relief.json文件，UI逐层编辑高度和方向；AI也可直接传layers，getState及reliefReport.layers回读。分层工程通过feature.edit修改各层，不套用单层灰度笔刷。

文件示例：
```json
{
  "version": 1,
  "widthMm": 20,
  "heightMm": 10,
  "curveToleranceMm": 0.005,
  "layers": [
    {
      "name": "轮廓凸起",
      "heightMm": 0.6,
      "regions": [
        {
          "outer": [
            [
              -0.4,
              -0.4
            ],
            [
              0.4,
              -0.4
            ],
            [
              0.4,
              0.4
            ],
            [
              -0.4,
              0.4
            ]
          ]
        }
      ]
    },
    {
      "name": "独立细刻线",
      "heightMm": 0.2,
      "mode": "engrave",
      "strokes": [
        {
          "points": [
            [
              -0.3,
              0
            ],
            [
              0.3,
              0
            ]
          ],
          "widthMm": 0.2
        }
      ]
    }
  ]
}
```


### 动态包围盒落地（UP-30）

读取当前 `transform` 完整卡后，用 `feature.add` 的 `op:"transform", refs:[当前实体ID], params:{align:{axis:"z",to:"min",valueMm:0}}` 落地。省略 `placement`、`mode`、`positionMode` 及平移字段；它使用世界轴，与明确源轴/目标轴的 `mode:"align"` 是不同参数。也可指定 x/y 轴或 max/center。每次重建按上游当前精确 BRep 的包围盒计算平移，不保存上次测出的固定 dz。读取 `getState().bodies[].alignmentReport` 的 `beforeMm`、`deltaMm` 和 `valueMm` 核对；检查点保留报告。UI「落地」记录相同配方，已位于零面的实体也保存对齐约束，便于后续尺寸修改。无效参数返回 `PARAM_SCHEMA_INVALID`，混用 placement 返回 `COORDINATE_MODE_CONFLICT`，失败不提交。


### 2026-10-22 材料与截图

材料配置及 getMaterials/measureMass/document.materials 见 [材料密度与重量](MATERIALS.zh-CN.md)。原生视口 capture、PNG/WebP、P编号与Agent图片链见 [视口截图](VIEWPORT-CAPTURE.zh-CN.md)。位置点只在视口和输入框上方显示P编号，草稿只插入【位置P1】，发送时展开临时引用，过期修订拒绝。


## 重建阶段、精确副本与恢复（1.71.0）

重建与保存性能
getState().kernelProgress 返回 requestId/operationId、revision、documentInstanceId、phaseId、completed、total、reused、elapsedMs、lastAdvanceAt。计算分母仅含待处理项；缓存不冒充进度。同步内核调用无可测子进度时显示阶段和已用时间，不估算百分比。geometry commit、snapshot-ready 与当前 revision 的 rendered 首帧分别确认。
getState().kernelPerformance 含 workerTiming、phaseTimings、snapshotStats、requestTiming、history 与 perFeatureMs。阶段计时按互斥区间统计；snapshotMs是子项，不能与其父阶段重复相加。mainTimings 按准备、Worker往返（内含执行/排队/消息传输）与提交收尾分段；往返与子项不可重复相加。主线程历史差量、校验、自动保存捕获/写入另列；未分类余量明确保留。
相同资产只注册一次，保存源按 SHA-256 引用和增量传输，实例/修订与请求绑定。自适应显示将未细化曲面及相同样式边线合批；只替换已细化面的显示三角形，不改变源几何、显示公差、选面/选边编号或保存数据。静止视图复用面片可见性，计算期间不派发显示细化；display.detail.surfaceBatchedBodies 可核对合批状态。隐藏只影响显示，不删除来源。精确刚体复制保留 BRep。使用 copy 和 mode:"align" 加显式 placement 时，复制件依照声明的坐标架定位，继承分色并具有独立实体 ID。布尔、圆角等修改操作仍使用各自的隔离几何。均匀缩放和非均匀变换使用各自的完整几何校验。最终状态工程以 brep-instance 类型保存共用精确 BRep 资产与每个 import 的有限正交 location 矩阵；旧读取器因未知资产类型明确拒绝，不能忽略位置后误装。文件不包含参数配方或会话时间线，既有工程仍可读。
装配定位使用 measure 的精确 BRep bounds，不能使用保守/变换后的显示 bounds；boundsSource 标明来源。工具不推断支撑或自动移动悬浮零件。
长作业用 submit 短调用后 getJob/awaitJob 查同一 jobId。宿主超时不表示回滚，不换 key 重算。getBatchReceipt 缺少 documentInstanceId 返回 PARAM_SCHEMA_INVALID；传入旧实例才返回 INSTANCE_MISMATCH。执行预算从 Worker started 开始，排队有独立有限期限；心跳不延长硬期限。普通默认硬期限仍为180秒。失败先回执 not_committed，恢复独立记录在 getState().recovery，最多120秒，不循环重放候选。恢复进度保留独立 operationId、原因、失败阶段和保留修订，界面阶段持续注明“恢复已提交工程”，详情可读同一恢复记录。recoverKernel({context,stopRunning:true})立即停止 Worker并返回 stopped/recovery；recovered:false 表示恢复尚未完成，继续读取 recovery 和 kernelReady。失败时已提交快照仍可 files.save。
# 工程打开、显示与装配定位（1.72）

`files.open` 的 `opened` 包含工程名、来源文件 SHA-256、对象数、延后显示对象数、缓存命中类型、解包和重建耗时。首帧以对应工程实例和修订的 `display.rendered` 为准。未被后续特征引用的隐藏精确件可延后生成网格，首次重新显示时补齐，精确模型仍可保存。内核失败后恢复已提交工程一次。可读取 `kernelProgress.opening`、`recovery` 和 `kernelPerformance` 核对阶段。

精确件显示补采样仅用于缺少三角形的面，见 `displayReport.recoveredFaceIds`。相机裁剪面随可见范围变化，可读 `display.camera.near/far`。组合保留各子实体的设计原色，`surface[bodyId].solidColors` 按当前复合体实体顺序记录，拆分和最终形态工程保留这组颜色。旧单色工程继续使用整件颜色。

平面贴图可设置 `texture.side` 为 `positive`、`negative` 或 `both`，分别按 XY / XZ / YZ 平面的法向轴 Z / Y / X 判断朝向。贴花只在指定图幅内着色，`rotationDeg` 与 `backRotationDeg` 分别指定正侧和负侧方向。普通透明用 `opacity<1, transmission:0`，折射用 `transmission>0`。可先读全景光照并核对应用后的 `display.refractionBodies`、`display.submittedTriangles`，后者是最后实际绘制帧的提交量。

`inspectFit` 返回两个实体的身份、最短距离、公共体积与 `locationMm`。有正体积时返回相交区域的 `overlapBoundsMm`，并区分是否超过调用方体积阈值。无重叠时提供最近点对。使用 `setView` 将镜头目标移至 `locationMm`。复合件先提取明确的单一实体，对称件由调用方指定配对。

## 插入模型或原生工程

文件菜单「插入到当前设计…」和 `files.import` 追加模型，目标工程保持原实例和已有编辑。先用 `files.register` 登记原件。STL 接受完整的 ASCII 或二进制来源，明确填写 `units:'mm'|'cm'|'m'|'in'`。typed mesh 使用毫米。

原生 `.webcad` 可以用 `files.inspectInsert` 读取来源范围和对象数。插入时 `projectMode:'assembly'` 生成一个可选、移动、旋转和复制的装配对象，`projectMode:'parts'` 保留各零件的独立可选性。省略 `placement` 时原生工程保留源坐标，`scale` 为统一比例且默认 1。使用显式快照坐标架可指定姿态。装配按子件保存精确几何、网格、显隐和外观，逐件面边查询使用分件模式。

插入只提交一次。原生、网格和显式定位请求须携带同一实例的 `context` 和唯一 `idempotencyKey`。在 `inserted` 读取来源 SHA-256、对象数、资产增量字节及各对象范围。几何提交以 `status:'committed'` 为准，匹配帧从 `display.rendered` 核对。工作台可把已授权对话文件交给同一插入命令，返回原命令回执和渲染核对结果。


## 脚本工作台（AI 主入口）

页面入口：`window.webcad.api.connect()` → `searchTools({query:'workbench'})` / `getTools({ids:['workbench.putScript', ...]})` 读取完整卡片（含参数 schema、可执行状态、阻塞原因）。卡片由 `src/workbench/contracts.js` 单一注册源生成，与 `attachWorkbenchAPI` 实表用 `assertWorkbenchMethodsRegistered` 对齐。

同一工作台仅修改末尾摆放或孔规时，可在预览 `outputs[].modelReport.reusedSteps` 读取本次建模执行复用的前序步数。来源、步骤或参数变化即重新计算。仅保留一份内存快照，Worker 终止时释放。孔规检查和末尾摆放仍按当前输入执行。历史输出中的报告记录的是生成该结果时的执行情况。

从「创建 → 脚本工作台」选择内置示例，点「从示例新建」。系统创建独立实例并预览，点击应用后才写入几何。双瓣接谷可以分别调 A、B 的卷边并选择 G1 或 G2。修改源码时展开「编辑源码」。已有实例保留自己的源码和字段。

页面 API 用 `workbench.listDefinitions({context,library:"builtin",query:"双瓣"})`，取返回的 definitionId、version，调用 `workbench.readDefinition({context,library:"builtin",definitionId,version})`。将 pack 交给 `workbench.importDefinition({context,pack,idempotencyKey})`。省略 library 只查当前工程。读回实例的 definitionId、definitionVersion、definitionSourceHash 可核对版本。编号或版本不存在时返回 WORKBENCH_DEFINITION_NOT_FOUND。未写入的源码需先写入，避免创建示例时丢失编辑。

- `cad.model("matchPeriodicBoundary",{expectedEdges:1,halfWidthU:0.5,maxShiftMm:0.000008},[cad.input(stock)])` 仅修正单实体上严格检查失败、沿固定 U 的全周 V 周期样条边。expectedEdges 指 1–8 个失败面，每面恰有一条同域超差边。仅支持无定位变换的非有理样条，U 至少五次，V 至少三次。halfWidthU 是支撑面 U 参数半宽。maxShiftMm 是控制点最大位移，正数且不超过 0.00001 mm。固定空间边和原边公差，在副本内移动局部支撑面，预览读取 repairs 的 faceId、edgeId、uRange、beforeGapMm、afterGapMm、edgeToleranceMm 和 maxPoleShiftMm。仅当本步整件严格检查通过才返回候选。失败码 WORKBENCH_PCURVE_REPAIR_FAILED，后续加工仍需重新严格检查。

- `cad.model("repairTrimParameters",{maxEdgeShiftMm:0},[cad.input(stock)])` 在单实体副本中修正二维裁线与空间边的同参误差。默认 0 锁定空间边。显式允许微调时上限不超过 0.00001 mm，且每边控制点位移还受原边公差限制。保留原支撑面。多段拟合会考虑二维和三维结点，候选须通过整件严格边面检查。读回 strictFailuresBefore、correctedFaceUses（含重复修正）、adjustedEdgeCount、maxPoleShiftMm、maxEdgeMovementMm（采样）、strictValid。失败码 WORKBENCH_PCURVE_REPAIR_FAILED。严格通过不代表没有局部折返。

选择「自由五瓣花」可依次查看五瓣分开、原位干拼、三瓣试接、五瓣合面、花心与八蕊和整花。版本 2 将花心相对高度、八蕊基准高度设为独立参数。分件模式包含检查底座。整花直接缝合浮面边缘，仅保留一张平背。A 至 E 按俯视从上方逆时针排列，修改卷边保持各瓣起始点同高。跨度是平面轮廓上两点的最大距离，示例默认 30 mm，底面为 −0.18 mm。周向闭合使用 `capCenter:[x,y,z]`，末片与首片之间也需要一项 joins。每圈去重后 8–160 点，共 4–48 列。每圈同向绕中心一周，第一列和中心同高。中心平台和背面分别封成一张平面。可用 `capReliefs:[{center,rings}]` 在平台内布置至多 16 个互不相交的浮面。每处的控制圈同 makeRadialSolid，最外两圈与平台等高以保持相切。所有点阵和控制圈合计不超过 10000 点。内缘高度不齐、方向反转和遗漏接界都会拒绝执行。

工作台的 `cad.makeBridgedSolid({grids, joins, baseZ})` 支持逐缝选择接续方式。每道缝的 `{before:0.04, after:0.04, tension:0.72, continuity:"G2"}` 会在两片主面各自的 U 参数域内退让 4%，构造五次过渡面，匹配边界位置、切平面和曲率。两侧使用同向同列的 V 采样。G2 在各端使用两倍退让比例乘 tension 的参数速度。省略 continuity 或选 G1 沿用三次相切接续。两种方法均保留退让带外的原面。检查谷深、反光和局部截面后再应用。非法接续方式返回 PARAM_SCHEMA_INVALID 和对应 joins 下标。

1. `workbench.putScript({context, source, expectedSourceHash, idempotencyKey, title?})`
2. `workbench.setParameters({context, workbenchId, parameters|patch, idempotencyKey})`
3. `workbench.preview({context, workbenchId, idempotencyKey})`
4. `workbench.apply({context, workbenchId, runId, expectedSourceHash, expectedParameterHash, idempotencyKey})`

`workbench.status({context,workbenchId?})` 可在预览中查询最近的 `run.runId`、开始时间 `run.started`（毫秒时间戳）、运行状态和 `active`。还没有运行时为 `run:null`。按指定 `runId` 最多回查本页面最近 32 次，跨工程实例或过期编号会拒绝。仅 `active:true` 且 `run.status:"succeeded"` 可应用。取消中为 `cancelling`，已取消为 `cancelled`，已被替换为 `superseded`。对已提交或无活动候选的取消返回 `no_change`，不会撤销已提交几何。错误可带 `path`、`line` 和 `column`。运行结束后查原回执。

工作台 putScript、setParameters、preview、importDefinition、applyUpgrade、invokeExtension 的重试应携带原始 context、相同 idempotencyKey 和相同参数。页面按实例和方法保留最近 64 份在途或已完成请求，共享在途结果。更换参数必须换键。apply 由对应运行保存回执。刷新、过期或结果不明时先核对工程和历史，切勿用新键盲目重试。

`preview` 在当前画布显示候选，返回 `runId`、输出的体积及包围盒。只可应用当前运行。取消用 `workbench.cancel({context, workbenchId, runId?})`，省略 `runId` 取消该工作台的当前运行。应用一次产生一条几何历史记录。`.webcad` 保留脚本、草稿参数和已应用实体。

`fields`、`build` 和扩展在独立的 QuickJS/WASM 中运行。脚本接收本次 JSON 参数及建模句柄，超时返回 `WORKBENCH_TIMEOUT`。字段支持 `path: ['parameters','height_pct']` 绑定嵌套记录。列表可声明 `countKey`、`minItems`、`maxItems`、`items` 和 `nextItem`，使增删与数量控件使用同一组参数。

`workbench.modelCapabilities` 返回 `cad.model` 的操作清单、参数和输入数量。`ui.body` 让用户选择当前工程的精确来源，`cad.input` 建立历史引用，`cad.model` 在本地内核组合中间曲线、曲面及实体。`cad.output` 的 `replaceInputs` 显式选择哪些来源由输出接管画布显示；输出键稳定时沿原特征重建。用 `preview.outputs[].modelReport` 回读接缝、截面半径、干涉验证或真实切除量。局部接补、变半径过渡与保形裁剪分别使用 `replaceFaceRegion` / `replaceCutWindow`、`filletLaw`、`clipFlatBack`。失败预览可通过 `error.details` 回读超限测值。操作示例与容量见页面文档 `readDocs({docId:'api.workbench'})`。

### 半坡续面

读取 `analyzeSlopeContinue` 工具卡，用原件的世界坐标定位接缝并检查截面。`slopeContinue` 默认 `output: 'solid'`，沿接缝两侧原边界拟合及缝合。`freeformReport` 回读闭合状态、下降截面和指定孔区探测。用 `preview.start` 和 `preview.commit` 提交该候选。只需要独立续面时传 `output: 'surface'`。在新拓扑上复查旧锚点时，`matched: false` 表示没有匹配边。


动态扩展（脚本 `defineWorkbench({extensions:[...]})` 或平台 `cad.*`）：

- `workbench.listExtensions({context, workbenchId?})`
- `workbench.getExtension({context, workbenchId?, extensionId, scope?})`
- `workbench.invokeExtension({context, workbenchId, extensionId, args?, idempotencyKey, expectedSourceHash?})` 按扩展卡的 `inputSchema` 校验 `args` 后，在隔离解释器中运行同步扩展。校验失败返回 `PARAM_SCHEMA_INVALID` 及字段路径。

文件菜单中的「替换所选导入件」通过 files.import 的 replaceFeatureId 原位更新无下游引用的 STEP/BRep 导入件。需读当前 context，使用独立幂等键，保持导入件位置和视角。成功回读 inserted.replacedFeatureId。

文件 → 保存可重算工程对应 `files.save({context, mode:'editable'})`，保留脚本、已提交的加工顺序、资源和引用。预览核验源输出实体和受影响的当前实体，应用一次可撤销。缺少原输出配方的旧快照返回 HISTORY_INVALID，需使用相应源工程。

溯源与定义升级：`resolveSelection` / `locateSource` / `locateParameters` / `exportDefinition` / `importDefinition` / `previewUpgrade` / `applyUpgrade`。

### 脚本工作台点阵实体

用 workbench.getExtension 读取 cad.makeFlatBackSolid。脚本 build 内将均匀参数采样的空间点阵双三次插值，四条边各沿 Z 向下到同一平面，缝合为一个实体。点阵在 XY 投影中必须有序且不折回。点、插值控制网都要高于底面。每向 4–81 点，单位 mm。旧版阅读器无法重建 flat-back-v1 配方，可另附 STEP。preview 回读输出体积、范围和实体数后才可 apply。无效点阵或缝合失败不提交。示例片段放在 build(values,cad) 里。

```js
const points = Array.from({length: 9}, (_, i) =>
  Array.from({length: 7}, (_, j) => [i, j, 2 + i * j / 20]));
const shape = cad.makeFlatBackSolid({points, baseZ: 0});
cad.output({key: 'sail', shape, name: '弧面'});
```

环向轮廓使用 cad.makeRadialSolid({center,rings,baseZ:0})。center 和各圈控制点均为毫米三元组，由内向外 3–48 圈，每圈 8–160 点，同向绕一周、不重复起点，第一圈与中心等高。首列沿所需的径向接线布置。环向闭合三次样条使用控制点，不保证穿过控制点，需用实面测量范围。旧版无法重建 radial-v1 配方。两种新配方在工作台建模时回读精确尺寸，外部文件重开后若显示 boundsSource 为 conservative-display-box 则仍应按需查询实面。脚本和参数草稿都可撤销，提交几何单独计一步。

已试摆的有序点阵可用 cad.makeBridgedSolid({grids:[left,right],joins:[{before:.15,after:.08,tension:.72}],baseZ:0})。2–6 片主面按行方向排列，总共最多 10000 点，列数一致，相邻最后一行和下一片首行逐点同序重合。before 和 after 是原始参数域的退让比例，在 0.001 到 0.45 之间。tension 是正切向系数，范围 0.1 到 1。通过插结保留裁线外的原面，并在两条截线上以相同列基函数配对，生成独立三次相切过渡面。工程保存 bridge-v1 配方。限相接的有序平背主面，非固定半径，不能替代自由选边圆角。应检查倒扣、自交和截面保形，invalid grid 或无效接界禁止提交。

环形主面分段接合用 cad.makeRimSolid({center,rings,attachments,part,baseZ:0})。中心和控制圈同 makeRadialSolid。attachments 数组内每项给出从零起的起始列 start，控制行 rows，局部退让比例 trim 和主体侧切向系数 handle。控制行由内向外，不含从母面取出的界线。每个弧段占列数减一跨，按顺序排列，间隔至少一跨，避开闭合缝。先以 part=0 单出核心，以 part=1 起单出接件；不传 part 生成组合体。trim=0 保留锐接基准，非零新建相切接面。此功能不自动检测远隔位置的自交，逐处检查截面和接界。工程配方为 rim-v1。
