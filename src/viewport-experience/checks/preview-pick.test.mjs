import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry, Group, Mesh, MeshBasicMaterial, Raycaster, Scene, Vector3} from 'three';
import {createPickPreview, raycastThroughSurfaces} from '../selection/preview-pick.js';

test('Alt ray can hit the back face and restores original material side', () => {
  const mesh = new Mesh(new BoxGeometry(10, 10, 2), new MeshBasicMaterial());
  mesh.updateMatrixWorld();
  const original = mesh.material.side;
  const ray = new Raycaster(new Vector3(.1, .15, 10), new Vector3(0, 0, -1));
  assert.equal(ray.intersectObject(mesh).length, 1);
  assert.equal(raycastThroughSurfaces(ray, [mesh]).length, 2);
  assert.equal(mesh.material.side, original);
  assert.throws(() => raycastThroughSurfaces({intersectObjects() { throw new Error('interrupted'); }}, [mesh]));
  assert.equal(mesh.material.side, original);
});

test('face prehighlight owns its geometry and keeps formal selection and source mesh intact', () => {
  const mesh = new Mesh(new BoxGeometry(10, 10, 2), new MeshBasicMaterial());
  const scene = new Scene();
  const selected = ['previous'];
  const viewport = {
    scene, selected, clipPlanes: [], edgePickTargets: () => [],
    drawEntries: () => [{root: new Group(), mesh, body: {id: 'one', indices: [0, 1, 2],
      faceGroups: [{faceId: 7, start: 0, count: 3}]}}],
  };
  const preview = createPickPreview(viewport);
  preview.show({id: 'one', topologyId: 7, type: 'face'});
  const overlay = scene.getObjectByName('viewport-e-pick-preview');
  assert.ok(overlay);
  const geometry = overlay.children[0].geometry;
  let disposed = false;
  geometry.addEventListener('dispose', () => { disposed = true; });
  assert.notEqual(geometry, mesh.geometry);
  preview.clear();
  assert.equal(disposed, true);
  assert.equal(scene.children.length, 0);
  assert.deepEqual(viewport.selected, ['previous']);
});
