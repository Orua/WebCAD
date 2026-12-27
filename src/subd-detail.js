import {resolveCage} from './subd-templates.js';
import {subdivideCatmullClark, validateSubdCage} from './subd-catmark.js';

function reject(message, path, code = 'PARAM_SCHEMA_INVALID') {
  throw Object.assign(new Error(message), {code, path:'args.params.detailLayer' + path});
}

// Parent IDs deliberately contain the ordered corner IDs. A reordered face list
// still resolves, but a changed winding or a different corner origin cannot
// silently apply an old UV offset to an unrelated point.
export const detailParent = face => face.join(':');

export function detailVertex(grid, parentIndex, u, v) {
  const [a,b,c,d] = grid.faces.slice(4*parentIndex, 4*parentIndex+4);
  return [[a[0],a[1],b[0]],[d[1],a[2],b[1]],[d[0],c[1],c[0]]][v*2][u*2];
}

function detailOffsets(cage, layer, grid) {
  const parents = new Map(cage.faces.map((face, index) => [detailParent(face), index]));
  const offsets = new Map();
  for (const [i,{parent,u,v,deltaMm}] of (layer.offsets ?? []).entries()) {
    const path = '.offsets.'+i;
    if (!parents.has(parent)) reject(`细节层父面 ${parent} 引用已失效，请恢复控制笼或重新选择父面。`,path+'.parent','STALE_REFERENCE');
    if (![u,v].every(t => [0,.5,1].includes(t)) || !Array.isArray(deltaMm) ||
        deltaMm.length !== 3 || !deltaMm.every(Number.isFinite)) reject('局部坐标须取 0、0.5 或 1，位移须为三个有限毫米数值。',path);
    const id = detailVertex(grid,parents.get(parent),u,v);
    if (offsets.has(id)) reject(`第 ${i+1} 条局部位移重复引用共享控制点，请合并位移。`,path);
    offsets.set(id,deltaMm);
  }
  return offsets;
}

export function prepareSubdDetail(cage, layer) {
  if (!layer) return;
  if (typeof layer.enabled !== 'boolean') reject('请指定细节层开关。','.enabled');
  if ((layer.offsets?.length ?? 0) > 256 || cage.faces.length > 64 || cage.vertices.length > 256)
    reject('细节层仅支持 256 个原始点、64 个父面和 256 条稀疏位移。','','SIZE_LIMIT');
  const grid = subdivideCatmullClark(cage);
  const offsets = detailOffsets(cage,layer,grid);
  const moved = new Set();
  for (const [id,delta] of offsets) {
    if (!layer.enabled || !delta.some(Boolean)) continue;
    grid.vertices[id] = grid.vertices[id].map((x,k) => x+delta[k]);
    if (!grid.vertices[id].every(Number.isFinite)) reject('细节层位移后控制点坐标超限。','.offsets');
    moved.add(id);
  }
  const report = {enabled:layer.enabled,level:1,parentCount:cage.faces.length,
    controlCount:grid.vertices.length,offsetCount:offsets.size,movedCount:moved.size};
  return {grid:moved.size?grid:undefined,moved,report};
}

// Schema validates JSON shape, then the operation boundary resolves references
// before scheduling OCCT. The kernel repeats this after base brush replay.
export function assertSubdDetail(params) {
  if (!params.detailLayer) return;
  prepareSubdDetail(validateSubdCage(resolveCage(params.cage)),params.detailLayer);
}
