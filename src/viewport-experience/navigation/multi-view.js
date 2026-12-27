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

// Derive pointer rectangles from the same integer device-pixel boundaries as GL.
export function screenViewCells(rect, size, layout) {
  return multiViewCells({width: size.x, height: size.y}, layout).map(cell => ({
    view: cell.view,
    left: rect.left + rect.width * cell.left / size.x,
    top: rect.top + rect.height * cell.top / size.y,
    width: rect.width * cell.width / size.x,
    height: rect.height * cell.height / size.y,
    aspect: cell.width / cell.height,
  }));
}

export function createMultiView(viewport, report = () => {}) {
  let layout = 'single';
  let activeView = null;
  let epoch = 0;
  const cameras = new Map();
  const magnification = new Map();
  const drawingSize = new Vector2();
  const canvas = viewport.renderer.domElement;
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
      const aspect = cell.aspect ?? cell.width / Math.max(1, cell.height);
      const perspective = cell.view === 'perspective';
      let camera = cameras.get(cell.view);
      if (!camera) {
        camera = perspective ? new PerspectiveCamera(35) : new OrthographicCamera();
        cameras.set(cell.view, camera);
      }
      camera.zoom = magnification.get(cell.view) ?? 1;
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
    if (layout !== value) epoch++;
    layout = value;
    labels.dataset.layout = value;
    labels.replaceChildren(...layouts[value].map(id => {
      const label = document.createElement('span');
      label.textContent = names[id];
      label.dataset.view = id;
      return label;
    }));
    setActive(layouts[value].includes(activeView) ? activeView : layouts[value].at(-1) ?? null);
    labels.hidden = !active();
    viewport.host.dataset.eMultiActive = String(active());
    viewport.lastFrameKey = null;
    report(value);
  }

  function setActive(value) {
    activeView = value;
    for (const label of labels.children) {
      if (label.dataset.view === value) label.setAttribute('aria-current', 'true');
      else label.removeAttribute('aria-current');
    }
  }

  function readSize() {
    return viewport.renderer.getDrawingBufferSize(drawingSize);
  }

  function resolveCell(view, point) {
    if (!active()) return null;
    const size = readSize();
    const rect = canvas.getBoundingClientRect();
    if (size.x < 4 || size.y < 4 || !rect.width || !rect.height) return null;
    const cells = screenViewCells(rect, size, layout);
    const cell = view ? cells.find(item => item.view === view) : findViewCell(cells, point.clientX, point.clientY);
    if (!cell) return null;
    loadCameras([cell]);
    return {view: cell.view, rect: cell, camera: cameras.get(cell.view), epoch};
  }

  const viewAt = point => resolveCell(undefined, point);
  const viewByName = view => resolveCell(view);

  function wheel(event) {
    if (!viewport.controls.enabled || viewport.busy || event.ctrlKey) return;
    const view = viewAt(event);
    if (!view) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    setActive(view.view);
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? view.rect.height : 1;
    const zoom = view.camera.zoom * Math.exp(-event.deltaY * scale * .0015);
    magnification.set(view.view, Math.max(.35, Math.min(8, zoom)));
    viewport.lastFrameKey = null;
  }
  canvas.addEventListener('wheel', wheel, {passive: false, capture: true});

  function draw() {
    const enabled = active();
    labels.hidden = !enabled;
    viewport.host.dataset.eMultiActive = String(enabled);
    if (!enabled) return false;
    const {renderer, scene} = viewport;
    const size = readSize();
    if (size.x < 4 || size.y < 4) return false;
    const cells = multiViewCells({width: size.x, height: size.y}, layout);
    loadCameras(cells);
    const pixelRatio = renderer.getPixelRatio();
    // Three scales viewport/scissor coordinates back to device pixels and floors.
    const asRendererUnits = value => (value + 1e-7) / pixelRatio;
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
        const bounds = [cell.left, bottom, cell.width, cell.height].map(asRendererUnits);
        renderer.setViewport(...bounds);
        renderer.setScissor(...bounds);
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
    const view = viewAt(event);
    if (!view) return true;
    setActive(view.view);
    const original = viewport.camera;
    const localEvent = {
      viewportExperienceRect: view.rect, clientX: event.clientX, clientY: event.clientY,
      pointerType: event.pointerType, altKey: event.altKey, shiftKey: event.shiftKey,
      ctrlKey: event.ctrlKey, metaKey: event.metaKey,
    };
    try {
      viewport.camera = view.camera;
      viewport.pick(localEvent);
    } finally {
      viewport.camera = original;
    }
    return true;
  }

  const multi = {
    active, set, draw, pick, viewAt, viewByName, setActive,
    read: () => ({
      layout, active: active(), activeView: active() ? activeView : null, count: layouts[layout].length || 1,
      meshes: new Set([...viewport.drawEntries()].map(entry => entry.mesh.geometry.id)).size,
    }),
    dispose() {
      set('single');
      canvas.removeEventListener('wheel', wheel, true);
      labels.remove();
      delete viewport.host.dataset.eMultiActive;
      delete viewport.multiView;
    },
  };
  viewport.multiView = multi;
  return multi;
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
