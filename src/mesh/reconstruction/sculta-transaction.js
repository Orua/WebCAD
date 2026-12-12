import {parseScultaSource} from './sculta-source.js';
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

export function appendScultaParts(document, bytes, sourceName, ids) {
  checkScultaPartIds(ids);
  const source = readSource(bytes), parts = source.parts.filter(part => !ids || ids.includes(part.id));
  if (ids && parts.length !== ids.length)
    throw Object.assign(new Error('选择中含源文件没有的零件。'), {code: 'SCULTA_SOURCE_INVALID'});
  assertFeatureCapacity(document.features, parts.length);
  const hash = binaryHash(bytes).slice(7), added = [];
  for (const part of parts) {
    const id = crypto.randomUUID();
    const recipe = 'units(' + JSON.stringify(source.units) + ')\n' + part.id + '=' +
      [part.primitive, ...part.modifiers].map(sourceCall).join(' | ');
    const reconstruction = {mode: 'sculta', recipe, sourceName, sourceSha256: hash, line: part.line};
    document.features.push({id, op: 'scultaPart', name: part.id, refs: [], params: {source: recipe}, reconstruction});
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
  return buildScultaPart(part, source.scaleMm, cad);
}
