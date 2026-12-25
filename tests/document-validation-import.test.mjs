import test from 'node:test';
import assert from 'node:assert/strict';
import * as cad from 'replicad';
import {createKernel} from './freeform-exchange.mjs';
import {attachExactSource} from '../src/exact-source.js';
import {validateProject} from '../src/document-validation.js';
import {validateOperationExample} from '../src/operation-registry.js';
import {encodeProjectV4,decodeProject} from '../src/project-container.js';

const feature={id:'part',op:'import',params:{key:'source'},refs:[]};
const empty=()=>({version:2,imports:{},features:[structuredClone(feature)]});

test('saved STEP and BRep references validate without extending public import parameters',async()=>{
  const kernel=await createKernel(),face=cad.makePolygon([[0,0,1],[4,0,1],[4,2,1],[0,2,1]]);
  const solid=cad.makeBox([0,0,0],[4,2,3]);
  try{
    const legacy=empty();
    legacy.imports.source={format:'brep',data:Buffer.from(solid.serialize()).toString('base64')};
    assert.ok(validateProject(legacy).paramSchemas);
    const old=await kernel.rebuild(legacy,{headless:true});
    assert.equal(old.bodies[0].solidCount,1);
    assert.ok(Math.abs(old.bodies[0].volume-24)<1e-7);
    const bytes=new Uint8Array(await cad.exportSTEP([{shape:face}]).arrayBuffer());
    const modern=empty();
    attachExactSource(modern,{key:'source',name:'surface.step',format:'step',data:bytes});
    const loaded=await decodeProject(encodeProjectV4(modern));
    assert.ok(validateProject(loaded).paramSchemas);
    const {bodies}=await kernel.rebuild(loaded,{headless:true});
    assert.equal(bodies[0].faceCount,1);
    assert.equal(bodies[0].solidCount,0);
    assert.equal(bodies[0].volume,null);
    loaded.binaryAssets[loaded.imports.source.assetHash][0]^=1;
    assert.throws(()=>validateProject(loaded),{code:'ARTIFACT_CORRUPT'});
    assert.throws(()=>validateOperationExample('import',{key:'source'}),{code:'PARAM_SCHEMA_INVALID'});
  }finally{solid.delete();face.delete();kernel.dispose();}
});

test('saved import keys reject missing, non-model, invalid and injected sources',()=>{
  const invalid=(params,imports={})=>{
    const doc=empty();
    doc.features[0].params=params;
    doc.imports=imports;
    assert.throws(()=>validateProject(doc),e=>e.featureId==='part'&&
      ['PARAM_SCHEMA_INVALID','PARAM_RANGE_INVALID','ARTIFACT_CORRUPT'].includes(e.code));
  };
  for(const params of [{},{key:1},{key:''},{key:'   '},{key:'source',data:'extra'}])
    invalid(params,{source:{format:'step',data:'QUJD'}});
  invalid({key:'source'});
  invalid({key:'toString'});
  invalid({key:'source'},{source:{format:'unknown'}});
  invalid({key:'source'},{source:{format:'step',data:'!'}});
  invalid({key:'source'},{source:{format:'brep',data:''}});
  invalid({key:'source'},{source:{format:'assembly',members:[{id:'child',key:'missing',name:'missing'}]}});
});
