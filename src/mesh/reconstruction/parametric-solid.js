import {add, cross, distance, dot, scale, scope, splineEdge, sub, unit, validShape} from '../../modeling/freeform/exact-input.js';
import {buildFairSections} from './fair-section-skin.js';
import {fitCircularLoop, loopCorners, profileCorners, roundedLoopEdges, sectionWire} from './curves.js';

const axis = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

export function checkSolid(shape, cad) {
  const solids = shape.solids;
  try {
    if (solids.length !== 1 || !validShape(shape, cad.getOC()) || !(cad.measureVolume(shape) > 1e-9))
      throw new Error('重建结果没有形成有效的单一封闭实体');
    return shape;
  } finally {
    solids.forEach(solid => solid.delete());
  }
}

function loftWires(wires, cad, hold) {
  const oc = cad.getOC();
  const builder = hold(new oc.BRepOffsetAPI_ThruSections(true, false, 1e-6));
  builder.CheckCompatibility(false);
  builder.SetMaxDegree(3);
  for (const wire of wires) builder.AddWire(wire.wrapped);
  builder.Build();
  if (!builder.IsDone()) throw new Error(`截面放样失败（${builder.GetStatus()}）`);
  return checkSolid(hold(cad.cast(builder.Shape())), cad).clone();
}

export function loftSections(sections, corners, tolerance, cad) {
  const {hold, close} = scope();
  try {
    return loftWires(sections.map((points, i) => sectionWire(points, Array.isArray(corners[i]) ? corners[i] : corners, tolerance, cad, hold)), cad, hold);
  } finally {
    close();
  }
}

export function circularSectionsSolid(stations, cad) {
  const {hold, close} = scope();
  const oc = cad.getOC();
  let side;
  try {
    const wires = stations.map(({center, radius, normal}) => {
      side ??= unit(cross(Math.abs(normal[2]) < 0.9 ? axis[2] : axis[1], normal));
      side = unit(sub(side, scale(normal, dot(side, normal))));
      if (!side) throw new Error('相邻截面切向变化过大');
      const frame = hold(new oc.gp_Ax2(hold(new oc.gp_Pnt(...center)),
        hold(new oc.gp_Dir(...normal)), hold(new oc.gp_Dir(...side))));
      const circle = hold(new oc.gp_Circ(frame, radius));
      const edge = hold(cad.cast(hold(new oc.BRepBuilderAPI_MakeEdge(circle)).Edge()));
      return hold(cad.assembleWire([edge]));
    });
    return loftWires(wires, cad, hold);
  } finally {
    close();
  }
}

function profileWire(points, normal, tolerance, cad, hold) {
  const circle = fitCircularLoop(points, tolerance);
  if (circle)
    return hold(cad.assembleWire([hold(cad.makeCircle(circle.radius, circle.center,
      dot(circle.normal, normal) < 0 ? scale(normal, -1) : normal))]));
  const rounded = roundedLoopEdges(points, Math.min(tolerance, .001), cad, hold);
  if (rounded) return hold(cad.assembleWire(rounded));
  return sectionWire(points, profileCorners(points), tolerance, cad, hold);
}

export function extrudeLoops(loops, direction, height, tolerance, cad) {
  const {hold, close} = scope();
  try {
    const wires = loops.map((points, i) => {
      const origin = points[0];
      const signedArea = points.reduce((sum, point, j) => sum +
        dot(cross(sub(points.at(j - 1), origin), sub(point, origin)), direction), 0);
      return profileWire((signedArea > 0) === (i === 0) ? points : points.toReversed(), direction, tolerance, cad, hold);
    });
    const face = hold(cad.makeFace(wires[0], wires.slice(1)));
    const result = hold(cad.basicFaceExtrusion(face, hold(new cad.Vector(scale(direction, height)))));
    return checkSolid(result, cad).clone();
  } finally {
    close();
  }
}

export function sweepProfile(profile, points, {closed = false, tolerance = 0.001, normalHint}, cad) {
  const {hold, close} = scope();
  const oc = cad.getOC();
  let stage = '中心曲线';
  try {
    const circle = fitCircularLoop(profile.map(point => [...point, 0]), tolerance);
    // A long spatial trajectory can exceed the native pipe's transport and
    // approximation budget. Explicit ordered discs constrain the spline skin
    // by position, normal and radius at each station.
    if (!closed && circle && Math.hypot(...circle.center) <= tolerance && points.length > 64) {
      stage = '圆截面输运放样';
      const stations = points.map((center, i) => {
        const incoming = i ? unit(sub(center, points[i - 1])) : null;
        const outgoing = i + 1 < points.length ? unit(sub(points[i + 1], center)) : null;
        const normal = incoming && outgoing ? unit(add(incoming, outgoing)) : incoming || outgoing;
        if (!normal) throw new Error(`第 ${i + 1} 站中心线切向无效`);
        return {center, radius: circle.radius, normal};
      });
      return circularSectionsSolid(stations.filter((_, i) => i % 2 === 0 || i === stations.length - 1), cad);
    }
    const rounded = closed && roundedLoopEdges(points, tolerance, cad, hold);
    const edges = rounded || [points.length === 2
      ? hold(cad.makeLine(...points))
      : splineEdge(points, {closed, fitTolerance: !closed && points.length > 64 ? tolerance : undefined}, cad, hold)];
    const spine = hold(cad.assembleWire(edges));
    const start = hold(edges[0].pointAt(0)).toTuple();
    const normal = unit(hold(edges[0].tangentAt(0)).toTuple());
    if (!normal) throw new Error('扫掠起点切线无效');
    // Local X follows the horizontal path normal for the usual XY design
    // plane. Choose the other reference when the initial tangent is vertical.
    const up = normalHint || (Math.abs(normal[2]) < 0.95 ? axis[2] : axis[1]);
    const x = unit(cross(up, normal));
    if (!x) throw new Error('扫掠需要与路径切线不同的截面参考方向');
    const y = cross(normal, x);
    const locate = ([u, v]) => add(start, add(scale(x, u), scale(y, v)));
    stage = '截面';
    const wire = circle
      ? hold(cad.assembleWire([hold(cad.makeCircle(circle.radius, locate(circle.center), normal))]))
      : profileWire(profile.map(locate), normal, tolerance, cad, hold);
    const builder = hold(new oc.BRepOffsetAPI_MakePipeShell(spine.wrapped));
    builder.SetTolerance(tolerance, tolerance, 0.001);
    builder.SetMaxSegments(256);
    // Bind the profile to the explicit start vertex. The nearest point on a
    // self-approaching spine can lie on another turn.
    const vertices = Array.from(cad.iterTopo(spine.wrapped, 'vertex'), raw => hold(cad.cast(raw)));
    const position = vertices.find(vertex => distance(vertex.asTuple(), start) < 1e-6);
    if (!position) throw new Error('中心曲线起点拓扑无效');
    builder.Add(wire.wrapped, position.wrapped, false, false);
    stage = '扫掠曲面';
    builder.Build();
    if (!builder.IsDone() || !builder.MakeSolid()) throw new Error('未形成闭合的扫掠体');
    const solid = hold(cad.cast(builder.Shape()));
    return checkSolid(solid, cad).clone();
  } catch (error) {
    const detail = error instanceof WebAssembly.Exception ? oc.getExceptionMessage(error).filter(Boolean).join(' · ') : error.message;
    throw new Error(`${stage}：${detail || '内核未完成'}`, {cause: error});
  } finally {
    close();
  }
}

function nonuniformScale(shape, factors, cad, hold) {
  const oc = cad.getOC(), transform = hold(new oc.gp_GTrsf());
  for (let i = 0; i < 3; i++) transform.SetValue(i + 1, i + 1, factors[i]);
  const builder = hold(new oc.BRepBuilderAPI_GTransform(shape.wrapped, transform, true));
  if (!builder.IsDone()) throw new Error('非均匀缩放失败');
  return cad.cast(builder.Shape());
}

export function buildScultaPart(part, scaleMm, cad, fairChain) {
  const {hold, close} = scope();
  const {primitive, modifiers} = part;
  const [a, b, c] = primitive.args, options = primitive.options;
  const tolerance = Math.max(0.000003 * scaleMm, 1e-6);
  const profile = (points, height) => points.map(([x, y]) => [x * scaleMm, y * scaleMm, height]);
  let shape, construction;
  try {
    switch (primitive.name) {
      case 'cyl':
        construction = {radiusMm: a * scaleMm, heightMm: b * scaleMm, baseZMm: (options.z0 ?? 0) * scaleMm};
        shape = hold(cad.makeCylinder(construction.radiusMm, construction.heightMm, [0, 0, construction.baseZMm]));
        break;
      case 'sphere':
        construction = {radiusMm: a * scaleMm};
        shape = hold(cad.makeSphere(construction.radiusMm));
        break;
      case 'extrude2d': {
        const loops = [a, ...(options.holes || [])].map(points => profile(points, b * scaleMm));
        construction = {loops, heightMm: (c - b) * scaleMm};
        shape = hold(extrudeLoops(loops, axis[2], construction.heightMm, tolerance, cad));
        break;
      }
      case 'loft': {
        const sections = a.map(([z, points]) => profile(points, z * scaleMm));
        const corners = loopCorners(sections[0]);
        construction = {sections, corners};
        if (fairChain) {
          const fair = buildFairSections(fairChain, cad, new Set([part.id])).get(part.id);
          construction = {...construction, fairing:fair.construction};
          shape = hold(fair.shape);
        } else shape = hold(loftSections(sections, corners, tolerance, cad));
        break;
      }
      case 'sweep': {
        const section = a.map(point => scale(point, scaleMm)), points = b.map(point => scale(point, scaleMm));
        const closed = options.closed === true;
        const maximumError = Math.max(tolerance, 0.00025 * scaleMm);
        construction = {centerline: points, section, closed, pathFitToleranceMm: maximumError};
        shape = hold(sweepProfile(section, points, {closed, tolerance: maximumError}, cad));
        break;
      }
      default:
        throw new Error('未知的重建参数');
    }
    for (const {name, args} of modifiers) {
      if (name === 'move') shape = hold(shape.clone().translate(scale(args, scaleMm)));
      if (name === 'rot') {
        for (const [i, angle] of args.entries())
          if (angle) shape = hold(shape.clone().rotate(angle, [0, 0, 0], axis[i]));
      }
      if (name === 'scale') {
        shape = hold(args.every(factor => factor === args[0])
          ? shape.clone().scale(args[0])
          : nonuniformScale(shape, args, cad, hold));
      }
    }
    const result = checkSolid(shape, cad).clone();
    result.reconstructionReport = {source: 'sculta', part: part.id, line: part.line, primitive: primitive.name,
      construction, modifiers};
    return result;
  } catch (error) {
    throw Object.assign(new Error(`Sculta ${part.line} 行 ${part.id}：${error.message || error}`),
      {code: 'RECONSTRUCTION_GEOMETRY_FAILED', cause: error});
  } finally {
    close();
  }
}
