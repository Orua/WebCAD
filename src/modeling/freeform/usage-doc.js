import {entries} from './construction-specs.js';
export const FREEFORM_USAGE_DOC = `# 异形件建模与验收

## 入口和顺序

先打开当前工程，调用 connect 发现工具，确认 canExecute 与 blockers。读取本版本完整工具卡和 api.run 或 feature.add。所有坐标、位置容差和厚度用毫米。数字型 edgeId、faceId 由 queryGeometry 当前读回；每次换面、修面、撤销、开档或改上游后重新读取。refs 是有序的当前对象 ID，refIndex 从 0 开始。空间操作使用世界坐标。

| 工作 | 工具 | 输入与实际结果 |
| --- | --- | --- |
| 按测量行程拟面 | fittedSurface | refs=[]，points 为 3–12 行、3–12 列的矩形 XYZ 点阵，单位 mm，使用放置前坐标。interpolation=parameterCubic 时 uParameters 对应行，vParameters 对应列。每轴长度匹配且从 0 到 1 严格递增，含两端。回读对应 UV 的 maxCorrespondenceErrorMm、nodeCount、sampleCount 和 minNormalizedJacobian。省略 interpolation 沿用 approximate，等距逐点插值用 uniformCubic。 |
| 保住边界和校准点，消除点阵噪声 | fittedSurface | interpolation=fairCubic 采用等距参数。外圈固定，lockedNodes 另给最多 32 对零基 [行,列]，不可重复或越界。fairness 默认 0.1，范围 (0,100]。tolerance 限制成品对原始点阵的最大对应位移，默认 0.01 mm，范围 0.00001–0.5 mm。检查 lockedNodeCount、maxLockedErrorMm、energyBefore、energyAfter。二阶差分能量只量度离散点阵。 |
${entries.map(([id,s])=>'| '+s.name+' | '+id+' | '+s.notes+' |').join('\n')}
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
`;
