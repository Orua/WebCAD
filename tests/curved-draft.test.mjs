import test from 'node:test';
import assert from 'node:assert/strict';
import {createKernel} from './freeform-exchange.mjs';
import {detailProducts} from './freeform-detail-fixtures.mjs';

test('moon draft samples belong to the actual faces, preserve the solid and reverse with pull', async () => {
  const kernel=await createKernel();
  try {
    await kernel.rebuild(detailProducts().moon);
    const query={bodyId:'form',pullDirection:[0,0,1],thresholdDeg:2};
    const original=kernel.measure('form');
    assert.ok(kernel.inspectDraft(query).faces.every(f=>f.status==='unsupported'));
    const up=kernel.inspectDraft({...query,curveSamples:11});
    assert.equal(up.fullReleaseVerified,false);
    assert.equal(up.curved.validSamples,4840);
    assert.equal(up.curved.missingSamples,0);
    assert.equal(up.curved.outsideTrim,0);
    assert.ok(up.curved.counts.negative>0&&up.curved.counts.positive>0);
    const down=kernel.inspectDraft({...query,curveSamples:11,pullDirection:[0,0,-1]});
    for (const [i,sample] of up.curved.points.entries()){
      const other=down.curved.points[i];
      assert.deepEqual(other.pointMm,sample.pointMm);
      assert.equal(other.faceId,sample.faceId);
      assert.ok(Math.abs(other.signedAngleDeg+sample.signedAngleDeg)<1e-9);
    }
    assert.throws(()=>kernel.inspectDraft({...query,curveSamples:16}),{code:'PARAM_RANGE_INVALID'});
    assert.equal(kernel.measure('form').volume,original.volume);
  } finally {kernel.dispose();}
});
