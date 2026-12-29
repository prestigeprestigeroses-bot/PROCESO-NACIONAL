const { colorOf, normalizeVariety } = require('../portal-clientes/colors');

function granelByColor(items, fromReservations = false) {
  const quantities = new Map();
  for (const item of items) {
    const grade = fromReservations ? item.grade : item.gradeCm;
    if (grade !== 'BAJAS GRANEL') continue;
    const color = fromReservations ? item.color : colorOf.get(normalizeVariety(item.variety));
    const bunches = Number(item.bunches);
    if (!color || !Number.isSafeInteger(bunches) || bunches <= 0) continue;
    quantities.set(color, (quantities.get(color) || 0) + bunches);
  }
  return quantities;
}

async function consumeManualGranelForRemission(client, remissionId, detailRows, portalOrderId) {
  const { rows: tables } = await client.query("SELECT to_regclass('public.portal_granel_manual_stock') AS manual_stock");
  if (!tables[0]?.manual_stock) return;
  let quantities = granelByColor(detailRows);
  if (portalOrderId !== null) {
    const { rows } = await client.query("SELECT color,grade,bunches FROM portal_inventory_reservations WHERE order_id=$1 AND grade='BAJAS GRANEL'", [portalOrderId]);
    if (rows.length) quantities = granelByColor(rows, true);
  }
  for (const [color, bunches] of quantities) {
    const { rows } = await client.query('SELECT bunches FROM portal_granel_manual_stock WHERE color=$1 AND active=TRUE FOR UPDATE', [color]);
    const consumed = Math.min(bunches, Number(rows[0]?.bunches || 0));
    if (!consumed) continue;
    await client.query('UPDATE portal_granel_manual_stock SET bunches=bunches-$1,updated_at=NOW() WHERE color=$2', [consumed, color]);
    await client.query('INSERT INTO portal_granel_remission_dispatch(remission_id,color,bunches) VALUES($1,$2,$3)', [remissionId, color, consumed]);
  }
}

async function restoreManualGranelForRemission(client, remissionId) {
  const { rows } = await client.query('DELETE FROM portal_granel_remission_dispatch WHERE remission_id=$1 RETURNING color,bunches', [remissionId]);
  for (const row of rows) {
    await client.query('UPDATE portal_granel_manual_stock SET bunches=bunches+$1,updated_at=NOW() WHERE color=$2 AND active=TRUE', [Number(row.bunches), row.color]);
  }
}

module.exports = { granelByColor, consumeManualGranelForRemission, restoreManualGranelForRemission };
