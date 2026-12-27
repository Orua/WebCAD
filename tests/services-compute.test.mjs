import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {computeExact} from '../src/modeling/exact-geometry.js';
import {geometryRecipeFingerprint} from '../src/services/geometry-exchange.js';

test('translated solid is independent of the source and an invalid operation fails without mutating it',async()=>{
 const oc=await init({wasmBinary:fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url))});
 cad.setOC(oc);
 const source=cad.makeBox([0,0,0],[20,10,5]),before=source.serialize();
 const recipe={operation:'transform',semanticVersion:'transform.translation-1.0',strategy:'translation',params:{x:3,y:-4,z:5}};
 const doc={features:[{id:'base',op:'box',refs:[],params:{width:20,depth:10,height:5}},{id:'moved',op:'transform',params:recipe.params,refs:['base']}],imports:{}};
 const fingerprint=geometryRecipeFingerprint(doc,'moved');
 const {shape,report}=computeExact(oc,cad,source,recipe);
 try{
  assert.deepEqual(report.validation.bounds,{min:[3,-4,5],max:[23,6,10]});
  assert.ok(Math.abs(cad.measureVolume(shape)-1000)<1e-7);
  assert.throws(()=>computeExact(oc,cad,source,{...recipe,semanticVersion:'unrecognized'}),{code:'OPERATION_VERSION_UNSUPPORTED'});
  assert.equal(source.serialize(),before);
  recipe.params.x=4;assert.notEqual(fingerprint,geometryRecipeFingerprint(doc,'moved'));
 }finally{source.delete();shape.delete();}
});
