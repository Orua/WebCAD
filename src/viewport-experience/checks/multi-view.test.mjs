import assert from 'node:assert/strict';
import {test} from 'node:test';
import {findViewCell, multiViewCells} from '../navigation/multi-view.js';

test('odd-sized viewports partition the surface without ambiguous shared boundaries', () => {
  const cells = multiViewCells({left: 10, top: 20, width: 951, height: 721}, 'quad');
  assert.deepEqual(cells.map(cell => cell.view), ['front', 'top', 'right', 'perspective']);
  assert.equal(cells.reduce((area, slot) => area + slot.width * slot.height, 0), 951 * 721);
  assert.equal(findViewCell(cells, 485, 21).view, 'top');
  assert.equal(findViewCell(cells, 960, 740).view, 'perspective');
  assert.equal(findViewCell(cells, 961, 740), undefined);
});
