import assert from 'node:assert/strict';
import { SUBD_EXAMPLE } from '../src/subd-contract.js';
import { applyCageTopology } from '../src/ui/freeform/cage-topology-panel.js';
import test from 'node:test';
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, OrthographicCamera, Raycaster, Scene, Vector2, Vector3 } from 'three';
import { mountSurfaceSculptDrag, pickSculptSurface, prepareSculptDisplayPatch, sculptDisplayPositions, sculptDragAmount } from '../src/ui/freeform/surface-sculpt-drag.js';
import { pickProjectedCageElement, windowCageElements } from '../src/ui/freeform/cage-viewport.js';
import { showSubdCageEditor } from '../src/ui/freeform/cage-editor.js';

test('cage editor exposes a mount function and resolves overlapping picks by depth', () => {
  assert.equal(typeof showSubdCageEditor, 'function');
  const vertices = [[[15, 20, 0.4]], [[15, 20, 0.1]], [[35, 20, 0]], [null]];
  assert.equal(pickProjectedCageElement('vertex', vertices, [16, 21]), 1);
  assert.equal(pickProjectedCageElement('vertex', vertices, [25, 35]), null);
  const edges = [[[0, 0, 0.5], [20, 20, 0.5]], [[0, 7, 0.3], [20, 7, 0.3]]];
  assert.equal(pickProjectedCageElement('edge', edges, [4, 6]), 1);
  const corners = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const faces = [0.2, 0.1].map(z => corners.map(p => [...p, z]));
  assert.equal(pickProjectedCageElement('face', faces, [4, 4]), 1);
  assert.equal(pickProjectedCageElement('face', faces, [14, 4]), null);
});

test('cage box selection requires the entire element within the selection window', () => {
  const corners = [[[1, 2, 0]], [[11, 0, 0]], [[0, 0, 0], [9, 10, 0]], [[1, 2, 0], null]];
  assert.deepEqual(windowCageElements(corners, [10, 10, 0, 0]), [0, 2]);
});
test('topology panel uses the current selection, keeps pinned boundaries fixed and rejects an arbitrary boundary', () => {
  const cage = SUBD_EXAMPLE.cage, select = { edges: [[0, 4]], faceIds: [], vertexIds: [] };
  assert.throws(() => applyCageTopology(cage, { id: 'boundary' }, 1, 'x', 0, select, []), /正锐边权重/);
  const creased = applyCageTopology(cage, { id: 'crease' }, 0.7, 'x', 0, select, []).cage;
  const moved = applyCageTopology(creased, { id: 'boundary' }, 1, 'x', 0, select, [0]).cage;
  assert.deepEqual(moved.vertices[0], cage.vertices[0]);
  assert.deepEqual(moved.vertices[4], [-9, -10, 10]);
  assert.deepEqual(moved.creases, creased.creases);
});
function sculptMesh() {
  const vertices = [], indices = [];
  for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) vertices.push(x, y, 0);
  for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) {
    if (x === 3 && y === 3) continue; // One inner trim.
    const a = y * 6 + x;
    indices.push(a, a + 1, a + 7, a, a + 7, a + 6);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new Mesh(geometry, new MeshBasicMaterial());
  const root = new Group();
  root.add(mesh);
  mesh.userData = {bodyId:'workbench', body:{faceGroups:[{faceId:7, start:0, count:indices.length}]}};
  return {root, mesh, group:mesh.userData.body.faceGroups[0]};
}

test('surface drag uses signed screen motion, with an up/down fallback for face-on views', () => {
  const camera = new OrthographicCamera(-4, 4, 4, -4, .1, 100);
  camera.position.set(0, 0, 20);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const common = {point:new Vector3(),camera,width:400,height:400};
  const faceOn = sculptDragAmount({...common, axis:new Vector3(0,0,1)});
  assert.equal(faceOn(100, -25), .5);
  assert.equal(faceOn(100, 25), -.5);
  const right = sculptDragAmount({...common, axis:new Vector3(1,0,0)});
  assert.equal(right(25, 20), .5);
  assert.equal(right(-25, 20), -.5);
  const up = sculptDragAmount({...common, axis:new Vector3(0,1,0)});
  assert.equal(up(20, -25), .5);
});

test('surface drag overlay moves only local display triangles and freezes outer and hole vertices', () => {
  const {mesh, group} = sculptMesh();
  const source = mesh.geometry.getAttribute('position').array.slice();
  const patch = prepareSculptDisplayPatch({mesh,group,point:[2,2,0]}, 3);
  const x = new Vector3(0,0,1);
  const raised = sculptDisplayPositions(patch, x, 3, .75);
  const lowered = sculptDisplayPositions(patch, x, 3, -.75);
  assert.ok(raised.length > 0);
  const heights = (positions, wantedX, wantedY) => {
    const out = [];
    for (let i = 0; i < positions.length; i += 3) {
      if (positions[i] === wantedX && positions[i + 1] === wantedY) out.push(positions[i + 2]);
    }
    return out;
  };
  for (const [point, expected] of [[[2,2], .75], [[0,2], 0], [[3,3], 0]]) {
    const z = heights(raised, ...point);
    assert.ok(z.length > 0);
    assert.ok(z.every(value => value === expected));
    assert.ok(heights(lowered, ...point).every(value => value === -expected));
  }
  assert.deepEqual(mesh.geometry.getAttribute('position').array, source);
});

test('small brush previews remain available on dense selected faces', () => {
  const size = 181, positions = [], indices = [];
  for (let y=0; y<size; y++) for (let x=0; x<size; x++) {
    positions.push(x/10, y/10, 0);
    if (y+1===size || x+1===size) continue;
    const a=y*size+x;
    indices.push(a,a+1,a+size+1, a,a+size+1,a+size);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position',new Float32BufferAttribute(positions,3));
  geo.setIndex(indices);
  const mesh = new Mesh(geo);
  const patch = prepareSculptDisplayPatch({mesh,group:{start:0,count:indices.length},point:[9,9,0]}, 1);
  assert.ok(indices.length/3>60000);
  assert.ok(patch.triangles.length>200 && patch.triangles.length<1500);
  const deformed = sculptDisplayPositions(patch,new Vector3(0,0,1),1,.35);
  assert.ok(deformed.some(value=>Math.abs(value-.35)<1e-6));
});

test('surface drag uses the logical pick mesh, keeps click values, and cleans up interrupted gestures', () => {
  const {root, mesh} = sculptMesh();
  mesh.visible = false; // Adaptive display may draw a separate indexed patch.
  const listeners = new Map(), captures = new Set(), frames = new Map();
  let nextFrame = 0;
  const canvas = {
    ownerDocument:{defaultView:{
      requestAnimationFrame(fn) { frames.set(++nextFrame, fn); return nextFrame; },
      cancelAnimationFrame(frame) { frames.delete(frame); },
    }},
    getBoundingClientRect:()=>({width:400,height:400}),
    setPointerCapture:id=>captures.add(id),
    hasPointerCapture:id=>captures.has(id),
    releasePointerCapture:id=>captures.delete(id),
  };
  const host = {
    addEventListener:(event, fn, capture)=>{assert.equal(capture,true);listeners.set(event,fn);},
    removeEventListener:event=>listeners.delete(event),
  };
  const scene = new Scene();
  scene.add(root);
  const camera = new OrthographicCamera(-2,2,2,-2,.1,100);
  camera.position.set(2,2,20);
  camera.lookAt(2,2,0);
  camera.updateMatrixWorld();
  const viewport = {host, scene, camera, controls:{enabled:true}, renderer:{domElement:canvas},
    drawEntries:()=>[{root,mesh}], isVisiblePoint:()=>true,
    ray(event) {
      const pick = new Raycaster();
      pick.setFromCamera(new Vector2(event.clientX / 200 - 1, 1 - event.clientY / 200), camera);
      return pick;
    },
  };
  const draft = {enabled:true, direction:{kind:'normal'}, radius:2.5, amount:.8};
  const amounts = [], finished = [];
  const controller = mountSurfaceSculptDrag(viewport, {
    read:()=>draft,
    onPick(hit) { draft.source = {bodyId:hit.id,faceId:hit.topologyId}; draft.point = hit.point; return true; },
    onAmount(value) { amounts.push(value); draft.amount = value; },
    onFinish:cancelled=>finished.push(cancelled),
  });
  const emit = (type, x = 200, y = 200, modifiers = {}) => listeners.get(type)({
    pointerId:1, button:0, target:canvas, clientX:x, clientY:y,
    preventDefault() {}, stopImmediatePropagation() {}, ...modifiers,
  });
  assert.deepEqual(pickSculptSurface(viewport,{clientX:200,clientY:200}).point, [2,2,0]);
  emit('pointerdown', 200, 200, {shiftKey:true});
  assert.equal(captures.size, 0);
  emit('pointerdown');
  assert.equal(viewport.controls.enabled, false);
  emit('pointerup');
  assert.equal(draft.amount, .8);
  emit('pointerdown');
  emit('pointermove', 200, 150);
  for (const [id, fn] of frames) { frames.delete(id); fn(); }
  assert.equal(draft.amount, .5);
  emit('pointercancel');
  assert.deepEqual(finished, [false,true]);
  assert.equal(viewport.controls.enabled, true);
  emit('pointerdown');
  emit('pointerup', 200, 250);
  viewport.callbacks = {isExperienceSplit:() => true};
  emit('pointerdown');
  assert.equal(captures.size, 0);
  viewport.callbacks = {};
  emit('pointerdown');
  viewport.interactionLocked = true;
  emit('pointerup', 200, 125);
  assert.equal(viewport.controls.enabled, true);
  assert.deepEqual(finished, [false,true,false,true]);
  assert.deepEqual(amounts, [.5,-.5]);
  controller.close();
  assert.equal(captures.size, 0);
  assert.equal(frames.size, 0);
  assert.equal(listeners.size, 0);
  assert.deepEqual(scene.children, [root]);
});
