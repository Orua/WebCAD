import {analyticCurveGeometry, containsAnalyticPoint, profileIntersections} from '../../modeling/profiles/profile-editing.js';

export const snapLabels = {
  endpoint: '端点', intersection: '交点', midpoint: '中点', center: '圆心', quadrant: '象限点',
  extension: '延长线', horizontal: '水平对齐', vertical: '竖直对齐',
  parallel: '平行', perpendicular: '垂直', tangent: '切线', equalLength: '等长',
};

const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const scale = (a, amount) => a.map(value => value * amount);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const normal = a => [-a[1], a[0]];
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const unit = v => scale(v, 1 / Math.hypot(...v));
const along = (point, origin, direction) => add(origin, scale(direction, dot(sub(point, origin), direction)));

function prepare(entity) {
  if (entity.type === 'line') {
    const {startMm: a, endMm: b} = entity;
    const length = distance(a, b);
    if (length < 1e-7) return;
    return {entity, a, b, length, direction: unit(sub(b, a)), points: [
      ['endpoint', a, 'start'], ['endpoint', b, 'end'], ['midpoint', scale(add(a, b), .5)],
    ]};
  }
  if (!['circle', 'arc3'].includes(entity.type)) return;
  const circle = analyticCurveGeometry(entity);
  const {center, radius, sweep, startAngle} = circle;
  if (!Number.isFinite(radius) || radius < 1e-7) return;
  const points = [['center', center]];
  const [x, y] = center;
  for (const candidate of [[x + radius, y], [x, y + radius], [x - radius, y], [x, y - radius]]) {
    if (containsAnalyticPoint(entity, candidate)) points.push(['quadrant', candidate]);
  }
  if (entity.type === 'arc3') {
    const mid = startAngle + sweep / 2;
    points.push(['endpoint', entity.startMm, 'start'], ['endpoint', entity.endMm, 'end'],
      ['midpoint', add(center, [radius * Math.cos(mid), radius * Math.sin(mid)])]);
  }
  return {entity, points, circle};
}

function closest(reference, point) {
  const {a, b, direction, length, circle, entity} = reference;
  if (direction) {
    const span = dot(sub(point, a), direction);
    return span < 0 ? a : span > length ? b : add(a, scale(direction, span));
  }
  const {center, radius} = circle;
  const offset = sub(point, center);
  const foot = distance(point, center) > 1e-9 ? add(center, scale(unit(offset), radius)) : add(center, [radius, 0]);
  if (containsAnalyticPoint(entity, foot)) return foot;
  return distance(point, entity.startMm) < distance(point, entity.endMm) ? entity.startMm : entity.endMm;
}

function tangencies(start, reference, pointer) {
  const {center, radius} = reference.circle;
  const offset = sub(start, center);
  const length = Math.hypot(...offset);
  if (Math.abs(length - radius) <= 1e-7 && containsAnalyticPoint(reference.entity, start)) {
    return [along(pointer, start, normal(unit(offset)))];
  }
  if (length <= radius) return [];
  const radial = unit(offset);
  const foot = add(center, scale(radial, radius ** 2 / length));
  const height = radius * Math.sqrt(1 - (radius / length) ** 2);
  return [-height, height].map(side => add(foot, scale(normal(radial), side)))
    .filter(point => containsAnalyticPoint(reference.entity, point));
}

const priority = {
  endpoint: 0, intersection: 0, midpoint: 1, center: 1, quadrant: 1,
  tangent: 2, extension: 3, horizontal: 3, vertical: 3, parallel: 4, perpendicular: 4, equalLength: 5,
};

export function createSketchSnap() {
  let references = [];
  let stamp = '';
  let awake = [];
  let candidates = [];
  let selected = 0;
  let lastClient;
  const choose = () => candidates[selected] ?? null;

  function reset() {
    awake = [];
    candidates = [];
    selected = 0;
    lastClient = undefined;
  }

  function setEntities(entities) {
    const currentStamp = JSON.stringify(entities);
    if (stamp === currentStamp) return;
    stamp = currentStamp;
    references = entities.flatMap(entity => {
      try {
        return prepare(entity) ?? [];
      } catch {
        return []; // The current form can contain incomplete or invalid curves.
      }
    });
    reset();
  }

  function update({point, start, project, disabled = false, radiusPx = 10, preferCenter = false}) {
    if (disabled) {
      candidates = [];
      selected = 0;
      lastClient = undefined;
      return null;
    }
    const client = project(point);
    if (!client?.every(Number.isFinite)) return null;
    const old = choose();
    const reuse = lastClient && distance(lastClient, client) <= 2 && old;
    lastClient = client;
    const px = target => distance(client, project(target));
    const nearby = [];
    const direct = [];
    const seen = new Set();

    function collect(out, kind, position, reference, guide, options = {}) {
      if (!position?.every(Number.isFinite)) return;
      if (start && distance(start, position) < 1e-7) return;
      const distancePx = px(position);
      if (distancePx > radiusPx) return;
      const referenceId = typeof reference === 'string' ? reference : reference.entity.id;
      const referenceType = typeof reference === 'string' ? undefined : reference.entity.type;
      const id = `${kind}:${referenceId}:${position.map(value => value.toFixed(6)).join(',')}`;
      if (!seen.has(id)) {
        seen.add(id);
        out.push({id, kind, position, guide, distancePx, label: snapLabels[kind], referenceId, referenceType, ...options});
      }
    }

    for (const reference of references) {
      const d = px(closest(reference, point));
      if (d <= radiusPx * 1.4) nearby.push({reference, d});
      for (const [kind, position, referencePoint] of reference.points) {
        collect(direct, kind, position, reference, undefined, {referencePoint});
      }
    }
    nearby.sort((a, b) => a.d - b.d);
    const touching = nearby.slice(0, 5).map(item => item.reference);
    if (touching.length) awake = [...new Set([...touching.slice(0, 2), ...awake])].slice(0, 3);

    const nearReferences = [...new Set([...touching, ...awake])];
    for (let i = 0; i < nearReferences.length; i++) {
      const {entity: a} = nearReferences[i];
      for (const {entity: b} of nearReferences.slice(i + 1)) {
        for (const {point: intersection} of profileIntersections(a, b)) {
          if (containsAnalyticPoint(a, intersection) && containsAnalyticPoint(b, intersection)) {
            collect(direct, 'intersection', intersection, `${a.id}:${b.id}`);
          }
        }
      }
    }
    const inferred = [];
    if (start) {
      collect(inferred, 'horizontal', [point[0], start[1]], '@axis', [start], {axisRelation: true, label: '水平'});
      collect(inferred, 'vertical', [start[0], point[1]], '@axis', [start], {axisRelation: true, label: '竖直'});
    }
    for (const reference of nearReferences) {
      const id = reference.entity.id;
      if (reference.direction) {
        const {a, b, direction, length} = reference;
        const projection = dot(sub(point, a), direction);
        if (projection < 0 || projection > length) {
          collect(inferred, 'extension', add(a, scale(direction, projection)), id, [projection < 0 ? a : b]);
        }
        if (start) {
          collect(inferred, 'parallel', along(point, start, direction), reference, [a, b]);
          collect(inferred, 'perpendicular', along(point, start, normal(direction)), reference, [a, b]);
          if (distance(start, point) > 1e-7) {
            collect(inferred, 'equalLength', add(start, scale(unit(sub(point, start)), length)), id, [a, b]);
          }
        }
      } else if (start) {
        for (const tangent of tangencies(start, reference, point)) {
          collect(inferred, 'tangent', tangent, reference, [reference.circle.center]);
        }
      }
    }
    for (const reference of awake) {
      for (const [, position] of reference.points) {
        // Suppress long projected alignment lines after moving far from the source.
        if (px(position) > 110) continue;
        collect(inferred, 'horizontal', [point[0], position[1]], reference.entity.id, [position]);
        collect(inferred, 'vertical', [position[0], point[1]], reference.entity.id, [position]);
      }
    }

    const score = item => item.distancePx + priority[item.kind] * 1.5 - (preferCenter && item.kind === 'center' ? 3 : 0);
    candidates = [...direct, ...inferred].sort((a, b) => {
      return score(a) - score(b)
        || priority[a.kind] - priority[b.kind] || a.id.localeCompare(b.id);
    }).filter((candidate, index, all) => all.findIndex(item => {
      return item.kind === candidate.kind && distance(item.position, candidate.position) < 1e-7;
    }) === index).slice(0, 8);
    selected = reuse ? Math.max(0, candidates.findIndex(candidate => candidate.id === old.id)) : 0;
    return choose();
  }

  return {
    setEntities, reset, update, current: choose,
    cycle() {
      if (candidates.length) selected = (selected + 1) % candidates.length;
      return choose();
    },
  };
}
