import {ACESFilmicToneMapping, Color, Mesh, PlaneGeometry, ShaderMaterial, Vector2} from 'three';
import {applyLightStrip, installLightStrip} from '../studio/light-strip.js';

const inspection = {
  environmentMode: 'studio', exposure: .95, environmentIntensity: .82, lightAzimuth: -45, lightElevation: 22,
  keyIntensity: 1.45, fillIntensity: .34, ambientIntensity: .32, roughnessOffset: .17,
};
const defaults = {mode: 'modeling', background: '#eceff1', showGuides: false, contactShadow: true};

function contactShadow() {
  const material = new ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false,
    uniforms: {footprint: {value: new Vector2(.28, .28)}},
    vertexShader: 'varying vec2 p;void main(){p=uv-.5;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `
uniform vec2 footprint;
varying vec2 p;
void main(){
  vec2 q=abs(p)-footprint;
  float d=length(max(q,0.));
  float a=.18*exp(-d*d*145.)*(1.-smoothstep(.44,.5,max(abs(p.x),abs(p.y))));
  gl_FragColor=vec4(.11,.15,.20,a);
}`,
  });
  const mesh = new Mesh(new PlaneGeometry(1, 1), material);
  mesh.name = 'viewport-e-contact-shadow';
  mesh.renderOrder = -1;
  return mesh;
}

export function createRenderModes(viewport) {
  let state = {...defaults};
  let shadow;
  let sweep;
  const effectiveMode = () => sweep ? 'inspect' : state.mode;
  const colors = {product: new Color(), inspect: new Color('#dde1e5')};
  const materials = new Map();

  function resetTemporary() {
    for (const {material} of materials.values()) material.dispose();
    materials.clear();
    if (shadow) {
      shadow.geometry.dispose();
      shadow.material.dispose();
      shadow = undefined;
    }
  }

  function updateHost() {
    viewport.host.dataset.eRenderMode = effectiveMode();
    viewport.host.dataset.eGuides = String(!sweep && state.showGuides);
    viewport.lastFrameKey = null;
  }

  function setSweep(patch) {
    if (Boolean(patch) !== Boolean(sweep)) resetTemporary();
    sweep = patch && {...patch};
    updateHost();
  }

  function set(patch) {
    const next = {...state, ...patch};
    if (!['modeling', 'inspect', 'product'].includes(next.mode) || !/^#[a-f\d]{6}$/i.test(next.background)
      || typeof next.showGuides !== 'boolean' || typeof next.contactShadow !== 'boolean') {
      throw new Error('无效的渲染工作模式');
    }
    if (next.mode !== state.mode) resetTemporary();
    state = next;
    updateHost();
    colors.product.set(state.background);
    viewport.lastFrameKey = null;
    return {...state};
  }

  function prepareMaterial(entry, original) {
    const prefs = viewport.displayPreferences;
    const bounds = entry.body.bounds;
    const finish = effectiveMode() === 'inspect' ? 'nickel' : original.userData.metalFinish || 'design';
    const token = JSON.stringify([finish, original.version, original.color, original.roughness, original.metalness,
      original.opacity, original.transparent, original.transmission, original.map?.id, original.envMap?.id,
      original.vertexColors, original.side, bounds, prefs]);
    const old = materials.get(original);
    if (old?.token === token) return old;
    old?.material.dispose();
    const material = original.clone();
    const focused = effectiveMode() === 'inspect';
    viewport.metals.apply(material, finish, {bounds,
      baseColor: entry.mesh.userData.baseColor,
      displayPreferences: focused ? {...prefs, ...inspection} : prefs,
    });
    if (focused) {
      material.map = null;
      material.vertexColors = false;
      material.transmission = 0;
      material.opacity = 1;
      material.transparent = false;
      material.depthWrite = true;
    } else if (finish === 'design') {
      material.color.copy(original.color);
      material.roughness = original.roughness;
      material.metalness = original.metalness;
      material.envMap = original.envMap;
    }
    material.wireframe = false;
    material.clippingPlanes = viewport.clipPlanes;
    const ready = {token, material, width: focused ? installLightStrip(material) : null};
    materials.set(original, ready);
    return ready;
  }

  function beforeFrame() {
    const mode = effectiveMode();
    if (mode === 'modeling') return;
    const showGuides = !sweep && state.showGuides;
    const saved = [];
    const set = (object, property, value) => {
      if (!object || object[property] === value) return;
      saved.push([object, property, object[property]]);
      object[property] = value;
    };
    const restore = () => {
      for (let index = saved.length - 1; index >= 0; index--) {
        const [object, property, value] = saved[index];
        object[property] = value;
      }
      shadow?.removeFromParent();
    };

    try {
      const used = new Set();
      set(viewport.scene, 'background', colors[mode]);
      set(viewport.renderer, 'toneMapping', ACESFilmicToneMapping);
      for (const entry of viewport.drawEntries()) {
        if (!entry.root.visible || !entry.body.indices?.length) continue;
        const original = entry.mesh.material;
        used.add(original);
        const {material: temporary, width} = prepareMaterial(entry, original);
        if (width) applyLightStrip(temporary, width, viewport.metals.materials?.get(temporary)?.uniforms, sweep ?? undefined);
        temporary.clippingPlanes = viewport.clipPlanes;
        set(entry.mesh, 'material', temporary);
        for (const patch of [...(entry.displayPatches ?? []), ...(entry.exactDisplay?.patches ?? [])]) {
          set(patch.piece, 'material', temporary);
        }
        if (viewport.mode === 'wire' && !entry.displayPatches?.length && !entry.exactDisplay?.patches?.length) {
          set(entry.mesh, 'visible', true);
        }
        if (!showGuides) {
          set(entry.edges, 'visible', false);
          set(entry.edgeBatch?.root, 'visible', false);
          set(entry.surfaceGrid, 'visible', false);
        }
      }
      for (const [original, entry] of materials) {
        if (!used.has(original)) {
          entry.material.dispose();
          materials.delete(original);
        }
      }
      if (!showGuides) {
        for (const helper of [viewport.grid, viewport.axes, viewport.anchorVisual, viewport.anchorGizmoHelper,
          viewport.gizmo?.getHelper(), viewport.guideRoot, viewport.errorRoot, viewport.faceOverlay]) {
          set(helper, 'visible', false);
        }
      }
      if (mode === 'product' && state.contactShadow && viewport.objects.size && !viewport.sectionState?.enabled) {
        const bounds = viewport.bounds();
        const {min, max} = bounds;
        shadow ??= contactShadow();
        const margin = Math.max((max.x - min.x) * .16, (max.y - min.y) * .16, 1);
        const width = max.x - min.x + 2 * margin;
        const height = max.y - min.y + 2 * margin;
        shadow.scale.set(width, height, 1);
        shadow.position.set((min.x + max.x) / 2, (min.y + max.y) / 2, min.z - .015);
        shadow.material.uniforms.footprint.value.set((max.x - min.x) / (2 * width), (max.y - min.y) / (2 * height));
        viewport.scene.add(shadow);
        shadow.updateMatrixWorld();
      }
      return restore;
    } catch (error) {
      restore();
      throw error;
    }
  }

  return {
    set, setSweep, beforeFrame, read: () => ({...state, temporaryMaterials: materials.size, shadow: Boolean(shadow)}),
    dispose() {
      sweep = null;
      set(defaults);
      resetTemporary();
      delete viewport.host.dataset.eRenderMode;
      delete viewport.host.dataset.eGuides;
    },
  };
}
