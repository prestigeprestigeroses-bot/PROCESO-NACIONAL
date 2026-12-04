const test = require('node:test');
const assert = require('node:assert/strict');
const { manualBalance } = require('./manual-granel');

test('unregistered stock becomes visible and later real entries do not duplicate it', () => {
  assert.deepEqual(manualBalance(100, 0, 0), { pendingReconciliation: 0, visibleManual: 100 });
  assert.deepEqual(manualBalance(100, 0, 40), { pendingReconciliation: 40, visibleManual: 60 });
  assert.deepEqual(manualBalance(60, 40, 40), { pendingReconciliation: 0, visibleManual: 60 });
});

test('only the manual portion can be held for reconciliation', () => {
  assert.deepEqual(manualBalance(10, 4, 30), { pendingReconciliation: 10, visibleManual: 0 });
  assert.deepEqual(manualBalance(10, 20, 15), { pendingReconciliation: 0, visibleManual: 10 });
});

test('genuinely new real stock can be released without reducing manual stock', () => {
  assert.deepEqual(manualBalance(100, 0, 40), { pendingReconciliation: 40, visibleManual: 60 });
  assert.deepEqual(manualBalance(100, 40, 40), { pendingReconciliation: 0, visibleManual: 100 });
});
