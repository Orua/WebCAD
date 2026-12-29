import fs from 'node:fs';import {resolve} from 'node:path';
import {errorCodeInventory} from './error-code-inventory.mjs';
const root=resolve(import.meta.dirname,'..');
const groups={...Object.fromEntries(['raisedSpan','groupedCut','boundedFillet','patchOpening'].map(id=>[id,['src/modeling/details/'+id+'.js']])),scultaPart:['src/mesh/reconstruction/sculta-source.js','src/mesh/reconstruction/sculta-transaction.js','src/mesh/reconstruction/parametric-solid.js'],meshReconstruct:['src/mesh/reconstruction/reconstruct-mesh.js','src/mesh/reconstruction/topology.js'],curveSweep:['src/section-curve-loft.js','src/curve-sweep.js','src/loft-spine.js','src/arc-length.js'],
  pathPattern:['src/modeling/organization/path-pattern.js','src/modeling/organization/path-pattern-output.js','src/modeling/organization/pattern-output.js'],
  profileExtrude:['src/modeling/profiles/profile-extrude.js','src/modeling/profiles/material-validation.js'],tap:['src/modeling/manufacturing/tap-tool.js'],meshHeightfieldRelief:['src/mesh/heightfield-relief.js'],meshBoolean:['src/mesh/mesh-boolean.js'],meshReliefPlate:['src/mesh/relief-plate.js'],meshReliefEdit:['src/mesh/relief-edit.js'],relief:['src/modeling/manufacturing/relief.js','src/modeling/manufacturing/cylindrical-relief.js','src/relief-sculpt.js'],logo:['src/logo-model.js']};
groups.boundedFillet.push('src/modeling/details/segmented-fillet.js','src/modeling/details/soft-ends.js','src/modeling/details/spatial-rolling.js','src/modeling/details/junction-fillet.js');
groups.patchOpening.push('src/modeling/details/smooth-bridge.js','src/modeling/details/panel-bridge.js','src/modeling/details/spatial-bridge.js','src/modeling/details/multi-patch.js','src/modeling/details/fair-bridge.js','src/modeling/details/boundary-network.js');
const impact=JSON.parse(fs.readFileSync(resolve(root,'contracts/operation-impact-map.json'),'utf8'));
const suites=new Map();
for(const {operation,sourcePaths=[],requiredTests=[]} of impact.operations){
  if(operation==='fittedSurface'){
    groups[operation]=sourcePaths.filter(path=>/^src\/(?:fitted-surface|parameter-surface-report|(?:uniform|fair)-surface-grid|surface-solve-contract)\.js$/.test(path));
  }
  if(sourcePaths.some(path=>path.startsWith('src/modeling/freeform/'))){
    groups[operation]=[...new Set([...sourcePaths.filter(p=>p.startsWith('src/modeling/')),'src/modeling/freeform/exact-input.js'])];
  }
  if(groups[operation])suites.set(operation,requiredTests);
}
groups.meshReconstruct.push(...['limits','closed-sections','contact-shells','ellipsoid-fit','fair-section-skin','mesh-fit']
  .map(name=>'src/mesh/reconstruction/'+name+'.js'));
const codes=text=>[...new Set([...text.matchAll(/(?:meshError|fail|contractError)\(\s*['"]([A-Z][A-Z0-9_]+)['"]|code\s*:\s*['"]([A-Z][A-Z0-9_]+)['"]/g)].map(m=>m[1]||m[2]))].sort();
const inventory=errorCodeInventory();
const data=Object.fromEntries(Object.entries(groups).map(([id,sourcePaths])=>{
  const list=sourcePaths.flatMap(p=>codes(fs.readFileSync(resolve(root,p),'utf8')));
  if(id==='boundedFillet'||id==='patchOpening'||id==='meshReconstruct'||sourcePaths.some(path=>path.includes('/freeform/'))){
    for(const {code,sources} of inventory.codes)if(sources.some(s=>sourcePaths.includes(s.file)))list.push(code);
  }
  return [id,{sourcePaths,...(suites.get(id)?.length?{testIds:suites.get(id)}:{}),codes:[...new Set(list)].sort()}];
}));
const target=resolve(root,'contracts/operation-source-errors.json'),next=JSON.stringify(data,null,2)+'\n';if(!fs.existsSync(target)||fs.readFileSync(target,'utf8')!==next)fs.writeFileSync(target,next);
// The recovery guide publishes the actual finite literal code inventory; full callsites stay in audit reports.
const recoveryTarget=resolve(root,'contracts/error-recovery-codes.json'),recoveryNext=JSON.stringify({version:1,codes:inventory.codes.map(entry=>entry.code)},null,2)+'\n';
if(!fs.existsSync(recoveryTarget)||fs.readFileSync(recoveryTarget,'utf8')!==recoveryNext)fs.writeFileSync(recoveryTarget,recoveryNext);

