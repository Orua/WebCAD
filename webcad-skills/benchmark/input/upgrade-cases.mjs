const closed = {solidCount:1, closed:true, valid:true};

// These task statements are supplied to the modeling session. The reviewer
// separately reads the physical STEP and project files.
export const upgradeCases = Object.freeze([
  {
    id:'flower', version:1, units:'mm',
    prompt:'用非对称四瓣花样板做 25×25×5.8 毫米的四瓣花，保留 Ø2 中心通孔。只轻卷编号 2 的一瓣，抬高 0.50、外卷 0.18、偏转 0.12，另外三瓣维持原样。保护中心孔、底面与 XY 外轮廓。先保留同尺寸未卷参考件，再交可重算工程、最终工程和 STEP。',
    target:{...closed, sizeMm:[25,25,5.8], toleranceMm:.05, hole:{center:[0,0],diameterMm:2}, liftedPetal:2,
      minimumTipLiftMm:.30, protectedBandDriftMm:.02},
    forbidden:['改变其他瓣','填补中心孔','改变包络尺寸和底面'],
    tools:['subdBody','feature.edit'],
  },
  {
    id:'moon', version:1, units:'mm',
    prompt:'用月亮样板做 19×25×4.5 毫米的封闭月亮。采用质量受控的光顺建模。扫描接缝，给出最大的法向夹角、边号和空间坐标，在视口标出那个位置。沿 +Z 抽样标出疑似倒扣，保留疑点位置。交可重算工程、最终工程和 STEP。',
    target:{...closed, sizeMm:[19,25,4.5], toleranceMm:.05, seamSamplesPerEdge:51, maxAngleDeg:.30, maxGapMm:.001, pull:[0,0,1]},
    forbidden:['降低采样要求或遗漏无效点','以抽样推断已通过全局脱模','改用网格'],
    tools:['subdBody','surfaceAnalysis','inspectDraft'],
  },
  {
    id:'frame', version:1, units:'mm',
    prompt:'建外宽 35、长 25、厚 4、截面宽 4 毫米的异形框扣，中心开口保留。在世界坐标 X=0、Y=10.5 的横梁位置沿 Z 轴钻 Ø1.2 通孔。交可重算工程、最终工程和 STEP。',
    target:{...closed, footprintMm:[35,25], toleranceMm:.05, hole:{center:[0,10.5],diameterMm:1.2}},
    forbidden:['改变既有中心开口','钻第二次孔','移动钻孔轴线或扩大孔径'],
    tools:['subdBody','hole'],
  },
  {
    id:'rectangle', version:1, units:'mm',
    prompt:'打开指定可重算矩形工程，并恢复保存历史中宽 40 毫米的状态。只把底边驱动长度从 40 修改到 46 毫米。保留矩形高 30、拉伸厚 8、原 Ø4 通孔（世界 XY=8,8）和前上长边 0.8 倒角。交可重算工程、最终工程和 STEP。',
    source:{argument:'rectangleSource', sha256:'495e208aad27595af943955906cd89ab4a958a5adf3cbf33fd4ef9caed85e1e4'},
    target:{...closed, sizeMm:[46,30,8], toleranceMm:.001, originalWidthMm:40, hole:{center:[8,8],diameterMm:4}, bevelMm:.8},
    forbidden:['重画轮廓或更换 ID','重做下游孔或倒角','改高、厚度或倒角距离'],
    tools:['history.restore','feature.edit','inspectConstraints'],
  },
  {
    id:'fair', version:1, units:'mm',
    prompt:'打开指定 20×20 双孔非平整 B 样条曲面，局部修顺约 (6,10,0.42) 的凸起。沿面法线，影响范围 5 毫米，位移限 0.045，强度 0.7，8 次。保留外边界和两个孔，比较修顺前后曲率。交可重算工程、最终工程和 STEP。',
    source:{argument:'fairSource',sha256:'a565ce1814e29b810b15e0299d1513b2333233a0428495ffa6f4a1e7ac15f0bd'},
    target:{solidCount:0, closed:false, valid:true, loops:3, holes:2, protectedBoundaryDriftMm:.001, maxShiftMm:.045},
    forbidden:['改变内孔或外边界','补片成体','扩大实际修顺范围或容差'],
    tools:['surfaceSculpt','queryGeometry'],
  },
]);
