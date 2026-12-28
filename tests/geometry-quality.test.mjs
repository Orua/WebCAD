import './quality/runner-cases.mjs';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {createKernel} from './freeform-exchange.mjs';
import {exercise,generate,verifyGeometry} from '../scripts/quality/geometry.mjs';

test('each cycle covers every cut and output pair with deterministic inputs',()=>{
  const batch=Array.from({length:12},(_,i)=>generate(7,i));
  assert.equal(new Set(batch.map(c=>c.op+'/'+c.output)).size,12);
  assert.deepEqual(batch[9],generate(7,9));
  assert.notDeepEqual(batch[9].width,generate(999,9).width);
});

test('analytic checks reject a misplaced bore even with identical volume and bounds',()=>{
  const c=generate(21,0);
  const m={solidCount:1,valid:true,closed:true,bounds:{min:[0,0,0],max:[c.width,c.depth,c.height]},
    volume:(c.width*c.depth-Math.PI*c.size**2)*c.height,bores:[[c.x+1,c.y,c.height/2]]};
  assert.throws(()=>verifyGeometry(c,m),/bore center/);
  m.bores[0][0]=c.x;
  verifyGeometry(c,m);
  m.volume+=0.1;
  assert.throws(()=>verifyGeometry(c,m),/analytic volume/);
});

test('edit, reopen, recreate, restore and redo on real solids',async t=>{
  const kernel=await createKernel();
  try {
    const saved=JSON.parse(readFileSync(new URL('./quality/regressions.json',import.meta.url)));
    for(const row of saved) await t.test(row.name,()=>exercise(kernel.oc,row.case));
    for(let i=0;i<4;i++){
      const c=generate(20261228,i);
      await t.test(c.op+' / '+c.output,async()=>{
        const trace={};
        try {await exercise(kernel.oc,c,trace);}
        catch(error) {
          throw new Error(trace.stage+' — npm run test:geometry -- --seed '+c.seed+' --start '+i+' --count 1',{cause:error});
        }
      });
    }
  } finally {kernel.dispose();}
});

test('full matrix uses absolute indexes and preserves all legacy dimensions', () => {
  const key = c => [c.op, c.output, c.axis].join('/');
  const read = (start, count) => Array.from({length: count}, (_, i) => generate(29, start + i, 'full'));
  const whole = read(0, 108);
  for (let start = 0; start < 36; start++) {
    const shard = read(start, 36);
    assert.deepEqual(shard, whole.slice(start, start + 36));
    assert.equal(new Set(shard.map(key)).size, 36);
    for (const {axis, ...rest} of shard) {
      assert.deepEqual({...rest, axis: generate(29, rest.index).axis}, generate(29, rest.index));
    }
  }
  assert.equal(new Set(Array.from({length: 120}, (_, i) => key(generate(17, i)))).size, 12);
});