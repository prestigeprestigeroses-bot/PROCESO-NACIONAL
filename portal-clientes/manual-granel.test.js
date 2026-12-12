const test = require('node:test');
const assert = require('node:assert/strict');
const { granelStock, targetStock } = require('./manual-granel');

test('la cantidad manual reemplaza la registrada mientras está activa', () => {
  assert.equal(granelStock(40, 100, true), 100);
  assert.equal(granelStock(80, 100, true), 100);
  assert.equal(granelStock(80, 100, false), 80);
});

test('al guardar disponibles ahora se conservan las reservas y ajustes existentes', () => {
  const stored = targetStock(100, 12, 3);
  assert.equal(stored, 115);
  assert.equal(stored - 12 - 3, 100);
  assert.equal(stored - 20 - 3, 92);
});
