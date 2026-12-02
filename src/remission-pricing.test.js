const assert = require('node:assert/strict');
const test = require('node:test');
process.env.DATABASE_URL ||= 'postgresql://pricing-test:pricing-test@localhost/pricing-test';
const { ensurePostgresPrice } = require('./store');

test('una remisión manual usa el precio del cliente antes que el general o el portal', async () => {
  const statements = [];
  const connection = {
    async query(sql) {
      statements.push(sql);
      if (sql.includes('FROM price_lists')) return { rows: [{ id: 7, client_key: 'CLIENTE', price_per_bunch: '13000' }] };
      throw new Error('El precio del portal no debe consultarse cuando hay uno del cliente.');
    }
  };
  assert.equal(await ensurePostgresPrice(connection, 'Cliente', 'Freedom', 'NACIONAL'), 13000);
  assert.equal(statements.length, 1);
});

test('un precio general se copia al cliente y tiene prioridad sobre el portal', async () => {
  const statements = [];
  const connection = {
    async query(sql, params) {
      statements.push({ sql, params });
      if (sql.includes('FROM price_lists')) return { rows: [{ id: 8, client_key: '__GENERAL__', price_per_bunch: '11000' }] };
      if (sql.includes('INSERT INTO price_lists')) return { rows: [] };
      throw new Error('No debe consultarse el portal.');
    }
  };
  const price = await ensurePostgresPrice(connection, 'Cliente', 'Freedom', 'NACIONAL');
  assert.equal(price, 11000);
  assert.equal(statements.length, 2);
  assert.equal(statements[1].params[4], 11000);
});

test('si no hay precio en la lista, usa el del portal para la remisión', async () => {
  const connection = {
    async query(sql) {
      if (sql.includes('FROM price_lists')) return { rows: [] };
      if (sql.includes('to_regclass')) return { rows: [{ base: 'portal_prices', overrides: null }] };
      if (sql.includes('FROM portal_prices')) return { rows: [{ grade: 'NACIONAL', price_per_bunch: '12000' }] };
      if (sql.includes('INSERT INTO price_lists')) return { rows: [] };
      throw new Error(`Consulta inesperada: ${sql}`);
    }
  };
  assert.equal(await ensurePostgresPrice(connection, 'Cliente', 'Freedom', 'NACIONAL'), 12000);
});
