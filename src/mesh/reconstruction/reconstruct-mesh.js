import {analyseTopology, topologySummary} from './topology.js';
import {RECONSTRUCTION_COMPONENT_LIMIT} from './limits.js';
import {separateContactShells} from './contact-shells.js';
import {fitMeshComponent} from './mesh-fit.js';
import {circularSectionsSolid} from './parametric-solid.js';
import {sectionMeshComponent} from './mesh-section.js';
import {buildFairSections, planFairSections} from './fair-section-skin.js';
import {sampleDeviation} from './deviation.js';
import {inspectBRepQuality} from './seams.js';
import {add, distance, lerp, scale, sub} from '../../modeling/freeform/exact-input.js';

function prepare(source, geometryHash) {
  if (source?.geometryType !== 'mesh')
    throw Object.assign(new Error('请选择当前工程中的一个 STL 或原生网格。'), {code: 'MESH_TOOL_UNAVAILABLE'});
  const fingerprint = source.metrics().meshReport.geometryHash;
  if (geometryHash !== undefined && fingerprint !== geometryHash)
    throw Object.assign(new Error('来源网格已变化，请重新读取网格和组件编号。'), {code: 'STALE_REFERENCE'});
  const topology = analyseTopology(source.transformed());
  const {recovered, claimed} = separateContactShells(topology);
  const summary = topologySummary(topology);
  const rows = summary.components;
  const candidates = rows.filter(row => recovered.has(row.index) ||
    !topology.components[row.index].faces.every(face => claimed.has(face)));
  return {topology, recovered, candidates, report: {...summary, geometryHash: fingerprint,
    sourceUnits: source.units, separatedContactShells: recovered.size, separateSourceTriangles: claimed.size,
    candidateCount: candidates.length, componentLimit: RECONSTRUCTION_COMPONENT_LIMIT,
    components: candidates.slice(0, RECONSTRUCTION_COMPONENT_LIMIT).map(row => ({...row, ...(recovered.has(row.index) ?
      {closed: true, recoveredContact: true, capTriangleCount: recovered.get(row.index).capTriangleCount} : {})})),
    componentsTruncated: candidates.length > RECONSTRUCTION_COMPONENT_LIMIT}};
}

export function inspectMeshSource(source, geometryHash) {
  return prepare(source, geometryHash).report;
}

function componentFor(prepared, index) {
  const {topology, recovered, candidates} = prepared;
  if (!candidates.some(row => row.index === index))
    throw Object.assign(new Error('指定组件不存在或已归入另一接触壳。'), {code: 'STALE_REFERENCE'});
  const match = recovered.get(index);
  return {graph: match?.graph || topology, component: match?.component || topology.components[index]};
}

export function traceMeshReconstructionSection(source, input) {
  const {graph, component} = componentFor(prepare(source, input.geometryHash), input.componentIndex);
  return {componentIndex: input.componentIndex, section: sectionMeshComponent(graph, component, input.section)};
}

export function auditMeshReconstruction(source, target, input, cad) {
  if (!target?.wrapped || target.geometryType === 'mesh')
    throw Object.assign(new Error('请选择当前精确 BRep 作为对比对象。'), {code: 'MESH_TOOL_UNAVAILABLE'});
  const {graph, component} = componentFor(prepare(source, input.geometryHash), input.componentIndex);
  const bodies = target.solids;
  try {
    const solid = bodies[input.solidIndex ?? 0];
    if (!solid || (input.solidIndex === undefined && bodies.length !== 1))
      throw Object.assign(new Error('复合体对比需明确 solidIndex。'), {code: 'PARAM_SCHEMA_INVALID'});
    return {componentIndex: input.componentIndex, solidIndex: input.solidIndex ?? 0,
      deviation: sampleDeviation(graph, component, solid, {toleranceMm: input.toleranceMm, rmsToleranceMm: input.rmsToleranceMm}, cad),
      quality: inspectBRepQuality(solid, cad)};
  } finally { bodies.forEach(body => body.delete()); }
}

function refitCircularStations(fit, refine, cad) {
  const stations = fit.construction.stations;
  if (!stations || refine.firstStation < 1 || refine.lastStation >= stations.length - 1 ||
      refine.firstStation > refine.lastStation)
    throw Object.assign(new Error('局部修顺需要圆截面内部站点范围，首尾站点固定。'), {code: 'RECONSTRUCTION_REFINEMENT_INVALID'});
  let maxControlDisplacementMm = 0;
  const refined = stations.map((station, i) => {
    if (i < refine.firstStation || i > refine.lastStation) return station;
    const midpoint = lerp(stations[i - 1].center, stations[i + 1].center, 0.5);
    const delta = sub(midpoint, station.center), length = distance(midpoint, station.center);
    const factor = length ? Math.min(0.5, refine.maxDisplacementMm / length) : 0;
    maxControlDisplacementMm = Math.max(maxControlDisplacementMm, factor * length);
    return {...station, center: add(station.center, scale(delta, factor))};
  });
  const stride = Math.ceil(stations.length / 192);
  const solid = circularSectionsSolid(refined.filter((_, i) =>
    i % stride === 0 || i === stations.length - 1 || i >= refine.firstStation && i <= refine.lastStation), cad);
  fit.shape.delete();
  return {...fit, shape: solid, construction: {...fit.construction, stations: refined,
    refinement: {...refine, maxControlDisplacementMm, radiiPreserved: true, endCentersPreserved: true}}};
}

export function reconstructMesh(source, params, cad) {
  if ((params.strictDeviation || params.refine || params.rmsToleranceMm !== undefined) && params.deviationToleranceMm === undefined)
    throw Object.assign(new Error('偏差门槛和局部修顺需要 deviationToleranceMm。'), {code: 'PARAM_SCHEMA_INVALID'});
  const prepared = prepare(source, params.geometryHash);
  const {candidates, report} = prepared;
  const chosen = params.components ? candidates.filter(row => params.components.includes(row.index)) : candidates;
  if (params.components && chosen.length !== params.components.length)
    throw Object.assign(new Error('指定组件不存在或已归入另一接触壳。'), {code: 'STALE_REFERENCE'});
  if (chosen.length > RECONSTRUCTION_COMPONENT_LIMIT)
    throw Object.assign(new Error(`请分批选择最多 ${RECONSTRUCTION_COMPONENT_LIMIT} 个网格组件。`), {code: 'RECONSTRUCTION_CAPACITY'});
  if (params.refine && !chosen.some(row => row.index === params.refine.componentIndex))
    throw Object.assign(new Error('修顺组件必须在本次选择中。'), {code: 'RECONSTRUCTION_REFINEMENT_INVALID'});
  const parts = [], unresolved = [];
  try {
    for (const {index, bounds} of chosen) {
      const {graph, component} = componentFor(prepared, index);
      let fit = fitMeshComponent(graph, component, params.fitToleranceMm, cad, params.surfaceGoal);
      if (!fit.shape) {
        unresolved.push({index, bounds, issue: fit.issue, ...(fit.detail ? {detail: fit.detail} : {})});
        continue;
      }
      try {
        const refine = params.refine?.componentIndex === index ? params.refine : null;
        if (refine) fit = refitCircularStations(fit, refine, cad);
        parts.push({index, bounds, ...fit, graph, component});
      } catch (error) {
        fit.shape.delete();
        throw error;
      }
    }
    const fair = params.surfaceGoal === 'fair';
    const fairingIssues = [];
    if (fair) {
      const entries = parts.map(p => ({index:p.index,sections:p.construction.sections}));
      for (const chain of planFairSections(entries)) {
        try {
          for (const [index,replacement] of buildFairSections(chain,cad)) {
            const part = parts.find(row => row.index === index);
            part.shape.delete();
            Object.assign(part,replacement);
          }
        } catch (error) {
          if (error instanceof WebAssembly.RuntimeError) throw error;
          fairingIssues.push({components:chain.ranges.map(row=>row.index),detail:error.message});
        }
      }
    }
    for (const part of parts) {
      if (params.deviationToleranceMm !== undefined)
        part.deviation = sampleDeviation(part.graph, part.component, part.shape,
          {toleranceMm: params.deviationToleranceMm, rmsToleranceMm: params.rmsToleranceMm}, cad);
      if (fair || part.deviation) part.quality = inspectBRepQuality(part.shape, cad);
    }
    const summary = {units: 'mm', geometryHash: report.geometryHash, method: 'mesh',
      requested: chosen.length, rebuilt: parts.length, unselected: candidates.length - chosen.length, unresolved,
      separatedContactShells: report.separatedContactShells,
      sourceTopology: {nonManifoldEdges: report.nonManifoldEdges, coincidentFaceGroups: report.coincidentFaceGroups,
        boundaryEdges: report.boundaryEdges, degenerateFaces: report.degenerateFaces, windingConflicts: report.windingConflicts},
      parts: parts.map(({index, bounds, construction, deviation, quality}, solidIndex) =>
        ({index, solidIndex, bounds, construction, ...(deviation ? {deviation} : {}), ...(quality ? {quality} : {})}))};
    if (params.refine && !parts.some(part => part.index === params.refine.componentIndex))
      throw Object.assign(new Error('指定修顺组件没有可用的圆截面。'), {code: 'RECONSTRUCTION_REFINEMENT_INVALID'});
    const worst = parts.flatMap(part => part.deviation ? [part.deviation.sourceToBrep, part.deviation.brepToSource] : []);
    const incompleteDeviationParts = parts.filter(part => part.deviation?.sampling.candidateCoverageComplete === false).map(part => part.index);
    const overToleranceParts = parts.filter(({deviation}) => deviation &&
      (deviation.sourceToBrep.overToleranceCount || deviation.brepToSource.overToleranceCount)).map(({index}) => index);
    const rmsExceededParts = parts.filter(({deviation}) => deviation &&
      (deviation.sourceToBrep.rmsOverTolerance || deviation.brepToSource.rmsOverTolerance)).map(({index}) => index);
    const exceeded = overToleranceParts.length || rmsExceededParts.length;
    if (params.strictDeviation && (exceeded || incompleteDeviationParts.length)) {
      const pointsMm = worst.flatMap(row => row.worst.filter(witness => row.rmsOverTolerance || witness.distanceMm > params.deviationToleranceMm)
        .slice(0, 2).map(witness => witness.pointMm)).slice(0, 64);
      const message = rmsExceededParts.length ? '候选的双向采样 RMS 检查超差。' :
        exceeded ? '候选有采样点超出最大偏差公差。' : '候选仍有曲面未取得偏差样本。';
      throw Object.assign(new Error(message),
        {code: 'RECONSTRUCTION_DEVIATION', details: {pointsMm}, report: {units: 'mm', deviationToleranceMm: params.deviationToleranceMm,
          rmsToleranceMm: params.rmsToleranceMm, overToleranceParts, rmsExceededParts, incompleteDeviationParts, parts: summary.parts.map(({index, deviation}) => ({index, deviation}))}});
    }
    if (!parts.length) throw Object.assign(new Error(unresolved.length === 1 && unresolved[0].issue === 'MULTI_HANDLE_SHELL'
      ? unresolved[0].detail : '指定范围未识别出可封闭的重建候选。原网格保留。'),
      {code: 'RECONSTRUCTION_NO_SUPPORTED_COMPONENT', report: summary});
    const dimensionalFindings = [
      ...(overToleranceParts.length ? ['sampled-deviation-exceeded'] : []),
      ...(rmsExceededParts.length ? ['sampled-rms-exceeded'] : []),
    ];
    const reasons = [
      ...(unresolved.length ? ['unresolved-components'] : []),
      ...(fairingIssues.length ? ['fairing-incomplete'] : []),
      ...(!fair || params.strictDeviation ? dimensionalFindings : []),
      ...(incompleteDeviationParts.length ? ['deviation-coverage-incomplete'] : []),
      ...(!fair && params.deviationToleranceMm === undefined ? ['deviation-not-measured'] : []),
    ];
    summary.assessment = {
      status: reasons.length ? 'candidate-review-required' : fair ? 'shape-fairing-result' : 'sampled-within-tolerance',
      surfaceGoal: fair ? 'fair' : 'mesh', dimensionalFindings, fairingIssues,
      scope: summary.unselected ? 'selected-subset' : 'whole-source',
      factoryAcceptance: 'not-evaluated', reasons, overToleranceParts, rmsExceededParts, incompleteDeviationParts,
      ...(params.rmsToleranceMm === undefined ? {} : {rmsToleranceMm: params.rmsToleranceMm}),
      unresolvedCount: unresolved.length, unselectedCount: summary.unselected,
      ...(params.deviationToleranceMm !== undefined ? {deviationToleranceMm: params.deviationToleranceMm} : {}),
    };
    const shape = parts.length === 1 ? parts[0].shape.clone() : cad.compoundShapes(parts.map(part => part.shape.clone()));
    shape.reconstructionReport = summary;
    return shape;
  } finally {
    parts.forEach(part => part.shape.delete());
  }
}
