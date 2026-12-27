import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import init from 'replicad-opencascadejs';
import {translateIges} from '../src/iges-import-client.js';
import {CadKernel} from '../src/cad-kernel.js';
const source=process.env.WEBCAD_IGES_IMPORT_FIXTURE||'G:/TEXT-TO-CAD/工程图3D_20260914/0/gc15372.igs';
const bytes=await fs.readFile(source);
const oc=await init({wasmBinary:await fs.readFile(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
const {data,info}=translateIges(oc,bytes);
assert.equal(info.roots,21);
assert.equal(info.transferred,21);
assert.equal(info.valid,true);
assert.equal(info.sourceUnit,'MM');
assert.throws(()=>translateIges(oc,new Uint8Array([0,1,2])),{code:'GEOMETRY_INVALID'});
assert.throws(()=>translateIges(oc,new Uint8Array(20*1024*1024+1)),{code:'SIZE_LIMIT'});
assert.deepEqual(oc.FS.readdir('/webcad').sort(),['.','..']);
const kernel=new CadKernel(oc);
try{
 const project={version:1,features:[{id:'part',op:'import',params:{key:'part'},refs:[]}],imports:{part:{format:'brep',data:Buffer.from(data).toString('base64')}},hidden:[]};
 const result=await kernel.rebuild(project);
 assert.equal(result.bodies[0].solidCount,0);
 assert.ok(result.bodies[0].faceCount>0||result.bodies[0].faceGroups.length>0);
 const exported=await kernel.export('step');
 assert.ok(exported.data.byteLength>100);
}finally{kernel.dispose();}
