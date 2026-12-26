import {
  BufferGeometry, DoubleSide, Float32BufferAttribute, Group, Line, LineBasicMaterial, Mesh, MeshBasicMaterial,
} from 'three';

export function raycastThroughSurfaces(raycaster, objects) {
  const original = new Map();
  try {
    for (const mesh of objects) {
      for (const material of [mesh.material].flat()) {
        if (material && !original.has(material)) {
          original.set(material, material.side);
          material.side = DoubleSide;
        }
      }
    }
    return raycaster.intersectObjects(objects, false);
  } finally {
    for (const [material, side] of original) material.side = side;
  }
}

function faceGeometry(entry, faceId) {
  const attribute = entry.mesh.geometry.getAttribute('position');
  const {indices, faceGroups} = entry.body;
  const groups = faceGroups?.filter(group => group.faceId === faceId) ?? [];
  if (!attribute || !indices || !groups.length) return null;
  const xyz = new Float32Array(groups.reduce((sum, group) => sum + group.count, 0) * 3);
  let position = 0;
  for (const group of groups) {
    for (let index = group.start; index < group.start + group.count; index++) {
      const vertex = indices[index];
      xyz[position++] = attribute.getX(vertex);
      xyz[position++] = attribute.getY(vertex);
      xyz[position++] = attribute.getZ(vertex);
    }
  }
  return new BufferGeometry().setAttribute('position', new Float32BufferAttribute(xyz, 3));
}

export function createPickPreview(viewport) {
  let root;
  let ownGeometry;
  let meshMaterial;
  let edgeMaterial;
  function clear() {
    root?.removeFromParent();
    ownGeometry?.dispose();
    meshMaterial?.dispose();
    edgeMaterial?.dispose();
    root = ownGeometry = meshMaterial = edgeMaterial = undefined;
  }

  function place(object, source) {
    source.updateWorldMatrix(true, false);
    object.matrixAutoUpdate = false;
    object.matrix.copy(source.matrixWorld);
    object.renderOrder = 1100;
    root.add(object);
  }

  function show(hit) {
    clear();
    if (!hit) return;
    const entries = [...viewport.drawEntries()].filter(item => item.root.visible
      && (item.logicalId ?? item.body.id) === hit.id);
    if (!entries.length) return;
    root = new Group();
    root.name = 'viewport-e-pick-preview';
    const style = {color: 0x058eb2, depthTest: false, depthWrite: false,
      toneMapped: false, clippingPlanes: viewport.clipPlanes};
    if (hit.type !== 'edge') {
      meshMaterial = new MeshBasicMaterial({...style, opacity: .44, transparent: true, side: DoubleSide});
      for (const entry of entries) {
        const geometry = hit.type === 'face' ? (ownGeometry = faceGeometry(entry, hit.topologyId)) : entry.mesh.geometry;
        if (geometry && (hit.type === 'face' || entry.body.indices?.length)) {
          place(new Mesh(geometry, meshMaterial), entry.mesh);
        }
        if (hit.type === 'face') break;
      }
    }
    if (hit.type !== 'face') {
      edgeMaterial = new LineBasicMaterial(style);
      for (const entry of entries) {
        if (hit.type === 'body' && entry.body.indices?.length) continue;
        for (const line of viewport.edgePickTargets(entry)) {
          if (hit.type === 'body' || line.userData.edgeId === hit.topologyId) {
            place(new Line(line.geometry, edgeMaterial), entry.edgeBatch ? entry.root : line);
          }
        }
      }
    }
    viewport.scene.add(root);
  }
  return {show, clear, dispose: clear};
}
