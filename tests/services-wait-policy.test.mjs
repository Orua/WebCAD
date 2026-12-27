import test from 'node:test';
import assert from 'node:assert/strict';
import {readLocalSettings,saveLocalSettings} from '../src/local-settings.js';
import {kernelRequestTimers} from '../src/kernel-timeout.js';
import {createServicesClient} from '../src/services/client.js';
test('local reminder changes the next operation only and is independent of deployment',()=>{
 const data=new Map();
 globalThis.localStorage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)};
 globalThis.WEBCAD_DEPLOYMENT_CONFIG={services:{enabled:true,serverWaitMs:10,localTimeoutMs:5}};
 const active=kernelRequestTimers('rebuild',readLocalSettings());
 assert.equal(active.softMs,60000);
 saveLocalSettings(120000);
 assert.equal(active.softMs,60000);
 assert.equal(kernelRequestTimers('rebuild',readLocalSettings()).softMs,120000);
 assert.throws(()=>saveLocalSettings(0),{code:'PARAM_RANGE_INVALID'});
 assert.throws(()=>saveLocalSettings(600001),{code:'PARAM_RANGE_INVALID'});
});
test('logo conversion client rejects geometry before any network request',async()=>{
 let calls=0;
 const client=createServicesClient({fetchImpl:()=>{calls++;}});
 await assert.rejects(client.submit('compute/jobs',{},'unused'));
 for(const kind of ['brep','mesh'])await assert.rejects(client.upload(new File(['a'],'input'),{kind}));
 assert.equal(calls,0);
 assert.equal(client.capabilities,undefined);
 assert.equal(client.recoverJob,undefined);
});
