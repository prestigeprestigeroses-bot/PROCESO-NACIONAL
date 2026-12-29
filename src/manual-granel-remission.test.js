const test = require('node:test');
const assert = require('node:assert/strict');
const { granelByColor, consumeManualGranelForRemission, restoreManualGranelForRemission } = require('./manual-granel-remission');

function fakeDatabase(initial, reservations = []) {
  const stock = new Map(Object.entries(initial));
  const ledger = new Map();
  return {
    stock, ledger,
    async query(sql, values = []) {
      if (sql.includes('to_regclass')) return { rows: [{ manual_stock: 'portal_granel_manual_stock' }] };
      if (sql.includes('FROM portal_inventory_reservations')) return { rows: reservations };
      if (sql.startsWith('SELECT bunches FROM portal_granel_manual_stock')) return { rows: stock.has(values[0]) ? [{ bunches: stock.get(values[0]) }] : [] };
      if (sql.includes('SET bunches=bunches-$1')) { stock.set(values[1], stock.get(values[1]) - values[0]); return { rows: [] }; }
      if (sql.startsWith('INSERT INTO portal_granel_remission_dispatch')) { ledger.set(`${values[0]}|${values[1]}`, values[2]); return { rows: [] }; }
      if (sql.startsWith('DELETE FROM portal_granel_remission_dispatch')) {
        const rows = [...ledger].filter(([key]) => key.startsWith(`${values[0]}|`)).map(([key, bunches]) => ({ color: key.split('|')[1], bunches }));
        for (const row of rows) ledger.delete(`${values[0]}|${row.color}`);
        return { rows };
      }
      if (sql.includes('SET bunches=bunches+$1')) { stock.set(values[1], stock.get(values[1]) + values[0]); return { rows: [] }; }
      throw new Error(`Consulta inesperada: ${sql}`);
    }
  };
}

test('la remisión vinculada reduce la oferta manual al liberar la reserva y la anulación la restaura', async () => {
  const db = fakeDatabase({ ROJOS: 100 }, [{ color: 'ROJOS', grade: 'BAJAS GRANEL', bunches: 20 }]);
  assert.equal(db.stock.get('ROJOS') - 20, 80);
  await consumeManualGranelForRemission(db, 91, [{ variety: 'FREEDOM', gradeCm: 'BAJAS GRANEL', bunches: 20 }], 42);
  assert.equal(db.stock.get('ROJOS'), 80);
  assert.equal(db.ledger.get('91|ROJOS'), 20);
  await restoreManualGranelForRemission(db, 91);
  assert.equal(db.stock.get('ROJOS'), 100);
  assert.equal(db.ledger.size, 0);
});

test('una remisión sin pedido descuenta por color solo Bajas granel y hasta la cantidad manual', async () => {
  const db = fakeDatabase({ BLANCOS: 5, ROJOS: 10 });
  const items = [
    { variety: 'MONDIAL', gradeCm: 'BAJAS GRANEL', bunches: 3 },
    { variety: 'VENDELA', gradeCm: 'BAJAS GRANEL', bunches: 4 },
    { variety: 'FREEDOM', gradeCm: 'NACIONAL', bunches: 2 }
  ];
  assert.deepEqual([...granelByColor(items)], [['BLANCOS', 7]]);
  await consumeManualGranelForRemission(db, 92, items, null);
  assert.equal(db.stock.get('BLANCOS'), 0);
  assert.equal(db.stock.get('ROJOS'), 10);
  assert.equal(db.ledger.get('92|BLANCOS'), 5);
});

test('en surtidos vinculados usa el color reservado para mantener la disponibilidad', async () => {
  const db = fakeDatabase({ BLANCOS: 20, PEACH: 20 }, [{ color: 'BLANCOS', grade: 'BAJAS GRANEL', bunches: 4 }]);
  await consumeManualGranelForRemission(db, 93, [{ variety: 'TIFFANY', gradeCm: 'BAJAS GRANEL', bunches: 4 }], 44);
  assert.equal(db.stock.get('BLANCOS'), 16);
  assert.equal(db.stock.get('PEACH'), 20);
});
