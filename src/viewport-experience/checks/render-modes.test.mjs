import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Box3, BoxGeometry, Color, Group, Mesh, MeshPhysicalMaterial, Scene, Vector3} from 'three';
import {createRenderModes} from '../rendering/render-modes.js';

test('render-only state is restored even with selection and original material still active', () => {
  const scene = new Scene();
  const background = new Color('#eef1f5');
  scene.background = background;
  const material = new MeshPhysicalMaterial({color: '#886644'});
  material.userData.metalFinish = 'design';
  const mesh = new Mesh(new BoxGeometry(35, 25, 4), material);
  const root = new Group();
  const grid = new Group();
  const entry = {root, mesh, body: {indices: [0, 1, 2], bounds: {min: [-17.5, -12.5, 0], max: [17.5, 12.5, 4]}}};
  const viewport = {scene, grid, renderer: {toneMapping: 0, isWebGLRenderer: true,
    getRenderTarget: () => null, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
    getViewport: value => value, getScissor: value => value, getScissorTest: () => false,
    getClearColor: value => value, getClearAlpha: () => 1, setRenderTarget() {}, setScissorTest() {},
    setViewport() {}, setScissor() {}, setClearColor() {}, render() {}}, host: {dataset: {}}, mode: 'edges',
    displayPreferences: {roughnessOffset: 0}, drawEntries: () => [entry], objects: new Map([['fixture', entry]]),
    bounds: () => new Box3(new Vector3(-17.5, -12.5, 0), new Vector3(17.5, 12.5, 4)),
    metals: {apply: candidate => candidate}};
  const render = createRenderModes(viewport);
  assert.equal(render.beforeFrame(), undefined);
  render.set({mode: 'product'});
  const after = render.beforeFrame();
  assert.notEqual(mesh.material, material);
  assert.equal(grid.visible, false);
  assert.ok(scene.getObjectByName('viewport-e-contact-shadow'));
  after();
  assert.equal(mesh.material, material);
  assert.equal(scene.background, background);
  assert.equal(grid.visible, true);
  assert.equal(scene.getObjectByName('viewport-e-contact-shadow'), undefined);
  render.set({mode: 'modeling'});
  assert.deepEqual(render.read(), {mode: 'modeling', background: '#eceff1', contactShadow: true,
    showGuides: false, calibrateMetal: true, temporaryMaterials: 0, shadow: false});
});
