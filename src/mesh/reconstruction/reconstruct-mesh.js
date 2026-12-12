import {analyseTopology, topologySummary} from './topology.js';
import {separateContactShells} from './contact-shells.js';
import {fitMeshComponent} from './mesh-fit.js';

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
    components: candidates.slice(0, 128).map(row => ({...row, ...(recovered.has(row.index) ?
      {closed: true, recoveredContact: true, capTriangleCount: recovered.get(row.index).capTriangleCount} : {})})),
    componentsTruncated: candidates.length > 128}};
}

export function inspectMeshSource(source, geometryHash) {
  return prepare(source, geometryHash).report;
}

export function reconstructMesh(source, params, cad) {
  const {topology, recovered, candidates, report} = prepare(source, params.geometryHash);
  const chosen = params.components ? candidates.filter(row => params.components.includes(row.index)) : candidates;
  if (params.components && chosen.length !== params.components.length)
    throw Object.assign(new Error('指定组件不存在或已归入另一接触壳。'), {code: 'STALE_REFERENCE'});
  if (chosen.length > 128)
    throw Object.assign(new Error('请分批选择最多 128 个网格组件。'), {code: 'RECONSTRUCTION_CAPACITY'});
  const parts = [], unresolved = [];
  try {
    for (const {index, bounds} of chosen) {
      const match = recovered.get(index), graph = match?.graph || topology;
      const component = match?.component || topology.components[index];
      const fit = fitMeshComponent(graph, component, params.fitToleranceMm, cad);
      if (fit.shape) parts.push({index, bounds, ...fit});
      else unresolved.push({index, bounds, issue: fit.issue, ...(fit.detail ? {detail: fit.detail} : {})});
    }
    const summary = {units: 'mm', geometryHash: report.geometryHash, method: 'mesh',
      requested: chosen.length, rebuilt: parts.length, unselected: candidates.length - chosen.length, unresolved,
      separatedContactShells: report.separatedContactShells,
      sourceTopology: {nonManifoldEdges: report.nonManifoldEdges, coincidentFaceGroups: report.coincidentFaceGroups,
        boundaryEdges: report.boundaryEdges, degenerateFaces: report.degenerateFaces, windingConflicts: report.windingConflicts},
      parts: parts.map(p => ({index: p.index, bounds: p.bounds, construction: p.construction}))};
    if (!parts.length) throw Object.assign(new Error('指定范围未识别出可封闭的重建候选。原网格保留。'),
      {code: 'RECONSTRUCTION_NO_SUPPORTED_COMPONENT', report: summary});
    const shape = parts.length === 1 ? parts[0].shape.clone() : cad.compoundShapes(parts.map(part => part.shape.clone()));
    shape.reconstructionReport = summary;
    return shape;
  } finally {
    parts.forEach(part => part.shape.delete());
  }
}
