import assert from 'node:assert/strict';
import test from 'node:test';
import * as cad from 'replicad';
import {scope} from '../src/modeling/freeform/exact-input.js';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {encodeProjectV4} from '../src/project-container.js';
import {finalStateProject} from '../src/project-final-state.js';
import {restoreTimeline} from '../src/document-timeline.js';
import {validateProject} from '../src/document-validation.js';
import {createKernel} from './freeform-exchange.mjs';
import {detailProducts} from './freeform-detail-fixtures.mjs';
import {inspectDetail,readDetailInNewProcess} from './freeform-detail-readback.mjs';

const out=process.env.WEBCAD_DETAIL_OUTPUT;
if(out)mkdirSync(out,{recursive:true});
function save(file,data) {
  if(!out)return data;
  const path=join(out,file);
  writeFileSync(path,data);
  return readFileSync(path);
}
const specOf=doc=>{
  const {cage,detailLayer:layer}=doc.features[0].params;
  return {cage,layer,enabled:!!layer?.enabled,drilled:doc.features.length>1};
};
function compare(a,b){
  assert.ok(Math.abs(b.body.volume/a.body.volume-1)<1e-5);
  for(const side of ['min','max'])
    assert.ok(a.body.bounds[side].every((x,i)=>Math.abs(x-b.body.bounds[side][i])<.01));
  assert.deepEqual(a.body.surfaces,b.body.surfaces);
  if(a.ring){
    for(const [i,section] of a.ring.sections.entries())
      for(const [j,p] of section.points.entries())
        assert.ok(p.every((x,k)=>Math.abs(x-b.ring.sections[i].points[j][k])<1e-6));
    a.ring.tips?.forEach(({point},i)=>assert.ok(Math.abs(point[2]-b.ring.tips[i].point[2])<1e-5));
  }
}

// Fixed XY through the bent underside. This is a vertical height change,
// independent of both the matching-UV guard and the lowest bounding Z.
function undersideWitness(kernel,shape) {
  const {hold,close}=scope();
  try {
    const line=hold(cad.makeLine([-8,-3,-3],[-8,-3,12]));
    const section=hold(new kernel.oc.BRepAlgoAPI_Section(shape.wrapped,line.wrapped,true));
    assert.ok(section.IsDone());
    const vertices=Array.from(cad.iterTopo(hold(section.Shape()),'vertex'),hold);
    assert.equal(vertices.length,2,'expected lower and upper intersections at (-8,-3)');
    return Math.min(...vertices.map(v=>hold(kernel.oc.BRep_Tool.Pnt(v)).Z()));
  } finally {close();}
}

async function build(kernel,doc){
  validateProject(doc);
  const {bodies}=await kernel.rebuild(doc);
  const shape=kernel.activeShape(doc.features.at(-1).id);
  const result=inspectDetail(kernel,shape,specOf(doc));
  if (doc.features[0].params.cage.template==='naturalFlower') {
    result.undersideZ=undersideWitness(kernel,shape);
    result.protection=bodies[0].subdApproximation.detailLayer?.protection;
  }
  return result;
}

async function product(kernel,name,doc,undoExpected) {
  const before=await build(kernel,doc),spec=specOf(doc);
  const files={
    editable:save(name+'.editable.webcad',encodeProjectV4(doc)),
    final:save(name+'.final.webcad',encodeProjectV4(finalStateProject(doc,kernel.finalShapeSources()))),
    step:save(name+'.step',(await kernel.export('step')).data)
  };
  const evidence={before};
  for(const [mode,bytes] of Object.entries(files)){
    const result=await readDetailInNewProcess(bytes,mode,spec);
    assert.notEqual(result.pid,process.pid);
    compare(before,result);
    evidence[mode]=result;
  }
  if(undoExpected){
    const timeline=doc.timeline;
    const previous=restoreTimeline(doc,timeline.entries.at(-2)?.id??timeline.baseId);
    delete previous.timeline;
    evidence.undo=await build(kernel,previous);
    compare(undoExpected,evidence.undo);
  }
  save(name+'.json',JSON.stringify(evidence));
  console.log(JSON.stringify({name,volume:before.body.volume,step: evidence.step.body.volume,
    PIDs:['editable','final','step'].map(key=>evidence[key].pid),bounds:before.body.bounds,
    tips:before.ring?.tips?.map(t=>t.point[2]),regions:before.ring?.regions,
    rise:before.ring?.rise,probe:before.probe,draft:before.pull?.counts,undo:!!undoExpected}));
  return evidence;
}

test('pierced light and staggered flowers, 28 mm replay and disabled detail survive fresh project and STEP readers',async()=>{
  const kernel=await createKernel();
  try{
    const docs=detailProducts();
    const plain=await build(kernel,docs.plain);
    save('plain.json',JSON.stringify(plain));
    const light=await product(kernel,'light',docs.light,plain);
    const shiftMm=Math.abs(light.before.undersideZ-plain.undersideZ);
    assert.ok(Math.abs(shiftMm-.194577)<1e-6);
    assert.ok(shiftMm>light.before.protection.toleranceMm);
    assert.equal(light.before.protection.wholeUndersideVerified,false);
    console.log(JSON.stringify({xyMm:[-8,-3],shiftMm,protection:light.before.protection}));
    const varied=await product(kernel,'varied',docs.varied,plain);
    const base=await build(kernel,docs.wideBase);
    save('wideBase.json',JSON.stringify(base));
    const wide=await product(kernel,'wide',docs.wide,light.before);
    const disabled=await product(kernel,'disabled',docs.disabled,wide.before);
    assert.equal(disabled.before.protection,undefined);
    assert.ok(Math.abs(disabled.before.undersideZ-base.undersideZ)<1e-7);
    for(const mode of ['before','editable','final','step']){
      for(const result of [light,varied,wide,disabled]) {
        const {probe,ring}=result[mode];
        assert.equal(probe.diameterMm,2);
        assert.equal(probe.contactVertices,0);
        assert.equal(ring.regions.bottom.count,16*13*17);
        assert.ok(ring.regions.bottom.maxMm<=.02);
      }
      const rise=(result,unedited,index)=>result[mode].ring.tips[index].point[2]-unedited.ring.tips[index].point[2];
      for(const [result,unedited] of [[light,plain],[varied,plain],[wide,base]])
        assert.ok(rise(result,unedited,2)>=.30);
      for(const other of [0,1,3])assert.ok(Math.abs(rise(light,plain,other))<1e-5);
      assert.ok(rise(varied,plain,0)<0&&rise(varied,plain,1)>0&&rise(varied,plain,3)<0);
      compare(base,disabled[mode]);
    }
  }finally{kernel.dispose();}
});

test('local thickening on a 35 x 25 frame retains the subsequent Ø1.2 bore after exchange',async()=>{
  const kernel=await createKernel();
  try{
    const docs=detailProducts();
    const base=await build(kernel,docs.frameBase);
    const thick=await product(kernel,'thick',docs.thick,base);
    const bored=await product(kernel,'bored',docs.bored,thick.before);
    for(const mode of ['before','editable','final','step']){
      assert.ok(thick[mode].body.volume>base.body.volume);
      assert.ok(thick[mode].body.volume-bored[mode].body.volume>2);
    }
  }finally{kernel.dispose();}
});

test('moon identifies one-sided pull risks by location and does not claim full release',async()=>{
  const kernel=await createKernel();
  try{
    const result=await product(kernel,'moon',detailProducts().moon);
    const {points,pullDirection,fullReleaseVerified}=result.step.pull;
    assert.deepEqual(pullDirection,[0,0,1]);
    assert.equal(fullReleaseVerified,false);
    assert.equal(points.length,40*121);
    assert.ok(points.some(p=>p.status==='critical'),'the moon has nearly vertical sampled walls');
    assert.ok(points.some(p=>p.signedDeg>10&&p.signedDeg<80),'normals must be normalized before asin');
    if(out)save('moon-pull.svg',pullMap(result.step));
  }finally{kernel.dispose();}
});

function pullMap({pull,body}) {
  const {bounds:{min,max}}=body;
  const position=([x,y,z],side)=>side?[532+19*(x-min[0]),330-25*(z-min[2])]:[47+19*(x-min[0]),88+19*(max[1]-y)];
  const marks=side=>pull.points.map(({pointMm,status})=>{
    const [x,y]=position(pointMm,side),fill={negative:'#bd4425',critical:'#7d429b',positive:'#126887'}[status];
    return '<circle cx="'+x.toFixed(2)+'" cy="'+y.toFixed(2)+'" r="1.6" fill="'+fill+'"/>';
  }).join('');
  return '<svg xmlns="http://www.w3.org/2000/svg" width="1060" height="660" viewBox="0 0 1060 660">'+
    '<rect width="1060" height="660" fill="white"/><g font-family="sans-serif" fill="#172835" font-size="16">'+
    '<text x="45" y="37" font-size="22">月亮件 · STEP 曲面法向抽检 · +Z 单向拉模</text>'+
    '<text x="47" y="71">俯视 XY</text><text x="531" y="180">侧视 XZ</text>'+marks(false)+marks(true)+
    '<path d="M958 318 V204 m-8 10 8-10 8 10" fill="none" stroke="#172835" stroke-width="2"/>'+
    '<text x="974" y="222">+Z</text>'+
    '<text x="531" y="420" fill="#bd4425">负角疑似倒扣（含下半面） '+pull.counts.negative+' 点</text>'+
    '<text x="531" y="449" fill="#7d429b">绝对角度小于 2°　'+pull.counts.critical+' 点</text>'+
    '<text x="531" y="478" fill="#126887">正角　'+pull.counts.positive+' 点</text>'+
    '<text x="47" y="617">以单向拉出为假设，负角仅提示复核位置。未验证分型后运动路径或全局脱模可达性。</text></g></svg>';
}
