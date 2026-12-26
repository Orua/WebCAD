import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {listPublicToolCards} from '../src/page-api-docs.js';
import {listOperations} from '../src/operation-registry.js';
import {UI_API_ROUTES} from '../src/ui-api-coverage.js';
import {UI_LAYOUT} from '../src/ui-layout.js';
import {workbenchModelOperations} from '../src/workbench/model-program.js';
import {WORKBENCH_RUNTIME_EXTENSIONS} from '../src/workbench/contracts.js';
import {uncommittedInputs} from './build-identity.mjs';

const root = resolve(import.meta.dirname, '..');
// Deliberately separate from generated cards. A coordinated removal across the
// UI, API and generator must still fail against the last accepted inventory.
const floor = JSON.parse(readFileSync(resolve(root, 'contracts/accepted-capabilities.json')));

export function currentCapabilities() {
  return {
    tools: listPublicToolCards().map(c => c.id),
    operations: listOperations().map(c => c.id),
    routes: Object.fromEntries(Object.entries(UI_API_ROUTES).map(([id, r]) => [id, r.method])),
    ribbon: Object.fromEntries(UI_LAYOUT.tabs.map(t => [t.id, t.groups.flatMap(([, items]) => items)])),
    extensions: WORKBENCH_RUNTIME_EXTENSIONS.map(e => e.id),
    models: workbenchModelOperations().map(o => o.op),
    workbenchTools: [...UI_API_ROUTES.jsWorkbenchSolid.tools],
  };
}

export function assertAcceptedCapabilities(actual = currentCapabilities()) {
  const missing = [];
  const requireItems = (key, items, have) => {
    for (const id of items) if (!have?.includes(id)) missing.push(key + '/' + id);
  };
  for (const key of ['tools', 'operations', 'models', 'extensions', 'workbenchTools']) {
    requireItems(key, floor[key], actual[key]);
  }
  for (const [tab, ids] of Object.entries(floor.ribbon)) requireItems('ribbon/' + tab, ids, actual.ribbon[tab]);
  for (const [id, method] of Object.entries(floor.routes)) {
    if (actual.routes[id] !== method) missing.push('route/' + id + ' -> ' + method);
  }
  if (missing.length) throw Error('Accepted capabilities missing or disconnected: ' + missing.join(', '));
}

export function assertCommittedSources(directory = root) {
  const files = uncommittedInputs(directory, undefined, {tests: true});
  if (files.length) throw Error('Build or test inputs differ from HEAD: ' + files.join(', '));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  assertAcceptedCapabilities();
  if (process.argv.includes('--committed')) assertCommittedSources();
  console.log('Accepted capability inventory verified' + (process.argv.includes('--committed') ? ' against committed inputs.' : '.'));
}
