import test from 'node:test';
import assert from 'node:assert/strict';
import {mountPathForm,mountPatternSource,pathCommandArgs} from '../src/ui/forms/path-tools.js';
import {addAdvancedField,readAdvancedJson} from '../src/advanced-form-fields.js';
import {UI_LAYOUT} from '../src/ui/config/ui-layout.js';
import {ACTION_ICONS} from '../src/ui/config/action-icons.js';
import {TOOL_LABELS} from '../src/tool-labels.js';
import {UI_API_ROUTES} from '../src/ui-api-coverage.js';
import {createCommandService} from '../src/command-service.js';
import {createReferenceSystem} from '../src/work-frame.js';
import {getOperation,validateOperationExample,normalizeOperationPatch} from '../src/operation-registry.js';

// Simulated browser controls. The path form, advanced JSON fields, operation cards
// and service validation run unmodified. No viewport, Worker or geometry here.
class Element extends EventTarget{
  constructor(tag,attrs={},text=''){
    super();Object.assign(this,attrs);this.tag=tag;this.dataset={};this.textContent=text;
    this.children=[];this.value=attrs.value??'';this.disabled=false;
  }
  get options(){return this.children;}
  append(...nodes){for(const node of nodes){this.children.push(node);node.parent=this;}}
  closest(){return this.parent;}
  querySelectorAll(){return [];}
}
function formFor(op,base){
  const inputs={};
  const element=(tag,attrs,text)=>{
    const node=new Element(tag,attrs,text);
    if(node.name)inputs[node.name]=node;
    return node;
  };
  const form=element('form');
  form.elements={namedItem:key=>inputs[key]};
  const addField=(host,spec,value)=>{
    const json=addAdvancedField(host,spec,value,element);
    if(json)return json;
    const [name,,def,kind]=spec;
    const label=element('label');
    const control=element(Array.isArray(kind)?'select':'input',{name});
    if(Array.isArray(kind))for(const option of kind)control.append(element('option',{value:option}));
    if(kind==='boolean'){control.type='checkbox';control.checked=value??def;}
    else control.value=Array.isArray(value)?value.map(row=>row.join(',')).join('\n'):String(value??def);
    label.append(control);host.append(label);return control;
  };
  const readParams=(form,specs)=>{
    const result=readAdvancedJson(form,specs);
    for(const [key,,,kind] of specs){
      const input=inputs[key];
      assert.equal(input.disabled,false,'attempted to submit hidden '+key);
      if(kind==='json')continue;
      result[key]=kind==='boolean'?input.checked:kind==='points3'?input.value.split('\n').map(row=>row.split(',').map(Number))
        :Array.isArray(kind)&&key!=='direction'?input.value:Number(input.value);
    }
    return result;
  };
  const read=mountPathForm(form,op,{addField,readParams,element},base);
  const set=data=>{
    for(const [key,v] of Object.entries(data)){
      if(typeof v==='boolean')inputs[key].checked=v;
      else inputs[key].value=String(v);
    }
    form.dispatchEvent(new Event('change'));
  };
  return {inputs,form,element,set,read};
}

const normal=[0,-.6,.8],tilt={planeNormalY:-.6,planeNormalZ:.8};
const arc=[[20,0,0],[14.142135623730951,11.313708498984761,8.485281374238571],[0,16,12]];
const segments=[{type:'line',points:[[20,-9.6,-7.2],arc[0]]},{type:'arc',points:arc}];
const spine={pathType:'spine',spine:{kind:'polyline',pointsMm:[[0,0,0],[3,0,0],[30,0,0]]},
  stations:{count:5,distribution:'arcLength'},widthLaw:{kind:'spline',samples:[[0,2],[.5,4],[1,2]]},
  depthLaw:1,loftDegree:2,rollMode:'absolute',lawSampling:'preserveKnots'};
const strip={section:'roundedRectangle',sectionWidth:4,sectionDepth:2,sectionCornerRadius:.5,planeNormal:normal};
const pattern={segments,count:5,closed:false,orientation:'tangent',planeNormal:normal,outputMode:'compound'};
const extrude={operation:'newBody',extent:'toPlane',direction:1,planePoint:[0,0,3],planeNormal:normal,allowanceMm:0};

test('segment corner choices round-trip without changing implicit open and closed defaults',()=>{
  const {set,read,inputs}=formFor('curveSweep');
  assert.equal(inputs.transitionMode.disabled,true);
  const a=63*Math.PI/180,y=-Math.sin(a),z=Math.cos(a);
  const path=[{type:'line',points:[[-13,0,0],[0,0,0]]},{type:'line',points:[[0,0,0],[0,12*z,-12*y]]}];
  set({pathType:'segments',segments:JSON.stringify(path),section:'roundedRectangle',sectionWidth:7,
    sectionDepth:2.4,sectionCornerRadius:.42,usePlaneNormal:true,planeNormalY:y,planeNormalZ:z});
  assert.equal(inputs.transitionMode.disabled,false);
  assert.ok(!Object.hasOwn(read(),'transitionMode'));
  set({closed:true});
  assert.ok(!Object.hasOwn(read(),'transitionMode'));
  set({closed:false});
  for(const transitionMode of ['right','round','transformed']){
    set({transitionMode});
    const params=read();
    assert.equal(params.transitionMode,transitionMode);
    assert.deepEqual(params.segments,path);
    validateOperationExample('curveSweep',params);
    const edit=formFor('curveSweep',params);
    assert.equal(edit.inputs.transitionMode.value,transitionMode);
    assert.ok(!edit.inputs.transitionMode.options.some(o=>o.value==='auto'));
    assert.deepEqual(edit.read(),{});
    const next=transitionMode==='round'?'right':'round';
    edit.set({transitionMode:next});
    assert.deepEqual(edit.read(),{transitionMode:next});
  }
  set({pathType:'arc'});
  assert.ok(!Object.hasOwn(read(),'transitionMode'));
});

test('A: spine controls use station objects, sections use arrays and hidden inputs never leak',()=>{
  const {inputs,set,read}=formFor('curveSweep');
  validateOperationExample('curveSweep',read());
  set({pathType:'spine',distribution:'arcLength',segments:'invalid',stations:'invalid'});
  assert.equal(inputs.stations.parent.hidden,true);
  assert.equal(inputs.stationCount.disabled,false);
  assert.deepEqual(read(),spine);
  validateOperationExample('curveSweep',read());
  set({widthLaw:'0,2\n0.4,4\n1,2',rollLawDeg:'0,0\n1,-20',spineKind:'bspline',lawSampling:'stations'});
  assert.deepEqual(read().rollLawDeg.samples,[[0,0],[1,-20]]);
  assert.equal(read().widthLaw.samples[1][0],.4);
  assert.equal(read().tolerance,.01);
  set({stationCount:65});assert.throws(read,/64/);
  set({stationCount:5,depthLaw:'0,2\n0,1'});assert.throws(read,/递增/);
  const sections=formFor('curveSweep');
  sections.set({pathType:'sections',widthLaw:'invalid'});
  assert.deepEqual(Object.keys(sections.read()).sort(),['loftDegree','pathType','stations']);
  assert.ok(Array.isArray(sections.read().stations));
  const edited=formFor('curveSweep',sections.read());
  assert.deepEqual(edited.read(),{});
  edited.set({pathType:'spine'});assert.throws(edited.read,/新建/);
});

test('legacy edits do not materialize defaults or re-submit ignored laws',()=>{
  const base={pathType:'spine',spine:{pointsMm:spine.spine.pointsMm},sectionWidth:8,rollLawDeg:3,upHint:[0,0,1]};
  const {inputs,set,read}=formFor('curveSweep',base);
  assert.equal(inputs.rollMode.value,'incremental');
  assert.equal(inputs.stationCount.value,'32');
  assert.equal(inputs.lawSampling.value,'stations');
  assert.deepEqual(read(),{});
  set({distribution:'arcLength'});assert.deepEqual(read(),{stations:{count:32,distribution:'arcLength'}});
  set({rollLawDeg:''});assert.throws(read,/不能留空/);
  const saved=formFor('curveSweep',{...spine,stations:{count:7}});
  saved.set({stationCount:8});assert.deepEqual(saved.read(),{stations:{count:8}});
  const oldArc=formFor('curveSweep',{pathType:'arc',points:arc,radius:1,widthLaw:6});
  oldArc.set({radius:2});assert.deepEqual(oldArc.read(),{radius:2});
});

test('B: plane normal only for constant non-round sections, no stale path fields',()=>{
  const {set,read,inputs}=formFor('curveSweep');
  set({points:arc.map(p=>p.join(',')).join('\n'),section:'roundedRectangle',usePlaneNormal:true,...tilt});
  assert.deepEqual(read(),{pathType:'arc',points:arc,...strip});
  validateOperationExample('curveSweep',read());
  const edit=formFor('curveSweep',read());
  edit.set({planeNormalZ:-.8});assert.deepEqual(edit.read(),{planeNormal:[0,-.6,-.8]});
  edit.set({usePlaneNormal:false});assert.throws(edit.read,/新建/);
  set({pathType:'segments',segments:JSON.stringify(segments)});
  assert.deepEqual(read(),{pathType:'segments',segments,closed:false,...strip});
  set({planeNormalY:0,planeNormalZ:0});assert.throws(read,/零向量/);
  set({section:'round'});assert.equal(inputs.planeNormalY.disabled,true);
  assert.deepEqual(read(),{pathType:'segments',segments,closed:false,section:'round',radius:1});
  set({section:'ellipse',usePlaneNormal:false});
  assert.ok(!('planeNormal' in read())&&!('sectionCornerRadius' in read()));
});

test('C: explicit single source stays locked, tangent to fixed, 5 to 7, toolbar and search label',()=>{
  const {form,inputs,element,set,read}=formFor('pathPattern');
  const state={selectedIds:['bad'],bodies:[{id:'bad',solidCount:1,geometryType:'rawMesh'},{id:'a',solidCount:1},{id:'b',solidCount:1}]};
  const source=mountPatternSource(form,state,element);
  assert.throws(source.read,/精确单实体/);
  state.selectedIds=['a','b'];source.refresh();assert.throws(source.read);
  state.selectedIds=['a'];source.refresh();state.selectedIds=['b'];source.refresh();
  assert.deepEqual(source.read(),['a']);
  set({patternSource:'b'});assert.deepEqual(source.read(),['b']);
  validateOperationExample('pathPattern',read());
  assert.equal(inputs.planeNormalX.disabled,true);
  set({orientation:'tangent',segments:JSON.stringify(segments),...tilt});
  assert.deepEqual(read(),pattern);validateOperationExample('pathPattern',read());
  const edit=formFor('pathPattern',pattern);
  edit.set({count:7});assert.deepEqual(edit.read(),{count:7});
  edit.set({orientation:'fixed'});
  assert.deepEqual(edit.read(),{count:7,orientation:'fixed'});
  assert.ok(!('planeNormal' in normalizeOperationPatch('pathPattern',pattern,edit.read())));
  assert.ok(UI_LAYOUT.tabs.find(t=>t.id==='edit').groups.some(([,ops])=>ops.includes('circularPattern')&&ops.includes('pathPattern')));
  assert.ok(ACTION_ICONS.pathPattern.length);assert.equal(TOOL_LABELS.pathPattern,'路径阵列');
  assert.ok(UI_API_ROUTES.pathPattern.tools.includes('feature.edit'));
});

test('D: world plane, allowance, through-selected restriction and missing historical allowance',()=>{
  const {set,read}=formFor('profileExtrude');
  set({extent:'toPlane',planePointZ:3,...tilt});assert.deepEqual(read(),extrude);
  set({extent:'distance'});assert.deepEqual(read(),{operation:'newBody',extent:'distance',direction:1,distanceMm:3});
  set({extent:'throughSelected'});assert.throws(read,/加工目标/);
  set({operation:'cut'});assert.deepEqual(read(),{operation:'cut',extent:'throughSelected',direction:1});
  const {allowanceMm,...base}=extrude,edit=formFor('profileExtrude',base);
  assert.deepEqual(edit.read(),{});
  edit.set({allowanceMm:1});assert.deepEqual(edit.read(),{allowanceMm:1});
  edit.set({extent:'distance'});assert.throws(edit.read,/新建/);
});

test('UI commands match for preview, cancel, create and in-place edit including old roll mode',async()=>{
  for(const [op,params,refs,change] of [
    ['curveSweep',spine,[],{stationCount:7}],
    ['curveSweep',{pathType:'arc',points:arc,...strip},[],{sectionWidth:5}],
    ['pathPattern',pattern,['seed'],{orientation:'fixed'}],
    ['profileExtrude',extrude,['profile'],{allowanceMm:1}],
    ['curveSweep',{pathType:'spine',spine:spine.spine,rollLawDeg:1},[],{depthLaw:3}],
  ]){
    const context={sessionId:'s',documentId:'d',documentInstanceId:'i',expectedRevision:1};
    const state={...context,revision:1,kernelReady:true,busy:false,referenceSystem:createReferenceSystem(),
      features:[{id:'original',op,params,refs}],bodies:refs.map(id=>({id})),selectedIds:['unrelated']};
    let last;
    const service=createCommandService({allowAdvisory:true,snapshot:()=>structuredClone(state),execute:async(command,args)=>{
      last={command,args};
      state.preview=command.startsWith('preview_');
      state.previewInfo=args.previewIdentity;
      state.previewDraft=state.preview?{op,params:args.params,refs}:null;
    }});
    const run=async(action,args)=>{
      const result=await service.execute({action,args,context,idempotencyKey:crypto.randomUUID()},{fromUI:true});
      assert.notEqual(result.status,'failed',JSON.stringify(result.error));
      return result;
    };
    const cancel=async result=>{
      assert.equal(result.preview.active,true);
      await run('preview.cancel',{previewId:result.preview.previewId,expectedGeneration:result.preview.generation});
      assert.equal(state.preview,false);
    };
    const args=pathCommandArgs(getOperation(op),{...params,useWorkFrame:true,_targetRefs:refs},state.referenceSystem.workFrame.frameVersion);
    assert.deepEqual(args.refs,refs);assert.deepEqual(args.params,params);
    assert.equal('placement' in args,op!=='profileExtrude');
    const preview=await run('preview.start',args),candidate=last.args;
    await cancel(preview);
    await run('feature.add',args);
    assert.equal(last.command,'add_feature');
    assert.deepEqual(candidate.params,last.args.params);assert.deepEqual(candidate.placement,last.args.placement);
    const edit=formFor(op,params);edit.set(change);
    const featureEdit={featureId:'original',params:edit.read()};
    const updated=await run('preview.start',{featureEdit}),edited=last.args;
    await cancel(updated);
    await run('feature.edit',featureEdit);
    assert.equal(last.command,'edit_feature');assert.equal(last.args.featureId,'original');
    assert.deepEqual(last.args.params,edited.params);
    if(params.pathType==='spine'&&!params.rollMode){
      assert.equal(last.args.params.rollMode,undefined);assert.equal(candidate.params.rollMode,'absolute');
    }
    if(op==='pathPattern')assert.equal(last.args.params.planeNormal,undefined);
  }
});
