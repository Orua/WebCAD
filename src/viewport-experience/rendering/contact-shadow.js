import {
  Color, DoubleSide, LinearFilter, Mesh, MeshBasicMaterial, OrthographicCamera, PlaneGeometry, Scene,
  ShaderMaterial, Vector2, Vector4, WebGLRenderTarget,
} from 'three';

const resolution = 256;
const sampleFootprint = `
uniform sampler2D coverage;
varying vec2 p;
void main(){gl_FragColor=vec4(.10,.14,.19,.29*texture2D(coverage,p).a);}
`;
const gaussian = `
uniform sampler2D image;
uniform vec2 texel;
uniform float sigma;
varying vec2 p;
void main(){
  float shadow=0.,total=0.;
  for(int i=-12;i<=12;i++){
    float x=float(i);
    float weight=exp(-.5*x*x/(sigma*sigma));
    shadow+=weight*texture2D(image,p+texel*x).a;
    total+=weight;
  }
  gl_FragColor=vec4(0.,0.,0.,shadow/total);
}
`;
const vertex = 'varying vec2 p;void main(){p=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}';
function renderMask(renderer, scene, camera, target) {
  const last = {
    target: renderer.getRenderTarget(), activeCubeFace: renderer.getActiveCubeFace(), mip: renderer.getActiveMipmapLevel(),
    viewport: renderer.getViewport(new Vector4()), scissor: renderer.getScissor(new Vector4()),
    scissorTest: renderer.getScissorTest(), color: renderer.getClearColor(new Color()),
    alpha: renderer.getClearAlpha(), autoClear: renderer.autoClear,
  };
  try {
    renderer.setRenderTarget(target);
    renderer.setScissorTest(false);
    renderer.setClearColor(0, 0);
    renderer.autoClear = true;
    renderer.render(scene, camera);
  } finally {
    renderer.setClearColor(last.color, last.alpha);
    renderer.autoClear = last.autoClear;
    renderer.setViewport(last.viewport);
    renderer.setScissor(last.scissor);
    renderer.setScissorTest(last.scissorTest);
    renderer.setRenderTarget(last.target, last.activeCubeFace, last.mip);
  }
}

export function createContactShadow(renderer) {
  if (!renderer.isWebGLRenderer) return null;
  const renderTarget = () => new WebGLRenderTarget(resolution, resolution, {minFilter: LinearFilter, magFilter: LinearFilter});
  const target = renderTarget();
  const scratch = renderTarget();
  const camera = new OrthographicCamera();
  const scene = new Scene();
  const caster = new MeshBasicMaterial({color: 0xffffff, toneMapped: false, side: DoubleSide});
  const material = new ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false,
    uniforms: {coverage: {value: target.texture}},
    vertexShader: vertex,
    fragmentShader: sampleFootprint,
  });
  const blurScene = new Scene();
  const blurCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 2);
  blurCamera.position.z = 1;
  const blur = new ShaderMaterial({
    toneMapped: false, depthTest: false, depthWrite: false, vertexShader: vertex, fragmentShader: gaussian,
    uniforms: {image: {value: null}, texel: {value: new Vector2()}, sigma: {value: 1}},
  });
  const rectangle = new Mesh(new PlaneGeometry(2, 2), blur);
  blurScene.add(rectangle);
  const ground = new Mesh(new PlaneGeometry(1, 1), material);
  ground.name = 'viewport-e-contact-shadow';
  ground.renderOrder = -1;
  let signature;
  let renders = 0;

  function prepare(entries, bounds) {
    const visible = entries.filter(entry => entry.root.visible && entry.body.indices?.length
      && entry.mesh.material.opacity > .05);
    if (!visible.length) return;
    const {min, max} = bounds;
    const spanX = max.x - min.x;
    const spanY = max.y - min.y;
    const softness = Math.max(.25, Math.min(2.25, Math.max(spanX, spanY) * .027));
    const width = Math.max(.05, spanX) + 6 * softness;
    const height = Math.max(.05, spanY) + 6 * softness;
    const x = (min.x + max.x) / 2;
    const y = (min.y + max.y) / 2;
    const key = JSON.stringify([width, height, x, y, min.z, max.z,
      ...visible.map(({mesh}) => [mesh.geometry.id, mesh.matrixWorld.elements])]);
    if (key !== signature) {
      scene.clear();
      for (const {mesh} of visible) {
        const instance = new Mesh(mesh.geometry, caster);
        instance.matrixAutoUpdate = false;
        instance.matrix.copy(mesh.matrixWorld);
        scene.add(instance);
      }
      camera.left = -width / 2;
      camera.right = width / 2;
      camera.top = height / 2;
      camera.bottom = -height / 2;
      camera.near = .01;
      camera.far = Math.max(4, max.z - min.z + 4);
      camera.position.set(x, y, max.z + 2);
      camera.up.set(0, 1, 0);
      camera.lookAt(x, y, min.z);
      camera.updateProjectionMatrix();
      renderMask(renderer, scene, camera, target);
      blur.uniforms.image.value = target.texture;
      blur.uniforms.texel.value.set(1 / resolution, 0);
      blur.uniforms.sigma.value = Math.max(1, softness / width * resolution * .75);
      renderMask(renderer, blurScene, blurCamera, scratch);
      blur.uniforms.image.value = scratch.texture;
      blur.uniforms.texel.value.set(0, 1 / resolution);
      blur.uniforms.sigma.value = Math.max(1, softness / height * resolution * .75);
      renderMask(renderer, blurScene, blurCamera, target);
      renders++;
      signature = key;
    }
    ground.scale.set(width, height, 1);
    ground.position.set(x, y, min.z - .015);
    return ground;
  }

  return {
    prepare, read: () => ({renders, resolution}),
    dispose() {
      ground.removeFromParent();
      ground.geometry.dispose();
      material.dispose();
      caster.dispose();
      rectangle.geometry.dispose();
      blur.dispose();
      scratch.dispose();
      target.dispose();
      scene.clear();
    },
  };
}
