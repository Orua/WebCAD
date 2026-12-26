import assert from 'node:assert/strict';
import test from 'node:test';
import {createExperienceControls} from '../src/viewport/experience-controls.js';
import {EXPERIENCE_SCHEMA} from '../src/viewport/experience-schema.js';
import {validateSchema} from '../src/contracts/operation-schema.js';

function fixture() {
  const calls = [], marks = new Map(), frames = {};
  const privateData = {url:'blob:private-frame', geometry:() => {}, secret:'internal'};
  const controls = new Map();
  const panel = {
    querySelector:key => controls.get(key),
    querySelectorAll:() => [...controls.values()].map(input => input.parentElement).filter(Boolean)
  };
  for (const textContent of ['空闲时按需绘制','显示编辑辅助','交叉透明排序','以鼠标为缩放中心','接触阴影','金属调校']) {
    const input = new EventTarget();
    input.parentElement = {textContent, querySelector:() => input};
    controls.set(textContent, input);
  }
  for (const name of ['当前显示模式','视口布局']) controls.set('select[aria-label="' + name + '"]', {});
  let idle = false, zoomToCursor = false, enabled = true, layout = 'single';
  const render = {mode:'modeling', background:'#eceff1', showGuides:false, contactShadow:true, calibrateMetal:true};
  controls.get('空闲时按需绘制').addEventListener('change', event => { idle = event.target.checked; });
  const viewport = {
    modelContext:{documentId:'drawing', documentInstanceId:'one', revision:3},
    host:{querySelector:selector => selector.endsWith(' > section') ? panel : null},
    frame:async () => { calls.push('frame'); return {status:'rendered'}; }
  };
  const components = {
    viewport,
    refresh:() => calls.push('refresh'),
    renderModes:{
      read:() => ({...render,...privateData}),
      set:args => { calls.push(['render', args]); Object.assign(render, args); }
    },
    navigation:{
      read:() => ({cursor:0, count:2, zoomToCursor, ...privateData}),
      focus:args => calls.push(['focus',args]), pivot:point => calls.push(['pivot',point]),
      previous:() => ({status:'unavailable'}), next:args => { calls.push(['next',args]); return {status:'applied'}; },
      zoomToCursor:value => { zoomToCursor = value; }
    },
    multiView:{
      read:() => ({layout,active:layout !== 'single',count:{single:1, dual:2, quad:4}[layout],...privateData}),
      active:() => layout !== 'single', set:value => { layout = value; }
    },
    transparency:{
      read:() => ({enabled,active:false,reason:'split-view',...privateData}),
      setEnabled:value => { enabled = value; }
    },
    framePerformance:{read:() => ({enabled:idle,...privateData})},
    bookmarks:{
      list:() => structuredClone([...marks.values()]),
      save:name => {
        const item = {name,camera:{position:[1,2,calls.length]}};
        marks.set(name,item);
        return structuredClone(item);
      },
      restore:(name, opts) => { calls.push(['restore',name,opts]); return {status:'applied'}; },
      remove:name => marks.delete(name)
    },
    comparison:{
      read:() => frames, clear:() => { delete frames.A; delete frames.B; },
      capture:async slot => (frames[slot] = {...viewport.modelContext,width:800,height:600,...privateData}),
      restore:() => calls.push('restoreA')
    }
  };
  return {...createExperienceControls(components), components, calls, controls, marks, frames, viewport};
}

test('strict JSON view actions reject extra fields, unsafe dispatch and malformed values before applying',async()=>{
  const {apply,calls,state} = fixture(), start = state();
  assert.deepEqual(JSON.parse(JSON.stringify(EXPERIENCE_SCHEMA)), EXPERIENCE_SCHEMA);
  for (const request of [
    null, [], {}, {action:'run',steps:[]}, {action:'__proto__'}, {action:'constructor'},
    {action:'bookmarkSave',name:'   '}, {action:'bookmarkRemove',name:'x',documentId:'b'},
    {action:'bookmarkRestore',name:'a'.repeat(61)}, {action:'compareCapture',slot:'C'},
    {action:'render'}, {action:'render',mode:'wire'}, {action:'render',background:'javascript:void(0)'},
    {action:'render',mode:'product',renderer:{}}, {action:'layout',layout:'custom'}, {action:'idle',enabled:1},
    {action:'focus',zoom:4.1}, {action:'pivot',point:[NaN,0,0]}, {action:'previous',animate:true},
    JSON.parse('{"action":"render","showGuides":true,"__proto__":{"a":1}}')
  ]) {
    assert.throws(() => validateSchema(EXPERIENCE_SCHEMA,request));
    await assert.rejects(apply(request), {code:'PARAM_SCHEMA_INVALID'});
  }
  assert.deepEqual(state(),start);
  assert.deepEqual(calls,[]);
});

test('render, split, transmission fallback and idle reflect panel controls with a bounded JSON receipt',async()=>{
  const {apply,controls,calls,state,viewport} = fixture();
  const options = {mode:'product', background:'#d0e0f0', contactShadow:false, calibrateMetal:true, showGuides:true};
  const report = await apply({action:'render',...options});
  assert.deepEqual(calls,[['render',options],'refresh','frame']);
  assert.deepEqual(report.render,options);
  assert.equal(controls.get('select[aria-label="当前显示模式"]').value,'product');
  assert.equal(controls.get('显示编辑辅助').checked,true);
  assert.equal(controls.get('接触阴影').checked,false);
  const {layout} = await apply({action:'layout',layout:'quad'});
  assert.deepEqual(layout,{layout:'quad',active:true,count:4});
  assert.equal(controls.get('select[aria-label="视口布局"]').value,'quad');
  await assert.rejects(apply({action:'compareCapture',slot:'A'}),{code:'UI_TASK_ACTIVE'});
  await apply({action:'transparency',enabled:false});
  assert.deepEqual(state().transparency,{enabled:false,active:false,reason:'split-view'});
  assert.equal(controls.get('交叉透明排序').checked,false);
  assert.equal((await apply({action:'idle',enabled:true})).idle.enabled,true);
  assert.equal(controls.get('空闲时按需绘制').checked,true);
  await apply({action:'layout',layout:'single'});
  viewport.measuring = true;
  await assert.rejects(apply({action:'layout',layout:'dual'}),{code:'UI_TASK_ACTIVE'});
  assert.deepEqual(state(),JSON.parse(JSON.stringify(state())));
  assert.doesNotMatch(JSON.stringify(state()),/internal|blob:|geometry/);
});

test('navigation uses fixed calls, reports unavailable history and maps internal errors to safe codes',async()=>{
  const {apply,components,controls,calls} = fixture();
  await apply({action:'focus',zoom:2});
  await apply({action:'pivot',point:[1,2,3]});
  await apply({action:'next'});
  await assert.rejects(apply({action:'previous'}),{code:'CAPABILITY_UNAVAILABLE'});
  assert.deepEqual(calls.filter(Array.isArray),[['focus',{zoom:2}],['pivot',[1,2,3]],['next',{animate:false}]]);
  assert.equal((await apply({action:'zoomToCursor',enabled:true})).navigation.zoomToCursor,true);
  assert.equal(controls.get('以鼠标为缩放中心').checked,true);
  components.comparison.capture = () => {throw Object.assign(Error('blob:private-frame'), {code:'COMPARE_BUSY'});};
  await assert.rejects(apply({action:'compareCapture',slot:'A'}), error =>
    error.code === 'UI_TASK_ACTIVE' && !error.message.includes('blob:'));
});

test('only unchanged bookmarks created by this adapter in this open document may be overwritten or removed',async()=>{
  const {apply,state,marks,calls,viewport} = fixture();
  marks.set('manual',{name:'manual',camera:{position:[1,2,3]}});
  assert.deepEqual(state().bookmarks,[{name:'manual',modifiable:false}]);
  await apply({action:'bookmarkRestore',name:'manual'});
  assert.deepEqual(calls[0],['restore','manual',{animate:false}]);
  await assert.rejects(apply({action:'bookmarkRemove',name:'manual'}),{code:'STALE_REFERENCE'});
  const save = {action:'bookmarkSave',name:'work'};
  await apply(save);
  assert.equal(state().bookmarks[1].modifiable,true);
  await assert.rejects(apply(save),{code:'SELECTION_CONFLICT'});
  await apply({...save,overwrite:true});
  await apply({action:'bookmarkRemove',name:'work'});
  assert.equal(marks.has('work'),false);
  await apply(save);
  marks.get('work').camera.position[0] = -3;
  await assert.rejects(apply({...save,overwrite:true}),{code:'STALE_REFERENCE'});
  await apply({...save,name:'last'});
  viewport.modelContext.documentInstanceId = 'two';
  assert.ok(state().bookmarks.every(item => !item.modifiable));
  await assert.rejects(apply({action:'bookmarkRemove',name:'last'}),{code:'STALE_REFERENCE'});
  await assert.rejects(apply({...save,name:'last',overwrite:true}),{code:'STALE_REFERENCE'});
  assert.equal(marks.size,3);
});

test('A and B are revision-labelled summaries only and never cross a document boundary',async()=>{
  const {apply,state,viewport} = fixture();
  const capture = {action:'compareCapture',slot:'A'};
  await apply(capture);
  viewport.modelContext.revision++;
  const report = await apply({...capture,slot:'B'});
  assert.deepEqual(report.comparison,{A:{revision:3,width:800,height:600},B:{revision:4,width:800,height:600}});
  assert.doesNotMatch(JSON.stringify(report),/blob:|url|camera|secret|geometry/);
  await apply({action:'compareRestore'});
  await apply({action:'compareClear'});
  assert.deepEqual(state().comparison,{});
  await apply(capture);
  viewport.modelContext.documentId = 'other';
  assert.deepEqual(state().comparison,{});
  await assert.rejects(apply({action:'compareRestore'}),{code:'STALE_REFERENCE'});
  await assert.rejects(apply({...capture,slot:'B'}),{code:'STALE_REFERENCE'});
});

test('pending requests reject re-entry, document replacement, revision drift and unsupported controls',async()=>{
  const {apply,viewport,components} = fixture();
  const capture = {action:'compareCapture',slot:'A'};
  let release;
  components.comparison.capture = () => new Promise(resolve => {release = resolve;});
  const pending = apply(capture);
  await assert.rejects(apply({action:'compareClear'}),{code:'UI_TASK_ACTIVE'});
  viewport.modelContext.documentInstanceId = 'two';
  release();
  await assert.rejects(pending,{code:'STALE_REFERENCE'});
  viewport.frame = async () => { viewport.modelContext.revision++; };
  await assert.rejects(apply({action:'next'}),{code:'REVISION_CONFLICT'});
  const empty = createExperienceControls({viewport});
  assert.equal(empty.state().render,null);
  await assert.rejects(empty.apply({action:'render',mode:'inspect'}),{code:'CAPABILITY_UNAVAILABLE'});
});

test('Agent sweep actions expose numeric state, reject unknown settings and release the locked camera',async()=>{
  const {components}=fixture();
  const settings={active:false,playing:false,direction:1,azimuth:-65,elevation:23,width:.11,strength:1.6,environmentRotation:0};
  const lightSweep={
    read:()=>({...settings,url:'private'}),start(){settings.active=true;},stop(){settings.active=false;settings.playing=false;},
    play(){settings.playing=true;},pause(){settings.playing=false;},reverse(){settings.direction*=-1;},
    set(patch){Object.assign(settings,patch);}
  };
  const {apply}=createExperienceControls({...components,lightSweep});
  const run=(operation,extra={})=>apply({action:'lightSweep',operation,...extra});
  await assert.rejects(run('set',{settings:{width:.01}}),{code:'PARAM_SCHEMA_INVALID'});
  await assert.rejects(run('set',{settings:{unknown:true}}),{code:'PARAM_SCHEMA_INVALID'});
  await assert.rejects(run('constructor'),{code:'PARAM_SCHEMA_INVALID'});
  assert(!settings.active);
  const state=await run('set',{settings:{azimuth:42}});
  assert.deepEqual(state.lightSweep,settings);
  assert.equal(state.lightSweep.azimuth,42);
  await assert.rejects(apply({action:'layout',layout:'dual'}),{code:'UI_TASK_ACTIVE'});
  assert.equal((await run('play')).lightSweep.playing,true);
  assert.equal((await run('reverse')).lightSweep.direction,-1);
  assert.equal((await run('pause')).lightSweep.playing,false);
  assert.equal((await run('stop')).lightSweep.active,false);
});
