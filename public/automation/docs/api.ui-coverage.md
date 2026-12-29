# api.ui-coverage

界面动作与 AI 等价接口（手势以坐标和显式参数代替）：
{
  "ffdControlEnvelope": {
    "tools": [
      "queryGeometry",
      "deform"
    ],
    "method": "queryGeometry",
    "usage": "自动包络读取当前实体参与变形的世界控制点范围。"
  },
  "tapSchematic": {
    "tools": [
      "queryGeometry",
      "tap",
      "preview.start"
    ],
    "method": "queryGeometry",
    "usage": "用唯一平面令牌、孔中心、tap 工具卡支持的规格和深度读取攻牙示意尺寸及方向，未校验材料。"
  },
  "performanceSettings": {
    "tools": [
      "getPerformanceState",
      "configurePerformance",
      "acknowledgePerformanceAdvisory"
    ],
    "method": "configurePerformance",
    "usage": "设置自动显示、preferredQuality与manualLock；getPerformanceState读有效交互样本和只读组合建议，不自动调用模型或union/fuse。"
  },
  "debug": {
    "tools": [
      "getDebugReport",
      "setDebugPanel"
    ],
    "method": "setDebugPanel",
    "usage": "设置最后一项Debug。setDebugPanel({context,visible:true|false})打开或关闭独立诊断窗口，不关闭编辑草稿、不提交工程；getDebugReport({source?,level?,query?,afterSequence?,limit?:1..1500,includeState?:true})读取脱敏日志和当前状态。复制AI数据取最近操作/错误和当前快照，下载支持完整JSON、日志JSONL、错误JSONL和状态JSON；数据由同一只读接口提供。"
  },
  "debugReport": {
    "tools": [
      "getDebugReport"
    ],
    "method": "getDebugReport",
    "usage": "按source/level/query筛选。复制/下载为宿主clipboard/download动作，API返回相同诊断数据供宿主保存；不宣称已写盘。不读取服务器磁盘日志。"
  },
  "agentPanelFloating": {
    "tools": [
      "getAgentPanel",
      "setAgentPanel"
    ],
    "method": "setAgentPanel",
    "usage": "折叠且思考时只显示透明背景、无可见文字的可拖动机器人动画，其余时间隐藏；普通展开按钮在空闲时保留。setAgentPanel({context,layout:{collapsed:false}})展开，layout.floatingPosition:{xPx,yPx}按画布CSS像素移位；getAgentPanel().floating读回实际位置及活动状态。拖动不触发展开，不取消任务，不修改工程。"
  },
  "markLocation": {
    "tools": [
      "markLocation"
    ],
    "method": "markLocation",
    "usage": "标记位置或选择箭头模式双击模型表面；markLocation({context,screen:[u,v]})使用相对视口0–1坐标，插入带实体/修订/世界mm坐标的AI草稿，不发送。active:true/false启动/取消拾取；只传context读active/last。显示网格坐标不是精确加工定位。"
  },
  "logoReview": {
    "tools": [
      "readLogo",
      "reviewLogo",
      "logoWizard",
      "files.read",
      "files.download"
    ],
    "method": "reviewLogo",
    "usage": "LOGO默认AI流程由原生readLogo(sessionFileId)宿主直连Services并本地保存矢量，默认automatic后用logoId雕刻；用户要求先看才preview/open大窗暂停。人工LOGO紧凑向导：标志文件上传/识别/优化状态由logoWizard.transferStage读回，轮廓保存和放大图标在右上；选图自动识别→缩略图校对→目标面，各步持续预览，技术参数隐藏。logoWizard action edit打开大窗矢量编辑、closeEditor收回，get.editorOpen读回；保存图标与artifacts/exportDrawing同源。位图加工精度由readLogo.machining或logoWizard.parameters.machining设置enabled/toleranceMm/minDetailMm，共享报告和原始轮廓。reviewLogo在独立logoId草稿中读、选环/点、修改毫米节点、删除、撤销和明确确认；artifacts生成中间文件。logoWizard共享已打开向导的参数、草稿、确认；attach登记UI原件和同一草稿，artifacts导出当前稿；UI编辑后API不能导出旧缓存；load用logoId和原资源加载底图。每次写入需对应expectedRevision，确认不提交CAD几何。"
  },
  "logoExport": {
    "tools": [
      "readLogo",
      "exportDrawing",
      "files.download"
    ],
    "method": "exportDrawing",
    "usage": "LOGO识别后下载原毫米轮廓DXF；API先readLogo取得logoId，再exportDrawing({context,logoId,format:\"dxf\"})。保留外环和孔洞，不创建实体，不自动确认描摹精度。"
  },
  "rodJunction": {
    "tools": [
      "rodJunction"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "agentPanelResize": {
    "tools": [
      "getAgentPanel",
      "setAgentPanel"
    ],
    "method": "setAgentPanel",
    "usage": "拖动Agent分隔线或键盘方向键调尺寸；setAgentPanel({context,layout:{widthPx?,heightPx?,collapsed?}})，getAgentPanel().layout读回手机高度/PC宽度、有效尺寸及收起状态；与可见性分开调用，不修改工程。"
  },
  "badge": {
    "tools": [
      "badge"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "advancedLoft": {
    "tools": [
      "advancedLoft"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "arcProfile": {
    "tools": [
      "arcProfile"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "autoRound": {
    "tools": [
      "autoRound"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "blendCurve": {
    "tools": [
      "blendCurve",
      "queryGeometry",
      "preview.start",
      "preview.commit"
    ],
    "method": "execute",
    "usage": "选择两条开放边及各自接点，按底层参数区分起终点。两侧可独立指定 G0/G1/G2 与张力。生成独立过渡线，核对两侧切向角与曲率差。"
  },
  "blendSolid": {
    "tools": [
      "blendSolid",
      "queryGeometry",
      "preview.start",
      "preview.commit"
    ],
    "method": "execute",
    "usage": "在两个实体上各选一张平行相向的无孔端面。支持同轴整圆或边数相同的凸直边轮廓，邻面须为直壁。移除端盖，新建五次过渡壁并缝成独立闭合体，核对各接缝角差、间隙和增料体积。seamQuality.edges 回读两端的真实接点与闭合边标记。"
  },
  "boundedFillet": {
    "tools": [
      "boundedFillet",
      "queryGeometry",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "getState"
    ],
    "method": "execute",
    "usage": "修饰 → 限界圆角，整条直边、手动分段或按净空自动选段。单个内部区间可设置渐消或光顺收尾及单端占比，平面直边可输入多站半径。滚动球按指定区间验证主曲率。多棱交汇选择至少三条共顶点锐边，核对中心过渡。预览核对加工段、止口、扩链和保护面。支承面冲突读 PROTECTED_SUPPORT，成形后保护面变化读 PROTECTED_FACE_CHANGED。"
  },
  "box": {
    "tools": [
      "box"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "bumpSet": {
    "tools": [
      "bumpSet"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "chamfer": {
    "tools": [
      "chamfer"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "circularPattern": {
    "tools": [
      "circularPattern"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "coil": {
    "tools": [
      "coil"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "cone": {
    "tools": [
      "cone"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "copy": {
    "tools": [
      "copy"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "curveOnSurface": {
    "tools": [
      "curveOnSurface",
      "queryGeometry",
      "preview.start",
      "preview.commit"
    ],
    "method": "execute",
    "usage": "按顺序给出目标面参数范围内的比例坐标 U,V。默认按输入参数直接连线。shortestU=true 时仅对完整一周的圆柱面开放线，逐段选择最近的周期副本跨接缝，不允许退化为零长。曲线须完整落在实际面域内，避开孔洞。闭合线至少需要三个不同的面上点，其 UV 参数点不能全部共线，首尾点不重复。"
  },
  "curveSweep": {
    "tools": [
      "curveSweep",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "feature.edit",
      "getState"
    ],
    "method": "execute",
    "usage": "创建→曲线扫掠。脊线用 spine.pointsMm、stations 对象和宽厚、滚转规律，distribution=arcLength 按弧长布站。sections 用截面数组。非圆恒截面可给造型坐标 planeNormal。回读 loftReport.spineSampling、spineFrames 和实体尺寸。"
  },
  "curvedLogo": {
    "tools": [
      "curvedLogo"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "cut": {
    "tools": [
      "cut"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "cylinder": {
    "tools": [
      "cylinder"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "deform": {
    "tools": [
      "deform"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "draftByPlane": {
    "tools": [
      "draftByPlane"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "draftFaces": {
    "tools": [
      "draftFaces"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "ellipsoid": {
    "tools": [
      "ellipsoid"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "extendCurve": {
    "tools": [
      "extendCurve",
      "queryGeometry",
      "preview.start",
      "preview.commit"
    ],
    "method": "execute",
    "usage": "选一条开放边，按参数首端或末端沿切线或密切圆延伸。G2 模式零曲率处沿直线。可保留整条或仅取新增段。"
  },
  "extractFaces": {
    "tools": [
      "extractFaces"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "extractShell": {
    "tools": [
      "extractShell"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "extractSolid": {
    "tools": [
      "extractSolid"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "extrude": {
    "tools": [
      "extrude"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "faceBoundary": {
    "tools": [
      "faceBoundary"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "faceExtrude": {
    "tools": [
      "faceExtrude"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "faceGroove": {
    "tools": [
      "faceGroove"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "faceHole": {
    "tools": [
      "faceHole",
      "feature.edit",
      "queryGeometry",
      "getState"
    ],
    "method": "execute",
    "usage": "孔中心必须落在所选平面内。固定孔心也支持控制点共面的 B 样条面，例如放样直壁。followFace:true 可随唯一的平行外平面沿法向更新孔心，默认关闭。若移动会改写已绑定坐标则拒绝。读取特征的 point 和 topologyReferences.holePointSupport。"
  },
  "fittedSurface": {
    "tools": [
      "fittedSurface",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "feature.edit",
      "getState"
    ],
    "method": "execute",
    "usage": "拟合曲面输入放置前 XYZ（mm），refs 为空。parameterCubic 的 uParameters 按行、vParameters 按列，从 0 到 1 严格递增。fairCubic 用 fairness 修顺，外圈固定，lockedNodes 为零基 [行,列]，tolerance 限制最大点移。原特征切换只传目标模式参数。预览读 preview.scope，应用读 freeformReport。"
  },
  "flattenFace": {
    "tools": [
      "flattenFace",
      "queryGeometry",
      "preview.start",
      "preview.commit"
    ],
    "method": "execute",
    "usage": "完整无孔的圆柱或圆锥参数面展开到 XY 平面，核对母线长、边弧长与面积，保留来源面。"
  },
  "gordonSurface": {
    "tools": [
      "gordonSurface",
      "queryGeometry",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "feature.edit",
      "getState"
    ],
    "method": "execute",
    "usage": "依次选 U、V 两组各 2–8 条精确边，跨组每对只交一次。weightMode 默认 compatible，同组对应权重须兼容。闭合方向选周期边，另一组至少三条，按周向顺序选取。异权 homogeneous 仅限双开放，可选三条拱高 1、2、3 mm 的圆弧和两条连接左右端点的直线。缺交点、交点权重无法统一或控制权重非正会拒绝。freeformReport 回读权重模式、网格和采样偏差。闭合不保证接缝高阶光顺。 按查询结果显式传 refs 和边面序号。编辑保留来源。预览读 preview.scope，应用读 freeformReport。"
  },
  "group": {
    "tools": [
      "group"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "groupedCut": {
    "tools": [
      "groupedCut",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "getJob",
      "getState"
    ],
    "method": "execute",
    "usage": "实体加工 → 分组减料。第一件为主体，随后 1–32 个独立刀具，整步原子提交。刀具无新增去料时读错误中的序号、ID 及材料体积。"
  },
  "guidedLoft": {
    "tools": [
      "guidedLoft"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "helix": {
    "tools": [
      "helix"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "hole": {
    "tools": [
      "hole"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "holeWizard": {
    "tools": [
      "holeWizard"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "import": {
    "tools": [
      "files.import"
    ],
    "method": "files.import",
    "usage": "先 files.register 登记真实字节。替换独立精确导入件传 replaceFeatureId 和 idempotencyKey。"
  },
  "innerTurn": {
    "tools": [
      "innerTurn"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "intersect": {
    "tools": [
      "intersect"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "isoCurve": {
    "tools": [
      "isoCurve",
      "queryGeometry",
      "preview.start",
      "preview.commit"
    ],
    "method": "execute",
    "usage": "在一张裁剪面内按 U 或 V 比例提取等参线，回读孔圈分段和实测长度。"
  },
  "joinCurves": {
    "tools": [
      "joinCurves",
      "queryGeometry",
      "preview.start",
      "preview.commit"
    ],
    "method": "execute",
    "usage": "依次选 2–16 条首尾相接的边，自动对向，保留原有拐角和有理权重，生成一条样条边。大于 0.000001 mm 的间隙请先接顺。check=strict 拒绝接点折返与任意两条来源边的区间重叠，report 仅报告相邻接点。junctions 按接点回读间隙、夹角、曲率向量差、连续性与重叠长度。省略 check 维持旧版行为。"
  },
  "joinSurfaces": {
    "tools": [
      "joinSurfaces",
      "queryGeometry",
      "preview.start",
      "preview.commit"
    ],
    "method": "execute",
    "usage": "按相邻顺序选完整矩形平面或非周期非有理样条面。要求完整等参共边与匹配的参数。统一节点并保留真实折痕，不填孔。"
  },
  "jsWorkbenchSolid": {
    "tools": [
      "workbench.modelCapabilities",
      "workbench.getExtension",
      "workbench.list",
      "workbench.read",
      "workbench.putScript",
      "workbench.setParameters",
      "workbench.preview",
      "workbench.apply",
      "workbench.cancel",
      "getState"
    ],
    "method": "workbench.preview",
    "usage": "脚本工作台从工程选取精确来源，在 build 中组合旋转、放样、布尔、局部曲面接补（replaceFaceRegion.matchRims 可贴合两条补片边并回读 rimMatch）、G1 或 G2 主面接续及等高内缘闭环、平台浮面、变半径过渡、参数域裁剪、周期边局部修正、裁线同参修正和孔规检查。画布预览后应用，按输出键原位更新。"
  },
  "linearPattern": {
    "tools": [
      "linearPattern"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "loft": {
    "tools": [
      "loft",
      "profileLoft"
    ],
    "method": "execute",
    "usage": "已画截面使用 profileLoft，refs按截面顺序排列，加工时最后附目标；旧两个数值截面模式使用 loft。"
  },
  "logo": {
    "tools": [
      "readLogo",
      "reviewLogo",
      "logoWizard",
      "logo",
      "preview.start",
      "preview.commit",
      "preview.cancel"
    ],
    "method": "execute",
    "usage": "LOGO画布定位：向导折为浮动按钮；选面高亮、异色轮廓、上/左可编辑间距与右/下间距、拖移/等比缩放/旋转/水平、垂直及双向居中，数字与图标控制。AI用logoWizard place/position/align/fold/unfold操作同一独立定位草稿，get.placement读回原logo所需point/scale/angle/depth/offsetX/offsetY；确认仍提交logo同一事务。登记原文件、readLogo读取轮廓；位图授权上传后程序适配端点；AI默认自动接受，用户要求预览才reviewLogo/向导确认；指定目标面、三维放置点、雕刻深度；加工范围使用logo.params.projectionMode:singleFace|connectedFaces，跨面仅凹刻0°拔模，depth沿投影方向。预览或应用后getState().bodies[].logoProjectionReport读回接缝面号、方向和减料体积。"
  },
  "meshBoolean": {
    "tools": [
      "meshBoolean",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "getState",
      "files.export"
    ],
    "method": "execute",
    "usage": "选择2–16个实体按顺序做网格并集/差集/交集（manifold-3d）；精确实体先按 toleranceMm 细分，结果为封闭网格，可导出 STL 或分面 STEP。"
  },
  "meshHeightfieldRelief": {
    "tools": [
      "meshHeightfieldRelief",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "feature.edit",
      "getState"
    ],
    "method": "execute",
    "usage": "由作者制作的灰度高度图（行优先 u8/u16le base64）生成封闭网格浮雕：宽、长、底厚、浮雕高度、平滑、gamma、边缘渐隐；最多约190万采样点，输出可导出STL，不是BRep/STEP。"
  },
  "meshReconstruct": {
    "tools": [
      "inspectMeshReconstruction",
      "meshReconstruct",
      "spatialSpline",
      "feature.add",
      "getState",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "history.undo",
      "history.redo"
    ],
    "method": "execute",
    "usage": "面加工→网格曲面重建。最多分析 120000 个三角面，每批最多 256 个组件。读取源网格指纹、接触边与组件范围，选一个或多个组件，拟合、预览与提交精确实体。未建部位及原网格保留。可输入偏差门槛、按双向采样阻断超差候选，超差点标在画布。"
  },
  "meshReliefEdit": {
    "tools": [
      "meshReliefEdit",
      "sampleMeshRelief",
      "feature.edit",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "history.undo",
      "history.redo",
      "getState"
    ],
    "method": "execute",
    "usage": "面加工→网格局部修高。选择原生网格，读取meshReport.geometryHash；明确支撑坐标、表面种子、核心/过渡/硬保护圆域、scaleHeight/offset/flatten/replace及最小厚度，replace用毫米目标网格或路径profile的横纵截面替换核心并混合过渡。UI和API同一路径，预览后应用。结果回读meshReport.edit；网格不冒充精确STEP。"
  },
  "meshReliefPlate": {
    "tools": [
      "meshReliefPlate",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "feature.edit",
      "getState"
    ],
    "method": "execute",
    "usage": "创建中心XY网格底板，显式宽长厚度、间距、圆形起伏中心/高度/平顶及外半径。参数保留于工程，UI/API同一创建路径，网格不冒充曲面BRep。"
  },
  "mirror": {
    "tools": [
      "mirror"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "mixedCurve": {
    "tools": [
      "mixedCurve",
      "queryGeometry",
      "preview.start",
      "preview.commit"
    ],
    "method": "execute",
    "usage": "路径 → 空间线编辑 → 双视图空间曲线。将两条精确边分别沿不平行方向投影求交，先预览全部交线，再用 branch 指定单边。"
  },
  "multiBoss": {
    "tools": [
      "multiBoss"
    ],
    "method": "execute",
    "usage": "getTool({id:\"multiBoss\"}) 读取 strict v2 卡；feature.add 或 run add 传 radius/height/axis/direction/points 与真实 refs；feature.edit 修改历史凸台。"
  },
  "multiHole": {
    "tools": [
      "multiHole"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "multiPocket": {
    "tools": [
      "multiPocket"
    ],
    "method": "execute",
    "usage": "getTool({id:\"multiPocket\"}) 读取 strict v2 卡；feature.add 或 run add 传 depth/axis/direction/pockets、真实 refs；feature.edit 修改历史凹槽列表。"
  },
  "networkSurface": {
    "tools": [
      "networkSurface",
      "queryGeometry",
      "preview.start",
      "preview.commit"
    ],
    "method": "execute",
    "usage": "提供两组精确边，strategy=adaptive 自动排序并复核偏差。ordered 保留原顺序。"
  },
  "offsetSolid": {
    "tools": [
      "offsetSolid"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "offsetSurface": {
    "tools": [
      "offsetSurface"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "outerTurn": {
    "tools": [
      "outerTurn"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "patchOpening": {
    "tools": [
      "patchOpening",
      "queryGeometry",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "getState"
    ],
    "method": "execute",
    "usage": "曲面 → 跨面补口。rim 用闭合平背件，bridge 用两张独立来源面。默认直纹，G1 或 G2 可自动或手动分界、独立配对和指定对应点，预览检查实测接缝。空间双面补口按三维间距建壳或只输出补片。多边补面按来源与边号围出闭环。非共面单面裁剪只收解析直线 LINE。非共面曲边在界面选「分片面壳 · G0」，页面 API 省略 layout。可指定相邻支承面做外围过渡带、联合光顺内外缝。允许改变补片外缘时可指定每端退让和控制中心。联合网络可按分片质量局部修整。双面跨接封底可审查曲率或限量光顺。"
  },
  "pathPattern": {
    "tools": [
      "pathPattern",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "feature.edit",
      "getState"
    ],
    "method": "execute",
    "usage": "编辑→阵列→路径阵列。refs 指定一个精确单实体。segments 指定线弧段，count 含原件，closed 控制闭环，orientation=tangent 须传 planeNormal，fixed 不传。outputMode 选 compound 或 fuse。回读 pathPatternReport 和实际实体。"
  },
  "planeSection": {
    "tools": [
      "planeSection"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "profileConstraints": {
    "tools": [
      "sketchProfile",
      "feature.edit",
      "profileConstraints",
      "inspectConstraints"
    ],
    "method": "execute",
    "usage": "inspectConstraints({context,bodyId})读真实局部图元、约束图及自由度；手绘中接受的约束使用 sketchProfile.constraints，feature.edit 修改驱动尺寸；profileConstraints新建派生轮廓，继承来源关系。feature.edit修改原constraints数组驱动下游。"
  },
  "profileExtrude": {
    "tools": [
      "profileExtrude",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "feature.edit",
      "getState"
    ],
    "method": "execute",
    "usage": "创建→轮廓加工→到指定平面。refs 为轮廓和可选加工目标，extent=toPlane，planePoint 和 planeNormal 使用世界坐标，allowanceMm 沿拉伸方向。目标斜面须使全轮廓行程有效。回读原特征、实体尺寸和体积。"
  },
  "profileLoft": {
    "tools": [
      "profileLoft"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "profileOffset": {
    "tools": [
      "profileOffset"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "profileRepair": {
    "tools": [
      "profileRepair"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "profileRevolve": {
    "tools": [
      "profileRevolve"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "profileSweep": {
    "tools": [
      "profileSweep"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "projectCurveOnFace": {
    "tools": [
      "projectCurveOnFace",
      "queryGeometry",
      "preview.start",
      "preview.commit"
    ],
    "method": "execute",
    "usage": "给定当前目标面、来源边、投影方向及结果为曲线或分面。"
  },
  "projectedGroove": {
    "tools": [
      "projectedGroove"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "quickModel": {
    "tools": [
      "setView",
      "getModelLibrary",
      "resolveModelLibrary",
      "quickModel",
      "run",
      "preview.start"
    ],
    "method": "setView",
    "usage": "实体→快捷模型：setView({context,workspace:\"library\"})。默认按类别和复杂度排序；钮链/磨链同向嵌接、O字链0/90度交替，三种链均按内口受拉贴紧；链条使用sizeMode二选一输入linkCount或maxLengthMm，读bodies[].chainReport。选择固定工具后只设置参数；getModelLibrary/resolveModelLibrary与UI共用参数定义。缩略图和尺寸图直接读取预制图片，实际模型通过preview.start或quickModel生成。"
  },
  "raisedSpan": {
    "tools": [
      "raisedSpan",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "getState"
    ],
    "method": "execute",
    "usage": "曲面 → 悬起搭接。refs 按根部及遮挡参照顺序，给出空间截面、根区、覆盖点。检查 detailReport 和脱模风险。"
  },
  "referenceExtrude": {
    "tools": [
      "referenceExtrude"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "referenceLoft": {
    "tools": [
      "referenceLoft"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "refineShape": {
    "tools": [
      "refineShape",
      "getState",
      "queryGeometry",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "history.undo"
    ],
    "method": "execute",
    "usage": "选择一个封闭实体，feature.add op=refineShape，refs:[bodyId]，params:{}。无需公差参数，可先 preview.start 再 commit；getState.bodies[].refineReport 读前后面边数和材料差。NO_CHANGE 不提交。拓扑编号改变后重新 queryGeometry。"
  },
  "reflectLines": {
    "tools": [
      "reflectLines",
      "queryGeometry",
      "preview.start",
      "preview.commit"
    ],
    "method": "execute",
    "usage": "选一张面，按世界视向提取所选面或所在对象的可见光滑轮廓线，保留三维坐标。仅返回视向相切轮廓，不包含全部锐边或镜面光带。"
  },
  "relief": {
    "tools": [
      "reliefWizard",
      "planPatternMachining",
      "relief",
      "readRelief",
      "files.register",
      "getState",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "feature.edit",
      "history.undo"
    ],
    "method": "execute",
    "usage": "面加工→浮雕：主表单保留导图、用途、毫米尺寸、方向和高度，图像/轮廓/精确位置折叠。同步高度缩略图和大图；平面画布拖移、等比缩放、旋转、水平/垂直/双向居中，显示投影外框边距，实际孔/边界以几何预览为准；更换目标面保留导图参数。AI用reliefWizard get/source/handoff/parameters/position/align操作同一草稿，handoff返回reliefId和毫米params并关闭编辑器释放任务，prepareOperation缺参补答后applyPreparedOperation一次；readRelief includeData:false可避免高度大数组往返。先读api.pattern-machining、planPatternMachining区分意图；新创建params.machiningIntent保存加工意义，readRelief显式sourceInterpretation。恒深文字/图案走LOGO，灰度只用于作者高度图。files.register图像，readRelief生成独立轮廓regions与高度values；run add relief显式faceId/refs/尺寸/高度/位置、values/regions/surfaceMode/source。surfaceMode=flat为精确平顶，smooth为轮廓内平滑起伏，背景保留原面。支持分层.relief.json及layers显式高度、strokes开放刻线和curveToleranceMm曲线公差；UI逐层编辑高度和方向，API feature.edit修改layers。柱面须point、角宽≤90°、angleDeg=0。旧无regions工程保留原基底层语义。预览后提交，getState.bodies[].reliefReport回读背景、表面方式与实际材料变化。"
  },
  "reliefShoulder": {
    "tools": [
      "reliefShoulder"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "remove": {
    "tools": [
      "feature.remove"
    ],
    "method": "execute",
    "usage": "args:{bodyIds}；删除当前实体。"
  },
  "replaceSurfacePatch": {
    "tools": [
      "replaceSurfacePatch",
      "queryGeometry",
      "preview.start",
      "preview.commit"
    ],
    "method": "execute",
    "usage": "refs[0] 是原实体，选择待换面及独立替换面。校验外圈、孔圈及缝合后的有效封闭实体。"
  },
  "revolve": {
    "tools": [
      "revolve",
      "profileRevolve"
    ],
    "method": "execute",
    "usage": "已画轮廓使用 profileRevolve，refs为截面及可选加工目标；旧尺寸模式使用 revolve。显式世界轴与角度，读取当前卡。"
  },
  "rotationSweep": {
    "tools": [
      "rotationSweep",
      "queryGeometry",
      "preview.start",
      "preview.commit"
    ],
    "method": "execute",
    "usage": "路径沿底层参数方向，第一截面端点须在路径起点，可加第二截面在终点。由中心、参考轴与当前路径点建立局部标架。保持径向长度或随半径缩放。路径不能触轴。输出独立面。"
  },
  "scultaPart": {
    "tools": [
      "scultaPart"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "sewFaces": {
    "tools": [
      "sewFaces"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "shell": {
    "tools": [
      "shell"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "sketchProfile": {
    "tools": [
      "sketchProfile"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "slopeContinue": {
    "tools": [
      "slopeContinue",
      "analyzeSlopeContinue",
      "preview.start",
      "preview.commit"
    ],
    "method": "execute",
    "usage": "半坡续面闭合实体：沿原边界缝合并核对孔区及下降截面。预览后提交，或用 feature.add slopeContinue。"
  },
  "slot": {
    "tools": [
      "slot"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "smoothTransition": {
    "tools": [
      "smoothTransition"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "spatialSpline": {
    "tools": [
      "spatialSpline",
      "feature.edit",
      "queryGeometry",
      "preview.start",
      "preview.commit"
    ],
    "method": "execute",
    "usage": "拖动或增删的点用世界 XYZ 提交，精确顶点保留绑定。开放插值支持 endpointTangents。分段控制用 pointTangents、weights 和 linearSegments，边上用 parameter、面上用 uv。多点对齐传调整后的坐标，正式曲率梳用 surfaceAnalysis。已有样条用 feature.edit 修改。"
  },
  "sphere": {
    "tools": [
      "sphere"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "split": {
    "tools": [
      "split"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "splitCurve": {
    "tools": [
      "splitCurve",
      "queryGeometry",
      "preview.start",
      "preview.commit"
    ],
    "method": "execute",
    "usage": "沿原边参数方向按弧长比例或毫米切分。可选相交边，清空位置只按交点切。回读各段长度和总长。check=strict 拒绝重叠区间，intersections 区分 crossing 横交和 tangent 相切。省略 check 或 legacy 保留旧版行为。"
  },
  "splitSurface": {
    "tools": [
      "splitSurface",
      "queryGeometry",
      "preview.start",
      "preview.commit"
    ],
    "method": "execute",
    "usage": "选一张面，在参数范围内固定 U 或 V 沿等参线切分。位置须介于 0 和 1。开放样条面沿原有 UV 裁剪环分割，并在原曲面支撑上生成子面。保留内孔的裁剪边界，回读面数与总面积。每段裁剪后的等参线须形成独立、完整的分界。切线被内核合并或仅部分切开时拒绝结果。"
  },
  "subdBody": {
    "tools": [
      "subdBody"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "surfaceBridge": {
    "tools": [
      "surfaceBridge",
      "queryGeometry",
      "preview.start",
      "preview.commit"
    ],
    "method": "execute",
    "usage": "分别给定两条边与所属邻面、端点配对和 G0/G1/G2。多段边链给 a/b 的 edgeIds、faceId、refIndex、continuity，按边链行进顺序每侧 1–16 段，pairing=auto 或明确 direct/reverse，闭环要求光顺。读 freeformReport.seamQuality 核对覆盖率和所请求等级。sectionBlend 用指定厚度轴和两端比例连接卷面与主面，复核横向反弯。普通双来源桥按原对象恢复可确认的直边、开放圆弧或非周期 B 样条边。sharedTrim 使用两张选定邻面的同一共边与毫米退让，回读 freeformReport.seamQuality。两张独立 B 样条面可沿等参边单边匹配，带孔单跨四边面还支持一条单调修剪弧，孔圈须完全在影响带外，a、b 同级，传 match:{strength:1,influenceMm:2}，不传 tension 或 sharedTrim，读回 before、after、protectedDriftMm。双边增加 match.opposite={edgeId,target,pairing}，两侧不重叠。非等参域先选裁剪弧再选固定对边，第三面边须能按相同参数平移对应。检查 boundaries 与 trim。"
  },
  "surfaceFairing": {
    "tools": [
      "surfaceFairing",
      "getState",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "history.undo",
      "files.export"
    ],
    "method": "execute",
    "usage": "选择按原坐标直接导入的 STEP 闭合实体，载入源件 SHA-256 绑定的 Z 位移场 JSON。feature.add op=surfaceFairing，refs:[bodyId]，params 为修顺配方。可用 preview.start 预览并提交，getState.bodies[].surfaceFairingReport 读取拟合、圆柱孔柱与轮廓回执。"
  },
  "surfaceFill": {
    "tools": [
      "surfaceFill",
      "getState",
      "queryGeometry",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "history.undo",
      "files.export"
    ],
    "method": "execute",
    "usage": "曲面 → 约束填充曲面。feature.add 的参数支持解析椭圆平面、坐标/顶点闭环或模型边闭环、可选内点和导向边、G1/G2 支持面以及输出厚度。refs 按约束的 refIndex 对应当前对象。预览和 getState.bodies[].surfaceFillReport 都可回读实际误差。"
  },
  "surfaceSculpt": {
    "tools": [
      "surfaceSculpt",
      "getState",
      "queryGeometry",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "history.undo",
      "files.export"
    ],
    "method": "execute",
    "usage": "在精确 B 样条面上拖动推压，也可点选或圈区，feature.add op=surfaceSculpt，refs:[bodyId]，params 包含 faceId、scope 世界坐标、方向及影响范围。推压需要非零带符号位移。strategy=fair 可省略 amountMm 或传 0 以使用光顺强度，正值用于限幅。预览后应用，读 surfaceSculptReport 核对实际变化和锁边。点选可附 scope.pickRay 的世界 originMm、direction，用真实面求交，核对 pick、quality.improved、protectedBoundary 和缺样数。"
  },
  "surfaceTrim": {
    "tools": [
      "surfaceTrim"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "sweep": {
    "tools": [
      "sweep",
      "profileSweep"
    ],
    "method": "execute",
    "usage": "已画轮廓使用 profileSweep，refs=[截面,开放精确路径,可选加工目标]；截面须在路径起点平面。旧折线尺寸模式使用 sweep。"
  },
  "tap": {
    "tools": [
      "tap",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "feature.edit",
      "history.undo",
      "history.redo",
      "getState"
    ],
    "method": "execute",
    "usage": "实体加工→攻牙。查询当前平面 faceId 与孔中心世界 point，refs 指定实体，params:{faceId,point,threadSize:M2/M2.5/M3,depthMm}；沿内法向加工真实盲牙孔。预览再提交，threadReport 读回规格、螺距、方向和深度；失败不改变工程。"
  },
  "thickenFace": {
    "tools": [
      "thickenFace"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "thread": {
    "tools": [
      "thread"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "torus": {
    "tools": [
      "torus"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "transform": {
    "tools": [
      "transform"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "union": {
    "tools": [
      "union"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "variableBridge": {
    "tools": [
      "variableBridge",
      "queryGeometry",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "feature.edit",
      "getState"
    ],
    "method": "execute",
    "usage": "两侧各选一条开放边和该边所属的支撑面。maxAngleDeg 只统计要求切向的边，G0 单侧和双侧 G0 的汇总均返回 null。G0 默认同向配对时会对齐反向的平行直边，pairing 回读第二侧方向和是否自动对齐。按第一边参数顺序为两侧分别填 1–9 个等距站位的张力（0.1 至 2）。自动模式比较三个整体倍率后保留评分最低的结果。可选 localWeights 每行输入中心参数、半宽、第一侧及第二侧倍率，最多 8 行。半宽至少 1/16，区间须在 0–1 内，倍率及加权后张力均为 0.1–2。startGuideMm 和 endGuideMm 分别固定第一边起点、终点所在横截面在参数 0.5 的世界坐标，可单独输入。midGuides 每行 [t,X,Y,Z] 固定跨向 v=0.5 的世界坐标（mm），最多 8 行。t 沿第一边从起点到终点严格递增，须在 0 与 1 之间，例如 0.237,9.156,4,0.85。重复 t 拒绝，留空维持原行为。controls.midGuides 回读实际点与误差。所有模式均按采样检查截面折返和内部退化，controls 回读采样数、推进、按边界速度归一化的最小雅可比及端部定位误差。输入局部倍率或定位点时，成品接界也须达到请求等级。seamQuality 含两条真实裁剪边的四个端点及横向法曲率采样。 按查询结果显式传 refs 和边面序号。编辑保留来源。预览读 preview.scope，应用读 freeformReport。"
  },
  "vectorProfile": {
    "tools": [
      "vectorProfile"
    ],
    "method": "execute",
    "usage": "feature.add；按工具卡传显式 params/refs，或 run 的 add。"
  },
  "waterlines": {
    "tools": [
      "waterlines",
      "queryGeometry",
      "preview.start",
      "preview.commit"
    ],
    "method": "execute",
    "usage": "按世界坐标原点、截面法向与各层有符号距离（mm）求交。读取各层段数，未命中层为 0。"
  },
  "wrapCurveOnFace": {
    "tools": [
      "wrapCurveOnFace",
      "queryGeometry",
      "preview.start",
      "preview.commit"
    ],
    "method": "execute",
    "usage": "将共面图案边按 uvBox 贴到裁剪面，核对每条线包覆前后的长度变化。"
  },
  "heightfieldSculpt": {
    "tools": [
      "feature.edit",
      "meshHeightfieldRelief",
      "history.undo",
      "history.redo",
      "getState"
    ],
    "method": "execute",
    "usage": "在高度图浮雕的采样网格上用笔刷精修（抬高/压低/平滑/压平，半径、强度、目标高度）；笔画按顺序存入 params.sculpt，重建确定，撤销用 history.undo 或删除最后一笔。"
  },
  "meshReconstructionAction": {
    "tools": [
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "feature.add",
      "spatialSpline"
    ],
    "method": "execute"
  },
  "reliefTopologyUpgrade": {
    "tools": [
      "prepareReliefTopologyUpgrade",
      "feature.edit",
      "getState"
    ],
    "method": "execute",
    "usage": "只读预览策略差异后按同修订明确应用；不改设计尺寸、不静默迁移旧工程。"
  },
  "selectTool": {
    "tools": [
      "setView",
      "selectRectangle",
      "preview.cancel"
    ],
    "method": "setView",
    "usage": "实体模式左键拖框选，左向右全包含、右向左相交，Shift/Ctrl追加，Escape取消；Alt+左键保留旋转。selectRectangle 显式指定当前视口 0..1 矩形，分屏须用 view 指定可见的 front、top、right 或 perspective。相交模式处理近远裁剪面，仍按对象投影包围框判定。"
  },
  "quickDrawing": {
    "tools": [
      "getState",
      "createDrawing",
      "exportDrawing",
      "files.download"
    ],
    "method": "createDrawing",
    "usage": "选择1–40个bodyIds，创建精确三视图及最多3个截面；当前纸张、图名、选中尺寸、drawingId和导出状态由 getState.fields:[\"inspection\"] 的 quickDrawing 回读；按同一 ID 导出 PDF/JPG/DXF/SVG，下载走 files.download。DWG暂不可用。"
  },
  "drawingCreate": {
    "tools": [
      "createDrawing"
    ],
    "method": "createDrawing",
    "usage": "与快速出图生成按钮相同；projection first/third，sections为plane/offset数组。"
  },
  "drawingExport": {
    "tools": [
      "exportDrawing",
      "files.download"
    ],
    "method": "exportDrawing",
    "usage": "drawingId、format、paper、title、disabledDimensions；返回generated资源，再files.download/write。"
  },
  "alignTool": {
    "tools": [
      "planAlignment",
      "body.align"
    ],
    "method": "execute",
    "usage": "显式指定移动bodyIds和target、世界轴、对齐位置和group。查看位移与应用都按需读取参与对象的正式几何范围。"
  },
  "floorSelected": {
    "tools": [
      "transform"
    ],
    "method": "execute",
    "usage": "transform 参数 align:{axis:\"z\",to:\"min\",valueMm:0}，省略placement；每次重建按当前精确包围盒落地，body.alignmentReport读回实际位移。可撤销。"
  },
  "alignBodies": {
    "tools": [
      "body.align"
    ],
    "method": "execute",
    "usage": "一次事务对齐；target.kind为body/origin/anchor/point；基准件不能同时被移动。与 planAlignment 使用相同的精确范围及位移。按移动件数新增特征，超过工程2000特征或当前工程容量上限返回SIZE_LIMIT且不提交。"
  },
  "alignmentPlan": {
    "tools": [
      "planAlignment"
    ],
    "method": "planAlignment",
    "usage": "只读回每个移动件的世界坐标delta，便于先核对。"
  },
  "restoreHistory": {
    "tools": [
      "getHistory",
      "history.restore"
    ],
    "method": "execute",
    "usage": "读取getHistory的stateId后通过history.restore一键恢复完整工程；不能使用当前特征序号替代状态ID。导入资源在保留状态间共享，全部保留状态不再引用后才回收；bytes仅为历史基线和差量大小。"
  },
  "round": {
    "tools": [
      "round",
      "preview.start",
      "preview.update",
      "preview.cancel",
      "preview.commit",
      "feature.edit"
    ],
    "method": "execute",
    "usage": "统一圆润：edgeIds、faceIds 或 allEdges:true 三选一。界面可选择边缘、面（平面或曲面）完整边界或「整个实体」；只选中实体时等于 allEdges:true（全部锐边）。faceIds 解析完整外边及孔边，最多1000条边，scope读回实际范围，只支持边缘模式。没有锐边返回 NO_CHANGE；失败报告 blendReport.maxFeasibleRadiusMm 建议半径，不自动应用。边缘用 strength 或原值 radiusMm；按面自动大小参考侧壁深度，不用最短碎边。端头用自动推荐或 depthMm。鼠标拖动截面手柄等价 preview.update 修改 depthMm；松手预览一次。查看原形等价 preview.cancel，返回预览用 preview.start。必须核对范围后提交；不自动填孔或修来源轮廓。"
  },
  "fillet": {
    "tools": [
      "fillet",
      "feature.edit",
      "preview.start",
      "preview.update",
      "preview.commit",
      "preview.cancel"
    ],
    "method": "execute",
    "usage": "平背件凹立壁可指定 wallRadiiMm，与 edgeIds 一一对应，第一项等于 radius，返回 blendReport.wallSegments。标准数值圆角：查询当前实体边或面，feature.add op=fillet，refs:[当前实体ID]，params:{radius:明确半径mm,edgeIds:[当前边号]}。也可明确 faceIds；单面＝其完整边界（平面或曲面）；多面仅处理公共锐边时设置 sharedFaces:true；edgeIds 与 faceIds 可同时给出（并集）；allEdges:true 处理整个实体，不能与其它范围同用；界面只选实体时默认勾选整个实体。可先预览再提交，也可直接应用；历史 feature.edit 修改 radius 从来源重建。返回 blendReport 的 status、processedEdgeIds、failedEdgeIds、remainingSharpEdgeIds、radiusPerEdge、skippedTangentEdgeIds、expandedEdgeIds、attempts 与 maxFeasibleRadiusMm；验收要求所选边全部变圆、整件不留锐边，否则不提交（不会部分成功）。失败报告给出 failureReason 与经实际试算的 maxFeasibleRadiusMm（仅建议；radiusFallback:\"maxFeasible\" 才应用）。无锐边返回 NO_CHANGE。无需自动打磨参数或求解相关网络。"
  },
  "rounding": {
    "tools": [
      "rounding",
      "feature.edit",
      "preview.start",
      "preview.update",
      "preview.commit",
      "preview.cancel"
    ],
    "method": "execute",
    "usage": "先查询当前来源实体的锐边。自动打磨使用 specVersion:3 和 scope:{kind:edges,edgeIds:[当前边号]}；不需要 sizeMm。可选 strength 为 (0,1] 比例，默认 1。默认 expand:\"none\" 只打磨所选边；只有连同相连锐边网才能完成时返回 SCOPE_EXPANSION_REQUIRED 并列出 proposedExpandedEdgeIds，设置 expand:\"network\" 才允许扩展；先核对预览 roundingReport.region 的 sourceBodyId、requestedEdgeIds、expandedEdgeIds 和 affectedFaceIds，再提交同一份预览。feature.edit 修改 strength 从上游重新求解。旧 specVersion:1/2 特征按原参数与语义重算，不能转换为打磨。"
  },
  "roundEnd": {
    "tools": [
      "roundEnd",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "feature.edit"
    ],
    "method": "execute",
    "usage": "先选端部边；传 edgeIds、axis、direction、profileAxis、depthMm。preview.start 核对整个端头替换范围及 endRoundingReport 中保留折痕、长度与材料变化，再 preview.commit。历史改参从来源重建。"
  },
  "pathEdit": {
    "tools": [
      "getState",
      "inspectProfile",
      "feature.edit"
    ],
    "method": "execute",
    "usage": "getState({fields:[\"inspection\"]}) 读 profile 草稿、吸附点与精确连线。选择明确的 sketchProfile 原始路径，修改完整 params 后 feature.edit 提交；保留原 placement，重建后续特征。编辑器支持端点、长度/角度、删除段、闭合和线框输出。"
  },
  "pathTrim": {
    "tools": [
      "prepareProfileEdit",
      "feature.edit"
    ],
    "method": "prepareProfileEdit",
    "usage": "选择 sketchProfile 来源；prepareProfileEdit mode=trim 明确 entityId、targetId、endpoint、candidateId，再 feature.edit 提交完整 profile。"
  },
  "pathExtend": {
    "tools": [
      "prepareProfileEdit",
      "feature.edit"
    ],
    "method": "prepareProfileEdit",
    "usage": "选择 sketchProfile 来源；prepareProfileEdit mode=extend 沿原解析曲线延伸至明确交点，feature.edit 提交。"
  },
  "pathFillet": {
    "tools": [
      "prepareProfileEdit",
      "feature.edit"
    ],
    "method": "prepareProfileEdit",
    "usage": "主视图选同一轮廓两条相邻直边；prepareProfileEdit mode=fillet、bodyId、edgeIds、radiusMm、arcId；feature.edit 编辑返回的 sourceFeatureId，提交 profile。选边先后不限。"
  },
  "pathTrimCircle": {
    "tools": [
      "prepareProfileEdit",
      "feature.edit"
    ],
    "method": "prepareProfileEdit",
    "usage": "选择 sketchProfile 来源；prepareProfileEdit mode=trimCircle，明确两个交点与 keepSide，再 feature.edit 提交。"
  },
  "vectorImport": {
    "tools": [
      "readVector",
      "connectVector",
      "sketchProfile"
    ],
    "method": "readVector",
    "usage": "选择文件或粘贴矢量文本，框选完整轮廓；connectVector 诊断和组环，人工生成按钮与 AI 的 sketchProfile 共用命令服务及事务校验。人工按钮只提交本面板已验证的轮廓，失败保留原工程。"
  },
  "modelLibraryEdit": {
    "tools": [
      "getModelLibrary",
      "updateModelLibrary"
    ],
    "method": "updateModelLibrary",
    "usage": "快捷工具定义由软件内置。getModelLibrary读取revision；updateModelLibrary只允许move（id,index）或restore恢复默认顺序；不修改工具定义或工程。"
  },
  "rectBadge": {
    "tools": [
      "template.rectBadge",
      "quickModel",
      "run",
      "feature.edit",
      "measure"
    ],
    "method": "run",
    "usage": "快捷模型→底片→牌仔（牌子／方牌）。run的add步骤：op:quickModel、params.kind:rectBadge；length长X、width宽Y、cornerRadius轮廓R（0直角）、thickness厚Z、frontChamfer正面Z=厚度倒角、backChamfer反面Z=0倒角，单位mm；倒角0关闭，独立控制单/双面。getTool读取同源字段和说明，measure/getState读回实体，feature.edit修改同一历史。"
  },
  "quickModelFavorites": {
    "tools": [
      "setView",
      "getQuickModelUsage"
    ],
    "method": "setView",
    "usage": "兼容旧快捷入口；setView({context,workspace:\"library\"})打开同一快捷模型工具，频率仍可getQuickModelUsage只读。"
  },
  "reference.setWorkFrame": {
    "tools": [
      "reference.setWorkFrame"
    ],
    "method": "execute",
    "usage": "完整 context、idempotencyKey；args 指定 origin 和单位 quaternion。"
  },
  "reference.resetWorkFrame": {
    "tools": [
      "reference.resetWorkFrame"
    ],
    "method": "execute",
    "usage": "args.scope 为 position、orientation 或 all。"
  },
  "reference.setLocked": {
    "tools": [
      "reference.setLocked"
    ],
    "method": "execute",
    "usage": "args.locked 为布尔值。"
  },
  "anchorDrag": {
    "tools": [
      "reference.setWorkFrame"
    ],
    "method": "execute",
    "usage": "UI 中约束拖动参考锚点，松手仅更新任务草稿；用户点击应用后提交一次 reference.setWorkFrame。"
  },
  "anchorVisibility": {
    "tools": [
      "setView"
    ],
    "method": "setView",
    "usage": "参考锚点呼吸球显隐为本地 UI 偏好，不改变工程、固定原始坐标或几何 revision。"
  },
  "viewportExperience": {
    "tools": [
      "setView",
      "capture",
      "getState",
      "surfaceAnalysis",
      "selectRectangle",
      "queryGeometry",
      "measure",
      "measureRelation",
      "run"
    ],
    "method": "setView",
    "usage": "扫光 lightSweep、分屏、书签、产品柔光 render.studio、接缝实测后定位和返回 seamLocation、同机位对照（capture 传 comparisonSlot 读历史画面）和空闲绘制使用 setView({context,experience:{action,...}})，getState().view.experience 回读。直线用 sketchProfile，量测使用 measure 和 measureRelation。"
  },
  "temporaryDisplay": {
    "tools": [
      "setView"
    ],
    "method": "setView",
    "usage": "temporaryDisplay 为 selectedOnly/transparentOthers/normal；只改临时显隐，不改变工程持久隐藏列表。"
  },
  "occlusionCandidates": {
    "tools": [
      "queryGeometry",
      "setView"
    ],
    "method": "queryGeometry",
    "usage": "人工 Alt+单击读取当前视线候选；AI 按精确几何 queryGeometry 取得明确 body/face/edge 引用，不依赖最前方网格。"
  },
  "commandSearch": {
    "tools": [
      "searchTools"
    ],
    "method": "searchTools",
    "usage": "全局命令搜索使用现有工具名称与 ID；AI 可直接 searchTools，不需打开对话框。"
  },
  "reference.snapNearest": {
    "tools": [
      "queryGeometry",
      "reference.setWorkFrame"
    ],
    "method": "execute",
    "usage": "查询选定 CAD 边的精确端点、弧长中点与解析圆心，明确选中一个候选后提交工作基准。"
  },
  "reference.alignSelectedFace": {
    "tools": [
      "queryGeometry",
      "reference.setWorkFrame"
    ],
    "method": "execute",
    "usage": "选定当前精确平面面片，读取法向；以当前工作 X 作为面内方向，确认后更新工作基准方向。"
  },
  "renderQuality": {
    "tools": [
      "setRenderQuality",
      "getState"
    ],
    "method": "setRenderQuality",
    "usage": "显式 quality=draft/standard/fine/ultra；getState().renderQuality 读公差、三角面数，bodies[].displayReport.edgeSampling 读边线采样和受限边，不修改 BRep。"
  },
  "downloadResource": {
    "tools": [
      "files.download"
    ],
    "method": "files.download",
    "usage": "使用生成回执的 resourceId 重试下载；不重新生成或清除 dirty。"
  },
  "reliefDesign": {
    "tools": [
      "reliefDesignFit",
      "prepareReliefDesignRelief",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "reliefDesignReference",
      "files.register",
      "files.read",
      "files.release",
      "reliefDesignField",
      "meshHeightfieldRelief",
      "document.reliefDesign",
      "getState",
      "history.undo",
      "history.redo",
      "files.save",
      "files.open"
    ],
    "method": "execute",
    "usage": "数值B样条折叠卡经reliefDesignFit fit/get/cancel显式控制mode/controlColumns/controlRows/controlMaxMm/acceptanceToleranceMm，只拟合已保存并求解的当前草稿，回读训练/独立/保护采样误差与基函数锁定证据，不等于BRep加工；人工毫米设计约束：支撑、孔/保护区域和高度点；局部编辑折叠卡通过完整draft.fieldSettings.edits按顺序新增/更新/移除raise/lower/flatten/smooth，明确中心XY/半径/量或目标高mm及强度，与当前有效表单一并事务保存，未入列笔画禁止其他保存覆盖；完整draft保存当前工程，expectedDraftRevision避免覆盖，getState include:[reliefDesigns]回读；reliefDesignField求解/取消/残差读回，candidate保留采样圆/矩形、孔和作者保护基线，再feature.add实际提交rawMesh；原图通过reliefDesignReference从登记资源attach/detach/get/resource，保存原始字节及历史引用，不从亮度推断高度。"
  },
  "reliefSculpt": {
    "tools": [
      "sampleReliefHeight",
      "prepareReliefSculpt",
      "feature.edit",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "history.undo"
    ],
    "method": "prepareReliefSculpt",
    "usage": "浮雕历史属性→浮雕精修；独立毫米域用 patch:{id,domainMm,samples,protectionMm}，域内增量独立保存，边界两排固定；实际柱面及邻层预览用 preview.start args:{featureEdit:{featureId,params}}，再 preview.commit/cancel；patchId 对应独立域吸取。prepareReliefSculpt({context,featureId,strokes,draft?})只读返回params.sculpt；检查canCommit/blockers后feature.edit提交。笔刷raise/lower/smooth/flatten/fill/scrape/sharpen/restore/mask/unmask，hardness为0–1、symmetry为none/x/y/xy，局部points为[-.5,.5]，radiusMm/amountMm/targetMm为毫米，strength为0–1。工程保存原始高度及deltaMm/mask；关闭/切层暂存草稿、应用当前层一次撤销；Alt吸取对应sampleReliefHeight({context,featureId,point,draft?})，返回targetMm可给flatten，quantity区分height/depth，与UI共用采样；轮廓外或孔内失败RELIEF_SAMPLE_OUTSIDE；预览旋转缩放不改模型。"
  },
  "suppressFeature": {
    "tools": [
      "feature.edit",
      "getState",
      "history.undo",
      "history.redo"
    ],
    "method": "execute",
    "usage": "feature.edit 传 featureId、params:{} 和 suppressed 布尔值。按依赖暂停与恢复，保留参数。getState 传 include:[\"features\"]、featureIds:[id]、featureFields:[\"impact\",\"suppressionState\"] 读取上游、直接下游、全部依赖和阻断源。再核对回执 suppression。"
  },
  "editSubdCage": {
    "tools": [
      "subdBody",
      "prepareCageEdit",
      "preview.start",
      "preview.commit",
      "preview.cancel",
      "feature.edit",
      "getState",
      "getHistory",
      "getDebugReport"
    ],
    "method": "execute",
    "usage": "subdBody 新建光滑笼优先 exactRegular。通过 detailLayer.petals 分瓣调整，offsets 按父面记录局部位移，enabled 开关细节，protect 选择保护带；读 subdApproximation.detailLayer.protection 的实际偏移。adaptiveSmooth 增加每边 51 点法向检查，adaptiveStrict 超过目标会拒绝。读取 conversion.seams.dense 的 maxAngleDeg、missingSamples 与最差世界坐标点，未达标时检查 conversion.adaptive.warning。原 conversionMode=adaptive 按 fittingTolerance 检查最终采样偏差，读取 conversion.adaptive。prepareCageEdit 读取控制笼或试算软选、拓扑和笔刷，用返回的 featureEdit 预览后提交。压平用 flatten 与 planeNormal，收缩用 pinch，mirror 指定 axis 和 offsetMm，protectCreaseVertices 保护锐边端点。getState({fields:[\"inspection\"]}) 的 inspection.cage 读取局部草稿、软权重、笔刷预览和世界显示点。getState 回读实体 subdApproximation 与最终偏差的世界坐标。"
  },
  "spatialLine": {
    "tools": [
      "sketchProfile",
      "run",
      "getState",
      "queryGeometry",
      "history.undo"
    ],
    "method": "run",
    "usage": "路径 → 导入与绘制 → 空间直线。分屏时在同一子视口内取点，跨窗点击取消本段。点选或用世界/工作坐标定义线段；每段通过 sketchProfile 提交。AI 按世界端点构造放置平面和局部直线，走 run add sketchProfile。getState.fields:[\"inspection\"].spatialLine 回读人工草稿和读数，geometry 用 queryGeometry 验证端点。"
  },
  "inspectSurfaceQuality": {
    "tools": [
      "surfaceAnalysis",
      "getState"
    ],
    "method": "surfaceAnalysis",
    "usage": "通过 mode=draft/rainbow/isophote、direction 和 probe 检查拔模及倾角。mode=zebra 显示指定对象的斑马纹，或 mode=comb 对当前 edgeId 取样曲率。ruledSections 用 faceIds 和 zLevelsMm 读直纹面水平截线自交。edgeAudit 按整个对象做严格边面检查，按失败面或所选 edgeId 定位超差，samples 控制采样数。pathNormals 检查选面上的实际法向测线，seams 检查实面接界，传 sideAt 可选复查位置，inspection.surfacePanel 读当前面板，edges[].sideCheck 读两面延伸方向与同侧折返线索，continuity 返回采样间隙 mm、法向夹角 °、横向法曲率差 mm⁻¹、最差位置及缺测原因。mode=clear 清除视图分析。"
  },
  "inspectWallThicknessMap": {
    "tools": [
      "surfaceAnalysis",
      "getState"
    ],
    "method": "surfaceAnalysis",
    "usage": "通过 mode=thickness 在指定实体的面上采样，读取各测点与最薄测点，可设置薄壁阈值，inspection.surfacePanel 读当前输入、状态和结果。"
  },
  "inspectSlopeContinue": {
    "tools": [
      "analyzeSlopeContinue",
      "slopeContinue",
      "preview.start",
      "preview.commit",
      "preview.cancel"
    ],
    "method": "analyzeSlopeContinue",
    "usage": "输入接缝世界锚点与下降方向；旧缝消失回读 matched:false；预览/应用走 slopeContinue。"
  },
  "analyzeSlopeContinue": {
    "tools": [
      "analyzeSlopeContinue",
      "slopeContinue"
    ],
    "method": "analyzeSlopeContinue",
    "usage": "半坡续面分析；matched:false 表示旧缝无匹配。"
  },
  "surfaceAnalysis": {
    "tools": [
      "surfaceAnalysis"
    ],
    "method": "surfaceAnalysis",
    "usage": "用当前 revision 的 bodyId、edgeId 或 faceIds 调用显式检查模式。showInView:false 只回读数值；clear 清除图层。"
  },
  "precisionSettings": {
    "tools": [
      "setDisplayPreferences"
    ],
    "method": "setDisplayPreferences",
    "usage": "全局 themeColor 与 snapThresholdMm 在当前浏览器持久化。"
  },
  "themeSettings": {
    "tools": [
      "setDisplayPreferences"
    ],
    "method": "setDisplayPreferences",
    "usage": "全局 themeColor 与 snapThresholdMm 在当前浏览器持久化。"
  },
  "snapSettings": {
    "tools": [
      "setDisplayPreferences"
    ],
    "method": "setDisplayPreferences",
    "usage": "全局 themeColor 与 snapThresholdMm 在当前浏览器持久化。"
  },
  "languageSettings": {
    "tools": [
      "setView"
    ],
    "method": "setView",
    "usage": "language:zh/en。"
  },
  "agentGuide": {
    "tools": [
      "connect",
      "getTools",
      "readDocs"
    ],
    "method": "connect",
    "usage": "设置→Agent 配置为软件配置弹窗；兼容setView({context,workspace:\"agent\"})打开，workspace:\"modeling\"关闭；getUILayout().current.agentSettingsOpen读回。connect({queries,includeContracts:true}) 返回当前 canExecute/blockers、requestContext 与完整卡；属性未应用时带 UI_TASK_ACTIVE 和 manualTask，getState.fields:[\"inspection\"].propertyDraft 读回当前属性输入；onboarding 提供首次连接步骤、本地安装包和真实操作路由；readDocs({docId:\"api.connection\"}) 说明宿主能力检查。knownHashes 只缓存完整工具卡，不缓存实体身份。"
  },
  "agentPanel": {
    "tools": [
      "getAgentPanel",
      "configureAgentPanel",
      "setAgentPanel",
      "getUILayout",
      "setView"
    ],
    "method": "setAgentPanel",
    "usage": "configureAgentPanel({context,url})保存助手页面地址；setAgentPanel({context,visible:true/false})接入当前工程或退出并解锁。Agent入口及连接成功自动focus:true、toolbar:false；退出恢复原布局，活动任务保留并在完成后进入专注。getAgentPanel和getUILayout读回连接及布局。工程、历史、相机和dirty保留。"
  },
  "logoFileSettings": {
    "tools": [
      "getLogoConverter",
      "setLogoConverter"
    ],
    "method": "setLogoConverter",
    "usage": "仅设置标志识别的文件转换地址。"
  },
  "localCalculation": {
    "tools": [
      "getLocalCalculation",
      "setLocalCalculation"
    ],
    "method": "setLocalCalculation",
    "usage": "设置本地计算提醒时间，单位毫秒，范围 1000–600000。"
  },
  "metalMaterials": {
    "tools": [
      "getMetalMaterials",
      "setMetalMaterials"
    ],
    "method": "setMetalMaterials",
    "usage": "渲染设置→金属材质参数列表。getMetalMaterials返回当前configuration与defaults；setMetalMaterials整份配置应用/新增/删除/恢复。导出读取configuration，导入传相同JSON；不接受脚本。"
  },
  "displayPreferences": {
    "tools": [
      "setDisplayPreferences"
    ],
    "method": "setDisplayPreferences",
    "usage": "渲染设置使用 setDisplayPreferences，应用后取消选择以查看效果；LOGO 转化为独立入口。"
  },
  "panels": {
    "tools": [
      "setView"
    ],
    "method": "setView",
    "usage": "panels:{left:boolean,right:boolean}；getState().view.panels 读状态。"
  },
  "workspace": {
    "tools": [
      "setView",
      "getUILayout"
    ],
    "method": "setView",
    "usage": "workspace:modeling返回画布、library打开非全屏浮动快捷模型菜单，显隐设置保持不变；兼容agent打开设置弹窗，非独立工作区；toolbar:boolean、focus:boolean、libraryMode:cards/list；getState().view.workspaceLayout 的 modelLibraryOpen/modelLibraryPresentation 与显隐读回；关闭或Esc等价workspace:modeling。活动草稿先结束，预览先取消。"
  },
  "modelLibrary": {
    "tools": [
      "getModelLibrary",
      "updateModelLibrary",
      "resolveModelLibrary",
      "getUILayout",
      "setView",
      "quickModel",
      "run"
    ],
    "method": "updateModelLibrary",
    "usage": "固定快捷工具目录。getModelLibrary读取字段、范围与执行参数；resolveModelLibrary解析用户参数后run/add。updateModelLibrary仅move/restore显示顺序。缩略图与尺寸指示图为预制静态资源。"
  },
  "moveTool": {
    "tools": [
      "setView",
      "transform"
    ],
    "method": "setView",
    "usage": "setView({context,gizmo:\"translate\",selectedIds?,translationAxes?}) 开启鼠标移动；默认 xyz。设为 xy 时隐藏 Z 手柄并锁定 Z。getState().view.transform 读轴约束、可拖状态与 blocker；精确移动用 transform 的显式 params/refs，经 execute 或 run 提交。"
  },
  "rotateTool": {
    "tools": [
      "setView",
      "transform"
    ],
    "method": "setView",
    "usage": "setView({context,gizmo:\"rotate\",selectedIds?}) 开启单对象鼠标旋转。getState().view.transform 读可拖状态；精确旋转用 transform，显式指定角度、轴与中心，不依赖 UI 选择。多对象分别用 run 的 transform 步骤，atomic=false。"
  },
  "copySelection": {
    "tools": [
      "copySelection"
    ],
    "method": "copySelection",
    "usage": "context、bodyIds，读 getState().view.clipboard。"
  },
  "pasteSelection": {
    "tools": [
      "pasteSelection"
    ],
    "method": "pasteSelection",
    "usage": "context、idempotencyKey；整体底面中心放在锚点。粘贴按对象新增特征，共用2000特征及当前工程容量检查，超限不提交。"
  },
  "replaceExactImport": {
    "tools": [
      "files.import"
    ],
    "method": "files.import",
    "usage": "文件 → 替换所选导入件。限定无下游引用的独立 STEP/BRep 导入特征。"
  },
  "importAtFrame": {
    "tools": [
      "files.register",
      "files.inspectInsert",
      "files.import",
      "preview.start",
      "preview.commit",
      "preview.cancel"
    ],
    "method": "files.import",
    "usage": "登记 WebCAD、STEP/BRep、STL 或 typed mesh 原件并插入当前工程。STL 明确指定单位。.webcad 支持 assembly/parts、统一比例与坐标架。files.inspectInsert 只读来源尺寸。保留源坐标使用 world 与 model-origin。Sculta 读取单位和零件列表，files.import partIds 可选件，也可在同一工程修订预览、应用或取消。"
  },
  "restoreRecovery": {
    "tools": [
      "recoverUnsaved"
    ],
    "method": "recoverUnsaved",
    "usage": "文件→恢复未保存工程。recoverUnsaved({context})只读取副本元数据；apply:true须指定返回的checkpoint，未保存工程默认拒绝替换，明确unsaved:discard后恢复。启动不查询或弹出恢复。"
  },
  "new": {
    "tools": [
      "files.new"
    ],
    "method": "files.new"
  },
  "open": {
    "tools": [
      "files.open",
      "files.import"
    ],
    "method": "files.open"
  },
  "save": {
    "tools": [
      "files.save",
      "files.download",
      "files.write"
    ],
    "method": "files.save"
  },
  "export": {
    "tools": [
      "files.export",
      "measure"
    ],
    "method": "files.export",
    "usage": "核对范围时用 measure 读取同修订各实体的实面 bounds 并按世界轴合计。按全部对象或选中实体 ID 导出。STEP 保留精确曲面及合格网格原三角分面；STL 保持各件世界坐标；BREP 仅支持精确实体。"
  },
  "rename": {
    "tools": [
      "document.rename"
    ],
    "method": "execute"
  },
  "editFeature": {
    "tools": [
      "feature.edit",
      "feature.rename"
    ],
    "method": "execute"
  },
  "visibility": {
    "tools": [
      "body.visibility"
    ],
    "method": "execute"
  },
  "explode": {
    "tools": [
      "body.explode"
    ],
    "method": "execute"
  },
  "resizeBody": {
    "tools": [
      "transform",
      "feature.edit",
      "getState",
      "measure"
    ],
    "method": "execute",
    "usage": "编辑→实体尺寸；单实体世界轴长宽高。feature.add op:transform params:{sizeMm:[X,Y,Z],resizeAnchor:min|center|max},refs:[当前实体ID]，省略placement及其他变换。原始几何保留在上游，feature.edit改同一步参数；getState().bodies[].resizeReport回读实际尺寸。孔和圆角随整件分轴变形，不识别导入件原约束。"
  },
  "bodySurface": {
    "tools": [
      "body.appearance"
    ],
    "method": "execute",
    "usage": "实体外观：透明塑料/玻璃、不透明度、粗糙度及图片投射。body.appearance用显式opacity/transmission/ior/thicknessMm和texture；getState().surface读回资产身份及毫米投射，撤销/工程重开保留。"
  },
  "perPartMetal": {
    "tools": [
      "body.appearance"
    ],
    "method": "execute"
  },
  "bodyColor": {
    "tools": [
      "body.appearance"
    ],
    "method": "execute"
  },
  "metalFinish": {
    "tools": [
      "document.appearance"
    ],
    "method": "execute"
  },
  "materialSettings": {
    "tools": [
      "getMaterials",
      "document.materials",
      "measureMass"
    ],
    "method": "execute",
    "usage": "配置参考密度和默认/对象重量材料；重量g=mm³×g/cm³÷1000，未知体积返回null。"
  },
  "camera": {
    "tools": [
      "setView",
      "getState"
    ],
    "method": "setView",
    "usage": "相机用 position、target、up。正交视口使用 orthographicHeightMm 指定可见高度，getState().view.camera 回读滚轮缩放后的有效高度。"
  },
  "parameters": {
    "tools": [
      "document.parameters",
      "getState"
    ],
    "method": "execute",
    "usage": "命名参数支持添加、修改、删除和字段表达式。parameters[name]=null 删除定义，bindings[featureId][path]=null 解除绑定并保留当前值。尚有引用时拒绝删除。"
  },
  "undo": {
    "tools": [
      "history.undo"
    ],
    "method": "execute"
  },
  "redo": {
    "tools": [
      "history.redo"
    ],
    "method": "execute"
  },
  "preview": {
    "tools": [
      "preview.start",
      "convertLogoPdf"
    ],
    "method": "execute",
    "usage": "PDF 字节可用 convertLogoPdf 取得待复核 regions，再用 preview.start 放置。"
  },
  "commitPreview": {
    "tools": [
      "preview.commit"
    ],
    "method": "execute"
  },
  "cancelPreview": {
    "tools": [
      "preview.cancel"
    ],
    "method": "execute"
  },
  "sketch": {
    "tools": [
      "extrude"
    ],
    "method": "execute",
    "usage": "兼容的轮廓并拉伸入口对应 extrude，传 profile/points/plane 等显式参数。主绘制轮廓入口用 sketchProfile，再单独 profileExtrude；不需要模拟逐点点击。"
  },
  "measure": {
    "tools": [
      "measure",
      "queryGeometry",
      "getState"
    ],
    "method": "measure",
    "usage": "实体/面/边精确测量；属性区“计算精确尺寸、面积与体积”调用 measure(kind:body)，完成后读 getState().bodies[].area，单位mm²。单实体的跨周期面另读 volumeCheck 原值、复核状态和面编号。局部材料用 kind:region 加轴对齐 minMm/maxMm，只读交集体积，不回填整体度量。两点距离用 points:[XYZ,XYZ]，来源标为输入坐标。"
  },
  "inspectPrintability": {
    "tools": [
      "getState",
      "inspectPrintability"
    ],
    "method": "inspectPrintability",
    "usage": "选定当前 bodyId 与 angleLimitDeg；getState.fields:[\"inspection\"].printability 回读当前面板参数与六方向结果；不判定工艺合格。"
  },
  "inspectProfile": {
    "tools": [
      "inspectProfile"
    ],
    "method": "inspectProfile",
    "usage": "选定当前可编辑解析轮廓 bodyId；返回端点、零长、重线和直线相交问题，不修改工程。"
  },
  "inspectStages": {
    "tools": [
      "inspectStages",
      "files.register",
      "files.read",
      "files.release"
    ],
    "method": "inspectStages",
    "usage": "检查 → 工序回放。登记同一案例的阶段 ZIP，读取 timeline、chainHash 和 disposition。否决与复核结论只针对证据，不写入工程。"
  },
  "detailAction": {
    "tools": [
      "preview.start",
      "preview.commit",
      "preview.cancel"
    ],
    "method": "execute"
  },
  "layoutCheck": {
    "tools": [
      "measure",
      "inspectFit",
      "setView",
      "getState"
    ],
    "method": "inspectFit",
    "usage": "选择最多八个单实体，用同一修订读取每体实面范围，逐对声明留缝、接触、搭接或指定位置的前后遮挡。读取 passes、distanceMm、baseOverlapMm2、probe、locationMm。getState.fields:[\"inspection\"].layoutCheck 回读当前锁定对象、全部配对、预期和复核统计；失败项保持未确认。"
  },
  "inspectFit": {
    "tools": [
      "getState",
      "inspectFit"
    ],
    "method": "inspectFit",
    "usage": "显式给两个当前单实体 bodyId、mm 接触容差；在独立 BREP 副本上求交与测最短距离；getState.fields:[\"inspection\"].fit 回读当前界面容差、报告和定位状态。"
  },
  "inspectFitLocate": {
    "tools": [
      "inspectFit",
      "setView"
    ],
    "method": "setView",
    "usage": "核对 inspectFit 回执的工程实例及修订，将 camera.target 设为 locationMm，同时平移 camera.position 以保留视角。"
  },
  "inspectThickness": {
    "tools": [
      "inspectThickness"
    ],
    "method": "inspectThickness",
    "usage": "选择单一封闭实体、表面点与向内方向，或两个平行面；只读精确连续材料厚度。"
  },
  "inspectDraft": {
    "tools": [
      "inspectDraft"
    ],
    "method": "inspectDraft",
    "usage": "显式实体、拉出方向、用户阈值；解析平面精确倾角；curveSamples 按每轴 3–15 取样曲面，读取 curved.points、counts 和缺测数，不判定完整脱模。"
  },
  "measureRelation": {
    "tools": [
      "measureRelation",
      "getState"
    ],
    "method": "measureRelation",
    "usage": "显式选择两个实体/边/面，或点与有限面，读取精确几何关系与见证点。sectionCompare 对比两个对象的同位外廓并提示导入基准偏移，outlineRadius 按平面检查一个实体的解析圆边和切向。reliefProfile 比较指定峰、谷区间的高差和允许损失。传 includePoints:true 读取 probe.rows，getState({fields:[\"inspection\"]}) 可读当前 relation.cursor、instant 和 surface 报告。"
  },
  "textCommand": {
    "tools": [
      "executeText"
    ],
    "method": "executeText",
    "usage": "仅解析白名单文本命令，编译为当前页面 run 事务；dryRun 可先读回实际步骤。"
  },
  "fitProfile": {
    "tools": [
      "fitProfile"
    ],
    "method": "fitProfile",
    "usage": "输入有序的二维截面点，返回圆或直线的数值拟合参数及残差；不修改工程。"
  },
  "saveEditable": {
    "tools": [
      "files.save"
    ],
    "method": "files.save",
    "usage": "文件 → 保存可重算工程，用 mode=editable 保存脚本、来源、加工配方和引用。"
  },
  "screenshot": {
    "tools": [
      "capture",
      "files.export"
    ],
    "method": "capture"
  },
  "workbenchPanel": {
    "tools": [
      "workbench.modelCapabilities",
      "workbench.listDefinitions",
      "workbench.readDefinition",
      "workbench.exportDefinition",
      "workbench.importDefinition",
      "workbench.previewUpgrade",
      "workbench.applyUpgrade",
      "workbench.list",
      "workbench.read",
      "workbench.putScript",
      "workbench.setParameters",
      "workbench.preview",
      "workbench.apply",
      "workbench.status",
      "workbench.cancel"
    ],
    "method": "workbench.read",
    "usage": "workbench.status 不传 runId 查询最近运行与 active。打开脚本工作台，从示例新建（listDefinitions/readDefinition 传 library:\"builtin\"，importDefinition 传 pack）或修改源码、选择来源、调整参数，用 outputs[].modelReport.checks 的 removedVolumeMm3 核对内窗切除量、rims 核对圆柱交线修正，检查接界间隙、法向差、法曲率差、同源保护点及 G2 保留中段对 G1 的偏移和曲率峰值，用 profiles[].sections 比较固定截面的最低点与极值数，检查预览体积、复用步数、接缝、截面半径误差和切除体积。"
  },
  "scriptWorkbench": {
    "tools": [
      "workbench.list",
      "workbench.read",
      "workbench.putScript",
      "workbench.setParameters",
      "workbench.preview",
      "workbench.apply"
    ],
    "method": "workbench.read",
    "usage": "脚本工作台入口别名。"
  },
  "jsWorkbench": {
    "tools": [
      "workbench.list",
      "workbench.read",
      "workbench.putScript",
      "workbench.setParameters",
      "workbench.preview",
      "workbench.apply",
      "workbench.listExtensions",
      "workbench.getExtension",
      "workbench.invokeExtension",
      "workbench.resolveSelection",
      "workbench.locateSource",
      "workbench.locateParameters",
      "workbench.exportDefinition",
      "workbench.importDefinition",
      "workbench.previewUpgrade",
      "workbench.applyUpgrade",
      "getState",
      "searchTools",
      "getTools"
    ],
    "method": "workbench.putScript",
    "usage": "脚本工作台：connect后searchTools/getTools读取workbench.*完整卡；putScript→setParameters→preview→apply；动态函数用listExtensions/getExtension/invokeExtension（Worker隔离）。"
  },
  "fit": {
    "tools": [
      "setView"
    ],
    "method": "setView",
    "usage": "通过相应显式字段控制。selectMode 使用 selectionMode:view/body/face/edge，getState().view.selectionMode 读回；专注模式保留选择模式栏。实体蓝色高亮、面边橙色强调，清除选择恢复外观，不修改工程颜色。手柄建模用 transform；面/边定位用 queryGeometry。selectTool 等价取消预览、gizmo:off、selectionMode:body。"
  },
  "view": {
    "tools": [
      "setView"
    ],
    "method": "setView",
    "usage": "通过相应显式字段控制。selectMode 使用 selectionMode:view/body/face/edge，getState().view.selectionMode 读回；专注模式保留选择模式栏。实体蓝色高亮、面边橙色强调，清除选择恢复外观，不修改工程颜色。手柄建模用 transform；面/边定位用 queryGeometry。selectTool 等价取消预览、gizmo:off、selectionMode:body。"
  },
  "display": {
    "tools": [
      "setView"
    ],
    "method": "setView",
    "usage": "通过相应显式字段控制。selectMode 使用 selectionMode:view/body/face/edge，getState().view.selectionMode 读回；专注模式保留选择模式栏。实体蓝色高亮、面边橙色强调，清除选择恢复外观，不修改工程颜色。手柄建模用 transform；面/边定位用 queryGeometry。selectTool 等价取消预览、gizmo:off、selectionMode:body。"
  },
  "projection": {
    "tools": [
      "setView"
    ],
    "method": "setView",
    "usage": "通过相应显式字段控制。selectMode 使用 selectionMode:view/body/face/edge，getState().view.selectionMode 读回；专注模式保留选择模式栏。实体蓝色高亮、面边橙色强调，清除选择恢复外观，不修改工程颜色。手柄建模用 transform；面/边定位用 queryGeometry。selectTool 等价取消预览、gizmo:off、selectionMode:body。"
  },
  "grid": {
    "tools": [
      "setView"
    ],
    "method": "setView",
    "usage": "通过相应显式字段控制。selectMode 使用 selectionMode:view/body/face/edge，getState().view.selectionMode 读回；专注模式保留选择模式栏。实体蓝色高亮、面边橙色强调，清除选择恢复外观，不修改工程颜色。手柄建模用 transform；面/边定位用 queryGeometry。selectTool 等价取消预览、gizmo:off、selectionMode:body。"
  },
  "snap": {
    "tools": [
      "setView"
    ],
    "method": "setView",
    "usage": "通过相应显式字段控制。selectMode 使用 selectionMode:view/body/face/edge，getState().view.selectionMode 读回；专注模式保留选择模式栏。实体蓝色高亮、面边橙色强调，清除选择恢复外观，不修改工程颜色。手柄建模用 transform；面/边定位用 queryGeometry。selectTool 等价取消预览、gizmo:off、selectionMode:body。"
  },
  "section": {
    "tools": [
      "setView"
    ],
    "method": "setView",
    "usage": "通过相应显式字段控制。selectMode 使用 selectionMode:view/body/face/edge，getState().view.selectionMode 读回；专注模式保留选择模式栏。实体蓝色高亮、面边橙色强调，清除选择恢复外观，不修改工程颜色。手柄建模用 transform；面/边定位用 queryGeometry。selectTool 等价取消预览、gizmo:off、selectionMode:body。"
  },
  "selectMode": {
    "tools": [
      "setView"
    ],
    "method": "setView",
    "usage": "通过相应显式字段控制。selectMode 使用 selectionMode:view/body/face/edge，getState().view.selectionMode 读回；专注模式保留选择模式栏。实体蓝色高亮、面边橙色强调，清除选择恢复外观，不修改工程颜色。手柄建模用 transform；面/边定位用 queryGeometry。selectTool 等价取消预览、gizmo:off、selectionMode:body。"
  },
  "selection": {
    "tools": [
      "setView"
    ],
    "method": "setView",
    "usage": "通过相应显式字段控制。selectMode 使用 selectionMode:view/body/face/edge，getState().view.selectionMode 读回；专注模式保留选择模式栏。实体蓝色高亮、面边橙色强调，清除选择恢复外观，不修改工程颜色。手柄建模用 transform；面/边定位用 queryGeometry。selectTool 等价取消预览、gizmo:off、selectionMode:body。"
  },
  "gizmo": {
    "tools": [
      "setView"
    ],
    "method": "setView",
    "usage": "通过相应显式字段控制。selectMode 使用 selectionMode:view/body/face/edge，getState().view.selectionMode 读回；专注模式保留选择模式栏。实体蓝色高亮、面边橙色强调，清除选择恢复外观，不修改工程颜色。手柄建模用 transform；面/边定位用 queryGeometry。selectTool 等价取消预览、gizmo:off、selectionMode:body。"
  },
  "gizmoTranslate": {
    "tools": [
      "setView"
    ],
    "method": "setView",
    "usage": "通过相应显式字段控制。selectMode 使用 selectionMode:view/body/face/edge，getState().view.selectionMode 读回；专注模式保留选择模式栏。实体蓝色高亮、面边橙色强调，清除选择恢复外观，不修改工程颜色。手柄建模用 transform；面/边定位用 queryGeometry。selectTool 等价取消预览、gizmo:off、selectionMode:body。"
  },
  "gizmoRotate": {
    "tools": [
      "setView"
    ],
    "method": "setView",
    "usage": "通过相应显式字段控制。selectMode 使用 selectionMode:view/body/face/edge，getState().view.selectionMode 读回；专注模式保留选择模式栏。实体蓝色高亮、面边橙色强调，清除选择恢复外观，不修改工程颜色。手柄建模用 transform；面/边定位用 queryGeometry。selectTool 等价取消预览、gizmo:off、selectionMode:body。"
  },
  "gizmoOff": {
    "tools": [
      "setView"
    ],
    "method": "setView",
    "usage": "通过相应显式字段控制。selectMode 使用 selectionMode:view/body/face/edge，getState().view.selectionMode 读回；专注模式保留选择模式栏。实体蓝色高亮、面边橙色强调，清除选择恢复外观，不修改工程颜色。手柄建模用 transform；面/边定位用 queryGeometry。selectTool 等价取消预览、gizmo:off、selectionMode:body。"
  },
  "language": {
    "tools": [
      "setView"
    ],
    "method": "setView",
    "usage": "通过相应显式字段控制。selectMode 使用 selectionMode:view/body/face/edge，getState().view.selectionMode 读回；专注模式保留选择模式栏。实体蓝色高亮、面边橙色强调，清除选择恢复外观，不修改工程颜色。手柄建模用 transform；面/边定位用 queryGeometry。selectTool 等价取消预览、gizmo:off、selectionMode:body。"
  },
  "help": {
    "tools": [
      "readDocs"
    ],
    "method": "readDocs"
  },
  "mcp": {
    "tools": [
      "run"
    ],
    "method": "run",
    "usage": "JSON 面板只是同一 api.run 的界面入口。"
  }
}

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
