import {parseArgs} from 'node:util';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {execFileSync,fork} from 'node:child_process';
import {generate,operations} from './geometry.mjs';

const {values}=parseArgs({options:{seed:{type:'string'},count:{type:'string'},start:{type:'string'},replay:{type:'string'}}});
function integer(name,def,max,min=0){
  const raw=values[name]??String(def);
  if(!/^\d+$/.test(raw)||Number(raw)>max||Number(raw)<min)throw Error('Invalid --'+name);
  return Number(raw);
}
const seed=integer('seed',Date.now()>>>0,0xffffffff);
const start=integer('start',0,1000000000);
const count=integer('count',12,3000,1);
if(values.replay&&Object.keys(values).length!==1)throw Error('Use --replay alone');
const saved=values.replay?JSON.parse(readFileSync(values.replay,'utf8')):null;
if(values.replay&&(!saved?.case||saved.version!==1))throw Error('Invalid failure report');
const cases=saved?[saved.case]:Array.from({length:count},(_,i)=>generate(seed,start+i));
for(const c of cases){
  if(!operations.includes(c.op)||!['single','linearPattern','mirror'].includes(c.output)||
    !Number.isSafeInteger(c.index)||c.index<0||!Number.isSafeInteger(c.seed)||
    !['width','depth','height','x','y','size','delta'].every(k=>Number.isFinite(c[k]))||
    !Number.isInteger(c.count)||c.count<2||c.count>3)
    throw Error('Invalid generated case');
}
const dir='agent/output/quality';
mkdirSync(dir,{recursive:true});
const id=Date.now()+'-'+process.pid;
let commit='unknown';
try{commit=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8',windowsHide:true}).trim();}catch{}
const report={version:1,commit,started:new Date().toISOString(),seed:cases[0].seed,start:cases[0].index,
  requested:cases.length,passed:0,failed:0,peakRss:0,byPair:{},failures:[]};
const summary=dir+'/'+id+'.json';
const save=(path,data)=>writeFileSync(path,JSON.stringify(data,null,2)+'\n');
const began=performance.now();
console.log('seed='+report.seed+' start='+report.start+' count='+report.requested+' report='+summary);
function batch(items){
  return new Promise(resolve=>{
    const worker=fork(new URL('./worker.mjs',import.meta.url),[],{windowsHide:true});
    worker.send(items);
    let pos=0,timer,failure;
    function arm(){
      clearTimeout(timer);
      timer=setTimeout(()=>{failure='case exceeded 60 seconds';worker.kill('SIGKILL');},60000);
    }
    arm();
    worker.on('message',msg=>{
      clearTimeout(timer);
      const c=items[pos++];
      report.peakRss=Math.max(report.peakRss,msg.rss);
      const pair=c.op+'/'+c.output;
      const group=report.byPair[pair]??={passed:0,failed:0};
      if(msg.error) record(c,msg,group);
      else {report.passed++;group.passed++;}
      if(pos<items.length)arm();
    });
    worker.on('error',err=>{failure=err.message;});
    worker.on('close',code=>{
      clearTimeout(timer);
      if(pos<items.length){
        const c=items[pos++];
        record(c,{stage:'worker',error:failure||'worker exited '+code},
          report.byPair[c.op+'/'+c.output]??={passed:0,failed:0});
      } else if(code!==0) {
        report.workerError=failure||'worker exited '+code;
      }
      resolve(pos);
    });
  });
}
function record(c,msg,group){
  const path=dir+'/'+id+'-failure-'+c.index+'.json';
  save(path,{version:1,commit,case:c,...msg});
  report.failed++;group.failed++;report.failures.push(path);
  console.error(msg.stage,msg.error,'\nnpm run test:geometry -- --replay '+path);
}
// Bound native heap lifetime. Stop after three failures instead of flooding the machine.
for(let i=0;i<cases.length&&report.failed<3&&!report.workerError;){
  i+=await batch(cases.slice(i,i+12));
  report.durationMs=Math.round(performance.now()-began);
  report.unrun=cases.length-report.passed-report.failed;
  save(summary,report);
  console.log('passed='+report.passed+' failed='+report.failed+' unrun='+report.unrun+' ms='+report.durationMs);
}
if(report.passed!==cases.length||report.workerError)process.exitCode=1;
