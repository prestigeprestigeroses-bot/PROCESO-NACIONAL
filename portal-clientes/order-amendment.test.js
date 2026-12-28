const test = require('node:test');
const assert = require('node:assert/strict');
const { customerPrices, planAdditions } = require('./order-amendment');

test('PRESTIGE paga 5.000 por Nacional y los demás clientes conservan su precio', () => {
  const general = { NACIONAL: 10500, BAJAS: 12000 };
  const prestige = customerPrices(general, 'PRESTIGIO PERSONAL', ' prestige ');
  const other = customerPrices(general, 'OTRO CLIENTE');
  assert.equal(prestige.NACIONAL, 5000);
  assert.equal(prestige.BAJAS, 12000);
  assert.equal(other.NACIONAL, 10500);
  assert.equal(general.NACIONAL, 10500);
  const requested = new Map([['ROJOS|NACIONAL', 2]]);
  assert.equal(planAdditions(requested, [], prestige).addedTotal, 10000);
  assert.equal(planAdditions(requested, [], other).addedTotal, 21000);
});

test('ampliar un pedido conserva el precio por categoría sin aplicar el precio de rojos a otros colores', () => {
  const requested = new Map([['BLANCOS|NACIONAL', 2], ['ROJOS|NACIONAL', 1], ['PEACH|BAJAS', 3]]);
  const previous = [{ id: 7, color: 'BLANCOS', grade: 'NACIONAL', price_per_bunch: 10000 }];
  const result = planAdditions(requested, previous, { NACIONAL: 11000, BAJAS: 12000, red: { NACIONAL: 14000 } });
  assert.deepEqual(result.additions, [
    { color: 'BLANCOS', grade: 'NACIONAL', bunches: 2, price: 10000, subtotal: 20000 },
    { color: 'ROJOS', grade: 'NACIONAL', bunches: 1, price: 14000, subtotal: 14000 },
    { color: 'PEACH', grade: 'BAJAS', bunches: 3, price: 12000, subtotal: 36000 }
  ]);
  assert.equal(result.addedTotal, 70000);
  assert.equal(result.previousByKey.get('BLANCOS|NACIONAL').id, 7);
});

test('el precio de rojos se conserva en ampliaciones del mismo día', () => {
  const requested = new Map([['ROJOS|BAJAS', 2], ['BLANCOS|BAJAS', 1]]);
  const previous = [{ id: 8, color: 'ROJOS', grade: 'BAJAS', price_per_bunch: 13000 }];
  const result = planAdditions(requested, previous, { BAJAS: 12000, red: { BAJAS: 15000 } });
  assert.equal(result.additions[0].price, 13000);
  assert.equal(result.additions[1].price, 12000);
});

test('rojos puede tener un precio diferente en los cuatro grados', () => {
  const prices = {
    NACIONAL: 10500, BAJAS: 12000, 'NACIONAL GRANEL': 7500, 'BAJAS GRANEL': 9500,
    red: { NACIONAL: 13000, BAJAS: 14000, 'NACIONAL GRANEL': 8500, 'BAJAS GRANEL': 11000 }
  };
  const requested = new Map(Object.keys(prices.red).map(grade => [`ROJOS|${grade}`, 1]));
  const result = planAdditions(requested, [], prices);
  assert.deepEqual(result.additions.map(item => item.price), [13000, 14000, 8500, 11000]);
  assert.equal(result.addedTotal, 46500);
  assert.equal(planAdditions(new Map([['BLANCOS|NACIONAL', 1]]), [], prices).addedTotal, 10500);
});

test('Bajas granel usa el precio del color o el general y conserva el anterior por color', () => {
  const prices = { 'BAJAS GRANEL': 9500, granelColors: { ROJOS: 11000, BLANCOS: 10500 } };
  const requested = new Map([['ROJOS|BAJAS GRANEL', 1], ['BLANCOS|BAJAS GRANEL', 2], ['PEACH|BAJAS GRANEL', 1]]);
  const previous = [{ id: 9, color: 'BLANCOS', grade: 'BAJAS GRANEL', price_per_bunch: 9000 }];
  const result = planAdditions(requested, previous, prices);
  assert.deepEqual(result.additions.map(item => item.price), [11000, 9000, 9500]);
  assert.equal(result.addedTotal, 38500);
});
