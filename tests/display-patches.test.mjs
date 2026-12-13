import test from 'node:test';
import assert from 'node:assert/strict';
import {createDisplayPatches} from '../src/mesh/display-patches.js';
test('spatial culling patches preserve the full triangle multiset and share source vertices',()=>{
 const p=new Float32Array([0,0,0,4,0,0,0,4,0,4,4,0,2,2,1]),i=new Uint32Array([0,1,4,1,3,4,3,2,4,2,0,4]),before=p.slice(),indices=i.slice();
 const patches=createDisplayPatches(p,i,{threshold:1});assert(patches.length>1);
 assert.deepEqual(p,before);assert.deepEqual(i,indices);
 const triangles=a=>Array.from({length:a.length/3},(_,n)=>Array.from(a.subarray(n*3,n*3+3)).join(',')).sort();
 assert.deepEqual(patches.flatMap(c=>triangles(c.indices)).sort(),triangles(i));
 for(const {indices,bounds} of patches){
   const vertices=Array.from(indices,index=>p.subarray(index*3,index*3+3));
   for(let axis=0;axis<3;axis++){
     const values=vertices.map(vertex=>vertex[axis]);
     assert.equal(bounds.min[axis],Math.min(...values));
     assert.equal(bounds.max[axis],Math.max(...values));
   }
 }
 assert.equal(createDisplayPatches(p,i),null);
});
