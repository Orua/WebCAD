import {OrthographicCamera, PerspectiveCamera, Vector2, Vector3, Vector4} from 'three';

const layouts = {
  single: [], dual: ['front', 'perspective'], quad: ['front', 'top', 'right', 'perspective'],
};
const vectors = {front: [0, -1, 0], top: [0, 0, 1], right: [1, 0, 0], perspective: [1, -1, .85]};
const names = {front: '正视', top: '俯视', right: '右视', perspective: '透视'};

export function multiViewCells({left = 0, top = 0, width, height}, layout) {
  const rows = layout === 'quad' ? 2 : 1;
  return (layouts[layout] ?? []).map((view, index) => {
    const column = index % 2;
    const row = Math.floor(index / 2);
    const x0 = Math.floor(width * column / 2);
    const x1 = Math.floor(width * (column + 1) / 2);
    const y0 = Math.floor(height * row / rows);
    const y1 = Math.floor(height * (row + 1) / rows);
    return {view, left: left + x0, top: top + y0, width: x1 - x0, height: y1 - y0};
  });
}

export function findViewCell(cells, x, y) {
  return cells.find(cell => x >= cell.left && x < cell.left + cell.width
    && y >= cell.top && y < cell.top + cell.height);
}

export function createMultiView(viewport, report = () => {}) {
  let layout = 'single';
  const cameras = new Map();
  const labels = document.createElement('div');
  labels.className = 'viewport-e-multiview';
  labels.hidden = true;
  viewport.host.append(labels);
  const active = () => layout !== 'single' && !viewport.sketch && !viewport.measuring
    && !viewport.locationMarking && !viewport.anchorDragEnabled && viewport.gizmoMode === 'off';

  function loadCameras(cells) {
    const bounds = viewport.bounds();
    const center = bounds.getCenter(new Vector3());
    const span = Math.max(.5, bounds.getSize(new Vector3()).length());
    for (const cell of cells) {
      const aspect = cell.width / Math.max(1, cell.height);
      const perspective = cell.view === 'perspective';
      let camera = cameras.get(cell.view);
      if (!camera) {
        camera = perspective ? new PerspectiveCamera(35) : new OrthographicCamera();
        cameras.set(cell.view, camera);
      }
      const up = cell.view === 'top' ? [0, 1, 0] : [0, 0, 1];
      let target = center;
      if (perspective && viewport.camera.isPerspectiveCamera) {
        camera.position.copy(viewport.camera.position);
        camera.up.copy(viewport.camera.up);
        target = viewport.controls.target;
        camera.fov = viewport.camera.getEffectiveFOV();
      } else {
        camera.position.copy(center).addScaledVector(new Vector3(...vectors[cell.view]).normalize(), span * 2.6);
        camera.up.set(...up);
      }
      if (!perspective) {
        const half = span * .59 / Math.min(1, aspect);
        camera.left = -half * aspect;
        camera.right = half * aspect;
        camera.top = half;
        camera.bottom = -half;
      }
      camera.aspect = aspect;
      camera.near = Math.max(.001, span * .0002);
      camera.far = Math.max(10000, span * 100, camera.position.distanceTo(target) + span * 4);
      camera.lookAt(target);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
    }
  }

  function set(value) {
    if (!Object.hasOwn(layouts, value)) throw new Error('无效的多视口布局');
    layout = value;
    labels.dataset.layout = value;
    labels.replaceChildren(...layouts[value].map(id => {
      const label = document.createElement('span');
      label.textContent = names[id];
      label.dataset.view = id;
      return label;
    }));
    labels.hidden = !active();
    viewport.host.dataset.eMultiActive = String(active());
    viewport.lastFrameKey = null;
    report(value);
  }

  function draw() {
    const enabled = active();
    labels.hidden = !enabled;
    viewport.host.dataset.eMultiActive = String(enabled);
    if (!enabled) return false;
    const {renderer, scene} = viewport;
    const size = renderer.getSize(new Vector2());
    if (size.x < 4 || size.y < 4) return false;
    const cells = multiViewCells({width: size.x, height: size.y}, layout);
    loadCameras(cells);
    const saved = {viewport: renderer.getViewport(new Vector4()), scissor: renderer.getScissor(new Vector4()),
      test: renderer.getScissorTest()};
    const surfaces = [];
    try {
      // The installed retained patches share their source buffers. Keep them
      // visible and choose their retained detail for the other camera frusta.
      for (const entry of viewport.drawEntries()) {
        if (!entry.root.visible) continue;
        for (const patch of [...(entry.displayPatches ?? []), ...(entry.exactDisplay?.patches ?? [])]) {
          if (!patch.piece || !patch.piece.parent?.visible) continue;
          surfaces.push([patch.piece, patch.piece.visible, patch.piece.geometry]);
          patch.piece.visible = true;
          patch.piece.geometry = patch.fine || patch.full || patch.base || patch.piece.geometry;
        }
      }
      viewport.metalOcclusion.render(scene, viewport.camera, {enabled: false});
      renderer.setScissorTest(true);
      for (const cell of cells) {
        const bottom = size.y - cell.top - cell.height;
        renderer.setViewport(cell.left, bottom, cell.width, cell.height);
        renderer.setScissor(cell.left, bottom, cell.width, cell.height);
        renderer.render(scene, cameras.get(cell.view));
      }
      return true;
    } finally {
      for (const [piece, shown, geometry] of surfaces) {
        piece.visible = shown;
        piece.geometry = geometry;
      }
      renderer.setViewport(saved.viewport);
      renderer.setScissor(saved.scissor);
      renderer.setScissorTest(saved.test);
    }
  }

  function pick(event) {
    if (!active() || event.viewportExperienceRect || viewport.selectionMode === 'view') return false;
    const rect = viewport.renderer.domElement.getBoundingClientRect();
    const cells = multiViewCells(rect, layout);
    const cell = findViewCell(cells, event.clientX, event.clientY);
    if (!cell) return true;
    loadCameras(cells);
    const original = viewport.camera;
    const localEvent = {
      viewportExperienceRect: cell, clientX: event.clientX, clientY: event.clientY,
      pointerType: event.pointerType, altKey: event.altKey, shiftKey: event.shiftKey,
      ctrlKey: event.ctrlKey, metaKey: event.metaKey,
    };
    try {
      viewport.camera = cameras.get(cell.view);
      viewport.pick(localEvent);
    } finally {
      viewport.camera = original;
    }
    return true;
  }

  return {
    active, set, draw, pick,
    read: () => ({
      layout, active: active(), count: layouts[layout].length || 1,
      meshes: new Set([...viewport.drawEntries()].map(entry => entry.mesh.geometry.id)).size,
    }),
    dispose() {
      set('single');
      labels.remove();
      delete viewport.host.dataset.eMultiActive;
    },
  };
}

export function addViewLayoutChoice(panel, multi, viewport) {
  const select = document.createElement('select');
  select.setAttribute('aria-label', '视口布局');
  for (const [id, label] of [['single', '单视图'], ['dual', '双视图'], ['quad', '四视图']]) {
    select.add(new Option(label, id));
  }
  select.addEventListener('change', () => {
    multi.set(select.value);
    viewport.renderFrame(true);
  });
  panel.append(select);
}
