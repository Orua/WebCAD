import assert from 'node:assert/strict';
import {CadKernel} from '../../src/cad-kernel.js';
import {applyReferenceUpdates} from '../../src/apply-reference-updates.js';
import {assertHistoryEditSafe} from '../../src/history-edit-safety.js';
import {encodeProjectV4,decodeProject} from '../../src/project-container.js';
import {measureExact} from '../../tests/freeform-exchange.mjs';

export const operations=['faceHole','fillet','chamfer','shell'];
export const outputs=['single','mirror','linearPattern'];
export const axes=['height','width','depth'];
export function generate(seed,index,matrix='legacy') {
  let state=(seed+Math.imul(index,0x9e3779b9))>>>0;
  const pick=n=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return Math.floor(n*state/2**32);};
  const width=26+pick(23);
  return {seed,index,op:operations[index%4],output:outputs[(index+Math.floor(index/4))%3],
    axis:axes[Math.floor(index/(matrix==='full'?12:4))%3],pitch:width+12,
    width,depth:18+pick(15),height:10+pick(9),delta:1+pick(6),
    x:5+pick(9),y:5+pick(7),size:(3+pick(12))/10,count:2+pick(2)};
}

const near=(a,b,label)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<1e-4,label+' actual='+a+' expected='+b);
const vector=(a,b,label)=>b.forEach((v,i)=>near(a[i],v,label+'['+i+']'));
const doc=features=>({version:4,imports:{},features});
const stock=({width,depth,height})=>({id:'stock',op:'box',refs:[],params:{width,depth,height}});
export async function commit(k,input) {
  const result=await k.rebuild(input,{captureReferences:true});
  const accepted=applyReferenceUpdates(input,result.referenceUpdates);
  k.adoptHistorySignature(accepted);
  return accepted;
}

// Locate the target afresh on the unmachined stock, independently of saved IDs.
export async function recipe(k,c) {
  const features=[stock(c)];
  await commit(k,doc(features));
  const face=c.op==='faceHole'||c.op==='shell';
  const items=(await k.queryGeometry('stock',face?'face':'edge',{})).items;
  const target=items.filter(item=>{
    const p=face?item.center:item.midpoint;
    return Math.abs(p[2]-c.height)<1e-6&&(face||Math.abs(p[0])<1e-6);
  });
  assert.equal(target.length,1,'unique top support');
  const {faceId,edgeId}=target[0];
  const params={
    faceHole:{faceId,point:[c.x,c.y,c.height],radius:c.size,through:true,followFace:true},
    shell:{faceIds:[faceId],thickness:c.size},
    fillet:{edgeIds:[edgeId],radius:c.size},
    chamfer:{edgeIds:[edgeId],distance:c.size},
  }[c.op];
  features.push({id:'cut',op:c.op,params,refs:['stock']});
  if(c.output!=='single') features.push({id:'result',op:c.output,refs:['cut'],
    params:c.output==='mirror'?{plane:'YZ'}:{count:c.count,dx:c.pitch??c.width+12}});
  return doc(features);
}

export function verifyGeometry(c,m) {
  const {width:w,depth:d,height:h,size:r}=c;
  const removed={faceHole:Math.PI*r*r*h,fillet:(1-Math.PI/4)*r*r*d,
    chamfer:r*r*d/2,shell:(w-2*r)*(d-2*r)*(h-r)}[c.op];
  const copies=c.output==='linearPattern'?c.count:1;
  assert.ok(m.valid&&m.closed,'invalid or open solid');
  assert.equal(m.solidCount,copies,'solid count');
  near(m.volume,(w*d*h-removed)*copies,'analytic volume');
  const mirror=c.output==='mirror';
  vector(m.bounds.min,[mirror?-w:0,0,0],'min');
  const pitch=c.pitch??w+12;
  vector(m.bounds.max,[mirror?0:w+(copies-1)*pitch,d,h],'max');
  if(c.op==='faceHole'){
    assert.equal(m.bores.length,copies,'through bore count');
    m.bores.forEach((p,i)=>vector(p,[mirror?-c.x:c.x+i*pitch,c.y,h/2],'bore center'));
  }
}

export async function measure(k,input,c) {
  const id=input.features.at(-1).id;
  const m=measureExact(k,k.activeShape(id));
  const faces=(await k.queryGeometry(id,'face',{})).items;
  m.bores=faces.filter(f=>f.surfaceType==='cylindre').map(f=>f.center).sort((a,b)=>a[0]-b[0]);
  verifyGeometry(c,m);
  return {...m,centers:faces.map(f=>f.center)};
}

function equivalent(a,b) {
  near(a.area,b.area,'area');
  near(a.volume,b.volume,'volume');
  assert.equal(a.edgeCount,b.edgeCount,'edge count');
  assert.deepEqual(a.surfaces,b.surfaces);
  const remaining=[...b.centers];
  for(const p of a.centers) {
    const i=remaining.findIndex(q=>p.every((v,j)=>Math.abs(v-q[j])<1e-5));
    assert.ok(i>=0,'unmatched face center '+p);
    remaining.splice(i,1);
  }
  assert.equal(remaining.length,0);
}

export async function exercise(oc,c,trace={},onStage=()=>{}) {
  const stage=name=>{trace.stage=name;onStage(name);};
  const hot=new CadKernel(oc),cold=new CadKernel(oc),fresh=new CadKernel(oc);
  try {
    stage('create');
    trace.input=await recipe(hot,c);
    const before=await commit(hot,trace.input);
    const original=await measure(hot,before,c);
    const axis=c.axis??'height';
    assert.ok(['width','height','depth'].includes(axis));
    const goal={...c,[axis]:c[axis]+c.delta};
    stage('edit');
    const next=structuredClone(before);
    next.features[0].params[axis]=goal[axis];
    assertHistoryEditSafe(before,next);
    const edited=await commit(hot,next);
    const actual=await measure(hot,edited,goal);
    stage('reopen');
    const reopened=await commit(cold,await decodeProject(encodeProjectV4(edited)));
    equivalent(actual,await measure(cold,reopened,goal));
    stage('fresh');
    const direct=await commit(fresh,await recipe(fresh,goal));
    equivalent(actual,await measure(fresh,direct,goal));
    stage('restore');
    equivalent(original,await measure(hot,await commit(hot,before),c));
    stage('redo');
    equivalent(actual,await measure(hot,await commit(hot,edited),goal));
    return actual;
  } finally {hot.dispose();cold.dispose();fresh.dispose();}
}
