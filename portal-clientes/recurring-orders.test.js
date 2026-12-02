const assert = require('node:assert/strict');
const test = require('node:test');
const { nextPickupDate, planRecurringOrder, retainUnchangedShortages, removeChangedShortages } = require('./recurring-orders');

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

test('completa faltantes por partes conservando el precio del pedido original', () => {
  const requested = [{ color: 'ROJOS', grade: 'BAJAS', bunches: 10 }];
  const first = planRecurringOrder([{ color: 'ROJOS', grades: { BAJAS: { bunches: 4 } } }], requested, [], { BAJAS: 13000, red: { BAJAS: 13000 } });
  assert.equal(first.items[0].bunches, 4);
  assert.equal(first.shortages[0].missing, 6);
  assert.equal(first.shortages[0].price, 13000);
  const second = planRecurringOrder([{ color: 'ROJOS', grades: { BAJAS: { bunches: 3 } } }], [{ ...first.shortages[0], bunches: first.shortages[0].missing }], [], { BAJAS: 15000, red: { BAJAS: 15000 } });
  assert.equal(second.items[0].bunches, 3);
  assert.equal(second.items[0].price, 13000);
  assert.equal(second.shortages[0].missing, 3);
  const third = planRecurringOrder([{ color: 'ROJOS', grades: { BAJAS: { bunches: 3 } } }], [{ ...second.shortages[0], bunches: second.shortages[0].missing }], [], { BAJAS: 15000, red: { BAJAS: 15000 } });
  assert.equal(third.items[0].bunches, 3);
  assert.deepEqual(third.shortages, []);
});

test('elimina faltantes retirados de la programación o modificados por el cliente', () => {
  const shortages = [
    { color: 'ROJOS', grade: 'BAJAS', requested: 10, missing: 9 },
    { color: 'COLORES SURTIDOS', grade: 'BAJAS', requested: 22, missing: 3 }
  ];
  const previous = [{ color: 'ROJOS', grade: 'BAJAS', bunches: 10 }, { color: 'COLORES SURTIDOS', grade: 'BAJAS', bunches: 22 }];
  const next = [{ color: 'COLORES SURTIDOS', grade: 'BAJAS', bunches: 22 }];
  assert.deepEqual(retainUnchangedShortages(shortages, previous, next), [shortages[1]]);
  assert.deepEqual(removeChangedShortages(shortages, [{ color: 'ROJOS', grade: 'BAJAS', before: 1, after: 0 }]), [shortages[1]]);
});
