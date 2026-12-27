# 浏览器几何迁移清单

基线 e524cf21。前 15 行按本机 IIS 返回顺序列出。第 16、17 行由 NativeAdapter 和 worker.cpp 补查。后两行来自独立 mesh 字段，基线未启用。文件相对 services/WebCADServices/native/occt-worker。目标共用 src/cad-kernel.js、src/cad-worker.js 和单线程 OCCT 8.0.1，原生对照为 7.8.1。

|操作|语义|原生文件|本地现状或差距|迁移方法|验收样件|状态|
|---|---|---|---|---|---|---|
|transform|transform.translation-1.0|worker.cpp|已在本地执行平移|保持 Replicad 刚体变换|圆柱刀具阵列|静态及集成页面位姿验证通过|
|union|boolean.union-seam-1.0|seam_blend.hxx|相交接缝和显式半径范围|整组相交边原子圆角|交叉圆柱|接缝和并集回读通过|
|fillet|blend.spatial-edges-1.0|seam_blend.hxx|空间选锐边|固定半径及范围求解|立体框扣|固定和范围圆角样件通过|
|smoothTransition|blend.spatial-edges-1.0|seam_blend.hxx|空间选锐边|全选边平顺性检查|空间选边和刻字铭牌|空间选边通过，铭牌保留 97 条锐边|
|union|boolean.union-seam-1.1|seam_blend.hxx|相交接缝和显式半径范围|整组相交边原子圆角|交叉圆柱|接缝和并集回读通过|
|fillet|blend.spatial-edges-1.1|seam_blend.hxx|空间选锐边|固定半径及范围求解|立体框扣|固定和范围圆角样件通过|
|smoothTransition|blend.spatial-edges-1.1|seam_blend.hxx|空间选锐边|全选边平顺性检查|空间选边和刻字铭牌|空间选边通过，铭牌保留 97 条锐边|
|cut|boolean.cut-1.0|boolean_plan.hxx|多刀、保留点与弃料上限|核对批量与逐刀切除|多孔框扣|十二刀和内部点样件通过|
|cut|boolean.cut-1.1|boolean_plan.hxx|多刀、保留点与弃料上限|核对批量与逐刀切除|多孔框扣|十二刀和内部点样件通过|
|reliefShoulder|relief.central-shoulder-1.0|relief_shoulder.hxx|只能读取旧结果|复用圆柱肩部替面与材料校验|带通孔圆柱浮雕|首件 UI、STEP 回读通过|
|round|round.planar-boundary-1.0|face_boundary_round.hxx|已有邻边圆角处平面收角|裁剪体与角片|等半径预圆角板|预圆角板边界样件通过|
|relief|relief.compiled-contours-1.0|relief_plan.hxx|局部补片、分层及刻线语义|复用轮廓布尔与支撑绑定|多层矢量标牌|圆柱轮廓、局部补片及刻线样件通过|
|relief|relief.compiled-contours-local-patch-1.1|relief_plan.hxx|局部补片、分层及刻线语义|复用轮廓布尔与支撑绑定|多层矢量标牌|圆柱轮廓、局部补片及刻线样件通过|
|reliefDesign|relief.design-fit-brep-1|relief_design.hxx|首次精确高密拟合与孔边裁剪|锁边拟合、替面缝合及误差检查|圆盘、虎头和解析图案|页面拟合及独立 STEP 回读通过|
|reliefSourceConvert|relief.source-convert-1|relief_design_numeric.hxx|高分辨率面积采样|RGBA 到 U16 高度场|图片浮雕|本地高度场哈希和页面实测通过|
|deform|deform.nurbs-1.0|deform.hxx|仅有参数契约|NURBS 控制点映射|弯曲与扭转板|六种变形均通过，另做 STEP 回读|
|relief|relief.compiled-contours-strokes-1.2|relief_plan.hxx|局部补片、分层及刻线语义|复用轮廓布尔与支撑绑定|多层矢量标牌|圆柱轮廓、局部补片及刻线样件通过|
|mesh.inspect|mesh.source-preservation-1.0|../mesh-worker/worker.cpp|网格诊断|对照本地网格检查|闭合 STL|原生服务未启用，浏览器原始网格用例通过|
|mesh.translate|mesh.translation-1.0|../mesh-worker/worker.cpp|网格位移|核对 Float64 原始网格|平移 STL|原生服务未启用，浏览器原始网格用例通过|

## 验收记录

2.2.0 的静态版和本机集成版分别执行 43 步建模与高精度图像拟合，阻断计算接口后记录到 0 条远程几何请求。本机登录宿主另测建方板和空间圆角。断网重算另用去除检查点的精确浮雕工程。

独立 OCCT 复验 20 组导出件，核对文件哈希、实体数、体积、拓扑、自交、编辑和重开。另测旧镂空花瓣 STEP，原始和回读文件都报告相同的 8 项自交，未判为无自交。旧刻字专件仍保留可选测试，随仓库提供带孔刻字铭牌作为独立回归。

复跑铭牌、精确拟合及变形用例可运行 node --test tests/smooth-transition.test.mjs tests/relief-quality-mode.test.mjs tests/browser-geometry.test.mjs。完整自动化入口为 npm test，本机交换文件另用 npm run test:local-fixtures。

## 文件交换

IGS/IGES 由同一模块的 IGESControl_Reader 读取。保留文件声明的单位信息，将结果直接写为 BRep v3。根对象未完全转换、拓扑检查失败或容量超限时拒绝候选。开放曲面保持开放，禁止为获取实体标记而补面。原生对照脚本不参与页面运行。

## 既有本地实现

以下按基线文件位置索引已有算法，行号相对 e524cf21。上表覆盖 9 个注册操作，本表补齐其余 113 个。122 个操作均由 tests/services-routing.test.mjs 验证大输入仍在本机调度。仅记录调度的行没有逐项做独立几何复验。样件族列为对照方向，实测范围以状态列为准。

|操作|现有入口|目标与方法|样件族|状态|
|---|---|---|---|---|
|advancedLoft|cad-kernel.js L359|复用并回归|花瓣曲面|页面重建、编辑、重开与独立 STEP 回读通过|
|arcProfile|cad-kernel.js L361|复用并回归|五金件|本地调度契约通过|
|autoRound|cad-kernel.js L876|复用并回归|五金件|本地调度契约通过|
|badge|cad-kernel.js L443|复用并回归|五金件|本地调度契约通过|
|blendCurve|cad-kernel.js L389|复用并回归|五金件|本地调度契约通过|
|blendSolid|cad-kernel.js L400|复用并回归|五金件|本地调度契约通过|
|boundedFillet|cad-kernel.js L329|复用并回归|五金件|本地调度契约通过|
|box|cad-kernel.js L613|复用并回归|五金件|静态版与集成版页面通过|
|bumpSet|cad-kernel.js L348|复用并回归|五金件|本地调度契约通过|
|chamfer|cad-kernel.js L888|复用并回归|五金件|本地调度契约通过|
|circularPattern|cad-kernel.js L801|复用并回归|五金件|本地调度契约通过|
|coil|cad-kernel.js L431|复用并回归|五金件|本地调度契约通过|
|cone|cad-kernel.js L616|复用并回归|五金件|本地调度契约通过|
|copy|cad-kernel.js L666|复用并回归|五金件|本地调度契约通过|
|curveOnSurface|cad-kernel.js L395|复用并回归|花瓣曲面|本地调度契约通过|
|curveSweep|cad-kernel.js L360|复用并回归|花瓣曲面|页面重建、编辑、重开与独立 STEP 回读通过|
|curvedLogo|cad-kernel.js L434|复用并回归|五金件|本地调度契约通过|
|cylinder|cad-kernel.js L614|复用并回归|五金件|静态版与集成版页面通过|
|draftByPlane|cad-kernel.js L429|复用并回归|五金件|本地调度契约通过|
|draftFaces|cad-kernel.js L381|复用并回归|花瓣曲面|本地调度契约通过|
|ellipsoid|cad-kernel.js L349|复用并回归|五金件|本地调度契约通过|
|extendCurve|cad-kernel.js L391|复用并回归|五金件|本地调度契约通过|
|extractFaces|cad-kernel.js L447|复用并回归|花瓣曲面|本地调度契约通过|
|extractShell|cad-kernel.js L462|复用并回归|花瓣曲面|本地调度契约通过|
|extractSolid|cad-kernel.js L527|复用并回归|五金件|本地调度契约通过|
|extrude|cad-kernel.js L637|复用并回归|五金件|本地调度契约通过|
|faceBoundary|cad-kernel.js L446|复用并回归|花瓣曲面|本地调度契约通过|
|faceExtrude|cad-kernel.js L597|复用并回归|花瓣曲面|本地调度契约通过|
|faceGroove|cad-kernel.js L433|复用并回归|花瓣曲面|本地调度契约通过|
|faceHole|cad-kernel.js L537|复用并回归|花瓣曲面|本地调度契约通过|
|fittedSurface|cad-kernel.js L436|复用并回归|花瓣曲面|页面重建、编辑、重开与独立 STEP 回读通过|
|flattenFace|cad-kernel.js L397|复用并回归|花瓣曲面|本地调度契约通过|
|gordonSurface|cad-kernel.js L398|复用并回归|花瓣曲面|本地调度契约通过|
|group|cad-kernel.js L510|复用并回归|五金件|本地调度契约通过|
|groupedCut|cad-kernel.js L329|复用并回归|五金件|本地调度契约通过|
|guidedLoft|cad-kernel.js L350|复用并回归|花瓣曲面|本地调度契约通过|
|helix|cad-kernel.js L430|复用并回归|五金件|本地调度契约通过|
|hole|cad-kernel.js L773|复用并回归|五金件|本地调度契约通过|
|holeWizard|cad-kernel.js L791|复用并回归|五金件|本地调度契约通过|
|import|cad-kernel.js L665|复用并回归|五金件|12 MB STEP 与两份 IGES 导入通过|
|innerTurn|cad-kernel.js L433|复用并回归|五金件|本地调度契约通过|
|intersect|cad-kernel.js L811|复用并回归|五金件|页面重建、编辑、重开与独立 STEP 回读通过|
|isoCurve|cad-kernel.js L404|复用并回归|五金件|本地调度契约通过|
|joinCurves|cad-kernel.js L390|复用并回归|五金件|本地调度契约通过|
|joinSurfaces|cad-kernel.js L394|复用并回归|花瓣曲面|本地调度契约通过|
|jsWorkbenchSolid|cad-kernel.js L605|复用并回归|五金件|本地调度契约通过|
|linearPattern|cad-kernel.js L792|复用并回归|五金件|本地调度契约通过|
|loft|cad-kernel.js L494|复用并回归|花瓣曲面|页面重建、编辑、重开与独立 STEP 回读通过|
|logo|cad-kernel.js L555|复用并回归|五金件|本地调度契约通过|
|meshBoolean|cad-kernel.js L323|复用并回归|五金件|网格布尔和远原点细节回归通过|
|meshHeightfieldRelief|cad-kernel.js L318|复用并回归|五金件|本地调度契约通过|
|meshReconstruct|cad-kernel.js L342|复用并回归|五金件|本地调度契约通过|
|meshReliefEdit|cad-kernel.js L343|复用并回归|五金件|本地调度契约通过|
|meshReliefPlate|cad-kernel.js L317|复用并回归|五金件|本地调度契约通过|
|mirror|cad-kernel.js L671|复用并回归|五金件|本地调度契约通过|
|mixedCurve|cad-kernel.js L403|复用并回归|五金件|本地调度契约通过|
|multiBoss|cad-kernel.js L749|复用并回归|五金件|本地调度契约通过|
|multiHole|cad-kernel.js L703|复用并回归|五金件|本地调度契约通过|
|multiPocket|cad-kernel.js L722|复用并回归|五金件|本地调度契约通过|
|networkSurface|cad-kernel.js L407|复用并回归|花瓣曲面|本地调度契约通过|
|offsetSolid|cad-kernel.js L385|复用并回归|五金件|页面重建、编辑、重开与独立 STEP 回读通过|
|offsetSurface|cad-kernel.js L428|复用并回归|花瓣曲面|页面重建、编辑、重开与独立 STEP 回读通过|
|outerTurn|cad-kernel.js L433|复用并回归|五金件|本地调度契约通过|
|patchOpening|cad-kernel.js L329|复用并回归|五金件|本地调度契约通过|
|planeSection|cad-kernel.js L445|复用并回归|五金件|本地调度契约通过|
|profileConstraints|cad-kernel.js L372|复用并回归|五金件|本地调度契约通过|
|profileExtrude|cad-kernel.js L377|复用并回归|五金件|本地调度契约通过|
|profileLoft|cad-kernel.js L384|复用并回归|花瓣曲面|本地调度契约通过|
|profileOffset|cad-kernel.js L371|复用并回归|五金件|本地调度契约通过|
|profileRepair|cad-kernel.js L363|复用并回归|五金件|本地调度契约通过|
|profileRevolve|cad-kernel.js L382|复用并回归|五金件|本地调度契约通过|
|profileSweep|cad-kernel.js L383|复用并回归|花瓣曲面|本地调度契约通过|
|projectCurveOnFace|cad-kernel.js L408|复用并回归|花瓣曲面|本地调度契约通过|
|projectedGroove|cad-kernel.js L685|复用并回归|五金件|本地调度契约通过|
|quickModel|cad-kernel.js L358|复用并回归|五金件|本地调度契约通过|
|raisedSpan|cad-kernel.js L329|复用并回归|五金件|本地调度契约通过|
|referenceExtrude|cad-kernel.js L469|复用并回归|五金件|本地调度契约通过|
|referenceLoft|cad-kernel.js L470|复用并回归|花瓣曲面|本地调度契约通过|
|refineShape|cad-kernel.js L387|复用并回归|五金件|本地调度契约通过|
|reflectLines|cad-kernel.js L402|复用并回归|五金件|本地调度契约通过|
|remove|cad-kernel.js L902|复用并回归|五金件|本地调度契约通过|
|replaceSurfacePatch|cad-kernel.js L411|复用并回归|花瓣曲面|本地调度契约通过|
|revolve|cad-kernel.js L649|复用并回归|五金件|本地调度契约通过|
|rodJunction|cad-kernel.js L386|复用并回归|五金件|本地调度契约通过|
|rotationSweep|cad-kernel.js L399|复用并回归|花瓣曲面|本地调度契约通过|
|roundEnd|cad-kernel.js L886|复用并回归|五金件|本地调度契约通过|
|rounding|cad-kernel.js L887|复用并回归|五金件|本地调度契约通过|
|scultaPart|cad-kernel.js L435|复用并回归|五金件|本地调度契约通过|
|sewFaces|cad-kernel.js L471|复用并回归|花瓣曲面|页面重建、编辑、重开与独立 STEP 回读通过|
|shell|cad-kernel.js L901|复用并回归|花瓣曲面|页面重建、编辑、重开与独立 STEP 回读通过|
|sketchProfile|cad-kernel.js L362|复用并回归|五金件|本地调度契约通过|
|slopeContinue|cad-kernel.js L410|复用并回归|五金件|四瓣整件半坡续面和双孔检查通过|
|slot|cad-kernel.js L686|复用并回归|五金件|本地调度契约通过|
|spatialSpline|cad-kernel.js L406|复用并回归|五金件|本地调度契约通过|
|sphere|cad-kernel.js L615|复用并回归|五金件|本地调度契约通过|
|split|cad-kernel.js L502|复用并回归|五金件|本地调度契约通过|
|splitCurve|cad-kernel.js L392|复用并回归|五金件|本地调度契约通过|
|splitSurface|cad-kernel.js L393|复用并回归|花瓣曲面|本地调度契约通过|
|subdBody|cad-kernel.js L351|复用并回归|五金件|本地调度契约通过|
|surfaceBridge|cad-kernel.js L409|复用并回归|花瓣曲面|本地调度契约通过|
|surfaceFairing|cad-kernel.js L419|复用并回归|花瓣曲面|本地调度契约通过|
|surfaceFill|cad-kernel.js L388|复用并回归|花瓣曲面|本地调度契约通过|
|surfaceSculpt|cad-kernel.js L412|复用并回归|花瓣曲面|本地调度契约通过|
|surfaceTrim|cad-kernel.js L472|复用并回归|花瓣曲面|页面重建、编辑、重开与独立 STEP 回读通过|
|sweep|cad-kernel.js L478|复用并回归|花瓣曲面|页面重建、编辑、重开与独立 STEP 回读通过|
|tap|cad-kernel.js L533|复用并回归|五金件|本地调度契约通过|
|thickenFace|cad-kernel.js L444|复用并回归|花瓣曲面|页面重建、编辑、重开与独立 STEP 回读通过|
|thread|cad-kernel.js L432|复用并回归|五金件|本地调度契约通过|
|torus|cad-kernel.js L624|复用并回归|五金件|本地调度契约通过|
|variableBridge|cad-kernel.js L401|复用并回归|五金件|本地调度契约通过|
|vectorProfile|cad-kernel.js L532|复用并回归|五金件|本地调度契约通过|
|waterlines|cad-kernel.js L396|复用并回归|五金件|本地调度契约通过|
|wrapCurveOnFace|cad-kernel.js L405|复用并回归|花瓣曲面|本地调度契约通过|

旧调度名称 capsule、draft、fillSurface、fuse、groove、pocket、polygonPrism、prism、profileProject、slice、surfaceLoft、surfaceSweep、thicken、tube、turning 不属于当前独立操作，未重复计数。rectBuckle 和 dBuckle 等快速模型按实际生成的实体单独回读。

STEP 由浏览器读写。原生可选 AP214 写出只服务拟合浮雕，未发现独立 STEP 修复作业。BRep 保留 v3 和旧检查点。Manifold 3.5.4 已有浏览器网格布尔。LOGO 识别及格式转换继续独立维护。

## 解耦入口（基线文件，部分已移除）

- src/agent/protocol.js
- src/ai-docs.js
- src/browser-logo-input.js
- src/cad-kernel.js
- src/command-service.js
- src/editor-actions.js
- src/error-recovery.js
- src/logo-converter-settings.js
- src/main.js
- src/modeling/manufacturing/relief-design-binding-schema.js
- src/modeling/manufacturing/relief-design-binding.js
- src/modeling-guidance.js
- src/page-api-docs.js
- src/page-api.js
- src/page-context-policy.js
- src/relief-design-brep.js
- src/relief-reference.js
- src/services/client.js
- src/services/geometry-exchange.js
- src/services/relief-pipeline.js
- src/services/relief-sculpt-preflight.js
- src/services/remote-executor.js
- src/services/settings.js
- src/tool-call-contracts.js
- src/tool-selection.js
- src/ui/forms/relief-design-brep-panel.js
- src/ui/forms/relief-design-dialog.js
- src/ui/forms/relief-design-height-panel.js
- src/ui/forms/relief-dialog.js
- src/ui/forms/services-feature-compile.js
- src/ui/settings/logo-converter-dialog.js
- src/ui/settings/services-dialog.js
- src/ui-api-coverage.js
- src/ui.js

## 绑定差距

下列 C++ 头文件没有同名的公开 TS 类型声明（含枚举、工具类和别名）。直接调用 C++，避免逐方法导出和跨内核指针传递。此清单不把类型缺失等同于静态库缺失。

BRepBuilderAPI_Copy, BRepBuilderAPI_NurbsConvert, BRepCheck_Wire, BRepClass3d_SolidClassifier, BRepClass_FaceClassifier, BRepLProp_SLProps, BRepTools_ReShape, BRepTools_WireExplorer, BRep_Builder, GC_MakeCircle, Geom2dAPI_Interpolate, GeomProjLib, Geom_Circle, Geom_Line, Geom_Plane, Geom_SurfaceOfRevolution, Message, Message_Messenger, ShapeAnalysis, ShapeAnalysis_Surface, ShapeExtend_WireData, ShapeFix_Edge, ShapeFix_Shape, Standard_Version, TopExp, TopTools_FormatVersion, TopTools_IndexedDataMapOfShapeListOfShape, TopTools_ListIteratorOfListOfShape

重点调用面包括 BRepClass3d_SolidClassifier::PerformInfinitePoint、BRepBndLib::AddOptimal、BRepTools::Read/Write、曲面精确裁剪、ShapeFix 和 BRepCheck。以实际编译链接及运行结果判定可用性。

## 2.2.0 本地执行边界

- 创建、编辑、预览、重建、撤销和重做使用同一份已提交文档。页面通过队列访问 cad-worker.js，工作线程加载一次 Replicad 与共享 C++ 算法。网格布尔按需加载 Manifold。
- browser.cpp 的形状入口直接传递 TopoDS_Shape。辅助工具和图像写入工作线程的临时内存文件，退出作用域清理。主动停止通过终止线程回收内存，从最后提交的文档重新建模。
- 旧工程仍读取 servicesFirstFit、servicesQuality 和已保存的语义版本。新准备网格使用 fitRequest。高精度拟合以原始高度源和精度参数构造曲面，复核控制网哈希、锁点、误差和体积。失败不会自动降低控制网边长重试。
- localTimeoutMs 是提醒时间。实际硬保护由 kernel-timeout.js 单独管理。复杂度仅用于统计资源需求。
- 标志文件识别可按需配置，不能提交几何或向程序注册计算能力。未配置时仍可独立建模。旧 Native 程序仅作为对照和原服务维护工具保留。
- 页面接口用 getLocalCalculation 和 setLocalCalculation 读取及设置本机提醒时间，reliefDesignFit 的 prepareFit 只准备数值场，最终几何以预览和提交回执为准。
- 完整清单分开记录语义、样件及交付状态。单样件通过不能外推到所有选面、姿态、曲率、控制网尺寸或硬件环境。
