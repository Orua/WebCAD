import {
  ACESFilmicToneMapping, Box3, Color, DepthTexture, Mesh, NearestFilter, NoBlending, NoToneMapping,
  OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, SRGBColorSpace, Vector2, Vector4, WebGLRenderTarget,
} from 'three';

const maxLayers = 6;
const maxPixels = 2_100_000;
const cuts = `
uniform highp sampler2D eOpaqueDepth;
uniform highp sampler2D ePreviousDepth;
uniform vec2 eResolution;
uniform bool eHasPrevious;
`;
const rejectDepth = `
vec2 ePixel = gl_FragCoord.xy / eResolution;
float eDepth = gl_FragCoord.z;
if (eDepth >= texture2D(eOpaqueDepth,ePixel).r - 0.00000015) discard;
if (eHasPrevious && eDepth <= texture2D(ePreviousDepth,ePixel).r + 0.00000015) discard;
`;

const vertex = 'varying vec2 eUv; void main(){eUv=uv;gl_Position=vec4(position.xy,0.,1.);}';
const samplers = Array.from({length: maxLayers}, (_, index) => 'eLayer' + index);
const fragment = `
varying vec2 eUv;
${samplers.map(name => 'uniform sampler2D ' + name + ';').join('\n')}
void main() {
  vec4 accumulated = vec4(0.);
  vec4 layer;
  ${samplers.map(name => `
    layer = texture2D(${name},eUv);
    accumulated += (1.-accumulated.a)*vec4(layer.rgb*layer.a,layer.a);`).join('')}
  gl_FragColor=accumulated;
}`;

export function haveCrossingBounds(bounds) {
  return bounds.some((a, index) => bounds.slice(index + 1).some(b =>
    ['x', 'y', 'z'].every(axis => Math.min(a.max[axis], b.max[axis]) - Math.max(a.min[axis], b.min[axis]) > 1e-6)));
}

function rendererState(renderer) {
  return {
    target: renderer.getRenderTarget(), cube: renderer.getActiveCubeFace(), mip: renderer.getActiveMipmapLevel(),
    viewport: renderer.getViewport(new Vector4()), scissor: renderer.getScissor(new Vector4()),
    test: renderer.getScissorTest(), color: renderer.getClearColor(new Color()),
    alpha: renderer.getClearAlpha(), autoClear: renderer.autoClear,
  };
}

function restoreRenderer(renderer, state) {
  renderer.setClearColor(state.color, state.alpha);
  renderer.autoClear = state.autoClear;
  renderer.setViewport(state.viewport);
  renderer.setScissor(state.scissor);
  renderer.setScissorTest(state.test);
  renderer.setRenderTarget(state.target, state.cube, state.mip);
}

function makeTarget(width, height) {
  const target = new WebGLRenderTarget(width, height, {minFilter: NearestFilter, magFilter: NearestFilter,
    depthTexture: new DepthTexture(width, height)});
  target.depthTexture.minFilter = target.depthTexture.magFilter = NearestFilter;
  return target;
}

function drawable(object) {
  return object.isMesh || object.isLine || object.isPoints || object.isSprite;
}

export function createCrossingTransparency(viewport) {
  const {renderer, scene} = viewport;
  let buffers;
  let enabled = true;
  let last = {active: false, reason: 'no-frame'};
  const clones = new Map();
  const uniforms = {
    eOpaqueDepth: {value: null}, ePreviousDepth: {value: null},
    eResolution: {value: new Vector2()}, eHasPrevious: {value: false},
  };
  let composite;
  const camera = new OrthographicCamera(-1, 1, 1, -1, .01, 2);
  camera.position.z = 1;

  function clear(reason = 'inactive') {
    if (buffers) {
      buffers.opaque.dispose();
      for (const layer of buffers.layers) layer.dispose();
      buffers = undefined;
    }
    for (const material of clones.values()) material.dispose();
    clones.clear();
    if (composite) {
      composite.quad.geometry.dispose();
      composite.quad.material.dispose();
      composite = undefined;
    }
    uniforms.eOpaqueDepth.value = uniforms.ePreviousDepth.value = null;
    if (last.active || last.reason !== reason) last = {active: false, reason};
    return false;
  }

  function setEnabled(value) {
    enabled = Boolean(value);
    if (!enabled) clear('disabled');
    viewport.lastFrameKey = null;
    viewport.renderFrame();
  }

  function draw(originalRender) {
    if (!enabled) return false;
    if (viewport.mode === 'wire' || viewport.sketch || viewport.measuring || viewport.gizmoMode !== 'off'
      || viewport.anchorDragEnabled || viewport.surfaceAnalysis || viewport.faceOverlay) return clear('interactive-overlay');
    if (renderer.outputColorSpace !== SRGBColorSpace
      || ![NoToneMapping, ACESFilmicToneMapping].includes(renderer.toneMapping)) return clear('output-settings');

    const roots = [];
    for (const entry of viewport.drawEntries()) {
      if (entry.root.visible && (entry.mesh.material.transparent || entry.mesh.material.transmission > 0)) roots.push(entry);
    }
    if (roots.length < 2) return clear('fewer-than-two-translucent-bodies');
    if (roots.length > 3 || roots.some(({mesh: {material}}) => material.transmission > 0
      || material.userData.surfaceTextureAlpha || material.opacity <= 0 || material.opacity >= 1)) {
      return clear('unsupported-transparency');
    }
    const boxes = roots.map(entry => new Box3().setFromObject(entry.mesh));
    if (!haveCrossingBounds(boxes)) return clear('no-intersection');
    const size = renderer.getDrawingBufferSize(new Vector2());
    const saved = rendererState(renderer);
    if (size.x * size.y > maxPixels || !size.x || !size.y || saved.target || saved.test) return clear('framebuffer-budget');

    if (!composite) {
      const compositeScene = new Scene();
      const quad = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({
        uniforms: Object.fromEntries(samplers.map(name => [name, {value: null}])),
        vertexShader: vertex, fragmentShader: fragment, transparent: true, premultipliedAlpha: true,
        toneMapped: false, depthWrite: false, depthTest: false,
      }));
      quad.frustumCulled = false;
      compositeScene.add(quad);
      composite = {scene: compositeScene, quad};
    }
    if (!buffers || buffers.opaque.width !== size.x || buffers.opaque.height !== size.y) {
      if (buffers) {
        buffers.opaque.dispose();
        for (const layer of buffers.layers) layer.dispose();
      }
      buffers = {opaque: makeTarget(size.x, size.y),
        layers: samplers.map(() => makeTarget(size.x, size.y))};
      samplers.forEach((name, index) => {
        composite.quad.material.uniforms[name].value = buffers.layers[index].texture;
      });
    }

    const layers = new Set();
    for (const entry of roots) {
      entry.root.traverseVisible(object => {
        if (object.isMesh && object.material === entry.mesh.material) layers.add(object);
      });
    }
    if (!layers.size) return clear('no-rendered-surfaces');
    const background = scene.background;
    const hidden = [];
    const materials = [];
    function visible(object, value) {
      hidden.push([object, object.visible]);
      object.visible = value;
    }
    function restoreMeshes() {
      for (const [object, material] of materials.splice(0)) object.material = material;
      for (const [object, previous] of hidden.splice(0).reverse()) object.visible = previous;
    }

    try {
      for (const object of layers) visible(object, false);
      renderer.setRenderTarget(buffers.opaque);
      renderer.autoClear = true;
      renderer.render(scene, viewport.camera);
      restoreRenderer(renderer, saved);
      originalRender();
      restoreMeshes();

      const other = [];
      scene.traverseVisible(object => {
        if (drawable(object) && !layers.has(object)) other.push(object);
      });
      for (const object of other) visible(object, false);
      const sources = new Set();
      for (const object of layers) {
        const source = object.material;
        sources.add(source);
        const derived = peelMaterial(source);
        materials.push([object, source]);
        object.material = derived;
      }
      for (const [source, material] of clones) {
        if (!sources.has(source)) {
          material.dispose();
          clones.delete(source);
        }
      }
      scene.background = null;
      renderer.autoClear = true;
      renderer.setClearColor(0, 0);
      uniforms.eResolution.value.copy(size);
      uniforms.eOpaqueDepth.value = buffers.opaque.depthTexture;
      for (let index = 0; index < buffers.layers.length; index++) {
        uniforms.eHasPrevious.value = index > 0;
        uniforms.ePreviousDepth.value = buffers.layers[index - 1]?.depthTexture ?? null;
        renderer.setRenderTarget(buffers.layers[index]);
        renderer.render(scene, viewport.camera);
      }
      restoreRenderer(renderer, saved);
      renderer.autoClear = false;
      renderer.render(composite.scene, camera);
      last = {active: true, layers: maxLayers, surfaces: layers.size, resolution: size.toArray()};
      return true;
    } catch (error) {
      restoreMeshes();
      scene.background = background;
      restoreRenderer(renderer, saved);
      clear('render-pass-error');
      last.error = error.message;
      originalRender();
      return true;
    } finally {
      restoreMeshes();
      scene.background = background;
      restoreRenderer(renderer, saved);
    }
  }

  function peelMaterial(source) {
    let material = clones.get(source);
    if (!material) {
      material = source.clone();
      clones.set(source, material);
    }
    const key = source.version + ':' + source.customProgramCacheKey() + ':' + renderer.toneMapping;
    if (material.userData.eDepthKey !== key) {
      material.needsUpdate = true;
    }
    material.copy(source);
    material.userData.eDepthKey = key;
    material.blending = NoBlending;
    material.forceSinglePass = true;
    material.depthWrite = material.depthTest = true;
    material.polygonOffset = material.premultipliedAlpha = false;
    material.customProgramCacheKey = () => key + ':e-crossing-depth';
    const aces = renderer.toneMapping === ACESFilmicToneMapping && source.toneMapped;
    material.onBeforeCompile = function (shader, render) {
      source.onBeforeCompile.call(this, shader, render);
      if (!shader.fragmentShader.includes('#include <clipping_planes_fragment>')
        || !shader.fragmentShader.includes('#include <colorspace_fragment>')) {
        throw new Error('当前材质缺少透明排序的着色器接线');
      }
      Object.assign(shader.uniforms, uniforms);
      shader.fragmentShader = cuts + shader.fragmentShader.replace('#include <clipping_planes_fragment>',
        '#include <clipping_planes_fragment>\n' + rejectDepth)
        .replace('#include <tonemapping_fragment>', aces ? 'gl_FragColor.rgb=ACESFilmicToneMapping(gl_FragColor.rgb);' : '')
        .replace('#include <colorspace_fragment>', 'gl_FragColor=sRGBTransferOETF(gl_FragColor);');
      if (aces) shader.fragmentShader = '#include <tonemapping_pars_fragment>\n' + shader.fragmentShader;
    };
    return material;
  }

  return {draw, clear, setEnabled, read: () => ({enabled, ...last})};
}
