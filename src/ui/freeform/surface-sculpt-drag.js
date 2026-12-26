import {
  Box3, BufferAttribute, BufferGeometry, DoubleSide, Group, Line, LineBasicMaterial,
  LineLoop, Matrix3, Mesh, MeshBasicMaterial, Vector3,
} from 'three';
import {worldUnitsPerPixel} from '../../viewport/edge-picking.js';

const dragThresholdPx = 4;
const maxPreviewTriangles = 24000;
const cyan = 0x0e7490;
const positive = 0x0d9488;
const negative = 0xcf671d;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export function pickSculptSurface(viewport, event) {
  const entries = [...viewport.drawEntries()].filter(({root}) => root.visible);
  for (const {mesh} of entries) mesh.updateWorldMatrix(true, false);
  const hit = viewport.ray(event).intersectObjects(entries.map(({mesh}) => mesh), false)
    .find(candidate => viewport.isVisiblePoint(candidate.point));
  if (!hit || hit.object.userData.assemblyPart || !hit.face) return null;
  const {bodyId, body} = hit.object.userData;
  const triangle = hit.faceIndex * 3;
  const group = body.faceGroups?.find(row => triangle >= row.start && triangle < row.start + row.count);
  if (!Number.isInteger(group?.faceId)) return null;
  // The interpolated normal from Raycaster can point toward the camera for
  // double-sided materials. Orient it with the source triangle's winding.
  const normal = hit.normal?.clone() ?? hit.face.normal.clone();
  if (normal.dot(hit.face.normal) < 0) normal.negate();
  normal.applyNormalMatrix(new Matrix3().getNormalMatrix(hit.object.matrixWorld));
  if (!normal.lengthSq()) return null;
  return {
    type:'face', id:bodyId, topologyId:group.faceId, point:hit.point.toArray(),
    normal, mesh:hit.object, group,
  };
}

export function sculptDragAmount({point, axis, camera, width, height}) {
  const scale = worldUnitsPerPixel(camera, point, height);
  const px = value => new Vector3(value.x * width / 2, -value.y * height / 2, 0);
  const start = px(point.clone().project(camera));
  const end = px(point.clone().addScaledVector(axis, scale * 40).project(camera));
  const offset = end.sub(start);
  const length = offset.length();
  // When looking down the motion axis there is no projected handle length.
  // Vertical movement still expresses positive and negative displacement.
  if (!Number.isFinite(length) || length < 8) return (_dx, dy) => -dy * scale;
  const direction = offset.divideScalar(length);
  const mmPerPixel = scale * Math.min(40 / length, 3);
  return (dx, dy) => (dx * direction.x + dy * direction.y) * mmPerPixel;
}

export function prepareSculptDisplayPatch(hit, radius) {
  const {mesh, group, point} = hit;
  if (!(radius > 0) || !mesh.geometry.index) return null;
  const original = mesh.geometry.getAttribute('position'), index = mesh.geometry.index;
  const vertices = [], triangles = [], byIndex = new Map(), edges = new Map();
  const center = new Vector3().fromArray(point);
  // Cull to the current local brush before applying the triangle budget. A
  // densely tessellated face can still have a small, fast editable region.
  const extent = new Vector3().setScalar(2.3 * radius);
  const bounds = new Box3().setFromCenterAndSize(center, extent).applyMatrix4(mesh.matrixWorld.clone().invert());
  const within = id => {
    const x = original.getX(id), y = original.getY(id), z = original.getZ(id);
    return x >= bounds.min.x && x <= bounds.max.x &&
      y >= bounds.min.y && y <= bounds.max.y && z >= bounds.min.z && z <= bounds.max.z;
  };
  function vertex(id) {
    if (!byIndex.has(id)) {
      byIndex.set(id, vertices.length);
      const world = new Vector3().fromBufferAttribute(original, id).applyMatrix4(mesh.matrixWorld);
      vertices.push({world, distance:world.distanceTo(center), protected:false});
    }
    return byIndex.get(id);
  }
  function edge(a, b) {
    const key = a < b ? a * original.count + b : b * original.count + a;
    const saved = edges.get(key);
    if (saved) saved.count++;
    else edges.set(key, {a, b, count:1});
  }
  for (let offset = group.start; offset < group.start + group.count; offset += 3) {
    const first = index.getX(offset), second = index.getX(offset + 1), third = index.getX(offset + 2);
    if (!within(first) && !within(second) && !within(third)) continue;
    if (triangles.length === maxPreviewTriangles) return null;
    const a = vertex(first), b = vertex(second), c = vertex(third);
    triangles.push([a, b, c]);
    edge(a, b); edge(b, c); edge(c, a);
  }
  // Keep outer rims, inner trims, and the boundary of the retained patch
  // pinned. The latter lies outside the active falloff.
  for (const {a, b, count} of edges.values()) {
    if (count === 2) continue;
    vertices[a].protected = vertices[b].protected = true;
  }
  return {vertices, triangles};
}

export function sculptDisplayPositions(patch, axis, radius, amount) {
  if (!patch || !(radius > 0) || !Number.isFinite(amount)) return new Float32Array();
  const positions = [];
  for (const triangle of patch.triangles) {
    const corners = triangle.map(index => patch.vertices[index]);
    if (!corners.some(vertex => !vertex.protected && vertex.distance < radius)) continue;
    for (const {world, distance, protected: fixed} of corners) {
      const t = fixed ? 0 : Math.max(0, 1 - distance / radius);
      const weight = t * t * t * (10 + t * (-15 + 6 * t));
      positions.push(world.x + axis.x * weight * amount, world.y + axis.y * weight * amount,
        world.z + axis.z * weight * amount);
    }
  }
  return Float32Array.from(positions);
}

function setPositions(object, positions) {
  object.visible = positions.length > 0;
  if (!object.visible) return;
  const previous = object.geometry.getAttribute('position');
  if (previous?.array.length === positions.length) {
    previous.array.set(positions);
    previous.needsUpdate = true;
    object.geometry.boundingSphere = null;
  } else {
    object.geometry.dispose();
    object.geometry = new BufferGeometry();
    object.geometry.setAttribute('position', new BufferAttribute(positions, 3));
  }
}

function radiusPositions(center, normal, radius) {
  const reference = Math.abs(normal.z) < .9 ? new Vector3(0, 0, 1) : new Vector3(1, 0, 0);
  const x = reference.cross(normal).normalize(), y = normal.clone().cross(x);
  const points = new Float32Array(48 * 3);
  for (let i = 0; i < 48; i++) {
    const theta = 2 * Math.PI * i / 48;
    center.clone().addScaledVector(x, radius * Math.cos(theta))
      .addScaledVector(y, radius * Math.sin(theta)).toArray(points, i * 3);
  }
  return points;
}

function axisFor(hit, direction) {
  if (direction?.kind === 'normal') return hit.normal.clone();
  const vector = direction?.kind === 'vector' ? direction.vector : null;
  if (!Array.isArray(vector) || vector.length !== 3 || !vector.every(Number.isFinite)) return null;
  const axis = new Vector3(...vector);
  return axis.lengthSq() > 1e-14 ? axis.normalize() : null;
}

export function mountSurfaceSculptDrag(viewport, {read, onPick, onAmount, onFinish}) {
  const {host, controls, scene} = viewport;
  const canvas = viewport.renderer.domElement, win = canvas.ownerDocument.defaultView;
  const overlay = new Group();
  const ring = new LineLoop(new BufferGeometry(), new LineBasicMaterial({color:cyan, depthTest:false, toneMapped:false}));
  const axisLine = new Line(new BufferGeometry(), new LineBasicMaterial({color:cyan, depthTest:false, toneMapped:false}));
  const deformation = new Mesh(new BufferGeometry(), new MeshBasicMaterial({
    color:positive, opacity:.38, transparent:true, side:DoubleSide, depthTest:false, depthWrite:false, toneMapped:false,
  }));
  ring.renderOrder = 1002;
  axisLine.renderOrder = 1003;
  deformation.renderOrder = 1001;
  overlay.add(deformation, ring, axisLine);
  overlay.visible = false;
  scene.add(overlay);

  let closed = false, active = null, picked = null, patch = null, frame = null;
  // Split cells have their own cameras. Never project a drag using the full canvas.
  const blocked = () => viewport.interactionLocked || viewport.callbacks?.isExperienceSplit?.();
  function update() {
    frame = null;
    if (closed) return;
    const draft = read();
    const eligible = !blocked() && picked && draft.source?.bodyId === picked.id && draft.source?.faceId === picked.topologyId &&
      draft.point?.every((value, index) => value === picked.point[index]) &&
      picked.mesh.parent?.visible && Number.isFinite(draft.radius) && draft.radius > 0;
    overlay.visible = !!eligible;
    if (eligible) {
      const point = new Vector3(...picked.point), axis = axisFor(picked, draft.direction);
      setPositions(ring, radiusPositions(point, picked.normal, draft.radius));
      const amount = draft.amount;
      const moving = axis && Number.isFinite(amount) && Math.abs(amount) > 1e-6;
      axisLine.visible = deformation.visible = false;
      if (moving) {
        const end = point.clone().addScaledVector(axis, amount);
        setPositions(axisLine, Float32Array.from([...point.toArray(), ...end.toArray()]));
        if (patch?.radius !== draft.radius) {
          patch = {radius:draft.radius, mesh:prepareSculptDisplayPatch(picked, draft.radius)};
        }
        deformation.material.color.set(amount < 0 ? negative : positive);
        setPositions(deformation, sculptDisplayPositions(patch.mesh, axis, draft.radius, amount));
      }
    }
    viewport.lastFrameKey = null;
  }

  function refresh() {
    if (!closed && frame === null) frame = win.requestAnimationFrame(update);
  }

  function clear() {
    picked = patch = null;
    overlay.visible = false;
    viewport.lastFrameKey = null;
  }

  function down(event) {
    const draft = read();
    if (closed || active || blocked() || !draft.enabled || event.target !== canvas || event.button !== 0 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const hit = pickSculptSurface(viewport, event);
    const axis = hit && axisFor(hit, draft.direction);
    if (!axis || !onPick(hit)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const rect = canvas.getBoundingClientRect();
    const displacement = sculptDragAmount({point:new Vector3(...hit.point), axis, camera:viewport.camera,
      width:rect.width, height:rect.height});
    active = {id:event.pointerId, x:event.clientX, y:event.clientY, controlsEnabled:controls.enabled,
      previousPick:picked, previousPatch:patch, displacement, moved:false};
    picked = hit;
    patch = null;
    controls.enabled = false;
    canvas.setPointerCapture(event.pointerId);
    refresh();
  }

  function move(event) {
    if (active?.id !== event.pointerId) return;
    event.stopImmediatePropagation();
    if (blocked()) return finish(true);
    const dx = event.clientX - active.x, dy = event.clientY - active.y;
    if (!active.moved && Math.hypot(dx, dy) < dragThresholdPx) return;
    active.moved = true;
    // A drag defines the signed offset from the selected source. A plain
    // click retains the numeric value already in the form.
    const amount = clamp(active.displacement(dx, dy), -20, 20);
    if (Number.isFinite(amount)) onAmount(Math.round(amount * 1000) / 1000);
    refresh();
  }

  function finish(cancelled) {
    if (!active) return false;
    const gesture = active;
    active = null;
    if (cancelled) {
      picked = gesture.previousPick;
      patch = gesture.previousPatch;
    }
    controls.enabled = gesture.controlsEnabled;
    if (canvas.hasPointerCapture(gesture.id)) canvas.releasePointerCapture(gesture.id);
    onFinish(cancelled);
    refresh();
    return true;
  }

  function up(event) {
    if (active?.id !== event.pointerId) return;
    move(event);
    finish(false);
  }
  function cancel(event) {
    if (active?.id === event.pointerId) finish(true);
  }

  const listeners = {pointerdown:down, pointermove:move, pointerup:up, pointercancel:cancel, lostpointercapture:cancel};
  for (const [name, listener] of Object.entries(listeners)) host.addEventListener(name, listener, true);

  return {
    refresh,
    clear,
    cancel:() => finish(true),
    close() {
      if (closed) return;
      closed = true;
      finish(true);
      if (frame !== null) win.cancelAnimationFrame(frame);
      for (const [name, listener] of Object.entries(listeners)) host.removeEventListener(name, listener, true);
      for (const object of [deformation, ring, axisLine]) {
        object.geometry.dispose();
        object.material.dispose();
      }
      scene.remove(overlay);
      viewport.lastFrameKey = null;
    },
  };
}
