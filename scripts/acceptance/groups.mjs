export const legacy = [
  'appearance-current', 'browser-zoom', 'camera-bookmarks', 'context-commands',
  'crossing-transparency', 'idle-wake', 'instant-measure', 'mechanical-picking',
  'metal-calibration', 'metal-finish-catalog', 'render-modes', 'selection',
  'spatial-line', 'view-navigation', 'viewport-performance',
];

export const verified = {
  browser: ['cards', 'page-api', 'parameters', 'products', 'ui-page', 'boundaries', 'suppression'],
  geometry: ['bridge', 'petals', 'sketch-intent-input', 'sketch-intent-replay'],
  delivery: ['preflight', 'recovery', 'five-api', 'five-ui'],
  views: ['precision-line', 'sketch-snap', 'multi-view', 'light-sweep', 'comparison',
    'studio-upgrade-lighting', 'studio-upgrade-seams', 'studio-upgrade-split', 'studio-upgrade-reflection'],
};

export const checkFile = name => 'src/viewport-experience/checks/' + name + '.browser.mjs';

export function requireBuild(buildId) {
  if (typeof buildId !== 'string' || !/^[a-f0-9]{40}-public-src-[a-f0-9]{16}$/.test(buildId)) {
    throw Error('Expected the complete clean public build ID');
  }
}

export function checkLegacyOutput(name, log, buildId) {
  const lines = log.trim().split(/\r?\n/);
  const expected = 'Page API build ' + buildId;
  if (lines[0] !== expected || lines.some(line => line.startsWith('Page API build ') && line !== expected)) {
    throw Error(name + ': missing or inconsistent page build');
  }
  const result = JSON.parse(lines.at(-1));
  if (!result || typeof result !== 'object' || Object.keys(result).length === 0 ||
      Array.isArray(result) !== (name === 'metal-finish-catalog')) {
    throw Error(name + ': missing check report');
  }
}
