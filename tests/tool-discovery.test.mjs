import test from 'node:test';
import {searchTools as liveSearch} from '../src/page-api-docs.js';
test('relief input and target semantics rank the matching tool first',()=>{
 for(const [query,id]of [['照片 浮雕','meshHeightfieldRelief'],['灰度图 浮雕','meshHeightfieldRelief'],['heightmap','meshHeightfieldRelief'],['合并 网格','meshBoolean'],['STL 布尔','meshBoolean'],['圆柱 浮雕','relief'],['小图案 精确 STEP','relief']])assert.equal(liveSearch({query,limit:1}).items[0]?.id,id,query);
});
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createPageAPI } from '../src/page-api.js';
import { searchTools, getTool, getTools, readDocs, infoMetadata, pageCatalogHash, pageDocsHash } from '../src/page-api-docs.js';
import { createToolLibrary } from '../src/tool-discovery.js';
import { TOOL_LABELS } from '../src/tool-labels.js';
import { QUICK_MODELS } from '../src/quick-models.js';
import { validateSchema } from '../src/contracts/operation-schema.js';

const ids = query => searchTools({query,limit:5}).items.map(item=>item.id);

test('key ring aliases select the split ring and distinguish its total thickness from round wire',()=>{
  for(const query of ['钥匙圈','匙圈','钥匙环','split key ring'])assert.equal(ids(query)[0],'template.keyRing',query);
  assert.match(getTool({id:'template.keyRing'}).selectionGuide.chooseWhen,/双层.*总厚度.*不是.*圆线直径/);
  assert.match(getTool({id:'template.ring'}).selectionGuide.chooseWhen,/单层/);
});

test('upgrade actions resolve by designer terminology and expose the actual call fields',()=>{
  for(const [id, terms, keys] of [
    ['subdBody',['卷起一瓣','分瓣','局部细节层','光顺加密'],['detailLayer','petals','adaptiveSmooth','adaptiveStrict']],
    ['sketchProfile',['驱动长度','手绘约束','线圆相切'],['constraints','tangent','horizontal']],
    ['setView',['柔光','接缝定位','返回产品视图'],['studio','seamLocation','exposure']],
    ['selectRectangle',['四视图框选'],['perspective','view']],
    ['surfaceBridge',['多段桥接','闭环桥接'],['edgeIds','pairing','auto']],
    ['surfaceSculpt',['双孔修顺','带孔修顺'],['fairing','pickRay']],
    ['inspectDraft',['曲面拔模','疑似倒扣'],['curveSamples','thresholdDeg']],
  ]){
    for(const term of terms)assert.equal(ids(term)[0],id,term);
    const schema=JSON.stringify(getTool({id}).inputSchema);
    for(const key of keys)assert.ok(schema.includes(JSON.stringify(key)),id+' '+key);
  }
});

test('common boolean, movement and anchor terms select the intended tool first',()=>{
  for(const [query,expected] of [['布尔切削','cut'],['布尔合并','union'],['布尔交集','intersect'],['移动','transform'],['锚点','reference.setWorkFrame'],['把物体移动10毫米','transform'],['移动视角','setView'],['move body','transform'],['move camera','setView']]){
    assert.equal(ids(query)[0],expected,query);
  }
});
const fixture = () => {
  const state = {context:{sessionId:'page-a',documentId:'doc-a',documentInstanceId:'instance-a',revision:8},
    summary:{kernelReady:true,busy:false},preview:{active:false,computing:false},bodies:[{id:'body-a',name:'Part'}]};
  let writes=0;
  const api=createPageAPI({buildId:'test',state:()=>state,manualTask:()=>state.manualTask??null,display:()=>({status:'rendered'}),execute:()=>{writes++;},files:()=>{writes++;},confirmSaved:async()=>({saved:true})});
  return {api,state,writes:()=>writes};
};

test('discovery ranks unrelated creation, editing, geometry, file, view and appearance capabilities',()=>{
  for(const [query, expected] of [
    ['圆柱','cylinder'],['直线阵列','linearPattern'],['把实体移动并复制','copy'],
    ['沿路径扫掠截面','sweep'],['曲面缝合','sewFaces'],['提取真实截面','planeSection'],
    ['导出STEP','files.export'],['保存工程','files.save'],['设成俯视图','setView'],
    ['测量体积','measure'],['厚度抽壳','shell'],['更改颜色和金属材质','body.appearance'],
    ['export step','files.export'],['sweep path','sweep'],
  ]) assert(ids(query).slice(0,3).includes(expected), `${query}: ${ids(query)}`);
  assert.deepEqual(ids('unfindablexyzz'),[]);
});

test('every UI-backed operation name and every exact ID is discoverable',()=>{
  let cursor,all=[];
  do {const page=searchTools({query:'',limit:50,...(cursor?{cursor}:{})});all.push(...page.items);cursor=page.nextCursor;}while(cursor);
  assert.equal(new Set(all.map(card=>card.id)).size,all.length);
  for(const card of all){
    assert.equal(ids(card.id)[0],card.id);
    if(TOOL_LABELS[card.id])assert(ids(TOOL_LABELS[card.id]).includes(card.id),card.id);
  }
  assert.equal(all.length,infoMetadata().discovery.toolCount);
  assert(searchTools({query:'导入IGS'}).items.some(card=>card.id==='files.import'&&card.runtimeAvailability!=='unavailable'));
});

test('ranking and pagination are stable and cursors cannot cross queries or categories',()=>{
  const page=searchTools({query:'',limit:3});
  const next=searchTools({query:'',limit:3,cursor:page.nextCursor});
  assert.equal(new Set([...page.items,...next.items].map(card=>card.id)).size,6);
  assert.throws(()=>searchTools({query:'sweep',cursor:page.nextCursor}),{code:'PARAM_SCHEMA_INVALID'});
  assert.throws(()=>searchTools({query:'',category:'file',cursor:page.nextCursor}),{code:'PARAM_SCHEMA_INVALID'});
  assert(searchTools({query:'',category:'file'}).items.every(card=>card.category==='file'));
  assert.deepEqual(ids('sweep path'),ids('sweep path'));
});

test('batched cards preserve complete contracts, isolate unknown IDs, and never expose cached objects',()=>{
  const batch=getTools({ids:['shell','missing-operation','files.export']});
  assert.deepEqual(batch.items.map(item=>item.status),['read','error','read']);
  assert.deepEqual(batch.items[0].card,getTool({id:'shell'}));
  batch.items[0].card.inputSchema.properties.thickness.description='corrupted';
  assert.notEqual(getTool({id:'shell'}).inputSchema.properties.thickness.description,'corrupted');
  const card=getTool({id:'box'});card.synonyms.push('corrupted');
  assert(!getTool({id:'box'}).synonyms.includes('corrupted'));
  assert.deepEqual(ids('corrupted'),[]);
});

test('conditional card reads detect drift and bound request sizes',()=>{
  const card=getTool({id:'fillet'}),knownHashes={fillet:card.docsHash};
  const hit=getTools({ids:['fillet'],knownHashes,expectedCatalogHash:pageCatalogHash}).items[0];
  assert.equal(hit.status,'not_modified');assert(!('card' in hit));
  assert.equal(getTools({ids:['fillet'],knownHashes:{fillet:'sha256:'+'0'.repeat(64)}}).items[0].status,'read');
  assert.throws(()=>getTools({ids:['fillet'],expectedCatalogHash:'old'}),{code:'CATALOG_CHANGED'});
  for(const input of [{ids:[]},{ids:['box','box']},{ids:Array.from({length:21},(_,i)=>'id'+i)}, {ids:['box'],knownHashes:{box:'bad'}},{ids:['box'],unexpected:true}])
    assert.throws(()=>getTools(input),{code:'PARAM_SCHEMA_INVALID'});
});

test('document conditional reads work for both page and legacy docs without caching a partial page',()=>{
  assert.throws(()=>getTool({id:'box',unexpected:true}),{code:'PARAM_SCHEMA_INVALID'});
  assert.throws(()=>getTool({id:'x'.repeat(151)}),{code:'PARAM_SCHEMA_INVALID'});
  assert.throws(()=>readDocs({docId:'api.discovery',limit:5}),{code:'PARAM_SCHEMA_INVALID'});
  for(const docId of ['api.discovery','coordinates']){
    const first=readDocs({docId,limitChars:1000});
    const hit=readDocs({docId,knownHash:first.docsHash});
    assert.equal(hit.status,'not_modified');assert(!('text' in hit));
    assert.throws(()=>readDocs({docId,knownHash:first.docsHash,cursor:'0'}),{code:'PARAM_SCHEMA_INVALID'});
  }
  assert.notEqual(readDocs({docId:'api.discovery',knownHash:'sha256:'+'0'.repeat(64)}).status,'not_modified');
});

test('connect joins live context, search and optional complete contracts without touching geometry',()=>{
  const {api,state,writes}=fixture();
  const first=api.connect({queries:['体积','导出STEP'],includeContracts:true,limit:2});
  assert.equal(first.requestContext.expectedRevision,8);
  assert.equal(first.context.sessionId,'page-a');assert.equal(first.bodyCount,1);
  assert(first.contracts.items.some(item=>item.id==='measure'&&item.status==='read'));
  const knownHashes=Object.fromEntries(first.contracts.items.map(item=>[item.id,item.docsHash]));
  state.context.revision=12;state.context.documentInstanceId='instance-b';state.summary.kernelReady=false;
  const next=api.connect({queries:['体积','导出STEP'],includeContracts:true,limit:2,knownHashes,knownCatalogHash:first.catalogHash,knownDocsHash:first.docsHash});
  assert.equal(next.requestContext.expectedRevision,12);assert.equal(next.context.documentInstanceId,'instance-b');
  assert.equal(next.ready,false);assert(next.contracts.items.every(item=>item.status==='not_modified'));
  assert.deepEqual(next.contracts.items.map(item=>item.id),first.contracts.items.map(item=>item.id));
  assert.deepEqual(next.contractIdsOmitted,first.contractIdsOmitted);
  assert.equal(next.contractReadPolicy.automaticChars,0);
  assert.deepEqual(next.cache,{catalogChanged:false,docsChanged:false});assert.equal(writes(),0);
});

test('search handshake bounds automatic contracts while named and cached reads stay complete',()=>{
  const {api,writes}=fixture();
  const c=api.connect({queries:['quickModel','螺丝'],includeContracts:true,limit:3});
  assert(c.contracts.items.some(item=>item.id==='template.screw'&&item.status==='read'));
  assert(c.contractIdsOmitted.includes('quickModel'));assert(c.contractReadPolicy.omissions.some(item=>item.id==='quickModel'&&item.reason==='CHAR_BUDGET'));
  assert(c.contractReadPolicy.automaticChars<=64000);assert(JSON.stringify(c).length<90000);
  const full=api.connect({toolIds:['quickModel']});assert(full.contracts.items[0].card.templates.length>10);assert.deepEqual(full.contractIdsOmitted,[]);
  const cached=api.connect({queries:['quickModel','螺丝'],includeContracts:true,limit:3,knownHashes:{quickModel:full.contracts.items[0].docsHash}});
  assert.equal(cached.contracts.items.find(item=>item.id==='quickModel').status,'not_modified');
  assert(!cached.contractIdsOmitted.includes('quickModel'));
  assert(cached.contractReadPolicy.automaticChars<=cached.contractReadPolicy.automaticCharBudget);
  assert(cached.contractReadPolicy.omissions.every(item=>item.reason==='CHAR_BUDGET'));
  assert(JSON.stringify(cached).length<90000);
  assert.equal(writes(),0);
});

test('search contracts leave the full protocol discoverable without mutating other handshakes',()=>{
  const {api}=fixture();
  const original=api.connect().agentProtocol;
  const query=api.connect({queries:['体积','螺丝'],includeContracts:true,limit:3});
  assert.equal(query.agentProtocol.methodSchemasSource,'info().agentProtocol.methodSchemas');
  assert.ok(query.contracts.items.every(item=>item.status==='read'&&item.card.id===item.id));
  for(const id of ['measure','template.screw'])assert.ok(query.contracts.items.some(item=>item.id===id));
  assert.ok(JSON.stringify(query).length<90000);
  assert.equal(query.agentProtocol.contractHash,original.contractHash);
  assert.deepEqual(infoMetadata().agentProtocol.methodSchemas,original.methodSchemas);
  assert.ok(api.connect().agentProtocol.methodSchemas.setView);
});

test('connect bounds state and never silently omits contract results',()=>{
  const {api,state}=fixture();
  state.bodies=Array.from({length:30},(_,i)=>({id:'body'+i,mesh:'large payload',sourceBytes:'private'}));
  const result=api.connect();assert.equal(result.bodies.length,20);assert.equal(result.bodyCount,30);assert.equal(result.bodiesTruncated,true);
  assert(!JSON.stringify(result).includes('private'));assert(!JSON.stringify(result).includes('large payload'));
  for(const input of [{queries:['a','b','c','d','e']},{queries:['x'.repeat(501)]},{limit:11},{includeContracts:'yes'},{knownCatalogHash:'bad'},{unexpected:1}])
    assert.throws(()=>api.connect(input),{code:'PARAM_SCHEMA_INVALID'});
  assert.throws(()=>api.connect({queries:['a','b','c','d','e']}),error=>error.code==='PARAM_SCHEMA_INVALID'&&/最多 4 项/.test(error.message)&&/不是查询条数上限/.test(error.message));
  assert.throws(()=>api.connect({limit:11}),error=>error.code==='PARAM_SCHEMA_INVALID'&&/limit 是每项返回条数/.test(error.message)&&/1\.\.10/.test(error.message));
});

test('offline library and live page rank all tested query types identically and protect snapshots',async()=>{
  const snapshot=JSON.parse(await readFile(new URL('../public/automation/index.json',import.meta.url),'utf8'));
  assert.equal(snapshot.metadata.catalogHash,pageCatalogHash,'run document generation before testing');
  const library=createToolLibrary(snapshot);
  for(const query of ['导出STEP','曲面缝合','体积','setView','颜色','圆柱','sweep path']){
    assert.deepEqual(library.search(query,{limit:5}).map(item=>item.id),ids(query));
    assert(library.search(query).every(item=>item.runtimeAvailability==='unknown'));
  }
  assert(library.isCurrent({catalogHash:pageCatalogHash,docsHash:pageDocsHash}));
  assert(!library.isCurrent({catalogHash:'changed',docsHash:pageDocsHash}));
  assert(!library.isCurrent({catalogHash:pageCatalogHash,docsHash:'changed'}));
  const card=library.get('shell');card.id='modified';assert.equal(library.get('shell').id,'shell');
  snapshot.cards.length=0;assert.equal(library.get('shell').id,'shell');
  assert(library.readDoc('api.discovery').includes('knownHashes'));
  assert.throws(()=>library.get('unknown'));assert.throws(()=>createToolLibrary({cards:[],metadata:{}}));
});

test('generated manifest supports per-item invalidation and offline module matches the live search source',async()=>{
  const base=new URL('../public/automation/',import.meta.url);
  const manifest=JSON.parse(await readFile(new URL('manifest.json',base),'utf8'));
  for(const entry of manifest.tools)assert.equal(entry.docsHash,getTool({id:entry.id}).docsHash);
  for(const entry of manifest.docs)assert.equal(entry.docsHash,readDocs({docId:entry.id}).docsHash);
  assert.equal(await readFile(new URL('tool-library.mjs',base),'utf8'),await readFile(new URL('../src/tool-discovery.js',import.meta.url),'utf8'));
});

test('page advisory cards describe the actual browser execution and validation path',()=>{
  for(const id of ['union','quickModel','transform','extrude']){
    const card=getTool({id});assert.equal(card.v2Executable,true);assert.equal(card.strictContract,['union','transform'].includes(id));
    assert.equal(card.validationMode,card.strictContract?'strict-normalization':'schema-validation-with-kernel-prerequisites');
    assert(card.invalidExamples.every(e=>e.errorCode!=='NOT_A_STRICT_V2_OPERATION'));
    assert(!card.knownUnsupportedCases.some(s=>s.includes('use the documented legacy entry')));
  }
});

test('template names route to small complete variant cards with executable parent examples',()=>{
  const parent=getTool({id:'quickModel'});
  for(const [kind,model] of Object.entries(QUICK_MODELS)){
    const id=`template.${kind}`,card=getTool({id});
    assert(ids(model.label).includes(id),`${model.label}: ${ids(model.label)}`);
    assert.equal(card.operationId,'quickModel');assert(!card.templates);
    assert.equal(card.v2Executable,true);
    assert.deepEqual(card.apiCompatibility,['page-advisory']);
    assert.equal(card.validationMode,parent.validationMode);
    assert.equal(card.idempotency,parent.idempotency);
    assert(card.invalidExamples.length>0);
    for(const invalid of card.invalidExamples){
      assert.equal(invalid.params.kind,kind);
      assert.throws(()=>validateSchema(card.inputSchema,invalid.params),{code:invalid.errorCode});
    }
    assert.deepEqual(card.inputSchema,parent.inputSchema.oneOf.find(s=>s.properties.kind.const===kind));
    assert.equal(card.minimalExample.op,'quickModel');
    validateSchema(card.inputSchema,card.normalExample.params);
  }
  assert.equal(ids('圆圈')[0],'template.ring');
  assert.equal(ids('帮我画一个圆圈')[0],'template.ring');
  assert(JSON.stringify(getTool({id:'template.ring'})).length < 14000);
  assert.deepEqual(ids('画一个xyzunknown'),[],'stopword 一个 must not route to arbitrary tools');
});

test('unknown shorthand tool ids name the registered operation',()=>{
 assert.throws(()=>getTool({id:'pipe'}),error=>error.code==='UNKNOWN_OPERATION'&&/curveSweep/.test(error.message));
 assert.throws(()=>getTool({id:'thicken'}),error=>error.code==='UNKNOWN_OPERATION'&&/thickenFace/.test(error.message)&&/shell/.test(error.message));
 assert.throws(()=>getTool({id:'heightfield'}),error=>error.code==='UNKNOWN_OPERATION'&&/meshHeightfieldRelief/.test(error.message));
 assert.throws(()=>getTool({id:'boolean'}),error=>error.code==='UNKNOWN_OPERATION'&&/union/.test(error.message)&&/cut/.test(error.message));
 assert.ok(ids('pipe').includes('curveSweep'));
 assert.ok(ids('boolean').includes('union'));
});

test('handshake reads known contracts directly and reports execution blockers without writes',()=>{
  const {api,state,writes}=fixture();
  const c=api.connect({toolIds:['advancedLoft','template.ring','missing']});
  assert.equal(c.canExecute,true);assert.equal(c.transport,'in-page');
  assert.equal(c.protocol.legacySurface,false);
  assert.deepEqual(c.contracts.items.map(x=>x.status),['read','read','error']);
  assert.deepEqual(c.results,[]);
  state.manualTask={kind:'propertyDraft',featureId:'body-a',context:state.context};
  const blocked=api.connect();
  assert.equal(blocked.canExecute,false);
  assert.equal(blocked.nextAction,'FINISH_UI_TASK');
  assert.deepEqual(blocked.blockers,['UI_TASK_ACTIVE']);
  assert.deepEqual(blocked.manualTask,state.manualTask);
  assert.deepEqual(api.getState({sinceRevision:8,fields:['manualTask']}).manualTask,state.manualTask);
  state.manualTask=null;
  assert.equal(api.connect().canExecute,true);
  state.summary.busy=true;
  const busy=api.connect();assert.equal(busy.ready,true);assert.equal(busy.canExecute,false);assert.deepEqual(busy.blockers,['BUSY']);
  state.preview.active=true;assert.equal(api.connect().nextAction,'FINISH_PREVIEW');
  state.summary.kernelReady=false;assert(api.connect().blockers.includes('KERNEL_LOADING'));
  for(const toolIds of [['box','box'],[null],Array.from({length:21},(_,i)=>String(i))])assert.throws(()=>api.connect({toolIds}),{code:'PARAM_SCHEMA_INVALID'});
  assert.equal(writes(),0);
});

test('Agent discovery finds the matching operation for design, inspection and recovery language on page and offline',async()=>{
  const snapshot=JSON.parse(await readFile(new URL('../public/automation/index.json',import.meta.url),'utf8'));
  const library=createToolLibrary(snapshot);
  const cases=[
    ['绑定变量','document.parameters'],['断开绑定','document.parameters'],['特征依赖','getState'],
    ['定义库','workbench.listDefinitions'],['扫光','setView'],['同机位对比','setView'],
    ['指定边匹配','surfaceBridge'],['超差位置','surfaceAnalysis'],['剖面同位读数','measureRelation'],
    ['草图吸附点','getState'],['控制笼试算','prepareCageEdit'],['笔刷预览','prepareCageEdit'],
    ['工作台运行状态','workbench.status'],['取消工作台预览','workbench.cancel']
  ];
  for(const [query,id] of cases){
    assert.equal(ids(query)[0],id,query);
    assert.equal(library.search(query,{limit:1})[0].id,id,query);
  }
});

test('new agents discover local geometry exchange and the verified host kit contains its sources',async()=>{
  const {api}=fixture();
  const c=api.connect({queries:['build123d'],limit:1});
  assert.equal(c.onboarding.localCad.docId,'api.local-cad');
  assert.equal(c.results[0].items[0].id,'files.import');
  for(const query of ['本地Python','Codex 本地建模','精确形状直传','text-to-cad'])assert.equal(ids(query)[0],'files.import');
  assert.equal(ids('取回几何')[0],'files.export');
  const guide=api.readDocs({docId:c.onboarding.localCad.docId});
  assert.match(guide.text,/pull_shape/);assert.match(guide.text,/UNSAFE_LEGACY_REFERENCE/);
  assert.equal(guide.nextCursor,null);
  assert.ok(getTool({id:'files.import'}).additionalDocs.includes(guide.docId));
  const kit=await import('../public/automation/webcad-page-api/scripts/page-client.mjs');
  for(const name of ['webcad.py','exchange.mjs','demo.py']){
    assert.equal(kit.localCadSources[name],(await readFile(new URL('../scripts/local-cad/'+name,import.meta.url),'utf8')).replaceAll('\r\n','\n'));
  }
});

test('compact handshake requires both current hashes and preserves live state and explicit contracts',()=>{
  const {api,state}=fixture();
  const cold=api.connect({compact:true,queries:['曲面']});
  assert.ok(cold.agentProtocol);assert.equal(cold.compactApplied,false);
  const known={knownCatalogHash:cold.catalogHash,knownDocsHash:cold.docsHash};
  const stale=api.connect({...known,compact:true,knownDocsHash:'sha256:'+'0'.repeat(64)});
  assert.ok(stale.agentProtocol);assert.equal(stale.compactApplied,false);
  state.context.revision=12;state.manualTask={kind:'propertyDraft',featureId:'feature-a'};
  const warm=api.connect({...known,compact:true,queries:['曲面'],toolIds:['hole']});
  assert.equal(warm.compactApplied,true);assert.equal(warm.agentProtocol,undefined);
  assert.ok(warm.agentContractHash&&warm.agentContractHash===cold.agentProtocol.contractHash);
  assert.equal(warm.requestContext.expectedRevision,12);
  assert.equal(warm.canExecute,false);assert.equal(warm.manualTask.featureId,'feature-a');
  assert.deepEqual(warm.results[0].items.map(i=>i.id),cold.results[0].items.map(i=>i.id));
  assert.equal(warm.contracts.items[0].card.id,'hole');
  const old=api.searchTools({query:'曲面',limit:2});
  old.items[0].matchedTerms.push('mutated');
  state.summary.kernelReady=false;
  const brief=api.searchTools({query:'曲面',compact:true,limit:2});
  assert.equal(brief.nextCursor,old.nextCursor);
  assert.equal(brief.items[0].selectionGuide,undefined);
  assert.ok(!brief.items[0].matchedTerms.includes('mutated'));
  assert.equal(brief.items[0].runtimeAvailability,'not_ready');
  assert.throws(()=>api.connect({compact:1}),{code:'PARAM_SCHEMA_INVALID'});
  assert.throws(()=>api.searchTools({query:'box',compact:'no'}),{code:'PARAM_SCHEMA_INVALID'});
});
