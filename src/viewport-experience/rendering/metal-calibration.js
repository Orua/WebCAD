const finishes = {
  'light-gold': {neutral: .15, roughness: .05, exposure: .88, fill: 1.18, hue: .36},
  '24k-gold': {neutral: .09, roughness: .04, exposure: .87, fill: 1.13, hue: .50},
  'rose-gold': {neutral: .06, roughness: .027, exposure: .94, fill: 1.22, hue: .30},
  'white-gold-18k': {neutral: .04, roughness: .025, exposure: .92, fill: 1.14, hue: .19},
  'silver-925': {neutral: .09, roughness: .027, exposure: .91, fill: 1.12},
  'nickel': {neutral: 0, roughness: .034, exposure: .92, fill: 1.14},
  'gunmetal': {neutral: .05, roughness: .035, exposure: 1.1, fill: 1.26},
  'matt-gunmetal': {neutral: .04, roughness: .015, exposure: 1.14, fill: 1.18, ambient: 1.32},
  'matt-nickel': {neutral: .03, roughness: .014, exposure: .98, fill: 1.08, anisotropy: 1.13},
  'matt-light-gold': {neutral: .11, roughness: .02, exposure: .95, fill: 1.12, hue: .30, anisotropy: 1.09},
  'matt-24k-gold': {neutral: .07, roughness: .018, exposure: .94, fill: 1.14, hue: .48, anisotropy: 1.08},
  'antique-brass': {neutral: .04, roughness: .014, exposure: 1.04, fill: 1.14},
  'antique-silver': {neutral: .025, roughness: .015, exposure: .97, fill: 1.12},
};

export function productLighting(finish, preferences, enabled) {
  const profile = enabled && Object.hasOwn(finishes, finish) ? finishes[finish] : null;
  if (!profile) return {preferences, profile};
  return {
    profile,
    preferences: {
      ...preferences,
      roughnessOffset: Math.min(.6, preferences.roughnessOffset + profile.roughness),
      exposure: Math.max(.1, Math.min(3, preferences.exposure * profile.exposure)),
      fillIntensity: Math.min(6, preferences.fillIntensity * profile.fill),
      ...(profile.ambient && {ambientIntensity: Math.min(6, (preferences.ambientIntensity ?? .4) * profile.ambient)}),
    },
  };
}

export function applyProductCalibration(material, uniforms, profile) {
  if (!profile) return;
  const {r, g, b} = material.color;
  const neutral = .2126 * r + .7152 * g + .0722 * b;
  const blend = channel => channel + (neutral - channel) * profile.neutral;
  material.color.setRGB(blend(r), blend(g), blend(b));
  if (!uniforms || !(uniforms.webcadProductStudio.value > .5)) return;
  if (profile.hue) uniforms.webcadHueKeep.value = Math.max(uniforms.webcadHueKeep.value, profile.hue);
  if (profile.anisotropy) {
    uniforms.webcadAnisotropy.value = Math.min(1, uniforms.webcadAnisotropy.value * profile.anisotropy);
  }
}
