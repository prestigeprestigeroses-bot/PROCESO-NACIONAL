const test = require('node:test');
const assert = require('node:assert/strict');
const { planOrderEdit } = require('./order-edit');

const previous = [
  { id: 1, color: 'ROJOS', grade: 'NACIONAL', bunches: 3, price_per_bunch: 13000 },
  { id: 2, color: 'BLANCOS', grade: 'BAJAS', bunches: 2, price_per_bunch: 12000 }
];

test('modificar cantidades conserva cada precio anterior y recalcula el total', () => {
  const plan = planOrderEdit(previous, [{ id: 1, bunches: 4 }, { id: 2, bunches: 1 }]);
  assert.equal(plan.total, 64000);
  assert.deepEqual(plan.changes, [
    { color: 'ROJOS', grade: 'NACIONAL', before: 3, after: 4 },
    { color: 'BLANCOS', grade: 'BAJAS', before: 2, after: 1 }
  ]);
});

test('se puede quitar un producto, pero no vaciar el pedido ni enviar filas ajenas', () => {
  assert.equal(planOrderEdit(previous, [{ id: 1, bunches: 0 }, { id: 2, bunches: 2 }]).total, 24000);
  assert.throws(() => planOrderEdit(previous, [{ id: 1, bunches: 0 }, { id: 2, bunches: 0 }]), /Cancelar pedido/);
  assert.throws(() => planOrderEdit(previous, [{ id: 1, bunches: 1 }, { id: 99, bunches: 1 }]), /Revisa las cantidades/);
  assert.throws(() => planOrderEdit(previous, [{ id: 1, bunches: 1 }, { id: 1, bunches: 1 }]), /Revisa las cantidades/);
});
