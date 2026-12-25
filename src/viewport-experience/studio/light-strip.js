export const sweepDefaults = Object.freeze({azimuth: -65, environmentRotation: 0, elevation: 23, width: .11, strength: 1.6});

const rad = Math.PI / 180;

export function installLightStrip(material) {
  const compile = material.onBeforeCompile;
  const program = material.customProgramCacheKey();
  const width = {value: sweepDefaults.width};
  material.customProgramCacheKey = () => program + ':e-strip-v1';
  material.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer);
    const anchor = 'productSoftbox(ray,keyDirection,vec2(0.24,0.80),blur2)';
    if (!shader.fragmentShader.includes(anchor)) throw new Error('摄影棚灯条接口已变化');
    shader.uniforms.webcadELightWidth = width;
    shader.fragmentShader = 'uniform float webcadELightWidth;\n' + shader.fragmentShader.replace(anchor,
      'productSoftbox(ray,keyDirection,vec2(webcadELightWidth,0.80),blur2)');
  };
  material.needsUpdate = true;
  return width;
}

export function applyLightStrip(material, width, metalUniforms, settings = sweepDefaults) {
  const azimuth = (settings.azimuth + settings.environmentRotation) * rad;
  const elevation = settings.elevation * rad;
  width.value = settings.width;
  metalUniforms?.webcadStudioKey.value.set(Math.cos(elevation) * Math.sin(azimuth),
    Math.sin(elevation), Math.cos(elevation) * Math.cos(azimuth));
  if (metalUniforms) metalUniforms.webcadStudioLevels.value.x = settings.strength / 1.3;
  material.envMapRotation.z = settings.environmentRotation * rad;
}
