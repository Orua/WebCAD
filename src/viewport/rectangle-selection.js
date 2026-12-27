import * as THREE from 'three';
const boxEdges=[];for(let i=0;i<8;i++)for(const bit of [1,2,4])if(!(i&bit))boxEdges.push([i,i|bit]);
const inDepth=p=>p.w>0&&p.z>=-p.w&&p.z<=p.w;
function clipDepth(a,b){
 let first=0,last=1;
 // Clip in homogeneous coordinates before dividing by w. Dropping out-of-depth
 // corners misses boxes whose edges cross the visible near/far slab entirely.
 for(const sign of [1,-1]){
  const fa=a.w+sign*a.z,fb=b.w+sign*b.z;
  if(fa<0&&fb<0)return null;
  if(fa<0)first=Math.max(first,fa/(fa-fb));
  if(fb<0)last=Math.min(last,fa/(fa-fb));
 }
 if(first>last)return null;
 return [a.clone().lerp(b,first),a.clone().lerp(b,last)].filter(p=>p.w>0);
}
export function rectangleCandidates(viewport,{rect,mode='window',view}={}){
 if(!Array.isArray(rect)||rect.length!==4||rect.some(x=>!Number.isFinite(x)||x<0||x>1)||rect[0]>=rect[2]||rect[1]>=rect[3]||!['window','crossing'].includes(mode))throw Object.assign(new Error('框选范围须为视口归一化 [左,上,右,下]'),{code:'PARAM_SCHEMA_INVALID'});
 const pane=view===undefined?null:viewport.multiView?.viewByName(view);
 if(view!==undefined&&!pane)throw Object.assign(new Error('请提供当前布局中的子视图'),{code:'UI_TASK_ACTIVE'});
 const camera=pane?.camera??viewport.camera;
 camera.updateMatrixWorld();
 const ids=[],projection=new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
 for(const [id,entry]of viewport.objects){if(!entry.root.visible)continue;const {min,max}=entry.body.bounds,corners=[];
  for(let i=0;i<8;i++)corners.push(new THREE.Vector4(...[0,1,2].map(k=>(i>>k&1)?max[k]:min[k]),1).applyMatrix4(projection));
  const complete=corners.every(inDepth);if(mode==='window'&&!complete)continue;
  const clipped=complete?corners:boxEdges.flatMap(([a,b])=>clipDepth(corners[a],corners[b])||[]);
  const pts=clipped.map(p=>[(p.x/p.w+1)/2,(1-p.y/p.w)/2]);
  if(!pts.length)continue;const b=[Math.min(...pts.map(p=>p[0])),Math.min(...pts.map(p=>p[1])),Math.max(...pts.map(p=>p[0])),Math.max(...pts.map(p=>p[1]))];
  const hit=mode==='window'?b[0]>=rect[0]&&b[1]>=rect[1]&&b[2]<=rect[2]&&b[3]<=rect[3]:b[0]<=rect[2]&&b[2]>=rect[0]&&b[1]<=rect[3]&&b[3]>=rect[1];if(hit)ids.push(id);
 }
 return ids;
}
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

export function rectangleDragBounds(start, end, cell) {
  const x = clamp(end[0], cell.left, cell.left + cell.width);
  const y = clamp(end[1], cell.top, cell.top + cell.height);
  return [Math.min(start[0], x), Math.min(start[1], y), Math.max(start[0], x), Math.max(start[1], y)];
}

const cameraStamp = camera => {
  camera.updateMatrixWorld();
  return [...camera.matrixWorld.elements, ...camera.projectionMatrix.elements];
};
const sameValues = (a, b) => a.every((value, index) => Math.abs(value - b[index]) <= 1e-9 * Math.max(1, Math.abs(value)));
const rectValues = ({left, top, width, height}) => [left, top, width, height];

export function installRectangleSelection(viewport) {
  const canvas = viewport.renderer.domElement;
  let drag;
  let box;
  const currentContext = () => viewport.modelContext;
  const captureView = event => viewport.multiView?.active()
    ? viewport.multiView.viewAt(event)
    : {rect: canvas.getBoundingClientRect(), camera: viewport.camera};

  function cleanup(cancelPick = false) {
    const previous = drag;
    drag = null;
    box?.remove();
    box = null;
    if (!previous) return;
    viewport.controls.enabled = previous.controlsEnabled;
    if (cancelPick) viewport.suppressPickUntil = Date.now() + 200;
    if (canvas.hasPointerCapture?.(previous.pointerId)) canvas.releasePointerCapture(previous.pointerId);
  }

  function down(event) {
    if (drag || event.button !== 0 || event.isPrimary === false || event.altKey || viewport.busy
      || viewport.selectionMode !== 'body' || viewport.gizmoMode !== 'off' || viewport.anchorDragEnabled
      || viewport.sketch || viewport.measuring || viewport.spatialLineActive || viewport.locationMarking) return;
    const pane = captureView(event);
    if (!pane || !pane.rect.width || !pane.rect.height) return;
    if (pane.view) viewport.multiView.setActive(pane.view);
    drag = {...pane, start: [event.clientX, event.clientY], pointerId: event.pointerId,
      controlsEnabled: viewport.controls.enabled, additive: event.shiftKey || event.ctrlKey || event.metaKey,
      stamp: cameraStamp(pane.camera), context: currentContext()};
    viewport.controls.enabled = false;
    canvas.setPointerCapture(event.pointerId);
  }

  function move(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const [x, y] = drag.start;
    if (!box && Math.hypot(event.clientX - x, event.clientY - y) < 5) return;
    if (!box) {
      box = document.createElement('div');
      box.className = 'viewport-rectangle-selection';
      box.style.cssText = 'position:absolute;pointer-events:none;z-index:10;border:1px solid var(--theme-color,#2563eb);background:#2563eb20';
      viewport.host.append(box);
    }
    const [left, top, right, bottom] = rectangleDragBounds(drag.start, [event.clientX, event.clientY], drag.rect);
    const host = viewport.host.getBoundingClientRect();
    Object.assign(box.style, {left: left - host.left + 'px', top: top - host.top + 'px',
      width: right - left + 'px', height: bottom - top + 'px', borderStyle: event.clientX >= x ? 'solid' : 'dashed'});
  }

  function up(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const gesture = drag;
    const {start, view, epoch, context, rect: cell} = gesture;
    const pane = view ? viewport.multiView?.viewByName(view) : captureView(event);
    const current = currentContext();
    const stale = !pane || pane.view !== view || pane.epoch !== epoch || current?.revision !== context?.revision
      || current?.documentInstanceId !== context?.documentInstanceId || viewport.busy || viewport.spatialLineActive
      || !sameValues(rectValues(cell), rectValues(pane.rect)) || !sameValues(gesture.stamp, cameraStamp(pane.camera));
    const drawn = Boolean(box);
    cleanup(stale || drawn);
    if (stale || !drawn) return;
    const [left, top, right, bottom] = rectangleDragBounds(start, [event.clientX, event.clientY], cell);
    if (left >= right || top >= bottom) return;
    viewport.callbacks.onRectangleSelect?.({
      rect: [(left - cell.left) / cell.width, (top - cell.top) / cell.height,
        (right - cell.left) / cell.width, (bottom - cell.top) / cell.height].map(value => clamp(value, 0, 1)),
      mode: event.clientX >= start[0] ? 'window' : 'crossing', additive: gesture.additive,
      ...(view && {view}),
    });
  }

  const cancel = event => { if (drag && event.pointerId === drag.pointerId) cleanup(true); };
  const escape = event => {
    if (event.key !== 'Escape' || !drag) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    cleanup(true);
  };
  const listeners = {pointerdown: down, pointermove: move, pointerup: up, pointercancel: cancel, lostpointercapture: cancel};
  for (const [type, handler] of Object.entries(listeners)) canvas.addEventListener(type, handler, true);
  window.addEventListener('keydown', escape, true);
  return () => {
    cleanup(true);
    for (const [type, handler] of Object.entries(listeners)) canvas.removeEventListener(type, handler, true);
    window.removeEventListener('keydown', escape, true);
  };
}
