export const sweepDefaults = Object.freeze({azimuth: -65, environmentRotation: 0, elevation: 23, width: .11, strength: 1.6});

const rad = Math.PI / 180;

export function applyLightStrip(material, uniforms, settings = sweepDefaults) {
  if (uniforms) {
    const azimuth = (settings.azimuth + settings.environmentRotation) * rad;
    const elevation = settings.elevation * rad;
    uniforms.webcadStudioSoftboxWidth.value = settings.width;
    uniforms.webcadStudioKey.value.set(Math.cos(elevation) * Math.sin(azimuth),
      Math.sin(elevation), Math.cos(elevation) * Math.cos(azimuth));
    uniforms.webcadStudioLevels.value.x = settings.strength / 1.3;
  }
  material.envMapRotation.z = settings.environmentRotation * rad;
}
