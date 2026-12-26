import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Box3, Vector3} from 'three';
import {haveCrossingBounds} from '../rendering/crossing-transparency.js';

const box = (min, max) => new Box3(new Vector3(...min), new Vector3(...max));

test('positive-volume overlap activates the extra pass while contact and separation do not', () => {
  const first = box([-1, -1, -1], [1, 1, 1]);
  assert.equal(haveCrossingBounds([first, box([0, 0, 0], [2, 2, 2])]), true);
  assert.equal(haveCrossingBounds([first, box([1, 0, 0], [2, 2, 2])]), false);
  assert.equal(haveCrossingBounds([first, box([2, 0, 0], [3, 2, 2])]), false);
  assert.equal(haveCrossingBounds([first]), false);
});
