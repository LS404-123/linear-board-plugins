import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchBoardPages, startBoardAutoRefresh } from './boardRefresh.ts';

test('board refresh runs once per minute and stops when disposed', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let refreshes = 0;
  const stop = startBoardAutoRefresh(() => refreshes++);
  t.mock.timers.tick(59_999);
  assert.equal(refreshes, 0);
  t.mock.timers.tick(1);
  assert.equal(refreshes, 1);
  t.mock.timers.tick(60_000);
  assert.equal(refreshes, 2);
  stop();
  t.mock.timers.tick(60_000);
  assert.equal(refreshes, 2);
});

test('board refresh replaces loaded issues using fresh cursors', async () => {
  const first = { issues: [{ id: 'new' }, { id: 'existing' }], hasNextPage: true, endCursor: 'fresh' };
  const second = { issues: [{ id: 'existing' }, { id: 'older' }], hasNextPage: true, endCursor: 'next' };
  const result = await fetchBoardPages(async (after) => {
    if (after === undefined) return first;
    assert.equal(after, 'fresh');
    return second;
  }, undefined, 3);

  assert.deepEqual(result, {
    issues: [{ id: 'new' }, { id: 'existing' }, { id: 'older' }],
    hasNextPage: true,
    endCursor: 'next',
  });
});
