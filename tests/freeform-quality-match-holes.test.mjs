import test from 'node:test';
import assert from 'node:assert/strict';
import * as cad from 'replicad';
import {createKernel} from './freeform-exchange.mjs';
import {trimPiece,oppositeReference} from './freeform-quality-match-fixture.mjs';
import {buildSurfaceBridge} from '../src/modeling/freeform/surface-bridge.js';
import {auditHoles,inspectHolesSTEP} from './freeform-quality-match-holes-worker.mjs';
import {scope,distance} from '../src/modeling/freeform/exact-input.js';
import {CadKernel} from '../src/cad-kernel.js';
import {normalizeOperationParams} from '../src/operation-registry.js';
import {attachExactSource} from '../src/exact-source.js';
import {recordTimeline,validateTimeline} from '../src/document-timeline.js';
import {decodeProject,encodeProjectV4} from '../src/project-container.js';
import {validateProject} from '../src/document-validation.js';

test('nonlinear trim preserves two source holes and a reference hole across history, rollback and STEP',t=>verify(t,false));
test('two disjoint matches share a perforated trim chart and reject unequal reference laws',t=>verify(t,true));

async function verify(t,dual){
  const kernel=await createKernel(),cold=new CadKernel(kernel.oc),{hold,close}=scope();
  try{
    const inputs=[],refs=dual?['source','target','opposite']:['source','target'];
    let doc={version:4,documentId:'perforated',features:[],imports:{},binaryAssets:{},hidden:[]};
    function append(feature,extra={}){
      const next={...doc,...extra,features:[...doc.features,feature]};
      doc=recordTimeline(doc,next);
    }
    for(const [side,key] of refs.entries()){
      const holes=side?[[.64,.46,.053]]:[[.32,.255,.054],[.425,.695,.060]];
      const face=side===2?oppositeReference(kernel.oc,hold):trimPiece(kernel.oc,hold,side,{holes}).face;
      const data=new Uint8Array(await cad.exportSTEP([{shape:face}]).arrayBuffer());
      inputs.push(data);
      attachExactSource(doc,{key,name:key+'.step',format:'step',data});
      append({op:'import',id:key,params:{key},refs:[]});
    }
    await kernel.rebuild(doc);
    const rails=[];
    for(const [refIndex,id] of refs.slice(0,2).entries()){
      const {items}=await kernel.queryGeometry(id,'edge');
      const found=items.filter(e=>Math.abs(e.startPoint[0])<1e-6&&Math.abs(e.endPoint[0])<1e-6);
      assert.equal(found.length,1);
      rails.push({refIndex,faceId:0,edgeId:found[0].edgeId,continuity:'G2'});
    }
    const match={strength:1,influenceMm:2};
    const onLeft=shape=>{
      const edges=shape.edges.map(hold);
      const index=edges.findIndex(e=>[hold(e.startPoint),hold(e.endPoint)].every(p=>Math.abs(p.x+8)<1e-6));
      assert.ok(index>=0);
      return {edgeId:index,ascending:hold(edges[index].pointAt(0)).y<3};
    };
    if(dual){
      const a=onLeft(kernel.activeShape('source')),c=onLeft(kernel.activeShape('opposite'));
      match.opposite={edgeId:a.edgeId,target:{refIndex:2,faceId:0,edgeId:c.edgeId,continuity:'G2'},
        pairing:a.ascending===c.ascending?'direct':'reverse'};
    }
    const params=normalizeOperationParams('surfaceBridge',{a:rails[0],b:rails[1],pairing:'direct',toleranceMm:.001,match});
    append({op:'surfaceBridge',id:'match',params,refs},{hidden:['source']});
    const {bodies}=await kernel.rebuild(doc);
    const report=bodies.find(b=>b.id==='match').freeformReport;
    assert.equal(report.trim.sourceHoleCount,2);
    assert.equal(report.trim.referenceHoleCount,1);
    assert.equal(report.trim.loops.length,2);
    assert.ok(report.trim.loops.every(row=>row.maxDriftMm<=1e-6&&row.samplesPerDirection===65));
    assert.ok(report.reached&&report.after.validSamples===(dual?82:41));
    if(dual){
      assert.ok(report.trim.oppositeChart.parameterBoundMm<1e-8);
      // Identical endpoints, identical geometric line, but a different
      // progression inside the edge must not be inferred as compatible.
      const other=oppositeReference(kernel.oc,hold,[1,1,1]);
      const a=onLeft(kernel.shapes.get('source')),b=onLeft(other);
      const invalid=structuredClone(params);
      invalid.match.opposite.target.edgeId=b.edgeId;
      invalid.match.opposite.pairing=a.ascending===b.ascending?'direct':'reverse';
      assert.throws(()=>buildSurfaceBridge([kernel.shapes.get('source'),kernel.shapes.get('target'),other],invalid,cad),
        e=>e.code==='FREEFORM_TOLERANCE'&&e.report.parameterBoundMm>.01&&e.report.parameterBoundMm<1);
    }
    append({op:'sewFaces',id:'joined',params:{tolerance:1e-6,makeSolid:false},refs:['match',...refs.slice(1)]});
    const restored=await decodeProject(encodeProjectV4(doc));
    validateProject(restored);validateTimeline(restored);
    assert.equal(restored.timeline.entries.length,refs.length+2);
    await cold.rebuild(restored);
    const joined=cold.activeShape('joined'),saved=joined.serialize();
    const before=auditHoles(cold,refs.map(id=>cold.shapes.get(id)),joined);
    const after=await inspectHolesSTEP(inputs,(await cold.export('step',['joined'])).data);
    for(const result of [before,after]){
      assert.equal(result.holeCount,3);
      assert.deepEqual(result.wireCounts,dual?[1,2,3]:[2,3]);
      assert.equal(result.edgeCount,dual?13:10);
      assert.equal(result.faceCount,refs.length);
    }
    assert.ok(Math.abs(after.areaMm2-before.areaMm2)<1e-5);
    for(const side of ['min','max'])assert.ok(distance(after.bounds[side],before.bounds[side])<1e-5);
    t.diagnostic(JSON.stringify(after));
    const clash=structuredClone(restored);
    delete clash.timeline;
    clash.features[refs.length].params.match.influenceMm=dual?3.5:6;
    await assert.rejects(cold.rebuild(clash),e=>e.code==='FREEFORM_BRIDGE'&&e.message.includes('孔圈'));
    assert.equal(cold.activeShape('joined').serialize(),saved);
    if(dual){
      const mismatch=structuredClone(restored);
      delete mismatch.timeline;
      const opp=mismatch.features[refs.length].params.match.opposite;
      opp.pairing=opp.pairing==='direct'?'reverse':'direct';
      await assert.rejects(cold.rebuild(mismatch),e=>e.code==='FREEFORM_TOLERANCE'&&e.report.parameterBoundMm>10);
      assert.equal(cold.activeShape('joined').serialize(),saved);
    }
  }finally{close();cold.dispose();kernel.dispose();}
}
