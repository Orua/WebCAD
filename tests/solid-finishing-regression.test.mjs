import test from 'node:test';
import assert from 'node:assert/strict';
import {createKernel,measureExact} from './freeform-exchange.mjs';
import {QUICK_MODELS} from '../src/quick-models.js';
import {grooveSupportData,restoreGrooveParams} from '../src/modeling/feature-references/groove.js';

const feature=(id,op,params,refs=[])=>({id,op,params,refs});
const run=(kernel,features)=>kernel.rebuild({version:2,imports:{},features},{captureReferences:true});
function volume(kernel,id,solids=1){
  const value=measureExact(kernel,kernel.activeShape(id));
  assert.ok(value.valid&&value.closed&&value.solidCount===solids);
  return value.volume;
}
const near=(v,w)=>assert.ok(Math.abs(v-w)<1e-4,v+' vs '+w);

test('opening a rounded box retains the outside blend above and below its radius',async()=>{
  const kernel=await createKernel();
  try {
    const start=[feature('stock','box',{width:30,depth:20,height:16}),
      feature('blend','fillet',{radius:1,edgeIds:[1]},['stock'])];
    for(const thickness of [1.5,.2,-1]){
      await run(kernel,[...start,feature('wall','shell',{faceIds:[5],thickness},['blend'])]);
      const actual=volume(kernel,'wall');
      const original=30*20*16-(1-Math.PI/4)*20;
      if(thickness===1.5)near(actual,original-27*17*14.5);
      if(thickness===.2){
        const inside=29.6*19.6*15.6-(1-Math.PI/4)*.8**2*19.6;
        near(actual,original-inside-28.8*19.6*.2);
      }
      if(thickness<0)near(actual,2333.254016);
    }
    await assert.rejects(run(kernel,[...start,feature('wall','shell',{faceIds:[5],thickness:20},['blend'])]));
  } finally {kernel.dispose();}
});

test('rounds consumed by the wall still give a closed rectangular or cylindrical cavity',async()=>{
  const kernel=await createKernel();
  try {
    for(const [base,blend,opening,inside] of [
      [feature('stock','box',{width:30,depth:20,height:16}),{allEdges:true,radius:.5},10,27*17*14.5],
      [feature('stock','cylinder',{radius:12,height:16}),{edgeIds:[0],radius:1},2,Math.PI*10.5**2*14.5]
    ]){
      const start=[base,feature('blend','fillet',blend,['stock'])];
      await run(kernel,start);
      const original=volume(kernel,'blend');
      await run(kernel,[...start,feature('wall','shell',{faceIds:[opening],thickness:1.5},['blend'])]);
      near(volume(kernel,'wall'),original-inside);
    }
  } finally {kernel.dispose();}
});

test('draft and shell on split circular lofts match the analytic stock',async()=>{
  const kernel=await createKernel();
  try {
    const draft={neutralPoint:[0,0,0],neutralNormal:[0,0,1],pullDirection:[0,0,1],angleDeg:3};
    for(const endRadius of [12,8]){
      const loft=feature('blank','loft',{profile:'circle',radius:12,endRadius,height:16});
      const base=endRadius===12?feature('blank','cylinder',{radius:12,height:16}):
        feature('blank','cone',{radius1:12,radius2:8,height:16});
      for(const [op,options,ids] of [['draftByPlane',draft,[0,1]],['shell',{thickness:1.5},[3]],
        ['shell',{thickness:1.5},[2,3]],['shell',{thickness:-1},[3]]]){
        const results=[];
        for(const source of [loft,base]){
          await run(kernel,[source]);
          const rows=(await kernel.queryGeometry('blank','face',{})).items;
          const faceIds=source===loft?ids:rows.filter(f=>op==='draftByPlane'?f.geomType!=='PLANE':
            f.geomType==='PLANE'&&(ids.length===2||f.center[2]>15)).map(f=>f.faceId);
          await run(kernel,[source,feature('done',op,{...options,faceIds},['blank'])]);
          results.push(volume(kernel,'done'));
        }
        near(...results);
      }
      await assert.rejects(run(kernel,[loft,feature('part','draftByPlane',{...draft,faceIds:[0]},['blank'])]));
    }
  } finally {kernel.dispose();}
});

test('single face projection keeps only a geometric witness, including legacy records',()=>{
  const meta={ok:true,requestId:1,registeredAssets:[],wasmHeapBytes:5,requestTiming:{}};
  assert.equal(grooveSupportData(meta),null);
  const data={surfaceType:'PLANE',samples:[{point:[1,2,0],normal:[0,0,1]},{point:[3,4,0],normal:[0,0,1]}]};
  assert.deepEqual(grooveSupportData({...data,...meta}),data);
  assert.deepEqual(restoreGrooveParams({faceId:1,targetSupport:{...data,...meta}}),{faceId:1,targetSupport:data});
  assert.deepEqual(restoreGrooveParams({faceId:1,targetSupport:meta}),{faceId:1});
});

test('rigid copies of overlapping badges preserve volume and valid trimmed faces',async()=>{
  const kernel=await createKernel();
  try{
    const input=['rectBadge','roundBadge'].map(kind=>feature(kind,'quickModel',{kind,...QUICK_MODELS[kind].defaults}));
    input.push(feature('badge','union',{},['rectBadge','roundBadge']));
    await run(kernel,input);
    const original=volume(kernel,'badge');
    near(original,3578.294309);
    for(const [op,params,count] of [['linearPattern',{count:2,dx:60},2],
      ['circularPattern',{count:3,axis:'Z',cx:60,angle:360},3],['mirror',{plane:'YZ'},1]]){
      await run(kernel,[...input,feature('copy',op,params,['badge'])]);
      near(volume(kernel,'copy',count),original*count);
    }
  }finally{kernel.dispose();}
});
