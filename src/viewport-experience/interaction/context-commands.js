const suggestions = {
  planar: ['faceExtrude', 'offsetSurface', 'sketchProfile', 'measure'],
  face: ['measure', 'offsetSurface'],
  edge: ['fillet', 'chamfer', 'extendCurve', 'pathExtend', 'pathEdit', 'measure'],
  body: ['moveTool', 'rotateTool', 'copy', 'mirror', 'hideSelected', 'isolateSelected', 'appearance', 'measure'],
  none: [],
};

export function contextCommands(entries, {type = 'none', query = '', favorites = [], recent = []} = {}) {
  const available = new Map(entries.filter(entry => entry.available).map(entry => [entry.id, entry]));
  const search = query.trim().toLocaleLowerCase();
  if (search) {
    return [...available.values()].filter(entry =>
      `${entry.label} ${entry.id} ${entry.keywords ?? ''}`.toLocaleLowerCase().includes(search)).slice(0, 18);
  }
  return [...new Set([...favorites, ...(suggestions[type] ?? []), ...recent])]
    .flatMap(id => available.get(id) ?? []).slice(0, 16);
}
