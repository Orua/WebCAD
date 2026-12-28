import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import init from 'replicad-opencascadejs';
import * as cad from 'replicad';
import { buildCurveSweep } from '../src/curve-sweep.js';
import { getOperation } from '../src/operation-registry.js';
import {CadKernel} from '../src/cad-kernel.js';
import {decodeProject,encodeProjectV4} from '../src/project-container.js';
import {validateProject} from '../src/document-validation.js';
import {recordTimeline,restoreTimeline} from '../src/document-timeline.js';
import {legacySweepWarnings,validateEditedOperation} from '../src/operation-registry.js';
import { readDocs } from '../src/page-api-docs.js';

const oc = await init({ wasmBinary: fs.readFileSync(new URL('../node_modules/replicad-opencascadejs/dist/replicad_single.wasm', import.meta.url)) });
cad.setOC(oc);

test('真实 OCCT：90度圆弧扫掠体积与理论值一致', async () => {
  const q = Math.SQRT1_2;
  const shape = buildCurveSweep({ pathType: 'arc', points: [[1, 0, 0], [q, q, 0], [0, 1, 0]], radius: 0.2 }, cad);
  try {
    const volume = cad.measureVolume(shape);
    assert.ok(Math.abs(volume - Math.PI * 0.2 ** 2 * (Math.PI / 2)) < 1e-3, `volume=${volume}`);
    assert.equal(shape.solids.length, 1);
    await cad.exportSTEP([{ shape }]);
  } finally { shape.delete?.(); }
});

test('真实 OCCT：空间圆弧和样条均生成单一实体并可导出', async () => {
  const arc = buildCurveSweep({ pathType: 'arc', points: [[0, 0, 0], [1, 1, 1], [2, 0, 1]], radius: 0.1 }, cad);
  const spline = buildCurveSweep({ pathType: 'spline', points: [[0, 0, 0], [1, 0, 0.5], [2, 1, 1], [3, 1, 0]], radius: 0.1, tolerance: 0.01 }, cad);
  try {
    assert.equal(arc.solids.length, 1); assert.equal(spline.solids.length, 1);
    const step = await cad.exportSTEP([{ shape: spline }]);
    assert.ok(step);
    const roundTrip = await cad.importSTEP(step);
    try { assert.ok(cad.measureVolume(roundTrip) > 0); }
    finally { roundTrip.delete?.(); }
    assert.ok(cad.measureVolume(spline) > 0);
  } finally { arc.delete?.(); spline.delete?.(); }
});

test('真实 OCCT：圆角扁带沿平面曲线拗弯并保留平面料面', async () => {
  const params={pathType:'spline',points:[[0,0,0],[2,0,0],[4,1,0],[6,2,0]],tolerance:.005,
    section:'roundedRectangle',sectionWidth:3,sectionDepth:1.5,sectionCornerRadius:.22};
  const shape=buildCurveSweep(params,cad);
  try{
    assert.equal(shape.solids.length,1);
    const check=new oc.BRepCheck_Analyzer(shape.wrapped,true,false,false);
    try{assert.equal(check.IsValid(),true)}finally{check.delete()}
    assert.ok(shape.faces.some(face=>face.geomType==='PLANE'));
    assert.ok(cad.measureVolume(shape)>15);
    assert.ok(await cad.exportSTEP([{shape}]));
  }finally{shape.delete?.()}
  assert.throws(()=>buildCurveSweep({...params,sectionCornerRadius:.75},cad),/截面圆角/);
  const contract=getOperation('curveSweep').inputSchema.properties;
  assert.ok(contract.section.enum.includes('roundedRectangle'));
  assert.ok(contract.sectionCornerRadius);
});

test('真实 OCCT：退化点、过大截面和非法参数明确失败', () => {
  assert.throws(() => buildCurveSweep({ pathType: 'arc', points: [[0, 0, 0], [1, 0, 0], [2, 0, 0]], radius: 0.1 }, cad), /不能共线/);
  assert.throws(() => buildCurveSweep({ pathType: 'arc', points: [[0, 0, 0], [1, 0, 0], [2, 0, 0.01]], radius: 100 }, cad), /扫掠失败|有效实体/);
  assert.throws(() => buildCurveSweep({ pathType: 'spline', points: [[0, 0, 0], [0, 0, 0], [1, 0, 0]], radius: 1 }, cad), /重复点/);
});

test('真实 OCCT：连续直线与圆弧形成开放圆线实体', async () => {
  const segments=[
    {type:'line',points:[[0,0,0],[1,0,0]]},
    {type:'arc',points:[[1,0,0],[2,1,0],[1,2,0]]},
    {type:'line',points:[[1,2,0],[0,2,0]]},
  ];
  const shape=buildCurveSweep({pathType:'segments',segments,radius:0.2},cad);
  try {
    const solids=shape.solids;
    try { assert.equal(solids.length,1); }
    finally { solids.forEach(s=>s.delete?.()); }
    const checker=new oc.BRepCheck_Analyzer(shape.wrapped,true,false,false);
    try { assert.equal(checker.IsValid(),true); }
    finally { checker.delete(); }
    assert.ok(Math.abs(cad.measureVolume(shape)-Math.PI*0.2**2*(2+Math.PI))<1e-3);
    assert.ok(await cad.exportSTEP([{shape}]));
  } finally { shape.delete?.(); }
});

test('连续线弧路径拒绝开链、闭环和退化圆弧', () => {
  const line=(a,b)=>({type:'line',points:[a,b]});
  assert.throws(()=>buildCurveSweep({pathType:'segments',radius:.2,segments:[line([0,0,0],[1,0,0]),line([1.01,0,0],[2,0,0])]},cad),/不连续/);
  assert.throws(()=>buildCurveSweep({pathType:'segments',radius:.2,segments:[line([0,0,0],[1,0,0]),line([1,0,0],[0,0,0])]},cad),/必须开放/);
  assert.throws(()=>buildCurveSweep({pathType:'segments',radius:.2,segments:[line([0,0,0],[1,0,0]),{type:'arc',points:[[1,0,0],[2,0,0],[3,0,0]]}]},cad),/不能共线/);
});

test('真实 OCCT：平面闭合圆截面以路径为中心', () => {
  const p=(x,y)=>[x,y,0];
  const segments=[
    {type:'line',points:[p(10,-8),p(10,8)]},
    {type:'arc',points:[p(10,8),p(7.0710678118654755,15.071067811865476),p(0,18)]},
    {type:'arc',points:[p(0,18),p(-7.0710678118654755,15.071067811865476),p(-10,8)]},
    {type:'line',points:[p(-10,8),p(-10,-8)]},
    {type:'line',points:[p(-10,-8),p(10,-8)]},
  ];
  const radius=1.1;
  const shape=buildCurveSweep({pathType:'segments',segments,closed:true,radius},cad);
  try {
    const [min,max]=shape.boundingBox.bounds;
    assert.ok(Math.abs(min[2]+radius)<1e-4, `minZ=${min[2]}`);
    assert.ok(Math.abs(max[2]-radius)<1e-4, `maxZ=${max[2]}`);
  } finally { shape.delete?.(); }
});

test('非平面闭合分段圆线仍因扫掠拓扑无效而拒绝', () => {
  const p=(x,y,z=0)=>[x,y,z];
  const segments=[
    {type:'line',points:[p(10,-8),p(10,8)]},
    {type:'arc',points:[p(10,8),p(7.0710678118654755,15.071067811865476,0.2),p(0,18)]},
    {type:'arc',points:[p(0,18),p(-7.0710678118654755,15.071067811865476,0.2),p(-10,8)]},
    {type:'line',points:[p(-10,8),p(-10,-8)]},
    {type:'line',points:[p(-10,-8),p(10,-8)]},
  ];
  assert.throws(()=>buildCurveSweep({pathType:'segments',segments,closed:true,radius:1.1},cad),/分段扫掠拓扑无效/);
  assert.throws(()=>buildCurveSweep({pathType:'segments',segments,closed:true,radius:1.1},cad),/切向不连续/);
  const corner=[
    {type:'line',points:[[0,0,0],[20,0,0]]},
    {type:'line',points:[[20,0,0],[20,12,0.2]]},
    {type:'line',points:[[20,12,0.2],[0,12,0]]},
    {type:'line',points:[[0,12,0],[0,0,0]]},
  ];
  assert.throws(()=>buildCurveSweep({pathType:'segments',segments:corner,closed:true,radius:1},cad),/分段扫掠拓扑无效/);
  const lifted=[
    {type:'line',points:[[0,0,0],[20,0,0]]},
    {type:'line',points:[[20,0,0],[20,12,0.2]]},
    {type:'line',points:[[20,12,0.2],[0,12,0.2]]},
    {type:'line',points:[[0,12,0.2],[0,0,0]]},
  ];
  const liftedShape=buildCurveSweep({pathType:'segments',segments:lifted,closed:true,radius:1},cad);
  try { assert.ok(cad.measureVolume(liftedShape)>100); }
  finally { liftedShape.delete?.(); }
  assert.throws(()=>buildCurveSweep({pathType:'sections',closed:true,stations:[{centerMm:[0,0,0],normal:[0,0,1],widthDirection:[1,0,0],widthMm:2,depthMm:2},{centerMm:[0,0,5],normal:[0,0,1],widthDirection:[1,0,0],widthMm:2,depthMm:2}]},cad),/不支持 closed:true/);
  assert.throws(()=>buildCurveSweep({pathType:'spline',points:[[0,0,0],[1,0,0],[1,1,0]],closed:true,radius:0.2},cad),/closed:true 只用于分段路径/);
});

test('分段扫掠公开工具卡和脚本使用方法可发现', () => {
  const tool=getOperation('curveSweep');
  assert.ok(tool.inputSchema.properties.pathType.enum.includes('segments'));
  assert.ok(tool.inputSchema.properties.segments);
  const docs=readDocs({docId:'recipes.segmented-curve-sweep'});
  assert.match(docs.text,/api\.run/);
  assert.match(docs.text,/feature\.edit/);
});

test('真实 OCCT：闭合分段倒角方线生成可测单实体', async () => {
  const p=(x,y)=>[x,y,0];
  const segments=[
    {type:'line',points:[p(10,-8),p(10,8)]},
    {type:'arc',points:[p(10,8),p(7.0710678118654755,15.071067811865476),p(0,18)]},
    {type:'arc',points:[p(0,18),p(-7.0710678118654755,15.071067811865476),p(-10,8)]},
    {type:'line',points:[p(-10,8),p(-10,-8)]},
    {type:'line',points:[p(-10,-8),p(10,-8)]},
  ];
  const shape=buildCurveSweep({pathType:'segments',segments,closed:true,section:'chamferedSquare',sectionSize:2,sectionChamfer:.5},cad);
  try {
    const solids=shape.solids;
    try { assert.equal(solids.length,1); }
    finally { solids.forEach(s=>s.delete?.()); }
    assert.ok(cad.measureVolume(shape)>0);
    assert.ok(await cad.exportSTEP([{shape}]));
  } finally { shape.delete?.(); }
  assert.throws(()=>buildCurveSweep({pathType:'segments',segments,closed:true,section:'chamferedSquare',sectionSize:2,sectionChamfer:1},cad),/倒角方线/);
  const tool=getOperation('curveSweep');
  assert.ok(tool.inputSchema.properties.closed);
  assert.ok(tool.inputSchema.properties.section.enum.includes('chamferedSquare'));
  assert.match(readDocs({docId:'recipes.closed-chamfered-path'}).text,/api\.run/);
});

test('开放折线尖角在 transformed 模式下拒绝，right 模式可生成实体', () => {
  const segments=[
    {type:'line',points:[[0,0,0],[40,0,0]]},
    {type:'line',points:[[40,0,0],[40,30,0]]},
  ];
  assert.throws(()=>buildCurveSweep({pathType:'segments',segments,radius:5,transitionMode:'transformed'},cad),/开放扫掠路径|切向不连续/);
  const shape=buildCurveSweep({pathType:'segments',segments,radius:5,transitionMode:'right'},cad);
  try {
    const solids=shape.solids;
    try { assert.equal(solids.length,1); }
    finally { solids.forEach(s=>s.delete?.()); }
    assert.ok(Math.abs(cad.measureVolume(shape)-70*Math.PI*25)<1e-2);
  } finally { shape.delete?.(); }
});



test('closed ring laws were ignored by geometry; old V4 still reopens with explicit warnings', async()=>{
  const base={pathType:'segments',closed:true,section:'round',radius:1,segments:[
    {type:'arc',points:[[10,0,0],[0,10,0],[-10,0,0]]},
    {type:'arc',points:[[-10,0,0],[0,-10,0],[10,0,0]]},
  ]};
  const withLaw=mid=>({...base,widthLaw:{kind:'spline',samples:[[0,2],[.5,mid],[1,2]]}});
  const variants=[base,withLaw(4),withLaw(6),{...base,radius:2}];
  const volumes=variants.map(params=>{
    const shape=buildCurveSweep(params,cad);
    try{return cad.measureVolume(shape);}finally{shape.delete();}
  });
  console.log({sweepVolumesMm3:volumes});
  assert.ok(volumes.slice(0,3).every(v=>Math.abs(v-197.392088)<1e-5));
  assert.ok(Math.abs(volumes[3]-789.568352)<1e-5);
  const params=withLaw(6);
  const source={version:4,documentId:'sweep-reopen',imports:{},binaryAssets:{},
    features:[{id:'ring',name:'Ring',op:'curveSweep',params,refs:[]}]};
  recordTimeline({...source,features:[]},source,{label:'Saved legacy ring'});
  const savedRingId=source.timeline.entries.at(-1).id;
  const renamed=structuredClone(source);
  renamed.features[0].name='Name edit';
  recordTimeline(source,renamed,{label:'Name edit'});
  const reopened=await decodeProject(encodeProjectV4(renamed));
  validateProject(reopened);
  assert.deepEqual(legacySweepWarnings(reopened.features)[0]?.fields,['params.widthLaw']);
  assert.doesNotThrow(()=>validateEditedOperation('curveSweep',params,{},params));
  assert.throws(()=>validateEditedOperation('curveSweep',params,{widthLaw:params.widthLaw},params),
    {code:'PARAM_SCHEMA_INVALID',path:'params.widthLaw'});
  const kernel=new CadKernel(oc);
  kernel.quality='draft';
  try{
    await kernel.rebuild(reopened);
    assert.ok(Math.abs(cad.measureVolume(kernel.activeShape('ring'))-volumes[0])<1e-5);
    const replayed=restoreTimeline(reopened,savedRingId);
    assert.equal(replayed.features[0].name,'Ring');
    delete replayed.timeline; // The page also drops the newer timeline before rebuilding this state.
    validateProject(replayed);
    await kernel.rebuild(replayed);
    assert.ok(Math.abs(cad.measureVolume(kernel.activeShape('ring'))-volumes[0])<1e-5);
  }finally{kernel.dispose();}
});
