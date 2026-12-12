const SOURCE_LIMIT = 256 * 1024;
const PART_LIMIT = 64;
const TOKEN_LIMIT = 90000;
const TOKEN = /[^\S\r\n]+|\#[^\r\n]*|\r\n?|\n|"(?:[^"\\\r\n]|\\["\\])*"|[A-Za-z_]\w*|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[(),\[\]=|]/y;
const names = /^[A-Za-z_]\w{0,63}$/;
const maximumCoordinate = 100000;
const isNumber = value => Number.isFinite(value) && Math.abs(value) <= maximumCoordinate;
const isPoint = (value, dimensions) => Array.isArray(value) && value.length === dimensions && value.every(isNumber);
const isPath = (value, dimensions, minimum, maximum) =>
  Array.isArray(value) && value.length >= minimum && value.length <= maximum && value.every(point => isPoint(point, dimensions));
const label = value => typeof value === 'string' && value.length > 0 && value.length <= 80 && !/[\u0000-\u001f\u007f]/.test(value);
const unitScale = new Map([['mm', 1], ['cm', 10], ['m', 1000], ['in', 25.4]]);

function sourceError(token, message) {
  return Object.assign(new Error(`Sculta ${token.line}:${token.column} ${message}`), {
    code: 'SCULTA_SOURCE_INVALID', line: token.line, column: token.column,
  });
}

function tokenize(text) {
  const pattern = new RegExp(TOKEN);
  const tokens = [];
  let offset = 0, line = 1, column = 1;
  while (offset < text.length) {
    pattern.lastIndex = offset;
    const match = pattern.exec(text);
    const token = {value: match?.[0] ?? '', line, column};
    if (!match) throw sourceError(token, '无法识别的字符');
    const {value} = token;
    offset = pattern.lastIndex;
    if (value.startsWith('\n') || value.startsWith('\r')) {
      tokens.push({...token, value: '\n'});
      line++;
      column = 1;
    } else {
      if (value.trim() && !value.startsWith('#')) tokens.push(token);
      column += value.length;
    }
    if (tokens.length > TOKEN_LIMIT) throw sourceError(token, '超出参数容量');
  }
  tokens.push({value: '', line, column});
  return tokens;
}

function callSpec(call, argumentCount, allowedOptions, valid) {
  if (call.args.length !== argumentCount || Object.keys(call.options).some(key => !allowedOptions.includes(key)) || !valid)
    throw sourceError(call, `参数不符合 ${call.name} 的支持范围`);
}

function checkSegments(call) {
  const {segs} = call.options;
  return segs === undefined || (Number.isInteger(segs) && segs >= 3 && segs <= 512);
}

function validatePrimitive(call) {
  const [a, b, c] = call.args;
  const options = call.options;
  const profile = value => isPath(value, 2, 3, 160);
  const positive = value => isNumber(value) && value > 0;
  switch (call.name) {
    case 'cyl':
      callSpec(call, 2, ['segs', 'z0'], positive(a) && positive(b) && isNumber(options.z0 ?? 0) && checkSegments(call));
      break;
    case 'sphere':
      callSpec(call, 1, ['segs'], positive(a) && checkSegments(call));
      break;
    case 'extrude2d':
      callSpec(call, 3, ['holes'], profile(a) && isNumber(b) && isNumber(c) && c > b &&
        (options.holes === undefined || (Array.isArray(options.holes) && options.holes.length <= 16 && options.holes.every(profile))));
      break;
    case 'sweep':
      callSpec(call, 2, ['closed'], profile(a) && isPath(b, 3, options.closed ? 4 : 2, 512) &&
        (options.closed === undefined || typeof options.closed === 'boolean'));
      break;
    case 'loft':
      callSpec(call, 1, ['segs'], Array.isArray(a) && a.length >= 2 && a.length <= 48 &&
        a.every((station, i) => Array.isArray(station) && station.length === 2 && isNumber(station[0]) &&
          profile(station[1]) && (!i || (station[0] > a[i - 1][0] && station[1].length === a[0][1].length))) && checkSegments(call));
      break;
    default:
      throw sourceError(call, `不支持几何调用 ${call.name}`);
  }
}

function validateModifier(call) {
  const [a] = call.args;
  const {angle, color, metallic, roughness} = call.options;
  const fraction = value => isNumber(value) && value >= 0 && value <= 1;
  switch (call.name) {
    case 'rot':
    case 'move':
    case 'scale':
      callSpec(call, 3, [], isPoint(call.args, 3) && (call.name !== 'scale' || call.args.every(value => value >= 0.001 && value <= 100)));
      break;
    case 'group':
      callSpec(call, 1, [], label(a));
      break;
    case 'smooth':
      callSpec(call, 0, ['angle'], angle === undefined || (isNumber(angle) && angle >= 0 && angle <= 180));
      break;
    case 'mat':
      callSpec(call, 1, ['color', 'metallic', 'roughness'], label(a) &&
        (color === undefined || (isPoint(color, 3) && color.every(fraction))) &&
        (metallic === undefined || fraction(metallic)) && (roughness === undefined || fraction(roughness)));
      break;
    default:
      throw sourceError(call, `不支持修饰调用 ${call.name}`);
  }
}

// Parse only literal lists/tuples and named calls. No evaluation or variable lookup.
export function parseScultaSource(raw) {
  if (typeof raw !== 'string' || raw.length > SOURCE_LIMIT || new TextEncoder().encode(raw).length > SOURCE_LIMIT)
    throw sourceError({line: 1, column: 1}, '源文件须为不超过 256 KiB 的 UTF-8 文本');
  const tokens = tokenize(raw.replace(/^\uFEFF/, ''));
  let index = 0;
  const current = () => tokens[index];
  const match = value => current().value === value && !!tokens[index++];
  const expect = value => {
    if (!match(value)) throw sourceError(current(), `需要 ${value}`);
  };
  const skipLines = () => { while (match('\n')) {} };
  function list(end, read) {
    const values = [];
    skipLines();
    while (!match(end)) {
      values.push(read());
      if (values.length > 512) throw sourceError(current(), '数组过长');
      skipLines();
      if (match(end)) break;
      expect(',');
      skipLines();
    }
    return values;
  }
  function literal(depth = 0) {
    const token = current();
    if (depth > 6) throw sourceError(token, '参数嵌套过深');
    if (match('[')) return list(']', () => literal(depth + 1));
    if (match('(')) return list(')', () => literal(depth + 1));
    const {value} = token;
    index++;
    if (value.startsWith('"')) return JSON.parse(value);
    if (value === 'true' || value === 'false') return value === 'true';
    if (value && isNumber(Number(value))) return Number(value);
    throw sourceError(token, '只支持数值、字符串、布尔值及字面数组');
  }
  function call() {
    const token = current();
    if (!names.test(token.value)) throw sourceError(token, '需要函数名');
    index++;
    expect('(');
    const args = [], options = Object.create(null);
    list(')', () => {
      if (tokens[index + 1]?.value === '=') {
        const key = current();
        if (!names.test(key.value) || Object.hasOwn(options, key.value)) throw sourceError(key, '关键字不合法或重复');
        index += 2;
        options[key.value] = literal();
      } else {
        if (Object.keys(options).length) throw sourceError(current(), '位置参数必须排在关键字前');
        args.push(literal());
      }
    });
    return {name: token.value, args, options: {...options}, line: token.line, column: token.column};
  }
  function endStatement() {
    if (current().value) expect('\n');
    skipLines();
  }
  skipLines();
  const unitCall = call();
  const units = unitCall.args[0];
  callSpec(unitCall, 1, [], unitCall.name === 'units' && unitScale.has(units));
  endStatement();
  const parts = [], identifiers = new Set();
  while (current().value) {
    const token = tokens[index++];
    if (!names.test(token.value) || identifiers.has(token.value) || parts.length >= PART_LIMIT)
      throw sourceError(token, '零件标识无效、重复或零件过多');
    identifiers.add(token.value);
    expect('=');
    const primitive = call();
    validatePrimitive(primitive);
    const modifiers = [];
    while (match('|')) {
      skipLines();
      const modifier = call();
      validateModifier(modifier);
      modifiers.push(modifier);
      if (modifiers.length > 16) throw sourceError(modifier, '修饰调用过多');
    }
    endStatement();
    parts.push({id: token.value, line: token.line, primitive, modifiers});
  }
  if (!parts.length) throw sourceError(current(), '需要至少一个零件');
  return {units, scaleMm: unitScale.get(units), parts};
}
