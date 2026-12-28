import {adjustableHardware,planAdjustableHardware} from './adjustable-hardware.js';

export const recipeRecovery = [
  {id:'constrained-rounding',code:'PROFILE_CONSTRAINT_UNSUPPORTED',test:()=>true,
    keep:'保留原草图及稳定实体 ID 上的约束。',
    repair:'读取 inspectConstraints。若允许独立派生轮廓，用解析圆弧与直线建立副本，分别检查约束与圆角。',
    verify:'原草图约束残差与原尺寸保持，派生圆角半径和端点连续性满足要求。',
    stop:'若要求原草图同时保持求解和新增圆弧约束，停止并报告能力边界。'},
  {id:'stale-support',code:'STALE_REFERENCE',test:()=>true,
    keep:'保留原来源与目标位置。',
    repair:'重读当前修订和来源几何。按照平面法向、窗口位置与语义查询支撑，要求唯一候选。',
    verify:'引用属于当前修订，面、位置和法向与原意一致。',
    stop:'引用缺失或多解即停，不能盲选最近面。'},
  {id:'d-sweep',code:'GEOMETRY_INVALID',test:e=>e.recipe==='straight-chord-d-buckle' && ['crown','bar','joined'].includes(e.step),
    keep:'保留已提交特征与直弦、弧向和线径约定。',
    repair:'定位失败步，分别核对半圆及直弦的切向和尺寸；端点配准后才用 requireConnected 求并。',
    verify:'两段逐一有效，求并后单实体，截面与开口正确。',
    stop:'若指定相切过渡或补正后仍无效，停止并报告失败接头。'},
  {id:'constant-ring',test:e=>e.recipe==='variable-wire-ring' && Number.isFinite(e.diameterSpread) &&
      e.diameterSpread<=0.02 && e.targetSpread>0.04,
    keep:'保留目标直径、中心线和原模型。',
    repair:'改用两段开放 sections，以同位端截面接合，再求并。',
    verify:'按指定最细与最粗方位对照，至少 32 站各四向测量，误差 ≤0.02 mm。',
    stop:'实测仍不变径、接头失效或分体时停止交付。'},
  {id:'empty-drill',code:'NO_MATERIAL_REMOVED',test:()=>true,
    keep:'保留当前坯料、孔位与目标孔深。',
    repair:'检查孔入口点、局部材料、实际支撑面及方向，纠正明确的偏移或反向。',
    verify:'实测孔心、孔深、孔径与去料，通孔还须确证贯通。',
    stop:'若目标与材料无交集或剩余材料不足，停止并询问正确的孔位。'},
  {id:'open-section',test:e=>['PROFILE_INVALID','GEOMETRY_INVALID','PARAM_SCHEMA_INVALID'].includes(e.code) &&
      /环的相邻端点未闭合|截面.*未闭合|(?:section|wire|loop).*not closed/i.test(e.message??''),
    keep:'保留原始曲线、端点与约束。',
    repair:'用 inspectProfile 定位断口，依据原尺寸修复明确应重合的端点，重新检查内外环。',
    verify:'闭环、无自交、正确绕向和可成面。',
    stop:'断口设计意图未知或修复需要更改约束时停止。'},
];

export function findRecipeRecovery(e) {
  return recipeRecovery.find(item=>(!item.code||item.code===e.code)&&item.test(e)) ?? null;
}

export function selectAdjustableHardware(query, params={}) {
  const exclusions = /盲孔|盲槽|锥形|埋头|底弯|相切|等径|恒径|非均布|侧排水|竖直槽|不闭合|开口环/;
  if (exclusions.test(query)) return {status:'unmatched'};
  const matches = Object.entries(adjustableHardware).filter(([,recipe])=>recipe.signals.every(signal=>signal.test(query)));
  if (matches.length!==1) return {status:matches.length?'ambiguous':'unmatched'};
  const [[id,recipe]] = matches;
  const missing = Object.keys(recipe.params).filter(name=>params[name]==null);
  if (missing.length) return {status:'needs-input',id,missing};
  try {
    return {status:'ready',id,...planAdjustableHardware(id,params)};
  } catch (error) {
    if (error.code!=='PARAM_SCHEMA_INVALID') throw error;
    return {status:'invalid',id,path:error.path,message:error.message};
  }
}

export const adjustableHardwareDocs = Object.fromEntries(Object.entries(adjustableHardware).map(([id,recipe])=>[
  `recipes.${id}`, [
    `# ${recipe.title}`, `触发示例：${recipe.example}。`, `使用范围：${recipe.title}的独立新建工程。反例：${recipe.exclude}`,
    `必填参数（mm，count 为整数孔数）：${Object.keys(recipe.params).join('、')}。`,
    '从当前页面同源的 automation/adjustable-hardware-guide.js 可查询题意和缺项，从 automation/adjustable-hardware.js 获取执行入口。下列参数只用于合成样件。接到真实任务时，用已确认尺寸替换每个参数，缺项则先确认。',
    '```js',
    'const api = window.webcad.api;',
    'const {runAdjustableHardware} = await import(new URL("automation/adjustable-hardware.js", document.baseURI));',
    `await runAdjustableHardware(api, ${JSON.stringify(id)}, ${JSON.stringify(recipe.params)});`,
    '```', `验收：${recipe.checks}`,
    '使用 planAdjustableHardware 生成新尺寸参数，用同名步骤对应历史 featureId，按依赖顺序审查和编辑。每次编辑前重读当前上下文。中间尺寸会使依赖失效时，在副本通过 feature.edit 的 suppressed 与 params:{} 暂停受影响的孔或并集。更新尺寸及派生参数后恢复该工序，复核全部依赖。先在副本验证整链，记录原值，恢复时重新生成原参数。',
    '失败：读取原批次回执、当前修订和 api.modeling.problems.recipe-recovery。批次可能已提交前序步骤。',
  ].join('\n\n'),
]));

adjustableHardwareDocs['api.modeling.problems.recipe-recovery'] = '# 按证据恢复硬件配方\n\n' +
  recipeRecovery.map(item=>`## ${item.id}${item.code?` · ${item.code}`:''}\n\n${item.keep}\n\n${item.repair}\n\n${item.verify}\n\n${item.stop}`).join('\n\n');

const routeKeywords = {
  'four-hole-plate':['四角','四孔','四个通孔','角孔','边距'],
  'counterbored-bushing':['衬套','轴套','沉孔','平底扩孔','台阶孔'],
  'bolt-circle-flange':['圆法兰','节圆','分度圆','PCD','均布孔'],
  'round-corner-slot-tag':['圆角槽牌','铭牌','长圆槽','腰形通孔','圆端槽'],
  'drain-box':['排水盒','开口盒','底排水','泄水孔','底部中央排水'],
  'straight-chord-d-buckle':['直弦','下直杆','底直边','半圆直底','直边 D 扣'],
  'variable-wire-ring':['闭合变径环','线径渐变','整圈渐粗','闭合变径','粗细变化'],
};

export const adjustableHardwareRoutes = Object.entries(adjustableHardware).map(([id,recipe])=>({
  id:`modeling.recipe.${id}`,title:recipe.title,keywords:routeKeywords[id],
  readFirst:`recipes.${id}`,
  docs:[`recipes.${id}`,'api.modeling.problems.recipe-recovery'],
  tools:[...new Set(recipe.build(recipe.params).map(step=>step.args.op==='quickModel'?'template.'+step.args.params.kind:step.args.op)),'measure','run','feature.edit'],
  note:`${recipe.exclude} 参数有缺项或矛盾时先确认。`,
}));
