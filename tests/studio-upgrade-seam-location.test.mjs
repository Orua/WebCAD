import assert from 'node:assert/strict';
import test from 'node:test';
import {worstSeamLocation} from '../src/viewport-experience/studio/seam-location.js';

test('worst seam uses the measured diagnostic station and preserves missing readings', () => {
  const measured = {edgeId: 1, pointMm: [0, 0, 0], angleDeg: .01, positionGapMm: 0, curvatureDeltaPerMm: .0004};
  const diagnostic = {edgeId: 2, index: 1, pointMm: [1, 2, 3], code: 'G1'};
  const report = {bodyId: 'part', mode: 'seams', diagnostics: {worst: diagnostic},
    continuity: {worst: measured, missingSamples: 2},
    edges: [{edgeId: 2, classification: 'unspecifiedJoin', samples: [
      measured, {pointMm: [1, 2, 3], angleDeg: 12, positionGapMm: .0001, curvatureDeltaPerMm: null},
    ]}]};
  assert.deepEqual(worstSeamLocation(report), {bodyId: 'part', edgeId: 2, pointMm: [1, 2, 3],
    classification: 'unspecifiedJoin', issue: 'G1', angleDeg: 12, positionGapMm: .0001, curvatureDeltaPerMm: null, missingSamples: 2});
  const fallback = worstSeamLocation({...report, diagnostics: {worst: {...diagnostic, pointMm: null}}});
  assert.equal(fallback.edgeId, 1);
  assert.deepEqual(fallback.pointMm, measured.pointMm);
  assert.equal(worstSeamLocation({mode: 'zebra', continuity: {worst: measured}}), null);
  assert.equal(worstSeamLocation({mode: 'seams', diagnostics: {worst: {edgeId: 0}}}), null);
});

