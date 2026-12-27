import test from 'node:test';
import assert from 'node:assert/strict';
import {convertInBackground,setKernelConverter} from '../src/relief-source/convert-client.js';
import {sourceConvertWorkerParams} from '../src/services/relief-pipeline.js';

const params=sourceConvertWorkerParams({width:2,height:2,settings:{columns:2,rows:2},depthMm:1,machiningPrecisionMm:.05});
const rgba=new Uint8Array(16).fill(128);
const cancelled={code:'RELIEF_CONVERT_CANCELLED',name:'AbortError'};
test.afterEach(()=>setKernelConverter(undefined));

test('aborting a local conversion forwards the signal and discards late geometry',async()=>{
  const controller=new AbortController(),stages=[];
  let finish;
  setKernelConverter((pixels,recipe,signal)=>{
    assert.equal(signal,controller.signal);
    assert.equal(recipe,params);
    assert.deepEqual(pixels,rgba);
    assert.notEqual(pixels.buffer,rgba.buffer);
    return new Promise(resolve=>{finish=resolve;});
  });
  const pending=convertInBackground(rgba,params,{signal:controller.signal,onProgress:f=>stages.push(f)});
  controller.abort();
  finish({grid:'stale'});
  await assert.rejects(pending,cancelled);
  assert.deepEqual(stages,[]);
  setKernelConverter(async()=>({grid:'fresh'}));
  const next=await convertInBackground(rgba,params);
  assert.equal(next.where,'worker');
  assert.equal(next.grid,'fresh');
});
test('a pre-cancelled signal never starts the kernel',async()=>{
  setKernelConverter(()=>assert.fail('unexpected conversion'));
  await assert.rejects(convertInBackground(rgba,params,{signal:AbortSignal.abort()}),cancelled);
});
test('cancelling the dedicated image worker terminates it and preserves the caller buffer',async()=>{
  const controller=new AbortController();
  let stopped=0;
  const workerFactory=()=>({
    postMessage({rgba:copy},transfer){
      assert.notEqual(copy,rgba.buffer);
      assert.equal(transfer[0],copy);
      controller.abort();
    },
    terminate(){stopped++;}
  });
  await assert.rejects(convertInBackground(rgba,params,{workerFactory,signal:controller.signal}),cancelled);
  assert.equal(stopped,1);
  assert.equal(rgba.byteLength,16);
});
