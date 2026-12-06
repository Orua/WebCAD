import {readFileSync, writeFileSync} from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {buildBSplineSolid, placeSolid} from '../src/workbench/bspline-solid.js';

const [fixture, destination] = process.argv.slice(2);
if (!fixture || !destination) {
  console.error('Usage: node scripts/build-ridge-solids.mjs <ridge-4-nets.json> <report.json>');
  process.exit(2);
}
const nets = JSON.parse(readFileSync(fixture,'utf8'));
const expected = {1:2332.750526,2:2141.192467,3:2088.631966,4:2084.033502};
const oc = await init({wasmBinary:readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
cad.setOC(oc);

const report = {};
for (const [id, petal] of Object.entries(nets)) {
  let solid;
  try {
    solid = buildBSplineSolid(cad, {top:petal.top, wall:petal.wall, mirror:petal.meta?.mirror === true});
    solid = placeSolid(solid, petal.placement);
    const volume = Math.abs(cad.measureVolume(solid));
    const box = solid.boundingBox;
    let min, max;
    try { [min,max] = box.bounds; } finally { box.delete(); }
    report[id] = {volume,expected:expected[id],relErrorPct:Math.abs(volume-expected[id])/expected[id]*100,
      height:max[2]-min[2],bounds:{min,max}};
  } catch (error) {
    report[id] = {error:error.message};
    process.exitCode = 1;
  } finally {
    try { solid?.delete(); } catch { /* Replicad transforms can consume the previous shape. */ }
  }
}
writeFileSync(destination, JSON.stringify(report,null,2)+'\n');
