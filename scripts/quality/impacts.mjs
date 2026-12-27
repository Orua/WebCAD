// Named incident groups sit next to the historical arrays in the same map.
export function impactRows(map) {
  const groups = Object.entries(map)
    .filter(([, row]) => Array.isArray(row?.sourcePaths) && (row.requiredTests || row.targetedTests))
    .map(([name, row]) => ({operation:name, ...row}));
  return [...map.operations, ...(map.changes || []), ...groups];
}

export function affectedRows(map, paths) {
  return impactRows(map).filter(row =>
    paths.some(file => row.sourcePaths?.some(prefix => file.startsWith(prefix))));
}
