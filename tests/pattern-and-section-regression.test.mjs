import test from 'node:test';
import assert from 'node:assert/strict';
import * as cad from 'replicad';
import {applyReferenceUpdates} from '../src/apply-reference-updates.js';
import {encodeProjectV4,decodeProject} from '../src/project-container.js';
import {assertHistoryEditSafe} from '../src/history-edit-safety.js';
import {inspectReferenceGeometry} from '../src/modeling/feature-references/geometry.js';
import {patternRoles} from '../src/modeling/feature-references/pattern-roles.js';
import {captureViewportSelectionReferences,resolveViewportSelectionReferences} from '../src/modeling/feature-references/selection.js';
import {extractPlaneSection,chainSectionEdges} from '../src/reference-curves.js';
import {createKernel,measureExact} from './freeform-exchange.mjs';

const doc=features=>({version:2,features,imports:{}});
const geom=(k,id)=>inspectReferenceGeometry(k.shapes.get(id),cad);
const near=(x,y,t=.0001)=>assert.ok(Math.abs(x-y)<=t,x+' vs '+y);
async function commit(k,document){
  const result=await k.rebuild(document,{captureReferences:true});
  const accepted=applyReferenceUpdates(document,result.referenceUpdates);
  k.adoptHistorySignature(accepted);
  return accepted;
}
async function edit(k,d,patch){
  const next=structuredClone(d);
  patch(next.features);
  assertHistoryEditSafe(d,next);
  return commit(k,next);
}
function check(title,run){
  test(title,async()=>{
    const k=await createKernel();
    try{await run(k);}finally{k.dispose();}
  });
}
function valid(k,s){
  const {volume,valid,closed,solidCount}=measureExact(k,s);
  assert.ok(valid&&closed&&solidCount===1&&volume>0);
  const strict=new k.oc.BRepCheck_Analyzer(s.wrapped,true,false,true);
  try{assert.ok(strict.IsValid());}finally{strict.delete();}
  return volume;
}

const f=(id,op,params,refs=[])=>({id,op,params,refs});
function sketch(d=4,n=1){
 const entities=[{id:'plate',type:'rectangle',originMm:[0,0],widthMm:22,heightMm:10},{id:'bore',type:'circle',centerMm:[11,5],diameterMm:d}];
 if(n===2)entities.push({id:'other',type:'circle',centerMm:[4,5],diameterMm:3});
 return {profileVersion:1,output:'face',entities,loops:entities.map(e=>({id:e.id,edges:[{entityId:e.id,reversed:false}]})),regions:[{id:'main',outerLoopId:'plate',holeLoopIds:entities.slice(1).map(e=>e.id)}]};
}
function linear(dx=14,boss=false,count=4){
 const fs=boss?[f('stock','box',{width:22,depth:10,height:6}),f('b','box',{width:6,depth:6,height:4}),f('p','transform',{x:8,y:2,z:5},['b']),f('base','union',{requireConnected:true},['stock','p'])]:
 [f('s','sketchProfile',sketch()),f('base','profileExtrude',{operation:'newBody',extent:'distance',distanceMm:6,direction:1},['s'])];
 return [...fs,f('arr','linearPattern',{count,dx,dy:0,dz:0,outputMode:'fuse'},['base'])];
}
const polar=deg=>[40*Math.cos(Math.PI*deg/180),40*Math.sin(Math.PI*deg/180)];
function circular(angle=42){
 const [x,y]=polar(11);
 return [f('w','revolve',{profile:'rectangle',plane:'XZ',width:8,depth:6,offset:40,angle:22}),f('base','hole',{axis:'Z',x,y,z:4,radius:.7,depth:12,direction:-1},['w']),f('arr','circularPattern',{axis:'Z',cx:0,cy:0,cz:0,count:4,angle,outputMode:'fuse'},['base'])];
}
function edgeAt(k,id,x,y,z,radius){
 const edges=k.shapes.get(id).edges,oc=k.oc;
 try{return edges.findIndex(e=>{
  if(e.geomType!=='CIRCLE')return false;
  const a=new oc.BRepAdaptor_Curve(e.wrapped),c=a.Circle(),p=c.Location();
  try{return (radius===undefined||Math.abs(c.Radius()-radius)<1e-6)&&Math.hypot(p.X()-x,p.Y()-y,p.Z()-z)<1e-5;}finally{p.delete();c.delete();a.delete();}
 });}finally{edges.forEach(e=>e.delete());}
}

check('a fused pattern cannot transfer rim machining to the copy occupying the old coordinates',async k=>{
  for(const [isCircle,reverse,op] of [[false,false,'fillet'],[false,true,'chamfer'],[true,false,'fillet'],[true,true,'fillet']]){
    const fs=isCircle?circular(reverse?63:42):linear(reverse?21:14);
    await commit(k,doc(fs));
    const original=isCircle?[...polar(53),3]:[53,5,6];
    const destination=reverse?39:74;
    const target=isCircle?[...polar(destination),3]:[destination,5,6];
    const edgeIds=[edgeAt(k,'arr',...original)];
    const ticket=captureViewportSelectionReferences(k.activeShape('arr'),cad,{bodyId:'arr',kind:'edge',ids:edgeIds},k);
    const params=op==='fillet'?{edgeIds,radius:isCircle?.35:1}:{edgeIds,distance:1};
    const d=await commit(k,doc([...fs,f('end',op,params,['arr'])]));
    const adjust=rows=>{rows.at(-2).params[isCircle?'angle':'dx']=isCircle?(reverse?42:63):(reverse?14:21);};
    const updated=await edit(k,d,adjust);
    const expected=edgeAt(k,'arr',...target);
    assert.ok(expected>=0&&expected!==edgeAt(k,'arr',...original));
    assert.equal(updated.features.at(-1).params.edgeIds[0],expected);
    const recovered=resolveViewportSelectionReferences(k.shapes.get('arr'),cad,ticket,k);
    assert.deepEqual(recovered.selection.ids,[expected]);
    // The selected sharp edge must be gone, while the other rim stays sharp.
    assert.equal(edgeAt(k,'end',...target,isCircle?.7:2),-1);
    assert.ok(edgeAt(k,'end',...original,isCircle?.7:2)>=0);
    valid(k,k.activeShape('end'));
  }
});
check('asymmetric chamfer follows its own copy and the common support plane',async k=>{
  const fs=linear();
  await commit(k,doc(fs));
  const referenceFaceId=geom(k,'arr').faces.find(face=>face.normal?.[2]>.99).id;
  const params={edgeIds:[edgeAt(k,'arr',53,5,6)],mode:'twoDistances',distance:1,distance2:.5,referenceFaceId};
  const d=await commit(k,doc([...fs,f('end','chamfer',params,['arr'])]));
  const next=await edit(k,d,rows=>rows.at(-2).params.dx=21);
  const actual=next.features.at(-1).params;
  assert.equal(actual.edgeIds[0],edgeAt(k,'arr',74,5,6));
  assert.ok(geom(k,'arr').edges[actual.edgeIds[0]].adjacentFaceIds.includes(actual.referenceFaceId));
  valid(k,k.activeShape('end'));
});
check('removing a selected instance cannot transfer its fillet to a coincident remaining member',async k=>{
  const fs=linear();
  await commit(k,doc(fs));
  const id=edgeAt(k,'arr',53,5,6);
  const d=await commit(k,doc([...fs,f('end','fillet',{edgeIds:[id],radius:1},['arr'])]));
  const before=valid(k,k.activeShape('end'));
  await assert.rejects(edit(k,d,rows=>Object.assign(rows.at(-2).params,{count:3,dx:21})),{code:'STALE_REFERENCE'});
  near(valid(k,k.activeShape('end')),before);
});

// x=53 is member 3 at 14 mm pitch, then member 2 at 21 mm pitch. Either
// feature can remain geometrically valid, so inspect both physical rims.
check('a carrier preserves the machined member through movement, reflection and either side of a union',async k=>{
  for(const variant of ['transform','copy','mirror','union','nested','hole','cut','multiPocket','slot','holeWizard','multiHole']){
    const seed=f('base','hole',{axis:'Z',x:11,y:5,z:7,direction:-1,radius:2,depth:9},['stock']);
    const arr=f('arr','pathPattern',{segments:[{type:'line',points:[[0,0,0],[42,0,0]]}],count:4,outputMode:'fuse'},['base']);
    const fs=[f('stock','box',{width:22,depth:10,height:6}),seed,arr];
    let dx=0,y=5,z=6;
    if(variant==='union'){
      fs.push(f('tab','box',{width:2,depth:1,height:1}),f('move','transform',{x:-1},['tab']),
        f('carrier','union',{},['move','arr']));
    }else if(variant==='hole'){
      fs.push(f('carrier','hole',{x:4,y:3,z:7,radius:1,depth:3,axis:'Z',direction:-1},['arr']));
    }else if(variant==='slot'){
      fs.push(f('carrier','slot',{x:4,y:3,z:6,axis:'Z',direction:-1,depth:1.3,width:2.2,length:4.8,angle:32},['arr']));
    }else if(variant==='holeWizard'){
      fs.push(f('carrier','holeWizard',{kind:'counterbore',diameterMm:1.5,recessDiameterMm:3.2,recessDepthMm:.95,
        through:true,x:4,y:3,z:6,direction:-1,axis:'Z'},['arr']));
    }else if(variant==='multiHole'){
      fs.push(f('carrier','multiHole',{points:[[4,3,6],[4,7,6]],radius:.9,depth:2.25,axis:'Z',direction:-1},['arr']));
    }else if(variant==='cut'){
      fs.push(f('tool','box',{width:2,depth:2,height:5}),f('move','transform',{x:3,y:2,z:3},['tool']),
        f('carrier','cut',{},['arr','move']));
    }else if(variant==='multiPocket'){
      fs.push(f('carrier','multiPocket',{depth:.6,axis:'Z',direction:-1,
        pockets:[3,7].map(y=>({x:4,y,z:6,width:2,height:2}))},['arr']));
    }else if(variant==='nested'){
      fs.push(f('carrier','linearPattern',{count:2,dy:8,outputMode:'fuse'},['arr']));
      y+=8;
    }else if(variant==='mirror'){
      fs.push(f('carrier','mirror',{plane:'XZ'},['arr']));
      y=-y;
    }else{
      fs.push(f('carrier',variant,{x:3,y:9,z:1},['arr']));
      dx=3;y+=9;z+=1;
    }
    const rim=(id,x)=>edgeAt(k,id,x+dx,y,z,2);
    await commit(k,doc(fs));
    const edgeIds=[rim('carrier',53)];
    assert.ok(edgeIds[0]>=0,variant);
    if(['holeWizard','multiHole'].includes(variant)){
      const made=edgeAt(k,'carrier',4,3,6,variant==='multiHole'?.9:1.6);
      const fresh=captureViewportSelectionReferences(k.activeShape('carrier'),cad,
        {bodyId:'carrier',kind:'edge',ids:[made]},k);
      assert.equal(fresh.status,'captured');
      assert.deepEqual(resolveViewportSelectionReferences(k.activeShape('carrier'),cad,fresh,k).selection.ids,[made]);
    }
    const ticket=captureViewportSelectionReferences(k.activeShape('carrier'),cad,
      {bodyId:'carrier',kind:'edge',ids:edgeIds},k);
    assert.equal(ticket.status,'captured',variant);
    const saved=await commit(k,doc([...fs,f('end','chamfer',{distance:.28,edgeIds},['carrier'])]));
    const original=k.activeShape('end');
    await assert.rejects(edit(k,saved,rows=>{rows[2].params.count=3;}),{code:'STALE_REFERENCE'});
    assert.equal(k.activeShape('end'),original);
    const updated=await edit(k,saved,rows=>{rows[2].params.segments[0].points[1][0]=63;});
    const desired=rim('carrier',74);
    assert.ok(desired>=0&&rim('carrier',53)>=0);
    assert.equal(updated.features.at(-1).params.edgeIds[0],desired);
    assert.deepEqual(resolveViewportSelectionReferences(k.shapes.get('carrier'),cad,ticket,k).selection.ids,[desired]);
    assert.ok(rim('end',53)>=0);assert.equal(rim('end',74),-1);
    valid(k,k.activeShape('end'));
    if(variant==='nested'){
      assert.ok(edgeAt(k,'end',74,5,6,2)>=0,'the other outer copy must remain sharp');
      const reload=await decodeProject(encodeProjectV4({...updated,version:4,documentId:'nested',binaryAssets:{}}));
      k.dispose();
      await commit(k,reload);
      assert.ok(rim('end',53)>=0);assert.equal(rim('end',74),-1);
    }
  }
});

check('a shared union edge cannot prove either pattern contributor',async k=>{
  const fs=linear();
  fs.push(f('second','copy',{x:0},['arr']),f('shared','union',{},['arr','second']));
  await commit(k,doc(fs));
  const id=edgeAt(k,'shared',53,5,6,2);
  assert.ok(id>=0);
  const picked=captureViewportSelectionReferences(k.activeShape('shared'),cad,
    {bodyId:'shared',kind:'edge',ids:[id]},k);
  assert.equal(picked.status,'cleared');
});
check('a fused path binds two connected sketch semicircles to one rim, never to a different station',async k=>{
  const fs=linear().slice(0,2);
  fs.push(f('arr','pathPattern',{segments:[{type:'line',points:[[0,0,0],[42,0,0]]}],count:4,outputMode:'fuse'},['base']));
  await commit(k,doc(fs));
  const shape=k.activeShape('arr'),id=edgeAt(k,'arr',53,5,6,2);
  const ticket=captureViewportSelectionReferences(shape,cad,{bodyId:'arr',kind:'edge',ids:[id]},k);
  assert.equal(ticket.status,'captured');
  const geometry=geom(k,'arr');
  const arc=(x,y)=>cad.makeThreePointArc([x-2,5,6],[x,y,6],[x+2,5,6]);
  // Coincident but disconnected halves, duplicate halves, an extra trim, and
  // a second bore projected to the same location from another station.
  for(const pieces of [
    [arc(11,7),arc(11,3)], [arc(11,7),arc(11,7)],
    [k.shapes.get('base').clone(),arc(11,3)], [k.shapes.get('base').clone(),arc(25,7)]
  ]){
    const ambiguous=cad.makeCompound(pieces);
    try{
      const edge=patternRoles(geometry,shape,cad,fs[2],new Map([['base',ambiguous]])).edges[id];
      assert.equal(edge.role,null);assert.equal(edge.exact,null);
    }finally{ambiguous.delete();}
  }
  const saved=await commit(k,doc([...fs,f('end','chamfer',{edgeIds:[id],distance:.28},['arr'])]));
  assert.ok(saved.features.at(-1).topologyReferences);
  const original=k.activeShape('end');
  await assert.rejects(edit(k,saved,rows=>{rows[2].params.count=3;}),{code:'STALE_REFERENCE'});
  assert.equal(k.activeShape('end'),original);
  const edited=await edit(k,saved,rows=>{rows[2].params.segments[0].points[1][0]=63;});
  const desired=edgeAt(k,'arr',74,5,6,2);
  assert.ok(desired>=0);
  assert.deepEqual(edited.features.at(-1).params.edgeIds,[desired]);
  assert.deepEqual(resolveViewportSelectionReferences(k.shapes.get('arr'),cad,ticket,k).selection.ids,[desired]);
  const reload=await decodeProject(encodeProjectV4({...edited,version:4,documentId:'split-rim',binaryAssets:{}}));
  k.dispose();
  await commit(k,reload);
  assert.ok(edgeAt(k,'end',53,5,6,2)>=0);
  assert.equal(edgeAt(k,'end',74,5,6,2),-1);
  valid(k,k.activeShape('end'));
});
check('a path follows the named extruded line through a union and seed shift, but rejects its replacement',async k=>{
  function profile(width,frontId='front'){
    const points=[[1,1],[width,1],[width,4],[1,4]];
    const entities=points.map((startMm,i)=>({id:i?'side'+i:frontId,type:'line',startMm,endMm:points[(i+1)%4]}));
    return {profileVersion:1,output:'face',entities,
      loops:[{id:'loop',edges:entities.map(({id:entityId})=>({entityId,reversed:false}))}],
      regions:[{id:'outside',outerLoopId:'loop',holeLoopIds:[]}]};
  }
  const fs=[f('sketch','sketchProfile',profile(6)),
    f('tooth','profileExtrude',{operation:'newBody',extent:'distance',distanceMm:2,direction:1},['sketch']),
    f('foot','box',{width:11,depth:6,height:1}),f('union','union',{},['foot','tooth']),
    f('seed','transform',{x:0},['union']),
    f('arr','pathPattern',{segments:[{type:'line',points:[[0,0,0],[36,0,0]]}],count:5,outputMode:'fuse'},['seed'])];
  const front=(id,shift,width,h)=>{
    const edges=k.shapes.get(id).edges;
    try{return edges.findIndex(e=>{
      if(e.geomType!=='LINE')return false;
      const m=e.pointAt(.5);
      try{
        const [x,y,z]=m.toTuple();
        return Math.hypot(x-shift-(1+width)/2,y-1,z-h)<1e-6&&Math.abs(cad.measureLength(e)-(width-1))<1e-6;
      }finally{m.delete();}
    });}finally{edges.forEach(e=>e.delete());}
  };
  await commit(k,doc(fs));
  const edgeIds=[front('arr',27,6,2)];
  const ticket=captureViewportSelectionReferences(k.activeShape('arr'),cad,{bodyId:'arr',kind:'edge',ids:edgeIds},k);
  assert.equal(ticket.status,'captured');
  // A second tooth contributing precisely the same edge invalidates ownership.
  const history=new Map(k.patternSources),shapes=new Map(k.shapes);
  history.set('second',{...history.get('tooth')});
  shapes.set('second',shapes.get('tooth'));
  history.set('union',{...history.get('union'),refs:['foot','tooth','second']});
  const shared=patternRoles(geom(k,'arr'),shapes.get('arr'),cad,fs.at(-1),shapes,history).edges[edgeIds[0]];
  assert.equal(shared.role,null);assert.equal(shared.exact,null);
  const saved=await commit(k,doc([...fs,f('end','chamfer',{edgeIds,distance:.4},['arr'])]));
  const original=k.activeShape('end');
  await assert.rejects(edit(k,saved,rows=>{rows[0].params=profile(6,'replacement');}),{code:'STALE_REFERENCE'});
  assert.equal(k.activeShape('end'),original);
  for(const [width,h,dx] of [[6,2.6,0],[7,2,0],[6,2,9]]){
    const edited=await edit(k,saved,rows=>{
      rows[0].params=profile(width);rows[1].params.distanceMm=h;rows[4].params.x=dx;
    });
    const desired=front('arr',27+dx,width,h);
    assert.ok(desired>=0);
    assert.deepEqual(edited.features.at(-1).params.edgeIds,[desired]);
    assert.deepEqual(resolveViewportSelectionReferences(k.shapes.get('arr'),cad,ticket,k).selection.ids,[desired]);
    assert.equal(front('end',27+dx,width,h),-1);
    if(dx)assert.ok(front('end',27,width,h)>=0);
    valid(k,k.activeShape('end'));
  }
});
check('a unique exterior boss on a pattern carries its drill along the normal but cannot switch sources',async k=>{
  const fs=[...linear(),f('boss','box',{width:2,depth:1.4,height:2}),
    f('placed','transform',{x:2,y:2,z:5.9},['boss']),f('joint','union',{},['arr','placed']),
    f('pre','transform',{z:0},['joint'])];
  await commit(k,doc(fs));
  const faceId=geom(k,'pre').faces.find(row=>Math.abs(row.center[2]-7.9)<1e-6).id;
  const d=await commit(k,doc([...fs,f('drill','faceHole',{faceId,point:[3,2.7,7.9],radius:.32,depth:.6,followFace:true},['pre'])]));
  const higher=await edit(k,d,rows=>rows.find(r=>r.id==='boss').params.height=2.8);
  near(higher.features.at(-1).params.point[2],8.7);
  const moved=await edit(k,higher,rows=>rows.find(r=>r.id==='pre').params.z=1.2);
  near(moved.features.at(-1).params.point[2],9.9);
  const original=k.activeShape('drill');
  valid(k,original);
  await assert.rejects(edit(k,moved,rows=>{
    rows.find(r=>r.id==='boss').id='other';
    rows.find(r=>r.id==='placed').refs=['other'];
  }),{code:'STALE_REFERENCE'});
  assert.equal(k.activeShape('drill'),original);
});
check('a repeated boss retains the selected top face on both groove and extrusion',async k=>{
  for(const op of ['faceGroove','faceExtrude']){
    const fs=linear(14,true);
    await commit(k,doc(fs));
    const find=x=>geom(k,'arr').faces.find(row=>Math.abs(row.center[0]-x)<1e-6&&Math.abs(row.center[2]-9)<1e-6).id;
    const faceId=find(53);
    const params=op==='faceGroove'?{faceId,lengthMm:3.2,widthMm:1.2,depthMm:1}:{faceId,height:1};
    const d=await commit(k,doc([...fs,f('end',op,params,['arr'])]));
    const updated=await edit(k,d,rows=>rows.at(-2).params.dx=21);
    assert.equal(updated.features.at(-1).params.faceId,find(74));
    assert.notEqual(find(53),find(74));
    valid(k,k.activeShape('end'));
  }
});
check('a bore can change size and gain a neighbour in one transaction',async k=>{
  const fs=linear().slice(0,2);
  await commit(k,doc(fs));
  const edgeIds=[edgeAt(k,'base',11,5,6)];
  const d=await commit(k,doc([...fs,f('end','fillet',{radius:.5,edgeIds},['base'])]));
  const result=await edit(k,d,rows=>rows[0].params=sketch(5,2));
  const edges=k.shapes.get('base').edges;
  try{
    const id=result.features.at(-1).params.edgeIds[0];
    near(cad.measureLength(edges[id]),Math.PI*2.5);
  }finally{edges.forEach(e=>e.delete());}
});
check('two named bore loops exchanging positions cannot exchange the selected machining',async k=>{
  for(const diameter of [3,4]){
    const fs=linear().slice(0,2);
    fs[0].params=sketch(diameter,2);
    const dx=diameter===4?3:0;
    if(dx)fs[0].placement={version:1,resolverVersion:1,frameSnapshot:{origin:[dx,0,0],quaternion:[0,0,0,1]},
      sourceAnchor:{kind:'model-origin'},sourcePoint:[0,0,0],sourceFrameRef:{kind:'world'}};
    await commit(k,doc(fs));
    const edgeIds=[edgeAt(k,'base',11+dx,5,6)];
    const original=await commit(k,doc([...fs,f('end','fillet',{radius:.5,edgeIds},['base'])]));
    const edited=await edit(k,original,rows=>{
      const [,a,b]=rows[0].params.entities;
      [a.centerMm,b.centerMm]=[b.centerMm,a.centerMm];
    });
    const edges=k.shapes.get('base').edges;
    const point=edges[edited.features.at(-1).params.edgeIds[0]].pointAt(.5);
    try{near(point.toTuple()[0],4+dx);}
    finally{point.delete();edges.forEach(e=>e.delete());}
    assert.ok(edgeAt(k,'end',11+dx,5,6,1.5)>=0);
    assert.equal(edgeAt(k,'end',4+dx,5,6,diameter/2),-1);
  }
});
check('annular ends survive closing a sector, disappearing radial edges still fail safely',async k=>{
  const base=f('base','revolve',{profile:'rectangle',width:8,depth:12,offset:15,angle:270,plane:'XZ'});
  for(const op of ['fillet','shell','radial']){
    const child=op==='shell'?f('end',op,{thickness:1,faceIds:[0]},['base']):
      f('end','fillet',{radius:1,edgeIds:[op==='radial'?3:1]},['base']);
    const d=await commit(k,doc([base,child]));
    const update=()=>edit(k,d,rows=>rows[0].params.angle=360);
    if(op==='radial')await assert.rejects(update(),{code:'STALE_REFERENCE'});
    else{
      const full=await update();
      valid(k,k.activeShape('end'));
      await edit(k,full,rows=>rows[0].params.angle=330);
      valid(k,k.activeShape('end'));
    }
  }
});

const deform=(kind,rangeMm,more)=>({kind,axis:'z',center:[0,0,0],rangeMm,...more});
const twist=(angleDeg,extra={})=>deform('twist',[-10,10],{angleDeg,...extra});
function section(k,id,z){
  const shape=k.activeShape(id),sheet=extractPlaneSection(shape,{plane:'XY',offset:z},cad);
  const edges=sheet.edges,point=p=>{try{return p.toTuple();}finally{p.delete();}};
  try{
    const segments=edges.map((e,i)=>({i,start:point(e.startPoint),end:point(e.endPoint),length:cad.measureLength(e)}));
    const chains=chainSectionEdges(segments,1e-4);
    assert.ok(chains.length&&chains.every(c=>c.closed));
    return chains.map(c=>c.items.reduce((n,e)=>n+e.length,0)).sort((a,b)=>a-b);
  }finally{edges.forEach(e=>e.delete());sheet.delete();}
}
async function step(k,id){
  const shape=await cad.importSTEP(new Blob([(await k.export('step',[id])).data]));
  try{near(valid(k,shape),valid(k,k.activeShape(id)),.0005);}
  finally{shape.delete();}
}
check('frustum stations retain exact taper and off-axis twist dimensions across the clamps',async k=>{
  for(const p of [
    twist(45,{rangeMm:[0,20],center:[4,-2,0]}),
    deform('taper',[0,20],{scaleStart:.25,scaleEnd:1.65}),
    deform('taper',[5,15],{scaleStart:.5,scaleEnd:1.5}),
    deform('taper',[0,20],{scaleStart:1.65,scaleEnd:.25})
  ]){
    const fs=[f('cone','cone',{radius1:12,radius2:6,height:20}),f('end','deform',p,['cone'])];
    await commit(k,doc(fs));
    const diameter=z=>{
      const t=Math.min(1,Math.max(0,(z-p.rangeMm[0])/(p.rangeMm[1]-p.rangeMm[0])));
      return 2*(12-.3*z)*(p.kind==='twist'?1:p.scaleStart+t*(p.scaleEnd-p.scaleStart));
    };
    for(const z of [2,7.5,10,12.5,18]){
      const loops=section(k,'end',z);
      assert.equal(loops.length,1);
      near(loops[0]/Math.PI,diameter(z),.0001);
    }
    // Simpson integration split at both clamp planes.
    const area=z=>Math.PI*diameter(z)**2/4;
    const h=.025;
    let expected=0;
    for(let i=0;i<800;i++)expected+=h/6*(area(i*h)+4*area((i+.5)*h)+area((i+1)*h));
    near(valid(k,k.activeShape('end')),expected,.0005);
    await step(k,'end');
  }
});
check('twisted bores retain the outer perimeter, bore radius and material volume',async k=>{
  for(const x of [0,8]){
    const fs=[f('box','box',{width:40,depth:30,height:20}),f('base','transform',{x:-20,y:-15,z:-10},['box'])];
    await commit(k,doc(fs));
    const faceId=geom(k,'base').faces.find(a=>a.normal?.[2]>.99).id;
    fs.push(f('bore','faceHole',{faceId,point:[x,0,10],radius:4,through:true},['base']),
      f('end','deform',twist(45),['bore']));
    await commit(k,doc(fs));
    near(valid(k,k.activeShape('end')),(1200-16*Math.PI)*20,.001);
    const loops=section(k,'end',7);
    assert.equal(loops.length,2);near(loops[0],8*Math.PI,.0004);near(loops[1],140,.0002);
  }
});
check('drafted walls and trims use the same section map before and after STEP exchange',async k=>{
  for(const [z,angle,wall] of [[0,12,false],[0,-12,true],[-10,70,true],[-10,90,true],[-10,170,true]]){
    const fs=[f('box','box',{width:40,depth:30,height:20}),f('base','transform',{x:-20,y:-15,z},['box'])];
    await commit(k,doc(fs));
    const side=geom(k,'base').faces.find(a=>a.normal?.[0]<-.99);
    fs.push(f('draft','draftByPlane',{faceIds:[side.id],neutralPoint:[0,0,-10],neutralNormal:[0,0,1],pullDirection:[0,0,1],angleDeg:4},['base']));
    if(wall){
      await commit(k,doc(fs));
      const bottom=geom(k,'draft').faces.find(a=>a.normal?.[2]<-.99);
      fs.push(f('wall','shell',{faceIds:[bottom.id],thickness:1.5},['draft']));
    }
    await commit(k,doc(fs));
    const source=fs.at(-1).id;
    const volume=valid(k,k.activeShape(source));
    fs.push(f('end','deform',twist(angle),[source]));
    await commit(k,doc(fs));
    near(valid(k,k.activeShape('end')),volume,.001);
    assert.ok(k.activeShape('end').deformationReport.mapping.maxTrimResidualMm<=1e-6);
    for(const offset of [3,7,13,17])assert.equal(section(k,'end',z+offset).length,wall?2:1);
    await step(k,'end');
  }
});
