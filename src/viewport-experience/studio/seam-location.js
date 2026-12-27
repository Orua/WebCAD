import {BufferGeometry, Group, Points, PointsMaterial, Vector3} from 'three';
import {applyCameraState, readCameraState} from '../navigation/camera-state.js';

const finitePoint = point => Array.isArray(point) && point.length === 3 && point.every(Number.isFinite);
const finiteOrNull = value => Number.isFinite(value) ? value : null;
const sameDocument = (a, b) => a?.documentInstanceId && a.documentInstanceId === b?.documentInstanceId
  && a.documentId === b.documentId && a.revision === b.revision;
const blocked = (code, message) => Object.assign(new Error(message), {code});

export function worstSeamLocation(report) {
  if (report?.mode !== 'seams') return null;
  const diagnostic = report.diagnostics?.worst;
  const measured = report.continuity?.worst;
  const useDiagnostic = finitePoint(diagnostic?.pointMm);
  const at = useDiagnostic ? diagnostic : measured;
  if (!finitePoint(at?.pointMm) || !Number.isInteger(at.edgeId)) return null;
  const edge = report.edges?.find(edge => edge.edgeId === at.edgeId);
  const sample = useDiagnostic ? edge?.samples?.[diagnostic.index] : measured;
  return {
    bodyId: report.bodyId, edgeId: at.edgeId, pointMm: [...at.pointMm],
    classification: edge?.classification ?? at.classification ?? null,
    issue: useDiagnostic ? diagnostic.code : null,
    positionGapMm: finiteOrNull(sample?.positionGapMm), angleDeg: finiteOrNull(sample?.angleDeg),
    curvatureDeltaPerMm: finiteOrNull(sample?.curvatureDeltaPerMm),
    missingSamples: report.continuity?.missingSamples ?? 0,
  };
}

function makeMarker(point) {
  const group = new Group();
  group.name = 'seam-location';
  const geometry = new BufferGeometry().setFromPoints([point]);
  for (const [color, size] of [[0xffffff, 18], [0xc23212, 12]]) {
    const dot = new Points(geometry, new PointsMaterial({color, size, sizeAttenuation: false, depthTest: false, depthWrite: false}));
    dot.renderOrder = 1101 + group.children.length;
    group.add(dot);
  }
  return {group, remove() {
    group.removeFromParent();
    for (const dot of group.children) dot.material.dispose();
    geometry.dispose();
  }};
}

export function createSeamLocation({viewport, setMode, stopSweep}) {
  let session;
  let report;
  let location;

  function update() {
    if (session && !sameDocument(session.context, viewport.modelContext)) clear();
    const current = viewport.surfaceAnalysis?.inspection?.report;
    if (current !== report) {
      report = current;
      location = worstSeamLocation(current);
    }
  }

  function clear() {
    session?.marker.remove();
    session = undefined;
    viewport.lastFrameKey = null;
  }

  function beforeFrame(mode) {
    update();
    if (session) session.marker.group.visible = mode === 'inspect'
      && viewport.objects.get(session.location.bodyId)?.root.visible
      && viewport.isVisiblePoint(session.point);
    return Boolean(session);
  }

  function read() {
    update();
    return {active: Boolean(session), available: Boolean(location), location: structuredClone(session?.location ?? location ?? null)};
  }

  function run(operation) {
    update();
    if (viewport.host.dataset.eMultiActive === 'true' || viewport.spatialLineActive
      || viewport.sketch || viewport.measuring || viewport.locationMarking || viewport.anchorDragEnabled
      || (viewport.gizmoMode ?? 'off') !== 'off' || viewport.busy || viewport.transformPending) {
      throw blocked('UI_TASK_ACTIVE', '请切回单视图并结束当前操作。');
    }
    if (operation === 'return') {
      if (!session) throw blocked('STALE_REFERENCE', '当前修订没有待恢复的机位。');
      stopSweep();
      applyCameraState(viewport, session.camera);
      clear();
      setMode('product');
      return read();
    }

    if (!location || !viewport.objects.get(location.bodyId)?.root.visible) {
      throw blocked('STALE_REFERENCE', '请先显示当前可见对象的接缝实测结果。');
    }
    const point = new Vector3(...location.pointMm);
    if (!viewport.isVisiblePoint(point)) throw blocked('UI_TASK_ACTIVE', '请关闭剖切或让测点位于剖切可见区。');
    stopSweep();
    const current = readCameraState(viewport);
    const {min, max} = viewport.objects.get(location.bodyId).body.bounds;
    const span = new Vector3(...max).distanceTo(new Vector3(...min));
    const height = Math.max(.5, span * .48);
    const direction = new Vector3(...current.position).sub(new Vector3(...current.target)).normalize();
    const distance = current.projection === 'perspective'
      ? height / (2 * Math.tan(current.perspectiveFovDeg * Math.PI / 360))
      : Math.max(span * 1.15, new Vector3(...current.position).distanceTo(new Vector3(...current.target)));
    const camera = session?.camera ?? current;
    const marker = makeMarker(point);
    clear();
    session = {context: {...viewport.modelContext}, camera, location, point, marker};
    viewport.modelRoot.add(marker.group);
    viewport.setCamera({position: point.clone().addScaledVector(direction, distance).toArray(),
      target: point.toArray(), up: current.up,
      ...(current.projection === 'orthographic' && {orthographicHeightMm: height})});
    setMode('inspect');
    return read();
  }

  return {run, read, beforeFrame, clear};
}

