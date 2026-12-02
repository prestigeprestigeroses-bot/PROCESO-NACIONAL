const assert = require('node:assert/strict');
const test = require('node:test');
const { nextPickupDate, planRecurringOrder } = require('./recurring-orders');

test('al guardar, elige la próxima fecha programada', () => {
  assert.equal(nextPickupDate([2, 4], '2026-12-02', 8, 10), '2026-12-03');
  assert.equal(nextPickupDate([3], '2026-12-02', 8, 7), '2026-12-02');
  assert.equal(nextPickupDate([3], '2026-12-02', 8, 9), '2026-12-09');
});

test('reserva solo lo disponible, sin contar dos veces colores surtidos', () => {
  const catalog = [
    { color: 'ROJOS', grades: { NACIONAL: { bunches: 4 } } },
    { color: 'BLANCOS', grades: { NACIONAL: { bunches: 3 } } },
    { color: 'AMARILLOS', grades: { NACIONAL: { bunches: 2 } } },
    { color: 'COLORES SURTIDOS', grades: { NACIONAL: { bunches: 5 } } }
  ];
  const plan = planRecurringOrder(catalog, [
    { color: 'BLANCOS', grade: 'NACIONAL', bunches: 2 },
    { color: 'COLORES SURTIDOS', grade: 'NACIONAL', bunches: 4 },
    { color: 'ROJOS', grade: 'NACIONAL', bunches: 5 }
  ], ['BLANCOS', 'AMARILLOS'], { NACIONAL: 10000, red: { NACIONAL: 12000 } });
  assert.deepEqual(plan.items.map(item => [item.color, item.bunches, item.price]), [
    ['BLANCOS', 2, 10000], ['ROJOS', 4, 12000], ['COLORES SURTIDOS', 3, 10000]
  ]);
  assert.deepEqual(plan.shortages.map(item => [item.color, item.missing]), [['ROJOS', 1], ['COLORES SURTIDOS', 1]]);
  assert.equal(plan.total, 98000);
});
