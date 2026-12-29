// Explicit portable/local test groups; never silently omit an unclassified test.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const groups = {
  contracts: [
    'path-tools-contract','path-tools-ui',
    'accepted-capabilities','browser-geometry',
    'performance-preparation','performance-runtime','performance-api','performance-viewport','performance-quality-install',
    'public-edition',
    'agent-state-observer','agent-floating-toggle','agent-host-workspace','agent-metal-routing','agent-run-envelope','message-presenter', 'tool-reading-guide', 'deploy-plan',
    'location-marker','error-recovery','svg-logo-input','relief-plan-semantic','relief-design-drafts','relief-design-reference','relief-design-edits-ui','relief-design-bspline-fit','relief-design-fit-runtime','relief-design-fit-api','relief-design-field','relief-design-brep','relief-fix-261023','relief-fillet-261024','logo-export','logo-review-api','logo-vector-review','logo-wizard-state','logo-machining-optimization','logo-pdf-renderer','panel-layout','receipt-capacity-recovery','relief-intent-runtime','relief-sculpt-preflight','report-regressions','tool-selection',
    'agent-selection-preservation', 'count-summary', 'floor-grid', 'free-placement',
    'logo-selection-draft', 'metal-warning', 'open-file-recent',
    'local-cad-exchange', 'tap-contract', 'agent-single-call', 'metal-occlusion', 'selection-feedback',
    'metal-materials', 'model-library', 'workspace-theme',
    'remote-agent-adapter', 'agent-recovery-save', 'assistant-panel', 'runtime-uuid', 'model-script', 'page-context-policy', 'operation-contract',
    'agent-knowledge', 'modeling-knowledge', 'services-settings', 'services-routing', 'services-wait-policy', 'services-boolean-contract', 'services-seam-contract', 'project-container', 'project-final-state', 'material-density', 'geometry-cache',
    'design-inspection-contract',
    'agent-delivery-benchmark','agent-delivery-preflight','agent-delivery-recovery','agent-interface-coverage', 'relief-layers', 'relief-profile', 'relief-edit', 'mesh-assets', 'heightfield-relief', 'exact-source-assets', 'display-patches', 'display-budget', 'section-slim', 'kernel-timeout', 'pattern-machining', 'relief-contract', 'relief-sculpt',
    'headless-trimmed-bounds', 'document-validation-import', 'document-capacity', 'limits', 'chunked-upload', 'page-wait', 'speed-round3', 'loading-ui', 'open-import', 'i18n-incremental',
    'generated-file-write',
    'rectangle-selection',
    'build-identity',
    'rounding-normal-measurement', 'rounding-polishing-contract', 'standard-fillet-entry',
    'quick-workbench', 'quick-workbench-api',
    'round-tool-contract', 'round-tool-dialog', 'rounding-quality-evidence', 'end-rounding-contract',
    'rounding-geometry-quality',
    'rounding-trimmed-material',
    'rounding-safe-difference',
    'vector-import',
    'history-edit-safety','edit-idempotence','project-name','quick-model-usage','quick-hardware-api',
    'mechanical-tools-contracts','mechanical-page-api','profile-constraints','profile-constraint-history','profile-intent',
    'modeling-precision', 'workspace-upgrade', 'anchor-clearance', 'anchor-lineage', 'align-mode', 'frame-orientation', 'webcad-shortcuts', 'dimension-adapter',
    'tool-discovery', 'native-watch-revision', 'agent-onboarding', 'agent-kit', 'browser-logo-input', 'page-batch', 'page-api', 'studio-upgrade-split','studio-upgrade-lighting','studio-upgrade-seam-location','viewport-experience', 'experience-controls', 'browser-files', 'artifact-store', 'command-service', 'document-identity', 'logo-import-request', 'operation-registry', 'position-table', 'profile-projection',
    'parameter-calculator', 'parameter-error-message', 'named-parameters', 'recovery-isolation', 'recovery-consent', 'save-identity', 'boolean-identity', 'view-contract', 'appearance-lighting', 'selection-contract', 'selection-assists',
    'tool-state', 'viewport-transform', 'orthographic-fit', 'dfam-inspection', 'profile-fitting', 'text-commands',
    'debug-journal', 'cad-completion', 'logo-endpoint-adaptation', 'logo-host-preparer', 'logo-placement-guide', 'native-state-projection', 'relief-reference', 'relief-photo-convert', 'relief-quality-fit-accuracy', 'state-facts', 'visual-evidence',
    'batch-capable-parity','tool-examples-schema','sweep-continuity','curve-sweep-contract','job-call-contracts','public-knowledge-cache','receipt-compact','procedural-antique-atlas','edge-batching','adaptive-scene-batching','recovery-save-queue','surface-appearance',
    'button-quick-models','freeform-tools','space-curves','curve-contacts','surface-construction','advanced-curves','transition-analysis','curve-construction','surface-fill','workbench-api-catalog','workbench-isolation-boundary','workbench-isolation','workbench-provenance',
  ],
  kernel: [
    'parameter-surface','fair-surface-grid','gordon-weights','bridge-guides','surface-solve-integration','surface-solve-ui',
    'spine-arc-length','tilted-curve-sweep','path-pattern','oblique-profile-extrude','path-tools-history',
    'resize-and-history-regression','parametric-support-regression',
    'turned-stock-regression',
    'pattern-and-section-regression',
    'dependent-geometry-regression','history-selector-coverage','loft-and-bend-regression','solid-finishing-regression',
    'geometry-quality',
    'project-insertion','rebuild-performance','core-tools-regressions','d-buckle-boundary','history-compatibility','keyring-history','hardware-ffd-history','manufacturing-queries','rod-junction','source-free-junction',
    'blend-radius-page', 'blend-radius-search', 'blend-radius', 'bounds-alignment',
    'bump-set', 'ellipsoid', 'precise-volume-cache', 'face-origin-copy', 'face-origin-restore', 'guided-loft-dispatch',
    'flat-back-workbench', 'guided-loft-kernel', 'headless-cli', 'local-checkpoint', 'loft-caps',
    'loft-guides', 'loft-profiles', 'loft-spine', 'region-volume', 'native-boolean-lifetime', 'projected-groove', 'mirror-variation', 'rebuild-pool', 'legacy-topology-marker',
    'robust-union', 'semantic-blend-integration', 'smooth-transition-semantic',
    'stl-watertight', 'subd-body', 'subd-integration', 'bridge-chain-references','chain-bridge','chain-bridge-closed','protected-fair','freeform-detail-products','subd-detail','subd-detail-petals','subd-upgrade-smooth', 'placed-subd-seams', 'subd-upgrade-routing', 'freeform-dense-seams', 'freeform-exchange', 'freeform-editor-follow-face', 'freeform-editor-parameters', 'subd-core-parameters', 'freeform-editor-references-selection', 'subd-core-adaptive-contacts', 'freeform-quality-blend', 'freeform-editor-references', 'subd-core-adaptive-overlap', 'freeform-quality-match-holes', 'freeform-editor-references-curves', 'subd-core-adaptive-self', 'freeform-quality-match-trim', 'freeform-editor-references-multisource', 'subd-core-adaptive-topology', 'subd-core-adaptive', 'feature-suppression', 'parametric-feature-chain', 'freeform-quality-match', 'freeform-editor-solid-templates', 'freeform-editor-irregular-frame', 'freeform-editor-history', 'freeform-flower', 'freeform-frame', 'freeform-products', 'freeform-editor-natural-flower', 'freeform-editor-topology', 'freeform-editor-brushes', 'subd-core-history', 'subd-core-cache', 'subd-core-mixed', 'freeform-editor-soft-selection', 'subd-core-extraordinary', 'freeform-editor-viewport', 'subd-core-regular', 'freeform-quality', 'subd-core-deviation', 'freeform-editor-cage',
    'quick-chain-foot', 'tap-tool', 'badge-tool', 'eyelet-faces', 'quick-chain-assembly', 'square-arched-bridge', 'rect-badge',
    'relief-edit-kernel', 'mesh-kernel', 'mesh-boolean', 'sculta-reconstruction', 'mesh-reconstruction', 'precise-details', 'adaptive-exact-display', 'relief-param-migration',
    'services-round-plan', 'services-seam-native',
    'feature-plan',
    'design-inspection-kernel',
    'step-export-colors',
    'freecad-organization',
    'freecad-machining',
    'relief-kernel', 'relief-design-brep-kernel','relief-design-brep-shapes','relief-design-brep-align','relief-source-import','relief-machining-precision','relief-quality-mode','relief-services-pipeline','relief-services-first','relief-services-native-golden', 'relief-design-brep-api', 'relief-sculpt-kernel', 'relief-local-patch', 'relief-shoulder',
    'clevis-practice',
    'history-import-kernel',
    'primitive-contract-kernel',
    'hardware-practice',
    'arc-length',
    'refine-shape',
    'technical-drawing',
    'rounding-adaptive', 'round-tool-kernel', 'end-rounding-kernel',
    'material-join','quick-hardware','face-machining','quick-hardware-integration',
    'mechanical-tools-integration','profile-solid-features','direct-modeling-tools','helical-tools',
    'arched-bridge','edge-blend','r9-fillet-regressions','r10-fillet-regressions','body-resize','relief-fillet-261024-v2','mill-fillet-fallback','edge-picking','hanging-rod','key-ring','mushroom-rivet',
    'nipple-stud','pull-core-bar','section-curve-loft','two-piece-eyelet','quick-installation-models',
    'agent-profile-contract',
    'drag-snap','drag-snap-controller','render-quality','display-budget-kernel','profile-edit','profile-editing','curve-endpoints','profile-primitives','profile-inspection','profile-contacts','fit-inspection','thickness-inspection','relation-measure','relation-sample','boolean-roles','boolean-result-selection','hole-wizard','curved-draft','draft-tools',
    'advanced-integration', 'advanced-kernel', 'advanced-loft', 'align-kernel', 'curve-sweep', 'revolve-feedback',
    'kernel-postconditions','quick-model-parity','section-polyline-vertices','uniform-surface-grid',
    'curved-logo', 'projected-logo', 'fitted-surface', 'geometry-query', 'nearest-brep', 'group-explode',
    'slope-continue',
    'hardware-templates', 'igs-tools', 'igs30-slot', 'igs30-templates', 'multi-pocket', 'multi-boss', 'dwg-ring-bar', 'dwg-rounded-frame', 'dwg-compact-rect', 'dwg-chamfered-section', 'dwg-compact-slider', 'dwg-figure-eight-capsule', 'dwg-u-end-hole-plate', 'dwg-twin-window-plate', 'dwg-small-twin-window', 'dwg-spline-twin-window', 'dwg-ellipse-bar', 'dwg-ellipse-open-wire', 'dwg-ellipse-u-wire', 'dwg-analytic-arc-profile', 'dwg-profile-loop', 'dwg-capsule-wire', 'dwg-arc-band-plate', 'dwg-ellipse-section-ring', 'dwg-flat-washer', 'dwg-polar-hole-ring', 'dwg-bowed-twin-window', 'dwg-arched-twin-window', 'dwg-d-flat-frame', 'dwg-gable-open-frame', 'dwg-ellipse-section-rect',
    'incremental-rebuild', 'kernel', 'logo-draft', 'logo-kernel', 'logo-model',
    'position-tools', 'work-frame', 'reference-query', 'reference-curves', 'reference-integration', 'reference-profiles',
    'surface-repair', 'vector-profile', 'extract-shell-kernel', 'query-planar-spline',
    'planar-thickness-invariant', 'round-edit-preferences', 'rounding-modes', 'rounding-history', 'rounding-kernel', 'rounding-unified', 'rounding-spline', 'rounding-section-metrics', 'smooth-transition',
  ],
  'host-integration': ['host-attachment-identity'],
  services: ['services-store-faults','services-runtime', 'services-compute', 'services-native-bridge', 'services-relief-boundary', 'services-boolean-native', 'services-round-native','services-shoulder-native', 'services-relief', 'services-support-intent', 'services-handshake', 'cad-stability-upgrade', 'relief-checkpoint-capacity', 'relief-photo-cancellation', 'relief-photo-v2'],
  mcp: ['bridge-cancellation', 'mcp-bridge', 'mcp-v2', 'document-assets', 'agent-cli'],
  'local-fixtures': ['iges-import', 'iges-roundtrip'],
  'browser-dom-modules':['relief-browser','profile-solid-dialogs','direct-modeling-dialogs','profile-constraints-dialog'],
};
const fixturePaths = [
  ['WEBCAD_IGES_IMPORT_FIXTURE', process.env.WEBCAD_IGES_IMPORT_FIXTURE || 'G:/TEXT-TO-CAD/工程图3D_20260914/0/gc15372.igs'],
  ['WEBCAD_IGES_ROUNDTRIP_FIXTURE', process.env.WEBCAD_IGES_ROUNDTRIP_FIXTURE || 'G:/TEXT-TO-CAD/工程图3D_20260914/GC/HS13006.igs'],
];

function stop(status, message, code) {
  console.error(`[${status}] ${message}`);
  process.exit(code);
}

const browserGroups={'page-browser':'page-api-browser','parameters-browser':'page-parameters-browser','products-browser':'page-products-browser','page-boundaries':'page-boundaries-browser','page-ui':'page-ui-browser','trial-browser':'trial-browser','reference-browser':'reference-profiles-browser'};
const group = process.argv[2] || 'portable';
if (process.argv.length > 3 || !['manifest', 'portable', 'e2e', 'e2e-m2a', 'e2e-m2a-portable', 'ui-m2a', ...Object.keys(browserGroups), ...Object.keys(groups)].includes(group)) {
  stop('FAIL', 'Usage: node scripts/test.mjs [portable|contracts|kernel|mcp|e2e|e2e-m2a|ui-m2a|local-fixtures|trial-browser]', 1);
}
const expected = Object.values(groups).flat().map(name => `${name}.test.mjs`);
const found = fs.readdirSync(path.join(root, 'tests')).filter(name => name.endsWith('.test.mjs'));
const unclassified = found.filter(name => !expected.includes(name));
const missing = expected.filter(name => !found.includes(name));
if (new Set(expected).size !== expected.length || unclassified.length || missing.length) {
  stop('FAIL', `Test manifest mismatch; unclassified=${unclassified.join(',') || 'none'}; missing=${missing.join(',') || 'none'}. Update scripts/test.mjs explicitly.`, 1);
}
if(group==='manifest'){
  console.log('[PASS] '+found.length+' classified test files');
  process.exit(0);
}
if(group==='browser-dom-modules')stop('BLOCKED','These DOM modules must run inside an isolated browser against the source server. Import each suite and call its exported run*DomTests() function; Node import is not a DOM test.',2);
if (group === 'local-fixtures') {
  const absent = fixturePaths.filter(([, source]) => {
    try { return !fs.statSync(path.resolve(root, source)).isFile(); } catch { return true; }
  });
  if (absent.length) stop('BLOCKED', `Local IGES samples are missing: ${absent.map(([key, source]) => `${key}=${source}`).join('; ')}. Supply the matching original fixtures; no tests were skipped or counted as passed.`, 2);
}

let args;
if(group==='reference-browser') {
  args=['scripts/run-reference-browser.mjs'];
} else if (Object.hasOwn(browserGroups,group) && process.env.WEBCAD_PLAYWRIGHT_MODULE) {
  args=['scripts/run-page-suite.mjs',browserGroups[group]];
} else if (Object.hasOwn(browserGroups,group)) {
  if(!process.env.WEBCAD_PLAYWRIGHT_CLI||!fs.existsSync(process.env.WEBCAD_PLAYWRIGHT_CLI))stop('BLOCKED','Set WEBCAD_PLAYWRIGHT_CLI and open an isolated webcad-page-api Chrome session; serve dist with scripts/serve-static.mjs.',2);
  args=[process.env.WEBCAD_PLAYWRIGHT_CLI,'-s=webcad-page-api','run-code','--filename',`tests/${browserGroups[group]}.js`];
} else if (group === 'e2e-m2a-portable') {
  args = ['tests/m2a-portability.mjs'];
} else if (group === 'e2e-m2a') {
  args = ['tests/m2a-e2e.mjs'];
} else if (group === 'ui-m2a') {
  if (!process.env.WEBCAD_PLAYWRIGHT_CLI || !fs.existsSync(process.env.WEBCAD_PLAYWRIGHT_CLI)) stop('BLOCKED', 'Set WEBCAD_PLAYWRIGHT_CLI to the installed Playwright CLI JavaScript entrypoint; open the isolated webcad-m2a session first.', 2);
  args = [process.env.WEBCAD_PLAYWRIGHT_CLI, '-s=webcad-m2a', 'run-code', '--filename', 'tests/m2a-ui.js'];
} else if (group === 'e2e' && process.env.WEBCAD_TEST_DIST) {
  args=['scripts/m1-isolated.mjs'];
} else if (group === 'e2e') {
  console.log('[e2e] Requires a task-owned isolated service and exactly one empty ready WebCAD test page. The test refuses an existing design. WEBCAD_TEST_URL defaults to http://127.0.0.1:17667/mcp.');
  args = ['tests/m1-e2e.mjs'];
} else {
  const names = group === 'portable' ? [...groups.contracts, ...groups.kernel, ...groups.mcp] : groups[group];
  const gates = ['portable','contracts'].includes(group)
    ? ['scripts/verify-release.test.mjs','tests/acceptance/audit.test.mjs'] : [];
  const concurrency=Number(process.env.WEBCAD_TEST_CONCURRENCY??1);
  if(!Number.isInteger(concurrency)||concurrency<1||concurrency>4)stop('FAIL','WEBCAD_TEST_CONCURRENCY must be 1–4',1);
  console.log('[' + group + '] ' + (names.length + gates.length) + ' test files; concurrency '+concurrency+'. Local fixtures and browser E2E are separate explicit targets.');
  // A junction-backed skills checkout still imports its own repository's scripts.
  const preserve=fs.lstatSync(path.join(root,'webcad-skills')).isSymbolicLink()?['--preserve-symlinks']:[];
  args = [...preserve, '--test', '--test-concurrency='+concurrency, ...gates, ...names.map(name => `tests/${name}.test.mjs`)];
}
const result = spawnSync(process.execPath, args, { cwd: root, env: process.env, stdio: 'inherit', windowsHide: true });
if (result.error) stop('FAIL', result.error.message, 1);
if (result.signal) stop('FAIL', `Test process terminated by ${result.signal}.`, 1);
const code = result.status ?? 1;
console.log(`[${code === 0 ? 'PASS' : 'FAIL'}] ${group}; exit=${code}`);
process.exit(code);
