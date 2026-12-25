import test from 'node:test';
import assert from 'node:assert/strict';
import * as cad from 'replicad';
import {createKernel} from './freeform-exchange.mjs';
import {trimPiece} from './freeform-quality-match-fixture.mjs';
import {auditHoles,inspectHolesSTEP} from './freeform-quality-match-holes-worker.mjs';
import {scope,distance} from '../src/modeling/freeform/exact-input.js';
import {CadKernel} from '../src/cad-kernel.js';
import {normalizeOperationParams} from '../src/operation-registry.js';
import {attachExactSource} from '../src/exact-source.js';
import {recordTimeline,validateTimeline} from '../src/document-timeline.js';
import {decodeProject,encodeProjectV4} from '../src/project-container.js';
import {validateProject} from '../src/document-validation.js';

test('nonlinear trim preserves two source holes and a reference hole across history, rollback and STEP',async t=>{
  const kernel=await createKernel(),cold=new CadKernel(kernel.oc),{hold,close}=scope();
  try{
    const inputs=[],refs=['source','target'];
    let doc={version:4,documentId:'perforated',features:[],imports:{},binaryAssets:{},hidden:[]};
    function append(feature,extra={}){
      const next={...doc,...extra,features:[...doc.features,feature]};
      doc=recordTimeline(doc,next);
    }
    for(const [side,key] of refs.entries()){
      const holes=side?[[.64,.46,.053]]:[[.32,.255,.054],[.425,.695,.060]];
      const {face}=trimPiece(kernel.oc,hold,side,{holes});
      const data=new Uint8Array(await cad.exportSTEP([{shape:face}]).arrayBuffer());
      inputs.push(data);
      attachExactSource(doc,{key,name:key+'.step',format:'step',data});
      append({op:'import',id:key,params:{key},refs:[]});
    }
    await kernel.rebuild(doc);
    const rails=[];
    for(const [refIndex,id] of refs.entries()){
      const {items}=await kernel.queryGeometry(id,'edge');
      const found=items.filter(e=>Math.abs(e.startPoint[0])<1e-6&&Math.abs(e.endPoint[0])<1e-6);
      assert.equal(found.length,1);
      rails.push({refIndex,faceId:0,edgeId:found[0].edgeId,continuity:'G2'});
    }
    const params=normalizeOperationParams('surfaceBridge',{a:rails[0],b:rails[1],pairing:'direct',
      toleranceMm:.001,match:{strength:1,influenceMm:2}});
    append({op:'surfaceBridge',id:'match',params,refs},{hidden:['source']});
    const {bodies}=await kernel.rebuild(doc);
    const report=bodies.find(b=>b.id==='match').freeformReport;
    assert.equal(report.trim.sourceHoleCount,2);
    assert.equal(report.trim.referenceHoleCount,1);
    assert.equal(report.trim.loops.length,2);
    assert.ok(report.trim.loops.every(row=>row.maxDriftMm<=1e-6&&row.samplesPerDirection===65));
    assert.ok(report.reached&&report.after.validSamples===41);
    append({op:'sewFaces',id:'joined',params:{tolerance:1e-6,makeSolid:false},refs:['match','target']});
    const restored=await decodeProject(encodeProjectV4(doc));
    validateProject(restored);validateTimeline(restored);
    assert.equal(restored.timeline.entries.length,4);
    await cold.rebuild(restored);
    const joined=cold.activeShape('joined'),saved=joined.serialize();
    const before=auditHoles(cold,refs.map(id=>cold.shapes.get(id)),joined);
    const after=await inspectHolesSTEP(inputs,(await cold.export('step',['joined'])).data);
    for(const result of [before,after]){
      assert.equal(result.holeCount,3);
      assert.deepEqual(result.wireCounts,[2,3]);
      assert.equal(result.edgeCount,10);
      assert.equal(result.faceCount,2);
    }
    assert.ok(Math.abs(after.areaMm2-before.areaMm2)<1e-5);
    for(const side of ['min','max'])assert.ok(distance(after.bounds[side],before.bounds[side])<1e-5);
    t.diagnostic(JSON.stringify(after));
    const clash=structuredClone(restored);
    delete clash.timeline;
    clash.features[2].params.match.influenceMm=6;
    await assert.rejects(cold.rebuild(clash),e=>e.code==='FREEFORM_BRIDGE'&&e.message.includes('孔圈'));
    assert.equal(cold.activeShape('joined').serialize(),saved);
  }finally{close();cold.dispose();kernel.dispose();}
});
