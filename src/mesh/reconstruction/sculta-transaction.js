import {parseScultaSource} from './sculta-source.js';
import {planFairSections} from './fair-section-skin.js';
import {buildScultaPart} from './parametric-solid.js';
import {binaryHash} from '../../contracts/operation-schema.js';
import {assertFeatureCapacity} from '../../document-limits.js';

const identifier = /^[A-Za-z_]\w{0,63}$/;
export function checkScultaPartIds(ids) {
  if (ids !== undefined && (!Array.isArray(ids) || !ids.length || ids.length > 64 ||
      ids.some(id => typeof id !== 'string' || !identifier.test(id)) || new Set(ids).size !== ids.length))
    throw Object.assign(new Error('partIds 须为不重复的 Sculta 零件标识。'), {code: 'PARAM_SCHEMA_INVALID'});
}

function readSource(bytes) {
  let text;
  try {
    text = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
  } catch {
    throw Object.assign(new Error('Sculta 文件须为 UTF-8。'), {code: 'SCULTA_SOURCE_INVALID'});
  }
  return parseScultaSource(text);
}

export function inspectSculta(bytes, sourceName) {
  const source = readSource(bytes);
  return {name: sourceName, sourceSha256: binaryHash(bytes).slice(7), sourceBytes: bytes.byteLength,
    units: source.units, objectCount: source.parts.length,
    parts: source.parts.map(({id, line, primitive}) => ({id, line, primitive: primitive.name}))};
}

function sourceCall({name, args, options}) {
  return name + '(' + [...args.map(arg => JSON.stringify(arg)),
    ...Object.entries(options).map(([key, value]) => key + '=' + JSON.stringify(value))].join(',') + ')';
}

function recipeLine(part) {
  return part.id + '=' + [part.primitive, ...part.modifiers].map(sourceCall).join(' | ');
}

function loftChains(source) {
  const entries = source.parts.filter(p => p.primitive.name === 'loft').map(p => ({
    index: p.id,
    frame: JSON.stringify(p.modifiers.filter(m => ['scale','move','rot'].includes(m.name)).map(m => [m.name,m.args])),
    sections: p.primitive.args[0].map(([z,points]) => points.map(([x,y]) =>
      [x*source.scaleMm,y*source.scaleMm,z*source.scaleMm])),
  }));
  return planFairSections(entries);
}

export function appendScultaParts(document, bytes, sourceName, ids) {
  checkScultaPartIds(ids);
  const source = readSource(bytes), parts = source.parts.filter(part => !ids || ids.includes(part.id));
  if (ids && parts.length !== ids.length)
    throw Object.assign(new Error('选择中含源文件没有的零件。'), {code: 'SCULTA_SOURCE_INVALID'});
  assertFeatureCapacity(document.features, parts.length);
  const hash = binaryHash(bytes).slice(7), added = [];
  const units = 'units(' + JSON.stringify(source.units) + ')\n';
  const shared = new Map();
  for (const chain of loftChains(source).filter(group => group.ranges.length > 1)) {
    const ids = new Set(chain.ranges.map(row => row.index));
    const context = units + source.parts.filter(p => ids.has(p.id)).map(recipeLine).join('\n');
    if (context.length <= 262144) for (const id of ids) shared.set(id,context);
  }
  for (const part of parts) {
    const id = crypto.randomUUID();
    const recipe = units + recipeLine(part);
    const reconstruction = {mode: 'sculta', recipe, sourceName, sourceSha256: hash, line: part.line};
    document.features.push({id, op: 'scultaPart', name: part.id, refs: [], params: {source: recipe, ...(shared.has(part.id) ? {fairingSource:shared.get(part.id)} : {})}, reconstruction});
    const color = part.modifiers.findLast(modifier => modifier.name === 'mat')?.options.color;
    if (color) {
      const hex = color.map(component => Math.round(255 * component).toString(16).padStart(2, '0')).join('');
      document.colors = {...document.colors, [id]: '#' + hex};
    }
    added.push(id);
  }
  return {ids: added, id: added[0], large: false, sourceSha256: hash,
    parts: {requested: parts.length, rebuilt: added.length, unselected: source.parts.length - added.length}};
}

export function buildScultaFeature(params, cad, provenance) {
  const source = parseScultaSource(params.source);
  if (source.parts.length !== 1)
    throw Object.assign(new Error('scultaPart 需要单个零件。'), {code: 'SCULTA_SOURCE_INVALID'});
  const part = {...source.parts[0], ...(provenance ? {line: provenance.line} : {})};
  let chain;
  if (params.fairingSource !== undefined) {
    const family = parseScultaSource(params.fairingSource);
    const member = family.parts.find(p => p.id === part.id);
    if (family.units !== source.units || !member || recipeLine(member) !== recipeLine(part))
      throw Object.assign(new Error('光顺参考与当前截面来源不同。'), {code:'SCULTA_SOURCE_INVALID'});
    chain = loftChains(family).find(group => group.ranges.length > 1 && group.ranges.some(r => r.index === part.id));
    if (!chain) throw Object.assign(new Error('光顺邻件缺少完整对应截面。'), {code:'SCULTA_SOURCE_INVALID'});
  }
  return buildScultaPart(part, source.scaleMm, cad, chain);
}
