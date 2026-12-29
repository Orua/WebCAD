import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import {buildFittedSurface} from '../src/fitted-surface.js';
import {construct} from '../src/modeling/freeform/construction.js';
import {gordonSurface} from '../src/modeling/freeform/gordon.js';
import {variableBridge} from '../src/modeling/freeform/variable-bridge.js';
import {getOperation,validateOperationExample,normalizeOperationPatch} from '../src/operation-registry.js';
import {createReferenceSystem} from '../src/work-frame.js';
import {createCommandService} from '../src/command-service.js';
import {addAdvancedField,readAdvancedJson} from '../src/advanced-form-fields.js';
import {UI_API_ROUTES} from '../src/ui-api-coverage.js';
import {mountFittedForm,surfaceCommandArgs} from '../src/ui/forms/surface-solve.js';
import {freeformPreviewSummary,mountConstructionEdit,showFreeformDialog} from '../src/ui/forms/freeform-dialog.js';

before(async()=>{
  const wasmBinary=await readFile(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm',import.meta.url));
  cad.setOC(await init({wasmBinary}));
});

// Only the HTML controls and viewport are simulated. Exercise the actual
// construction dialog pick handler, form readers, command service and OCCT.
class Control extends EventTarget{
  constructor(attrs,text){
    super();Object.assign(this,{children:[],dataset:{},value:'',textContent:text,disabled:false},attrs);
  }
  append(...nodes){for(const child of nodes){this.children.push(child);child.parent=this;}}
  get options(){return this.children;}
  closest(){return this.parent;}
  querySelectorAll(){return [];}
}
function controls(){
  const fields={},buttons={};
  function element(tag,attrs={},text){
    const el=new Control(attrs,text);
    if(attrs.name)fields[attrs.name]=el;
    if(tag==='form')el.elements={namedItem:key=>fields[key]};
    return el;
  }
  const button=(text,click)=>{buttons[text]=click;return element('button',{},text);};
  return {fields,buttons,element,button,form:element('form')};
}
function gridForm(base){
  const {form,fields,element}=controls();
  function addField(host,spec,value){
    const json=addAdvancedField(host,spec,value,element);
    if(json)return json;
    const [name,,fallback,kind]=spec,label=element('label');
    const el=element(Array.isArray(kind)?'select':'input',{name,value:String(value??fallback)});
    if(Array.isArray(kind))for(const value of kind)el.append(element('option',{value}));
    label.append(el);host.append(label);return el;
  }
  function readParams(host,specs){
    const p=readAdvancedJson(host,specs);
    for(const [key,,,kind] of specs){
      assert.equal(fields[key].disabled,false,'hidden control '+key);
      if(kind!=='json')p[key]=Array.isArray(kind)?fields[key].value:Number(fields[key].value);
    }
    return p;
  }
  const read=mountFittedForm(form,{element,addField,readParams},base);
  function set(data){
    for(const [key,value] of Object.entries(data)){
      fields[key].value=Array.isArray(value)?JSON.stringify(value):String(value);
      fields[key].dispatchEvent(new Event('change'));
    }
  }
  return {fields,read,set};
}
function pickForm(op,refs){
  const {fields,buttons,element,button}=controls(),dialog=element('dialog');
  const state={revision:1,document:{documentId:'doc'},bodies:refs.map(id=>({id}))};
  let read;
  showFreeformDialog(op,{element,button,openDialog:()=>dialog,getState:()=>state,
    emit:()=>{},setVertexPicking:()=>{},bindParameterForm:(_form,_op,fn)=>{read=fn;}});
  function pick(label,type,id,topologyId){
    buttons[label]();
    assert.equal(dialog._freeformPick({type,id,topologyId}),true);
  }
  return {fields,pick,read};
}

const uParameters=[0,1/30,2/15,5/9,1],vParameters=[0,1/12,5/12,1];
const A={interpolation:'parameterCubic',uParameters,vParameters,tolerance:.001,
  points:uParameters.map(u=>vParameters.map(v=>[18*u,12*v,3*u*u-2*v*v+u*v+.5*u**3]))};
const D={interpolation:'fairCubic',fairness:.1,lockedNodes:[[4,4],[2,6]],tolerance:.15,
  points:Array.from({length:9},(_,i)=>Array.from({length:9},(_,j)=>{
    const h=1.6*(1-((i-4)/4)**2)*(1-((j-4)/4)**2);
    return [2*i,2*j,i===4&&j===4?1.8:i===2&&j===6?.9:h?h+.08*(-1)**(i+j):0];
  }))};

test('point grid creation, history mode changes and disabled drafts',()=>{
  const form=gridForm();
  assert.equal(form.read().interpolation,'approximate');
  assert.equal(form.fields.uParameters.closest('label').hidden,true);
  form.set(A);
  assert.deepEqual(form.read(),A);
  assert.equal(form.fields.fairness.disabled,true);
  form.set({uParameters:[0,.3,.3,.7,1]});
  assert.throws(form.read,/uParameters\[2\]/);
  form.fields.uParameters.value='invalid hidden JSON';
  form.set(D);
  assert.deepEqual(form.read(),D);
  assert.deepEqual(normalizeOperationPatch('fittedSurface',A,form.read()),D);
  const edit=gridForm(D);
  assert.deepEqual(edit.read(),D);
  edit.set({lockedNodes:[[9,2]]});
  assert.throws(edit.read,/lockedNodes\[0\]/);
  edit.set({lockedNodes:[[1,1],[1,1]]});
  assert.throws(edit.read,/重复/);
  edit.set(A);
  assert.deepEqual(normalizeOperationPatch('fittedSurface',D,edit.read()),A);
  edit.set({interpolation:'uniformCubic'});
  assert.deepEqual(normalizeOperationPatch('fittedSurface',A,edit.read()),{interpolation:'uniformCubic',points:A.points,tolerance:.001});
  assert.equal(gridForm({points:A.points}).read().interpolation,'approximate');
  assert.throws(()=>normalizeOperationPatch('fittedSurface',A,{...D,vParameters}),/parameterCubic/);
  assert.throws(()=>validateOperationExample('fittedSurface',{...A,lockedNodes:[]}),/fairCubic/);
});

test('public examples, mode constraints and sampled grid receipts from real faces',()=>{
  for(const op of ['fittedSurface','gordonSurface','variableBridge']){
    const card=getOperation(op);
    for(const action of ['feature.edit','preview.start','preview.commit','preview.cancel','getState'])
      assert.ok(UI_API_ROUTES[op].tools.includes(action));
    validateOperationExample(op,card.normalExample.params);
    for(const bad of card.invalidExamples)assert.throws(()=>validateOperationExample(op,bad.params),e=>e.code===bad.errorCode);
  }
  for(const params of [A,D,...getOperation('fittedSurface').inputSchema.examples]){
    const form=gridForm();form.set(params);
    const p=form.read();
    validateOperationExample('fittedSurface',p);
    const shape=buildFittedSurface(p,cad);
    try{
      const r=shape.freeformReport;
      assert.equal(r.interpolation,p.interpolation);
      assert.ok(r.maxCorrespondenceErrorMm<=p.tolerance&&r.sampleCount>=r.nodeCount);
      assert.match(freeformPreviewSummary(r),/最大对应误差.*采样/);
    }finally{shape.delete();}
  }
});

test('Gordon manual selection preserves ordered references and reopens both weight modes',()=>{
  const op='gordonSurface',refs=['low','middle','high','left','right'];
  const {fields,pick,read}=pickForm(op,refs);
  for(const [i,id] of refs.entries())pick(i<3?'沿 U 的边':'沿 V 的边','edge',id,0);
  fields.weightMode.value='homogeneous';fields.toleranceMm.value='.001';
  const {_targetRefs,...p}=read();
  assert.deepEqual(_targetRefs,refs);
  assert.deepEqual(p,getOperation(op).normalExample.params);
  fields.closedV.value='true';
  assert.throws(read,/均开放/);
  const {weightMode,...legacy}=p;
  validateOperationExample(op,legacy);
  const ui=controls(),edit=mountConstructionEdit(ui.form,{op,params:legacy,refs},ui.element);
  assert.equal(ui.fields.weightMode.value,'compatible');
  assert.deepEqual({...legacy,...edit()},legacy);
  ui.fields.weightMode.value=weightMode;
  assert.deepEqual({...legacy,...edit()},p);
  const sources=[...[1,2,3].map((h,i)=>cad.makeThreePointArc([-6,i*5,0],[0,i*5,h],[6,i*5,0])),
    ...[-6,6].map(x=>cad.makeLine([x,0,0],[x,10,0]))];
  try{
    const shape=construct(op,gordonSurface,sources,p,cad);
    try{assert.match(freeformPreviewSummary(shape.freeformReport),/异权/);}finally{shape.delete();}
  }finally{sources.forEach(s=>s.delete());}
});

test('bridge uses explicit side picks, old omitted options, editable and clearable world targets',()=>{
  const op='variableBridge',refs=['first','second'];
  const {fields,pick,read}=pickForm(op,refs);
  pick('第一侧边','edge',refs[0],2);pick('第一支撑面','face',refs[0],0);
  pick('第二侧边','edge',refs[1],0);pick('第二支撑面','face',refs[1],0);
  fields.reverse.value='true';fields.tensionsA.value=fields.tensionsB.value='.8';
  fields.toleranceMm.value='.001';
  fields.midGuides.value='0.237,9.156,4,0.85\n0.537,5.556,4,1.1\n0.811,2.268,4,0.35';
  const {_targetRefs,...p}=read();
  assert.deepEqual(_targetRefs,refs);
  assert.deepEqual(p,getOperation(op).normalExample.params);
  fields.midGuides.value='0.4,6,4,0.8\n0.4,6,4,1';
  assert.throws(read,/midGuides 第 2 行/);
  const {midGuides,localWeights,startGuideMm,endGuideMm,...legacy}=p;
  validateOperationExample(op,legacy);
  for(const params of [legacy,{...p,localWeights:[[.5,.25,1,.9]],startGuideMm:[12,4,.5]}]){
    const ui=controls(),edit=mountConstructionEdit(ui.form,{op,refs,params},ui.element);
    assert.deepEqual({...params,...edit()},params);
    if(params.midGuides){
      ui.fields.midGuides.value='';
      assert.deepEqual(edit().midGuides,[]);
    }
  }
  const sources=[cad.makePolygon([[0,-4,0],[12,-4,0],[12,0,0],[0,0,0]]),
    cad.makePolygon([[0,8,1],[12,8,1],[12,12,1],[0,12,1]])];
  try{
    const shape=construct(op,variableBridge,sources,p,cad);
    try{assert.match(freeformPreviewSummary(shape.freeformReport),/中段 3 点最大误差/);}finally{shape.delete();}
  }finally{sources.forEach(s=>s.delete());}
});

test('UI preview, cancel, apply and feature.edit share effective parameters and explicit sources',async()=>{
  for(const op of ['fittedSurface','gordonSurface','variableBridge']){
    const card=getOperation(op);
    const params=op==='fittedSurface'?A:card.normalExample.params;
    const refs=op==='fittedSurface'?[]:card.normalExample.refs.map((_,i)=>'source'+i);
    const context={sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:1};
    const state={...context,revision:1,kernelReady:true,busy:false,referenceSystem:createReferenceSystem(),
      selectedIds:['unrelated'],features:[{id:'base',op,params,refs}],bodies:refs.map(id=>({id}))};
    let last;
    const service=createCommandService({allowAdvisory:true,snapshot:()=>structuredClone(state),execute:async(command,args)=>{
      last={command,args};
      state.preview=command.startsWith('preview_');
      state.previewInfo=args.previewIdentity;
      state.previewDraft=state.preview?{op,params:args.params,refs}:null;
    }});
    async function run(action,args){
      const r=await service.execute({context,action,args,idempotencyKey:crypto.randomUUID()},{fromUI:true});
      assert.notEqual(r.status,'failed',JSON.stringify(r.error));
      return r;
    }
    const cancel=r=>run('preview.cancel',{previewId:r.previewId,expectedGeneration:r.generation});
    const args=surfaceCommandArgs(card,{...params,_targetRefs:refs,useWorkFrame:op==='fittedSurface'},state.referenceSystem.workFrame.frameVersion);
    assert.deepEqual(args.params,params);
    assert.equal(!!args.placement,op==='fittedSurface');
    const preview=await run('preview.start',args),first=last.args;
    assert.deepEqual(first.refs,refs);
    await cancel(preview);
    assert.equal(state.preview,false);
    await run('feature.add',args);
    assert.equal(last.command,'add_feature');
    assert.deepEqual(last.args.params,first.params);
    assert.deepEqual(last.args.placement,first.placement);
    const patch=op==='fittedSurface'?D:op==='gordonSurface'?{weightMode:'compatible'}:{midGuides:[]};
    const featureEdit={featureId:'base',params:patch};
    const updated=await run('preview.start',{featureEdit}),edited=last.args;
    assert.deepEqual(edited.params,op==='fittedSurface'?D:{...params,...patch});
    await cancel(updated);
    await run('feature.edit',featureEdit);
    assert.equal(last.command,'edit_feature');
    assert.deepEqual(last.args.params,edited.params);
    assert.deepEqual(state.features[0].params,params);
  }
});
