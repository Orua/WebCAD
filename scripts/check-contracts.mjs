import fs from 'node:fs/promises';
import path from 'node:path';
import {impactRows} from './quality/impacts.mjs';
import {getTool,infoMetadata} from '../src/page-api-docs.js';
import {UI_LAYOUT} from '../src/ui-layout.js';
import {PAGE_CLIENT_METHODS} from '../skills/webcad-page-api/scripts/page-client.mjs';
const root=path.resolve(import.meta.dirname,'..'),map=JSON.parse(await fs.readFile(path.join(root,'contracts/operation-impact-map.json')));
const actions=UI_LAYOUT.tabs.flatMap(t=>t.groups.flatMap(([,ids])=>ids));
if(!actions.includes('localCalculation')||!actions.includes('logoFileSettings')||actions.includes('servicesSettings'))throw Error('Calculation and file conversion must be separate');
for(const row of impactRows(map)){for(const file of row.schemaFiles||[])await fs.access(path.join(root,file));for(const file of row.requiredTests||row.targetedTests||[])await fs.access(path.join(root,file));for(const id of row.publicToolIds||[])if(!getTool({id}))throw new Error(`Missing public tool ${id}`);}
for(const method of ['getLocalCalculation','setLocalCalculation','getLogoConverter'])if(!PAGE_CLIENT_METHODS.includes(method))throw Error('Missing page helper '+method);
const index=JSON.parse(await fs.readFile(path.join(root,'public/automation/index.json'))),runtime=infoMetadata();
if(index.metadata.catalogHash!==runtime.catalogHash||index.metadata.docsHash!==runtime.docsHash)throw new Error('Generated knowledge is stale');
console.log('Local operations, file conversion, tool inventory and knowledge hashes verified.');
