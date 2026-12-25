import assert from 'node:assert/strict';
import {test} from 'node:test';
import {contextCommands} from '../interaction/context-commands.js';

test('context choices, favorites and recents honor live availability', () => {
  const entries = [
    {id: 'copy', label: '复制', available: true},
    {id: 'mirror', label: '镜像', available: false},
    {id: 'measure', label: '测量', available: true},
    {id: 'fillet', label: '倒圆', keywords: '圆角', available: true},
  ];
  assert.deepEqual(contextCommands(entries, {type: 'body', favorites: ['mirror', 'measure'], recent: ['copy']})
    .map(item => item.id), ['measure', 'copy']);
  assert.deepEqual(contextCommands(entries, {query: ' 圆角 '}).map(item => item.id), ['fillet']);
  assert.deepEqual(contextCommands(entries, {query: 'mirror'}), []);
});
