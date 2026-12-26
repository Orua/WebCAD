import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resolveLine} from '../drafting/resolve-line.js';

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);
const frame = {origin: [2, 3, 7], quaternion: [Math.SQRT1_2, 0, 0, Math.SQRT1_2]};

test('dimensioned chain keeps the requested length and signed angles', () => {
  const first = resolveLine({start: [0, 0], pointer: [4, 2], values: ['25', '35'], frame});
  const second = resolveLine({start: first.endMm, pointer: [16, 25],
    previousAngleDeg: first.angleDeg, mode: 'relative', values: ['12', '90'], frame});
  const third = resolveLine({start: second.endMm, pointer: [24, 26],
    previousAngleDeg: second.angleDeg, mode: 'relative', values: ['8.125', '-45'], frame});
  assert.deepEqual(first.worldStartMm,frame.origin);
  assert.deepEqual(second.worldStartMm,first.worldEndMm);
  close(first.lengthMm, 25);
  close(first.angleDeg, 35);
  close(second.lengthMm, 12);
  close(second.angleDeg - first.angleDeg, 90);
  close(third.angleDeg - second.angleDeg, -45);
  close(third.lengthMm, 8.125);
  close(first.worldEndMm[1], 3);
  close(first.worldEndMm[2], 7 + 25 * Math.sin(35 * Math.PI / 180));
});

test('local and world coordinates, increments, signed decimals and Shift', () => {
  const start = [1, 1];
  const pointer = [3, 4];
  const local = resolveLine({start, pointer, frame, mode: 'local', values: ['-.25', '2.125']});
  assert.deepEqual(local.endMm, [-0.25, 2.125]);
  const relative = resolveLine({start, pointer, frame, mode: 'localDelta', values: ['-.5', '1.25']});
  assert.deepEqual(relative.endMm, [0.5, 2.25]);
  const world = resolveLine({start, pointer, frame, mode: 'world', values: ['5', '3', '8.75']});
  close(world.endMm[0], 3);
  close(world.endMm[1], 1.75);
  const delta = resolveLine({start, pointer, frame, mode: 'worldDelta', values: ['2', '0', '.75']});
  close(delta.endMm[0], 3);
  close(delta.endMm[1], 1.75);
  const constrained = resolveLine({start, pointer, restrict: true});
  close(constrained.endMm[0], 1);
  const explicit = resolveLine({start, pointer, restrict: true, values: ['4.25', '-10']});
  close(explicit.angleDeg, -10);
  close(explicit.lengthMm, 4.25);
});

test('invalid or degenerate dimensions never produce a line', () => {
  const args = {start: [0, 0], pointer: [1, 1], frame};
  assert.throws(() => resolveLine({...args, mode: 'relative', values: [1, 3]}), /基准线/);
  assert.throws(() => resolveLine({...args, mode: 'world', values: [3, 4, 8]}), /不在当前/);
  assert.throws(() => resolveLine({...args, values: ['0x1', '2']}), /有限数字/);
  assert.throws(() => resolveLine({...args, values: ['0', '2']}), /长度太小/);
});
