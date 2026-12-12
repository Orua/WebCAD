import {MODELING_ROUTES} from './modeling-guidance.js';
// Static task routes complement the generated exact UI-action routes.
// No current document, selection or topology belongs in this library.
export const AGENT_KNOWLEDGE = Object.freeze({
  version:2,manifestUrl:'automation/agent-knowledge.json',archiveUrl:'automation/agent-bundle.zip',packageFormat:'zip',bundleRequired:true,routingUrl:'automation/agent-routing.json',
  modeling:{entryDocId:'api.modeling.start',guideDocId:'api.modeling.guide',diagnosisDocId:'api.modeling.problems.diagnosis',routePrefix:'modeling.',loading:'route -> one workflow/method -> selected branch complete cards; never bulk context'},
  assemblyDocId:'api.modeling.methods.interlocked-assembly',
  stageEvidenceDocId:'api.stage-evidence',
  policy:'required-on-first-handshake',cache:'source-base-url + catalogHash + docsHash',
  contextPolicy:'download-to-host-storage; load only selected routes, docs and complete cards',
  unavailableHostAction:'report-storage-or-download-limitation; never claim a local cache was created',
  bootstrapDocIds:['api.reading-map','api.knowledge-cache','api.connection'],
});
export const KNOWLEDGE_TOOL_SYNONYMS = Object.freeze({
  inspectMeshReconstruction:['网格拓扑','重建偏差','网格截面','mesh inspection'],
  meshReconstruct:['网格曲面重建','STL重建','光顺重建','mesh reconstruction'],
  scultaPart:['Sculta 参数重建','Sculta 零件'],
  'workbench.putScript':['脚本工作台','写脚本','参数化脚本','js workbench','putScript'],
  'workbench.preview':['工作台预览','脚本预览'],
  'workbench.apply':['应用工作台','提交脚本实体'],
  'workbench.listExtensions':['工作台扩展','动态函数','listExtensions'],
  'workbench.invokeExtension':['调用扩展','invokeExtension'],
  'template.keyRing':['钥匙圈','钥匙环','匙圈','双层钥匙圈','双层扁线匙圈','split key ring'],
  cut:['差集','减法','布尔相减','布尔差集','布尔切削','布尔切除','boolean cut','subtract'],
  curveSweep:['截面站','stations','sections','截面扫掠','pipe','圆管','沿路径圆管','弯曲渐缩体','变截面弯曲','滚转'],
  subdBody:['有机造型','有机体块','立体雕刻','不对称体块','控制笼','局部拖拽','方向笔刷','subd cage','organic sculpt'],
  surfaceFairing:['曲面保形修顺','原STEP修面','沿Z修顺','共边重拟合','去短波','height field fairing'],
  surfaceSculpt:['局部曲面变形','软编辑','定向推拉','STEP 曲面局部抬高','锁边雕刻','point deform','soft edit'],
  surfaceFill:['约束填充曲面','闭边补面','空间点拟合','导向曲线','邻面相切','曲率连续','surface patch','boundary fill'],
  spatialSpline:['三维曲线','空间样条','穿点曲线','拟合导向线','interpolate curve'],
  networkSurface:['纵横曲线','双向曲线网格','曲线网曲面','curve network','Gordon surface'],
  projectCurveOnFace:['贴面投影','曲线分割曲面','叶脉投影','project curve','split face'],
  surfaceBridge:['光顺桥接','两边过渡','双边曲面过渡','blend surface'],
  replaceSurfacePatch:['局部换面','更换旧面','缝回原实体','repair patch','replace face'],
  surfaceAnalysis:['斑马纹','曲率梳','壁厚色图','曲面光顺检查','zebra','curvature comb','thickness map'],
  analyzeSlopeContinue:['半坡续面','接缝分析','第二峰','续面','slope continue','seam'],
  inspectSlopeContinue:['半坡续面分析','接缝','下降截面'],
  thickenFace:['thicken','加厚','单面加厚'],
  meshHeightfieldRelief:['heightfield','高度场','高度图'],
  shell:['thicken','抽壳'],
  union:['并集','布尔合并','布尔相加','boolean union','boolean'],
  intersect:['交集','布尔交集','布尔相交','boolean intersection'],
  transform:['平移','移动实体','移动模型','translate','translation','move','move body','rotate','rotation'],
  setView:['视角','移动视角','旋转视角','平移视图','旋转画面','移动画面','调整视角','隐藏锚点','显示锚点','move camera','rotate camera','pan view','orbit view'],
  'reference.setWorkFrame':['锚点','参考锚点','插入锚点','工作锚点','工作基准','基准点'],
  'reference.setBodyAnchor':['对象锚点','实体锚点'],
});
export const KNOWLEDGE_ROUTES = [
  {id:'modeling.stage-evidence',title:'分体造型与分阶段验收',keywords:['分体造型','分阶段','六阶段','阶段回执','阶段验收','阶段复核','独立体干拼','锐接对照','局部试接','续作检查','sealStage','readStageChain','stage evidence'],
    docs:['api.stage-evidence','api.freeform-modeling','recipe.file-workflow'],tools:['getState','getJob','files.export','files.save','files.read','files.release','files.open','capture','surfaceAnalysis','inspectFit'],
    note:'先读分阶段条件。宿主负责独立重开、测量和回执，页面提供当前修订及文件资源。'},
  {id:'modeling.mesh-reconstruction',title:'网格曲面重建和 Sculta 参数导入',keywords:['网格重建','网格曲面重建','重建曲面','STL重建','STL曲面','STL 重建','STL 转 STEP','网格转实体','网格转曲面','光顺重建','重建偏差','Sculta','mesh reconstruction','meshReconstruct','inspectMeshReconstruction'],
    docs:['api.mesh-reconstruction','api.mesh-assets','api.freeform-modeling'],tools:['files.import','files.inspectInsert','inspectMeshReconstruction','meshReconstruct','scultaPart','surfaceAnalysis','files.export'],
    note:'先区分源参数与三角网格。按目标选择光顺或尺寸对照，导出时显式选择已核对的重建实体。'},
  {id:'js-workbench',title:'JS 参数化脚本工作台',keywords:['脚本工作台','workbench','参数化脚本','putScript','listExtensions','动态函数','脚本定义库','定义版本','点阵封平背','环形主面','周缘桥接'],
    docs:['api.workbench','api.workflow','api.connection'],
    tools:['workbench.list','workbench.read','workbench.putScript','workbench.setParameters','workbench.preview','workbench.apply','workbench.listExtensions','workbench.getExtension','workbench.invokeExtension','workbench.resolveSelection','workbench.locateSource','workbench.locateParameters','workbench.listDefinitions','workbench.readDefinition','workbench.exportDefinition','workbench.importDefinition','workbench.previewUpgrade','workbench.applyUpgrade'],
    note:'connect后用searchTools/getTools读取workbench.*完整卡。闭环putScript→setParameters→preview→apply；动态函数经listExtensions发现并用invokeExtension调用（Worker）。'},
  {id:'freeform-modeling',title:'异形件曲线、曲面与验收',keywords:['异形件','花瓣','曲面','接顺','换面','曲线网','斑马纹','壁厚色图','共边退让','共边桥接','实面测线','接缝诊断','局部保形修顺','锁边修顺','sharedTrim','pathNormals'],
    docs:['api.freeform-modeling','api.surface-fill','api.surface-sculpt','api.surface-fairing'],
    tools:['spatialSpline','networkSurface','surfaceFill','surfaceSculpt','surfaceBridge','projectCurveOnFace','replaceSurfacePatch','surfaceAnalysis','analyzeSlopeContinue','surfaceFairing','thickenFace','sewFaces'],
    note:'按当前精确来源选择建线、建面、接面或修面分支。先读取当前编号与公差，预览并查误差，再提交与验收。只读检查不改变几何。'},
  {id:'adaptive-performance',title:'交互性能与显示策略',keywords:['性能','卡顿','帧率','自动显示','锁档','组合建议','performance','LOD'],docs:['api.performance','api.workspace'],tools:['getPerformanceState','configurePerformance','acknowledgePerformanceAdvisory','setRenderQuality','group'],note:'Read qualified foreground interaction samples. Object count is advisory only. Display changes preserve precise geometry/export quality. No model call or compound/union/fuse runs automatically; any authorized grouping needs fresh context and semantic checks.'},
  {id:'agent-contracts',title:'页面 API 与 Agent 调用契约',keywords:['接口','契约','API','Agent','预检','批次','幂等','schema','contract'],docs:['api.agent-contracts','api.prepare-tools','api.run'],tools:['prepareToolCall','prepareOperation','getTool','readDocs','getBatchReceipt'],note:'Follow mcpCall; command argsSchema and callSchema describe different nesting. Prepared inputs do not prove geometry or file delivery.'},
  {id:'prepared-operations',title:'简化准备单与多参数补答',keywords:['准备单','简化准备','少参数','缺参','多参数','参数补齐','prepareOperation','applyPreparedOperation'],readFirst:'api.prepare-operation',docs:['api.prepare-operation','api.prepare-machining','api.prepare-tools'],tools:['prepareToolCall','prepareOperation','applyPreparedOperation'],readPlan:'Read the two short preparation cards; use their needs_input/answers or nextCall. Read raw operation cards only for uncommon advanced parameters.',note:'Reuse one revision-bound plan ID. Resolve required design values from the actual user request; ask only for missing intent. Do not retype technical fields or replay unknown writes.'},
  {id:'modeling.interlocked-assembly',title:'穿接装配与受拉贴合',keywords:['穿接','穿串','相扣','互扣','贴紧','贴合','悬空','拉紧','受拉','圆环','圆圈','扣','链','链节','链条','钥匙圈','匙圈','interlocked','taut','contact'],readFirst:'api.modeling.methods.interlocked-assembly',docs:['api.modeling.methods.interlocked-assembly','api.quick-chains'],tools:['template.oChain','template.twistedChain','template.groundChain','template.keyRing','transform','inspectFit'],note:'Require actual threading, inner-surface first contact under tension and non-penetration. Preserve separate parts and source geometry; no generic assembly solver is implied.'},
  {id:'error-recovery',title:'错误解释、可逆试算与安全恢复',keywords:['错误','失败','阻止','重试','撤销','替代','error','unknown','cancel','retry','recovery'],docs:['api.error-recovery','api.reliability','api.run','api.file-errors'],tools:['getState','getJob','getBatchReceipt','getServicesJob','getServicesRequest','getTool'],note:'Use error.recovery/userMessage; retain raw code/requestId for audit. Reconcile unknown before replay. Preview is conditional on unchanged intent, new mechanism and shared budget; never auto-retry, change dimensions, switch kernel or claim rollback without readback.'},
  {id:'modeling-pitfalls',title:'建模坐标、引用、未知结果与故障恢复',keywords:['错位','坐标','避让','centerMm','UUID','STALE_REFERENCE','UNKNOWN_OUTCOME','unknown','崩核','笔刷','stations','sections','绕序','watertight'],docs:['api.modeling-pitfalls','api.run','api.references'],tools:['getBatchReceipt','getState','recoverKernel','transform','ellipsoid','subdBody']},
  {id:'tool-selection',title:'相似工具比较与选择',keywords:['相似工具','工具区别','同名','近似名称','怎么选工具','tool selection','compare tools'],docs:['api.tool-selection','api.discovery'],tools:['searchTools','getTools'],note:'Use every candidate selectionGuide: compare input geometry, section/path, units, result and side effects; read exact cards without adding execution gates.'},
  {id:'relief-taxonomy',title:'浮雕工具分类与选择',keywords:['浮雕','高度图','灰度图','照片','网格','heightmap','relief','mesh boolean'],docs:['api.relief-taxonomy','api.pattern-machining'],tools:['meshHeightfieldRelief','heightfieldSculpt','meshBoolean','meshReliefPlate','meshReliefEdit','sampleMeshRelief','logo','relief','reliefSculpt','reliefShoulder'],note:'作者高度图与精确矢量分流；照片须先制作高度图，亮度不直接代表深度。'},
  {id:'agent-runtime-recovery',title:'Agent版本、保存与内核恢复',keywords:['连接','重连','恢复','内核','未就绪','版本','握手','钻石','布局','kernel','reconnect','layout'],docs:['api.agent-runtime','api.workflow','api.reliability'],tools:['connect','getState','recoverKernel','files.save','group','feature.addMany'],note:'WebCAD publishes the adapter and contract. Verify build/software hashes before writes; save the committed snapshot even when kernel unavailable. Compute explicit analytic layout on the host using webcad_docs planLayout; never guess dimensions or replay unknown commands.'},
  {id:'mesh-relief-editing',title:'网格浮雕局部纠错与底板',keywords:['网格局改','局部修高','局部替换','保护区','mesh relief','relief plate','分层','冻结','浮雕截面','浮雕局部移动'],docs:['api.mesh-relief-edit','api.mesh-assets','api.editor'],tools:['meshHeightfieldRelief','heightfieldSculpt','meshBoolean','meshReliefPlate','meshReliefEdit','sampleMeshRelief','getState','preview.start','preview.update','preview.cancel','preview.commit','feature.edit','history.undo','history.redo'],note:'Use explicit support, current geometry hash and on-surface seed. Mesh tools retain Float64 assets; do not claim BRep or STEP. New/changed tools require this same public path; no pointer automation.'},
  {id:'model-library-management',title:'模型库配置与工作区布局',keywords:['模型库','模型管理','常用模型','卡片','详细列表','热插拔','隐藏菜单','专注画布','model library','workspace'],docs:['api.model-library','api.workspace','api.views'],tools:['getModelLibrary','updateModelLibrary','resolveModelLibrary','setView','getUILayout'],note:'Read live library revision and per-entry schema. Resolve to frozen quickModel params before run/add; library IDs never become saved geometry kinds.'},
  {id:'product-understanding',title:'陌生产品结构与配件识别',keywords:['陌生图','结构特点','配件特点','品类','奶嘴钉','撞钉','鸡眼','狗扣','弹弓圈','拉心扣','针扣','拱桥','磁钮','急钮','车缝钮','拧制','拍锁','插锁','匙圈','手挽扣','介子','索绳扣','尾夹','拉头','梯扣','梯形扣','吊钟','哑铃','牌仔','拉牌','链'],docs:['api.product-source','api.reconstruction'],tools:['inspectProfile','planeSection','inspectFit'],note:'Use host planSource with evidence; type names do not establish section, dimensions or a complete product.'},
  {id:'source-reconstruction',title:'源图获取、理解与重建',keywords:['DWG','DXF','三视图','图纸','下载图纸','下载原图','读取图纸','据图绘制','复刻','重建','source drawing','download drawing','reconstruction'],docs:['api.reconstruction','api.product-source','api.feature-plan','api.vector-import','api.design-checks'],tools:['readVector','connectVector','curveSweep','advancedLoft','inspectDesign','feature.addMany'],note:'Acquire/read the original with the available authorized host file tools, then plan and draw with current page contracts. Host product-file tools are not page methods. Download, parsed evidence, drawing image, committed geometry and delivery are distinct receipts.'},
  {id:'templates',title:'常用参数形状',keywords:['快捷模型','模板','D扣','方扣','圆环','template','quick model'],docs:['api.workflow'],tools:['template.dBuckle','template.rectBuckle','template.ring','template.sliderBuckle','template.flatFrame'],toolLookup:'Select the exact template.* card matching the requested section/path; use live search for other templates. Do not load the quickModel master catalog to inspect one template.'},
  {id:'profiles',title:'轮廓与截面',keywords:['轮廓','截面','扫掠','放样','约束','profile','section','sweep','loft'],docs:['api.vector-import','api.mechanical','api.references','api.feature-plan'],tools:['sketchProfile','profileSweep','profileLoft','curveSweep','inspectProfile','inspectConstraints','planeSection']},
  {id:'machining',title:'孔槽与实体加工',keywords:['孔','槽','螺纹','加工','钻孔','hole','slot','thread'],docs:['api.mechanical'],tools:['holeWizard','multiHole','multiPocket','thread']},
  {id:'booleans',title:'布尔运算与局部修补',keywords:['布尔','差集','并集','交集','相减','相交','刀具体','局部切除','boolean','subtract','difference','union','intersect'],docs:['api.workflow','api.run'],tools:['cut','union','intersect'],note:'Inspect existing bodies before a local patch. Use explicit target and cutter bodies; preserve completed geometry and ask before a complex destructive plan.'},
  {id:'references',title:'锚点与工作基准',keywords:['锚点','基准','工作平面','anchor','work frame'],docs:['api.references'],tools:['reference.setWorkFrame','resolvePlacement','queryReferences','reference.setBodyAnchor'],note:'Distinguish the insertion work frame from a body-owned anchor. Read the current frame before placing new geometry.'},
  {id:'rounding',title:'圆角及端部圆润',keywords:['圆角','圆润','倒角','R角','相邻边','凹立壁','立壁补口','分段立壁','滚动圆角','固定半径','wallRadiiMm','fillet','chamfer','rounding'],docs:['api.smooth-transition','api.workflow','api.freeform-modeling'],tools:['round','fillet','rounding','roundEnd','chamfer'],note:'Distinguish outline/section radii from a 3D blend and end reconstruction. Re-query current topology. A requested radius must not be silently reduced.'},
  {id:'logo-relief',title:'图案加工：先区分恒深LOGO与连续浮雕',keywords:['LOGO','JPG','PNG','图片雕刻','凹字','凸字','刻字','凹线条','恒深','浮雕','图案','engrave','relief'],docs:['api.prepare-operation','api.logo','api.relief-taxonomy','api.pattern-machining'],tools:['prepareOperation','applyPreparedOperation','readLogo','exportDrawing','getServices','getServicesCapabilities','planPatternMachining','meshHeightfieldRelief','heightfieldSculpt','meshBoolean','relief','logo'],note:'Prefer native-host readLogo with conversation sessionFileId: original bytes go directly to configured Services, vectors are verified and saved in host storage, only vectors enter the page. readLogo creates a draft; never pass logoId back to readLogo. Automatic acceptance proceeds to prepareOperation(op:logo, face, params:mode/depthMm/widthMm) then applyPreparedOperation using its returned short ID; reviewLogo requires the same logoId only if a draft read is needed. For a plate top face use plane normal +Z and atExtreme Z max in queryGeometry, not plane alone or unsupported filter.center. Preview/open editor and pause only when the user asks to see or adjust first. Report vectorization progress. Published adapters own point fitting; never put secrets or full contour arrays in model context. Photos/shaded references require authored height data.'},
  {id:'inspection',title:'尺寸、材料与配合',keywords:['核对','验收','材料','漏接','镂空','干涉','壁厚','间隙','测量','inspect','verify','measure'],docs:['api.design-checks','api.reconstruction'],tools:['inspectDesign','measure','inspectThickness','inspectFit','measureRelation','planeSection']},
  {id:'editing',title:'定位与历史编辑',keywords:['移动','旋转','位置','定位','历史','撤销','对齐','move','rotate','history','align'],docs:['api.editor','api.references'],tools:['transform','body.align','getHistory','feature.edit','history.undo']},
  {id:'files',title:'工程和文件交付',keywords:['保存','导出','打开','STP','STEP','STL','文件','save','export','open'],docs:['recipe.file-workflow','api.file-errors'],tools:['files.capabilities','files.register','files.open','files.save','files.export','files.read','files.write']},
...MODELING_ROUTES,
].map(route=>{
  const overview={profiles:'api.guide.sweep-loft',rounding:'api.guide.rounding',booleans:'api.guide.boolean',
    'source-reconstruction':'api.guide.source','product-understanding':'api.guide.source',
    'logo-relief':'api.guide.pattern','relief-taxonomy':'api.guide.pattern','mesh-relief-editing':'api.guide.pattern',
    files:'api.guide.files','error-recovery':'api.guide.errors'}[route.id];
  return {...route,docs:[...new Set([...(overview?[overview]:[]),...route.docs])],
    readFirst:route.readFirst||overview||route.docs[0],
    readPlan:route.readPlan||'Read readFirst; compare candidate selectionGuide; fetch only selected complete cards. Other docs are references, not a mandatory reading list.'};
});

export const KNOWLEDGE_GUIDANCE = `工具辨识与纠错：同一个叫法或近似名称可能对应多个工具；先比较候选工具的用途、结构、截面、参数含义和不适用情况，不能凭第一个名称相似的结果直接选用。全目录的结构、输入、结果及操作阶段区别见 api.tool-selection 和每张工具卡的 selectionGuide。用户指出选错时重新核对候选卡；只删除或撤销本次误建项，保留原有工程。删除、撤销和添加都使用公开 API 与真实回执，不能因担心选错而拒绝普通建模。具体程序错误应报告并保留当前工程，不凭空解释为权限限制。
首次握手本地知识库与路由
connect().onboarding.knowledge.policy=required-on-first-handshake。Agent首次连接当前WebCAD来源后，下载automation/agent-knowledge.json，再下载指定的 agent-bundle.zip 到宿主存储。校验压缩包及每个成员的 SHA-256 和字节数，从 index.json、agent-routing.json、routes.json 按需读取。只把命中的路由及完整文档/工具卡送进模型上下文，不打印全库。建模先读api.modeling.start：新建/复刻/修改先读api.modeling.guide，再选modeling.*工作流和构造分支，最后只取所选工具卡；失败先读api.modeling.problems.diagnosis选择诊断工具。没有宿主下载或存储能力时报告具体限制，不假称已下载，也不为此安装后台服务。
缓存按当前页面base URL、buildId、catalogHash、docsHash隔离。重连时哈希匹配且本地文件验证成功就复用；变更、缺文件或损坏时更新完整包。调用仍读新鲜context，静态库不包含活文档、当前实体编号或拓扑快照。静态库里的示例编号不是当前ID。
分层阅读入口 api.reading-map：先 route，再只读 readFirst，比较候选 selectionGuide，最后取所选工具完整卡。docs/tools 是候选清单，不是要求一次全部读取。压缩后从本地已校验知识库重新取卡；仅记得 hash 不代表全文仍在上下文，不能发送 knownHashes 跳过重读。两级路由：agent-routing.json按任务命中源图重建、模板、轮廓、加工、布尔、参考基准、圆角、Logo/浮雕、检查、编辑、文件；routes.json按精确UI动作找公共接口。任务先读工作流→选工具→取完整卡→按需专题。template.*单模板优先，避免读取quickModel总目录。未命中用实时searchTools；当前页面哈希与工具契约优先。
可选Node宿主helper（不是网页运行依赖）：createPageClient({send:宿主授权CDP适配器,knowledge:{baseUrl:目标页URL,directory:宿主缓存目录}})。connect自动下载/验证，返回knowledgeStatus:{status:ready,cacheHit,directory,downloadedFiles}；已有匹配缓存不发下载请求。未配置knowledge时返回download_required，helper.run在知识包准备前拒绝执行。其他宿主按相同清单实现存储适配。页面不能证明远端Agent已经写盘，不能把handshake描述符当成下载回执。
await client.route('DWG图纸重建')返回匹配路由和需要的doc/tool IDs；await client.readLocal({docIds:['api.reconstruction'],toolIds:['inspectDesign']})仅取这两项。默认字符预算32000，不能容纳的整项返回omitted/CHAR_BUDGET，不截断schema；调用方缩小本次读取范围。下载不自动安装技能；安装包仍由宿主选择并执行。`;
