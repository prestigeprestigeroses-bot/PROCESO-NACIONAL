const assert = require('node:assert/strict');
const test = require('node:test');
const { priceLinkedRemissionItems } = require('./linked-order-pricing');

test('el pedido vinculado conserva los precios guardados por color y grado', () => {
  const order = [
    { color: 'AMARILLOS', grade: 'NACIONAL', bunches: 4, subtotal: 44000 },
    { color: 'ARENA', grade: 'BAJAS', bunches: 1, subtotal: 12500 },
    { color: 'PEACH', grade: 'BAJAS', bunches: 5, subtotal: 62500 },
    { color: 'ROSADOS CLAROS', grade: 'BAJAS', bunches: 4, subtotal: 50000 },
    { color: 'COLORES SURTIDOS', grade: 'BAJAS GRANEL', bunches: 10, subtotal: 95000 }
  ];
  const remission = [
    { variety: 'MOMENTUM', gradeCm: 'NACIONAL', bunches: 4, stemsPerBunch: 25 },
    { variety: 'QUICK SAND', gradeCm: 'BAJAS', bunches: 1, stemsPerBunch: 25 },
    { variety: 'SHIMMER', gradeCm: 'BAJAS', bunches: 5, stemsPerBunch: 25 },
    { variety: 'PINK MONDIAL', gradeCm: 'BAJAS', bunches: 4, stemsPerBunch: 25 },
    { variety: 'MONDIAL', gradeCm: 'BAJAS GRANEL', bunches: 10, stemsPerBunch: 25 }
  ];
  const priced = priceLinkedRemissionItems(order, remission, 81);
  assert.equal(priced.reduce((sum, item) => sum + item.subtotal, 0), 264000);
  assert.equal(priced.find(item => item.variety === 'QUICK SAND').unitPriceBunch, 12500);
  assert.equal(priced.find(item => item.variety === 'MONDIAL').unitPriceBunch, 9500);
});

test('separa el precio de un color específico del precio de surtidos', () => {
  const order = [
    { color: 'BLANCOS', grade: 'NACIONAL', bunches: 2, subtotal: 24000 },
    { color: 'COLORES SURTIDOS', grade: 'NACIONAL', bunches: 3, subtotal: 30000 }
  ];
  const priced = priceLinkedRemissionItems(order, [{ variety: 'MONDIAL', gradeCm: 'NACIONAL', bunches: 5, stemsPerBunch: 25 }], 81);
  assert.deepEqual(priced.map(item => [item.bunches, item.unitPriceBunch, item.subtotal]), [[2, 12000, 24000], [3, 10000, 30000]]);
});

test('no permite añadir productos ajenos al pedido vinculado', () => {
  const order = [{ color: 'BLANCOS', grade: 'BAJAS', bunches: 1, subtotal: 12500 }];
  assert.throws(() => priceLinkedRemissionItems(order, [{ variety: 'MONDIAL', gradeCm: 'BAJAS', bunches: 2, stemsPerBunch: 25 }], 81), /productos adicionales/);
});

test('Eucalipto usa el precio por tallo guardado en ventas', () => {
  const order = [{ color: 'EUCALIPTO', grade: 'EUCALIPTO', bunches: 10, subtotal: 7000 }];
  const priced = priceLinkedRemissionItems(order, [{ variety: 'EUCALIPTO', gradeCm: 'HOJA', bunches: 0, stems: 10, stemsPerBunch: 0 }], 81);
  assert.equal(priced[0].unitPriceStem, 700);
  assert.equal(priced[0].subtotal, 7000);
});

test('permite agregar Eucalipto manual a una remisión vinculada', () => {
  const order = [{ color: 'BLANCOS', grade: 'BAJAS', bunches: 1, subtotal: 12500 }];
  const remission = [
    { variety: 'MONDIAL', gradeCm: 'BAJAS', bunches: 1, stemsPerBunch: 25 },
    { variety: 'EUCALIPTO', gradeCm: 'HOJA', bunches: 0, stems: 12, stemsPerBunch: 0 }
  ];
  const priced = priceLinkedRemissionItems(order, remission, 81);
  assert.equal(priced.length, 2);
  assert.equal(priced[1].unitPriceStem, 700);
  assert.equal(priced[1].subtotal, 8400);
  assert.equal(priced.filter(item => !item.isManualExtra).reduce((sum, item) => sum + item.subtotal, 0), 12500);
  assert.equal(priced.reduce((sum, item) => sum + item.subtotal, 0), 20900);
});

test('conserva el precio del pedido de Eucalipto y cobra los tallos extra a 700', () => {
  const order = [{ color: 'EUCALIPTO', grade: 'EUCALIPTO', bunches: 10, subtotal: 6500 }];
  const priced = priceLinkedRemissionItems(order, [{ variety: 'EUCALIPTO', gradeCm: 'HOJA', bunches: 0, stems: 12, stemsPerBunch: 0 }], 81);
  assert.deepEqual(priced.map(item => [item.stems, item.unitPriceStem, item.subtotal]), [[10, 650, 6500], [2, 700, 1400]]);
});
