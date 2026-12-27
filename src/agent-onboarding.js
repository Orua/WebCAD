import {LOCAL_CAD} from './local-cad-guidance.js';
import {AGENT_KNOWLEDGE} from './agent-knowledge.js';
// Static connection guidance, never a document snapshot or a host capability claim.
const freeze = value => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};

export const AGENT_ONBOARDING = freeze({
  version: 1,
  entrypoint: 'window.webcad.api.connect',
  startUrl: 'automation/agent-start.html',
  bootstrapUrl: 'automation/agent-start.json',
  connectionDoc: 'api.connection',
  workflowDoc: 'api.workflow',
  runtimeDoc: 'api.agent-runtime',
  errorRecoveryDoc:'api.error-recovery',
  knowledge:AGENT_KNOWLEDGE,
  localCad:LOCAL_CAD,
  localKit: {
    archiveUrl: 'automation/agent-bundle.zip',
    knowledgeManifestUrl: 'automation/agent-knowledge.json',
    manifestUrl: 'automation/agent-kit.json',
    installerUrl: 'automation/install-agent.ps1',
    skillUrl: 'automation/webcad-page-api/SKILL.md',
    clientUrl: 'automation/webcad-page-api/scripts/page-client.mjs',
    routesUrl: 'automation/routes.json',
    installation: 'host-opt-in',
  },
  host: {
    documentation: 'current-host-first',
    transport: 'authorized-page-script',
    fallback: 'report-missing-capability',
  },
  steps: [
    {id:'bind-tab',action:'Bind the user-selected WebCAD tab.',check:'Verify the actual tab identity; preserve its current document and do not reload it.'},
    {id:'list-capabilities',action:'Read tab.capabilities.list() when the current host provides it.',check:'Confirm script access separately from DOM access.'},
    {id:'read-cdp-docs',action:'If cdp is listed and authorized, read (await tab.capabilities.get("cdp")).documentation().',check:'Follow the current host API and permission limits; other hosts use their documented equivalent.'},
    {id:'runtime-evaluate',action:'Use documented Runtime.evaluate to call window.webcad.api.connect({queries:["task capability"],limit:2,includeContracts:true}) with awaitPromise:true and returnByValue:true where supported.',check:'Inspect exceptionDetails/result, then canExecute/blockers/requestContext. ready alone is insufficient; wait or request the required preview decision without changing the document.'},
    {id:'knowledge-cache',action:'Install the unified package: fetch automation/agent-knowledge.json, then its single agent-bundle.zip containing the complete manual, modeling guidance, host skill, routing and adapter. Verify ZIP and every extracted file on host storage. Compare the live build/catalog/docs versions at each connection; refresh mismatched or corrupt caches, reuse a matching verified cache without another download.',check:'Report the complete-library installation receipt, not a claim that every chapter was read. For modeling read api.modeling.start, then one modeling.* workflow and selected complete cards. For source facts, use only user-provided material or an explicitly authorized source; no company knowledge service is required. Keep full contents on disk, never bulk context. Report missing storage/download capability.'},
    {id:'contracts',action:'Read returned contracts; use getTools({ids,expectedCatalogHash}) only for missing relevant cards.',check:'Use the live page version and hashes. Cache complete static cards only, never state or topology IDs.'},
    {id:'run',action:'Submit the authorized task with api.run({context:requestContext,idempotencyKey,steps}).',check:'Use explicit params/refs and prior-result $ref links; retain the existing bounded, non-atomic batch protocol.'},
    {id:'readback',action:'Read per-step receipts, current getState(), exact measurements and the matching rendered frame.',check:'Distinguish committed geometry from rendered display; unknown results require inspection before any retry.'},
  ],
  constraints: [
    'Manual local CAD works without an assistant or geometry server.',
    'Follow current host documentation.',
    'Transport failure does not imply API failure.',
    'Never reload or replace a document to connect.',
    'Never bypass host limits with services or bridges.',
    'Kit installation requires opt-in and grants no browser access.',
    'No automatic fallback to the JSON debug panel.',
  ],
});
