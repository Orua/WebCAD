import {setFeatureSuppression} from '../src/feature-suppression.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createPageAPI} from '../src/page-api.js';
import {createCommandService} from '../src/command-service.js';
import {CadKernel} from '../src/cad-kernel.js';
import {createReferenceSystem} from '../src/work-frame.js';
import {decodeProject,encodeProjectV4} from '../src/project-container.js';
import {adjustableHardware,planAdjustableHardware,runAdjustableHardware} from '../docs/examples/adjustable-hardware.js';

const variants = [
  [{width:60},{holeDiameter:5,margin:6}],
  [{height:20},{counterboreDiameter:18,counterboreDepth:5}],
  [{count:8},{outerDiameter:60,pcd:44}],
  [{slotLength:22},{cornerRadius:4,slotWidth:8}],
  [{wall:2.5},{bottom:4,holeDiameter:8}],
  [{radius:15,chord:30},{wireDiameter:2.5}],
  [{radius:12},{minDiameter:2.5,maxDiameter:5}],
];

function host(kernel) {
  const identity={sessionId:'hardware-session',documentId:'hardware-document',documentInstanceId:'hardware-instance'};
  let document={version:4,features:[],imports:{},referenceSystem:createReferenceSystem()};
  let bodies=[], revision=0;
  const service=createCommandService({allowAdvisory:true,
    snapshot:()=>({...identity,revision,documentName:'Adjustable hardware',features:structuredClone(document.features),
      bodies:structuredClone(bodies),selectedIds:[],selectedTopology:null,busy:false,kernelReady:true,dirty:revision>0,
      preview:false,referenceSystem:document.referenceSystem}),
    execute:async(command,args)=>{
      let features;
      if(command==='add_feature'){
        features=[...document.features,{id:'hardware-'+(document.features.length+1),...args}];
      }else if(command==='set_feature_suppression'){
        features=setFeatureSuppression(document,args.featureId,args.suppressed).features;
      }else{
        assert.equal(command,'edit_feature');
        features=document.features.map(f=>f.id===args.featureId?{...f,params:args.params,...(args.placement?{placement:args.placement}:{})}:f);
      }
      const next={...document,features};
      const result=await kernel.rebuild(next);
      document=next;
      bodies=result.bodies.map(b=>({id:b.id,name:b.name,bounds:b.bounds,volume:b.volume,solidCount:b.solidCount}));
      revision++;
    },
  });
  const api=createPageAPI({buildId:'hardware-test',
    state:()=>service.getState({sessionId:identity.sessionId,include:['summary','features','bodies']}),
    files:()=>{throw new Error('Files are tested through the V4 codec and kernel exporter');},confirmSaved:()=>{},
    display:()=>({status:'not_rendered'}),execute:input=>service.execute(input),measure:input=>kernel.measure(input.bodyId,input.kind,input.topologyId)});
  return {api,getDocument:()=>document};
}

export async function exerciseAdjustableHardware(oc) {
  const out=process.env.WEBCAD_HARDWARE_EVIDENCE;
  if(out) fs.mkdirSync(out,{recursive:true});
  const evidence=[];
  for(const [index,[id,recipe]] of Object.entries(adjustableHardware).entries()){
    for(const [variant,patch] of [{},...variants[index]].entries()){
      const params={...recipe.params,...patch};
      const first=new CadKernel(oc), reopened=new CadKernel(oc);
      first.quality=reopened.quality='draft';
      try {
        const {api,getDocument}=host(first);
        const created=await runAdjustableHardware(api,id,params);
        assert.equal(created.status,'completed',JSON.stringify(created));
        const bytes=encodeProjectV4(getDocument());
        const saved=await decodeProject(bytes);
        const result=await reopened.rebuild(saved);
        assert.equal(result.bodies.length,1,id);
        const [body]=result.bodies;
        assert.equal(body.solidCount,1,id);
        const step=await reopened.export('step',[body.id]);
        const name=`task${index+1}${variant?'-v'+variant:''}`;
        if(out){
          fs.writeFileSync(path.join(out,name+'.webcad'),bytes);
          fs.writeFileSync(path.join(out,name+'.step'),step.data);
        }
        const record={name,id,params,volume:body.volume,bounds:body.bounds};
        evidence.push(record);
        if(!variant){
          const original=first.measure(body.id);
          let current=params;
          const edit=async target=>{
            const previous=planAdjustableHardware(id,current).steps;
            const changes=planAdjustableHardware(id,target).steps.filter(s=>s.method==='add');
            const steps=changes.flatMap((s,i)=>{
              const f=getDocument().features[i];
              const paramsChanged=JSON.stringify(s.args.params)!==JSON.stringify(previous[i].args.params);
              const placementChanged=JSON.stringify(s.args.placement)!==JSON.stringify(previous[i].args.placement);
              if(!paramsChanged&&!placementChanged) return [];
              return [{id:s.id,method:'execute',args:{action:'feature.edit',args:{
                featureId:f.id,params:s.args.params,...(placementChanged?{placement:s.args.placement}:{})}}}];
            });
            if ([1,5,6].includes(index)) {
              const featureId=getDocument().features[index===1?1:2].id;
              const toggle=(id,suppressed)=>({id,method:'execute',args:{action:'feature.edit',args:{featureId,suppressed,params:{}}}});
              steps.unshift(toggle('pause',true));
              steps.push(toggle('resume',false));
            }
            const edited=await api.run({context:api.connect().requestContext,idempotencyKey:crypto.randomUUID(),steps});
            assert.equal(edited.status,'completed',JSON.stringify(edited));
            current=target;
            return first.measure(body.id);
          };
          const changed=await edit({...params,...variants[index][0]});
          if(out) fs.writeFileSync(path.join(out,name+'-edited.step'),(await first.export('step',[body.id])).data);
          const restored=await edit(params);
          assert(Math.abs(changed.volume-body.volume)>0.01,id);
          assert(Math.abs(restored.volume-body.volume)<1e-5,id);
          assert.deepEqual(restored.bounds,original.bounds);
          record.editedVolume=changed.volume;
          record.restoredVolume=restored.volume;
          if(out) {
            fs.writeFileSync(path.join(out,name+'-restored.step'),(await first.export('step',[body.id])).data);
          }
        }
      }finally{
        first.dispose();
        reopened.dispose();
      }
    }
  }
  if(out) {
    const kernel=new CadKernel(oc);
    try {
      const {api}=host(kernel);
      const control=await api.run({context:api.connect().requestContext,idempotencyKey:crypto.randomUUID(),
        steps:[{id:'control',method:'add',args:{op:'torus',refs:[],params:{majorRadius:10,minorRadius:1}}}]});
      assert.equal(control.status,'completed',JSON.stringify(control));
      const step=await kernel.export('step');
      fs.writeFileSync(path.join(out,'constant-ring.step'),step.data);
    } finally {
      kernel.dispose();
    }
    fs.writeFileSync(path.join(out,'rebuild.json'),JSON.stringify(evidence,null,2));
  }
}
