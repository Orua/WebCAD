import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createKernelRequestClock,rebuildHardTimeoutMs,kernelRequestTimers,REBUILD_HARD_TIMEOUT} from '../src/kernel-timeout.js';

test('ordinary rebuild gets a terminating deadline above the soft reminder',()=>{
  assert.equal(rebuildHardTimeoutMs(60000),180000);
  assert.equal(rebuildHardTimeoutMs(120000),360000);
  assert.equal(rebuildHardTimeoutMs(600000),REBUILD_HARD_TIMEOUT.maximumMs);
  assert.equal(rebuildHardTimeoutMs(undefined),180000);
  assert.deepEqual(kernelRequestTimers('rebuild',{localTimeoutMs:60000,hardTimeoutMs:180000}),{softMs:60000,startMs:null,hardMs:180000});
  assert.deepEqual(kernelRequestTimers('measure',{localTimeoutMs:60000}),{softMs:60000,startMs:null,hardMs:null});
  assert.deepEqual(kernelRequestTimers('rebuild',{localTimeoutMs:60000,hardTimeoutMs:30000}),{softMs:null,startMs:null,hardMs:30000});
  assert.deepEqual(kernelRequestTimers('ready',{localTimeoutMs:60000}),{softMs:null,startMs:45000,hardMs:null});
});

test('only startup byte progress postpones the idle watchdog within an absolute startup budget',()=>{
  function clock(type,options={}){
    let ms=0;const timers=new Map(),stops=[];
    const request=createKernelRequestClock(type,{...options,now:()=>ms,onStop:e=>stops.push(e),
      schedule(fn,delay){const key=Symbol();timers.set(key,{at:ms+delay,fn});return key;},cancel:key=>timers.delete(key)});
    const advance=to=>{
      for(;;){const first=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];if(!first||first[1].at>to)break;
        const [key,timer]=first;ms=timer.at;timers.delete(key);timer.fn();}
      ms=to;
    };
    return {request,advance,stops};
  }
  for(const mode of ['complete','stall','bounded','execution','module','module-stall']){
    const {request,advance,stops}=clock(mode==='execution'?'rebuild':'ready',{hardTimeoutMs:45000,startupBudgetMs:110000});
    request.started();
    if(mode==='module'||mode==='module-stall'){
      request.startupProgress({phase:'worker-module'});
      advance(45001);assert.deepEqual(stops,[]);
      if(mode==='module-stall'){
        request.startupProgress({phase:'worker-module'});
        advance(90000);assert.equal(stops[0].phase,'worker-module');assert.equal(stops[0].timeoutMs,90000);
      }else{
        advance(70000);request.startupProgress({phase:'download',receivedBytes:0});
        advance(105000);request.startupProgress({phase:'download',receivedBytes:100});
        request.finish();advance(120000);assert.deepEqual(stops,[]);
      }
      continue;
    }
    advance(40000);request.startupProgress({phase:'download',receivedBytes:100});
    if(mode==='execution'){advance(45000);assert.equal(stops[0].reason,'execution');continue;}
    advance(45001);assert.equal(stops.length,0);
    if(mode==='stall'){
      request.startupProgress({phase:'download',receivedBytes:100});
      advance(85000);assert.equal(stops[0].phase,'download');continue;
    }
    advance(80000);request.startupProgress({phase:'download',receivedBytes:200});
    if(mode==='complete'){
      advance(85000);request.startupProgress({phase:'initialize',receivedBytes:400});
      advance(100000);request.finish();advance(150000);assert.deepEqual(stops,[]);
    }else{advance(110000);assert.equal(stops[0].phase,'download');assert.equal(stops[0].timeoutMs,110000);}
  }
});

test('main rebuild passes the hard deadline and restores the committed kernel on timeout',()=>{
  const main=fs.readFileSync(new URL('../src/main.js',import.meta.url),'utf8');
  assert.match(main,/request\('rebuild',\{document:next,deferMassProperties,\.\.\.selectionRequest\},\{hardTimeoutMs:hardTimeoutMs\?\?rebuildHardTimeoutMs\(readLocalSettings\(\)\.localTimeoutMs\)\}\)/);
  assert.match(main,/'KERNEL_TIMEOUT'/);assert.match(main,/commitState:'not_committed'/);
  assert.match(main,/job\.clock\?\.finish\(\)/);
  assert.match(main,/if\(!committed&&kernelFailure\(error\)\)\{[\s\S]{0,200}restartWorker\(error\)/);
  // Large import keeps its own longer deadline and coarsen retry.
  assert.match(main,/rebuildLargeImport[\s\S]{0,120}Math\.max\(readLocalSettings\(\)\.localTimeoutMs,120000\)/);
});

test('rounding postconditions stay on both mill paths (R6-001 not regressed)',()=>{
  const blend=fs.readFileSync(new URL('../src/edge-blend.js',import.meta.url),'utf8');
  assert.ok((blend.match(/validateRoundingResult\(/g)||[]).length>=2);
  // R9: every fillet strategy (native, both mill paths, ladder) goes through acceptFillet,
  // which runs validateRoundingResult and then verifyBlendAcceptance.
  assert.match(blend,/function acceptFillet[\s\S]{0,200}validateRoundingResult\([\s\S]{0,200}verifyBlendAcceptance\(/);
  assert.match(blend,/millComplementaryFillet\(work,\{edgeIds:targetIds[\s\S]{0,180}acceptFillet\(/);
});
