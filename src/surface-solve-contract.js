import {contractError} from './contracts/operation-schema.js';
import {checkParameters} from './uniform-surface-grid.js';

const modeFields = {
  parameterCubic: ['uParameters', 'vParameters'],
  fairCubic: ['fairness', 'lockedNodes'],
};

// Drop inherited fields only. A conflicting explicit patch must still fail,
// and a same-mode edit must preserve all the other controls.
export function clearPreviousGridMode(merged, previous, patch) {
  if (!Object.hasOwn(patch, 'interpolation') || patch.interpolation === previous.interpolation) return;
  for (const key of modeFields[previous.interpolation] ?? []) {
    if (!Object.hasOwn(patch, key)) delete merged[key];
  }
}

export function validateSolveFields(op, p) {
  if (op === 'variableBridge') {
    for (const [i, [t]] of (p.midGuides ?? []).entries()) {
      if (!(t > 0 && t < 1 && (!i || t > p.midGuides[i-1][0]))) {
        contractError('PARAM_RANGE_INVALID', 'params.midGuides.'+i+'.0', '内点的 t 须沿第一条边严格递增，并且在 0 与 1 之间。');
      }
    }
  }
  if (op !== 'fittedSurface') return;
  const rows = p.points.length, cols = p.points[0].length;
  const bad = p.points.findIndex(row => row.length !== cols);
  if (bad !== -1) contractError('PARAM_SCHEMA_INVALID', 'params.points.'+bad, '点阵每一行须有相同的列数。');
  if (p.interpolation === 'parameterCubic') {
    for (const [key, count] of [['uParameters', rows], ['vParameters', cols]]) {
      try { checkParameters(p[key], count, key); }
      catch (error) { contractError('PARAM_RANGE_INVALID', 'params.'+key, error.message); }
    }
  }
  for (const [i, [row, col]] of (p.lockedNodes ?? []).entries()) {
    if (row >= rows || col >= cols) contractError('PARAM_RANGE_INVALID', 'params.lockedNodes.'+i, '锁点索引超出点阵范围。行列均从 0 开始。');
  }
}

const reportDescriptions = {
  fittedSurface: 'parameterCubic、fairCubic 和 uniformCubic 在放置前按 uParameters、vParameters 复核。读 maxCorrespondenceErrorMm、nodeCount、sampleCount 和 minNormalizedJacobian。regularity 记录各节点区间内的局部退化检查，无法排除折返时拒绝；不证明全域无自交。修顺另读离散二阶差分 energyBefore、energyAfter、lockedNodeCount 和 maxLockedErrorMm。',
  gordonSurface: '读 weightMode、grid、degrees、minWeight、maxWeight。沿 U 的导线固定 vStations，沿 V 的导线固定 uStations。uWorst、vWorst 给出 uDeviationMm、vDeviationMm 对应的最差采样站与检测方向。',
  variableBridge: '读 controls.midGuides 的 targetMm、pointMm、errorMm 和 controls.maxMidGuideErrorMm、controls.sampling。seamQuality 记录真实裁剪边间隙、角差及横向法曲率差。',
};

export function describeSurfaceSolve(card, details) {
  const id = card.id;
  if (!Object.hasOwn(reportDescriptions, id)) return;
  card.outputSchema.properties.freeformReport = {type:'object', description:reportDescriptions[id]};
  card.postconditions.push('生成一张独立 BRep 面，零实体。预览读 preview.scope，提交后读 getState().bodies[].freeformReport。有限采样不证明全域无自交。');
  card.testIds.push('tests/surface-solve-integration.test.mjs','tests/surface-solve-ui.test.mjs');
  details.outputs.metrics = ['bounds', 'area', 'faceCount', 'solidCount'];
  details.outputs.evidence = {preview:'preview.scope', committed:'getState().bodies[].freeformReport'};
  const example = card.normalExample;
  if (id === 'fittedSurface') {
    details.errors.push({code:'FREEFORM_TOLERANCE',when:'修顺成品最大对应位移超过 tolerance。',recovery:'检查原始点阵、锁点和设计公差。核对失败回执中的最大对应位移。'});
    details.outputs.resultShapeTypes = ['face'];
    details.outputs.exportFormats = ['step','brep'];
    details.related = ['measure','surfaceAnalysis','thickenFace','preview.start','preview.commit','preview.cancel'];
    details.synonyms.push('非均匀参数插值','锁点修顺','拟合曲面');
    card.shapingExamples = card.inputSchema.examples.map(params => ({op:id, params:structuredClone(params), refs:[]}));
    const mode = name => card.shapingExamples.find(e => e.params.interpolation === name);
    const parameter = mode('parameterCubic'), fair = mode('fairCubic');
    card.normalExample = structuredClone(parameter);
    card.invalidExamples = [
      {params:{...parameter.params, uParameters:[0,.4,.8]},errorCode:'PARAM_RANGE_INVALID',explanation:'行参数必须严格递增，首尾为 0、1。'},
      {params:{...fair.params, lockedNodes:[[fair.params.points.length,0]]},errorCode:'PARAM_RANGE_INVALID',explanation:'锁点行号从 0 开始，必须小于行数。'},
    ];
  } else if (id === 'gordonSurface') {
    details.synonyms.push('异权 Gordon','异权圆弧');
    const edge = refIndex => ({refIndex,edgeId:0});
    example.refs = Array.from({length:5}, (_, i) => '<current-bodyId-'+(i+1)+'>');
    example.params = {uEdges:[0,1,2].map(edge),vEdges:[3,4].map(edge),closedU:false,closedV:false,toleranceMm:.001,weightMode:'homogeneous'};
    card.exampleNotes.normalExampleNote = '示例来源依次为 Y=0、5、10 的三条 X 向圆弧（端点 X=±6、Z=0，拱高 1、2、3 mm）及连接左右端点的两条直线。按当前来源查询实际边号。';
    card.invalidExamples = [{params:{...example.params,closedU:true},errorCode:'PARAM_SCHEMA_INVALID',explanation:'异权模式不接受闭合方向。'}];
  } else {
    details.synonyms.push('中段定位','过渡面内点');
    example.params = {...example.params,edgeA:{refIndex:0,edgeId:2},reverse:true,tensionsA:[.8],tensionsB:[.8],toleranceMm:.001,
      midGuides:structuredClone(card.inputSchema.properties.midGuides.examples[0])};
    card.exampleNotes.normalExampleNote = '示例支撑面为 X=0–12 的两块平板，第一块 Y=−4–0、Z=0，第二块 Y=8–12、Z=1。查询相对两边及邻面。第一边从 X=12 指向 0，第二边方向相反。换向后按真实走向重算 t 和 reverse。';
    card.invalidExamples = [{params:{...example.params,midGuides:[[.5,6,4,1],[.5,6,4,.8]]},errorCode:'PARAM_RANGE_INVALID',explanation:'两个内点的第一边参数 t 重复。'}];
  }
}
