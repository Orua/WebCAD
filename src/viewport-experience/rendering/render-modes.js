import {ACESFilmicToneMapping, Color} from 'three';
import {createContactShadow} from './contact-shadow.js';
import {applyProductCalibration, productLighting} from './metal-calibration.js';
import {applyLightStrip} from '../studio/light-strip.js';
import {productStudioSettings} from '../../viewport/product-studio.js';

const inspection = {
  environmentMode: 'studio', exposure: .95, environmentIntensity: .82, lightAzimuth: -45, lightElevation: 22,
  keyIntensity: 1.45, fillIntensity: .34, ambientIntensity: .32, roughnessOffset: .17,
};
const defaults = {mode: 'modeling', background: '#eceff1', showGuides: false, contactShadow: true, calibrateMetal: true};

export function createRenderModes(viewport) {
  let state = {...defaults};
  let shadow;
  let ground;
  let sweep;
  const effectiveMode = () => sweep ? 'inspect' : state.mode;
  const colors = {product: new Color(), inspect: new Color('#dde1e5')};
  const materials = new Map();

  function resetTemporary() {
    for (const {material} of materials.values()) material.dispose();
    materials.clear();
    shadow?.dispose();
    shadow = ground = undefined;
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
    if (Object.hasOwn(patch, 'studio')) next.studio = productStudioSettings(patch.studio, state.studio);
    if (!['modeling', 'inspect', 'product'].includes(next.mode) || !/^#[a-f\d]{6}$/i.test(next.background)
      || typeof next.showGuides !== 'boolean' || typeof next.contactShadow !== 'boolean'
      || typeof next.calibrateMetal !== 'boolean') {
      throw new Error('无效的渲染工作模式');
    }
    if (next.mode !== state.mode) resetTemporary();
    if (!next.contactShadow && shadow) {
      shadow.dispose();
      shadow = ground = undefined;
    }
    state = next;
    updateHost();
    colors.product.set(state.background);
    viewport.lastFrameKey = null;
    return read();
  }

  function read() {
    return {...state, ...(state.studio && {studio: {...state.studio}}),
      temporaryMaterials: materials.size, shadow: Boolean(shadow)};
  }

  function prepareMaterial(entry, original) {
    const prefs = viewport.displayPreferences;
    const bounds = entry.body.bounds;
    const finish = effectiveMode() === 'inspect' ? 'nickel' : original.userData.metalFinish || 'design';
    const calibrated = productLighting(finish, prefs, state.calibrateMetal && effectiveMode() === 'product');
    const token = JSON.stringify([calibrated.profile, finish, original.version, original.color, original.roughness, original.metalness,
      original.opacity, original.transparent, original.transmission, original.map?.id, original.envMap?.id,
      original.vertexColors, original.side, bounds, prefs]);
    const old = materials.get(original);
    if (old?.token === token) return old;
    old?.material.dispose();
    const material = original.clone();
    const focused = effectiveMode() === 'inspect';
    viewport.metals.apply(material, finish, {bounds,
      baseColor: entry.mesh.userData.baseColor,
      displayPreferences: focused ? {...prefs, ...inspection} : calibrated.preferences,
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
    const uniforms = viewport.metals.materials?.get(material)?.uniforms;
    applyProductCalibration(material, uniforms, calibrated.profile);
    const ready = {token, material, uniforms, exposure: uniforms?.webcadExposure.value};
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
      ground?.removeFromParent();
    };

    try {
      const used = new Set();
      const entries = [...viewport.drawEntries()];
      set(viewport.scene, 'background', colors[mode]);
      set(viewport.renderer, 'toneMapping', ACESFilmicToneMapping);
      if (mode === 'product') set(viewport.surfaceAnalysis?.object, 'visible', false);
      for (const entry of entries) {
        if (!entry.root.visible || !entry.body.indices?.length) continue;
        const original = entry.mesh.material;
        used.add(original);
        const {material: temporary, uniforms, exposure} = prepareMaterial(entry, original);
        if (mode === 'inspect') applyLightStrip(temporary, uniforms, sweep ?? undefined);
        if (mode === 'product' && uniforms && state.studio) {
          uniforms.webcadStudioSoftboxWidth.value = state.studio.softboxWidth;
          uniforms.webcadStudioSoftness.value = state.studio.highlightSoftness;
          uniforms.webcadExposure.value = exposure * state.studio.exposure;
        }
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
        shadow ??= createContactShadow(viewport.renderer);
        ground = shadow?.prepare(entries, viewport.bounds());
        if (ground) {
          viewport.scene.add(ground);
          ground.updateMatrixWorld();
        }
      }
      return restore;
    } catch (error) {
      restore();
      throw error;
    }
  }

  return {
    set, setSweep, beforeFrame, read,
    dispose() {
      sweep = null;
      state = {...defaults};
      updateHost();
      resetTemporary();
      delete viewport.host.dataset.eRenderMode;
      delete viewport.host.dataset.eGuides;
    },
  };
}
