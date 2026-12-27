import {resolveCage} from './subd-templates.js';
import {subdivideCatmullClark, validateSubdCage} from './subd-catmark.js';
import {cageDistanceWeight} from './modeling/freeform-editor/soft-selection.js';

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

function periodicFaces(cage) {
  const byKey=new Map(cage.faces.map((f,i)=>[detailParent(f),i]));
  const indices=Array.from({length:64},(_,i)=>{
    const next=16*Math.floor(i/16)+(i+1)%16;
    return byKey.get(detailParent([i,(i+16)%64,(next+16)%64,next]));
  });
  if (indices.includes(undefined) || cage.faces.length!==64)
    reject('细节层引用的四环控制笼已失效，请恢复原模板或重新选择父面。','','STALE_REFERENCE');
  return indices;
}

// Apply a compact radial bend and a signed transverse displacement. Radial
// control rows are spaced half a parent patch apart. When the outline is
// locked, deflection is carried by the upper crown and a twisting Z moment
// instead of translating the outer rim. The final B-rep is checked separately.
function addPetals(layer,grid,ringFaces,offsets) {
  const selected = new Set();
  const protect=layer.protect ?? {};
  for (const petal of [...(layer.petals??[])].sort((a,b)=>a.index-b.index)) {
    const {index,liftMm=0,curlMm=0,deflectMm=0,falloff=1}=petal;
    if (!Number.isInteger(index) || index<0 || index>3 || selected.has(index))
      reject('请选择不同的花瓣，编号为 0 至 3。','.petals');
    selected.add(index);
    if (![liftMm,curlMm,deflectMm].every(v=>Number.isFinite(v)&&Math.abs(v)<=5) ||
        !Number.isFinite(falloff) || falloff<.25 || falloff>4)
      reject('花瓣位移须在 ±5 mm 内，衰减须在 0.25 至 4 之间。','.petals');
    const angle=index*Math.PI/2;
    for (let n=-3;n<=3;n++) {
      const sector=(8*index+n+32)%32/2;
      const weight=cageDistanceWeight(Math.abs(n),4,'smooth')**falloff;
      const rows=[
        [0,0,deflectMm],
        [.5,.5*liftMm-.4*curlMm,protect.outline?0:.75*deflectMm],
        [1,1.16*liftMm+1.15*curlMm+n*.17*deflectMm,protect.outline?0:deflectMm],
      ];
      if (!protect.bottom) rows.push([1.5,.3*liftMm+.2*curlMm,protect.outline?0:.2*deflectMm]);
      if (!protect.centerHole) rows.push([3.5,.1*liftMm,.25*deflectMm]);
      for (const [r,height,side] of rows) {
        const fi=ringFaces[16*Math.floor(r)+Math.floor(sector)];
        const id=detailVertex(grid,fi,r%1,sector%1);
        const current=offsets.get(id)??[0,0,0];
        const delta=[-Math.sin(angle)*side,Math.cos(angle)*side,height];
        offsets.set(id,current.map((x,k)=>x+weight*delta[k]));
      }
    }
  }
  return [...selected];
}

export function prepareSubdDetail(cage, layer, sourceTemplate, conversionMode) {
  if (!layer) return;
  if (typeof layer.enabled !== 'boolean') reject('请指定细节层开关。','.enabled');
  if ((layer.offsets?.length ?? 0) > 256 || cage.faces.length > 64 || cage.vertices.length > 256)
    reject('细节层仅支持 256 个原始点、64 个父面和 256 条稀疏位移。','','SIZE_LIMIT');
  const grid = subdivideCatmullClark(cage);
  const offsets = detailOffsets(cage,layer,grid);
  const {protect:p}=layer;
  const protect=p?.bottom||p?.centerHole||p?.outline?p:undefined;
  if (p?.outlineSectors && !p.outline) reject('请启用外轮廓保护，再指定扇区。','.protect.outlineSectors');
  const petals=layer.petals?.length;
  if (petals && sourceTemplate && sourceTemplate!=='naturalFlower')
    reject('花瓣引用已失效，请恢复四瓣花模板或移除分瓣记录。','.petals','STALE_REFERENCE');
  const ringFaces=petals||protect?periodicFaces(cage):undefined;
  const selectedPetals=petals?addPetals(layer,grid,ringFaces,offsets):[];
  const moved = new Set();
  for (const [id,delta] of offsets) {
    if (!layer.enabled || !delta.some(Boolean)) continue;
    grid.vertices[id] = grid.vertices[id].map((x,k) => x+delta[k]);
    if (!grid.vertices[id].every(Number.isFinite)) reject('细节层位移后控制点坐标超限。','.offsets');
    moved.add(id);
  }
  if (moved.size && (protect||petals) && (cage.sharpness.size || !['exactRegular','adaptive','adaptiveStrict','adaptiveSmooth'].includes(conversionMode)))
    reject('分瓣与曲面保护需要光滑四环控制笼，请选择规则面精确转换或自适应转换。','');
  const report = {enabled:layer.enabled,level:1,parentCount:cage.faces.length,selectedPetals,
    controlCount:grid.vertices.length,offsetCount:layer.offsets?.length??0,movedCount:moved.size};
  return {grid:moved.size?grid:undefined,moved,report,ringFaces,protect};
}

// Schema validates JSON shape, then the operation boundary resolves references
// before scheduling OCCT. The kernel repeats this after base brush replay.
export function assertSubdDetail(params) {
  if (!params.detailLayer) return;
  const mode=params.conversionMode??(params.cage.template?'exactRegular':'fitted');
  prepareSubdDetail(validateSubdCage(resolveCage(params.cage)),params.detailLayer,params.cage.template,mode);
}
