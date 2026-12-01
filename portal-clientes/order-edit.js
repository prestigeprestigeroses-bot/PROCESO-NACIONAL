function planOrderEdit(previousItems, requested) {
  if (!Array.isArray(requested) || requested.length !== previousItems.length) throw new Error('Actualiza la página y revisa el pedido antes de guardar.');
  const byId = new Map(previousItems.map(item => [Number(item.id), item]));
  const seen = new Set();
  const items = [];
  let changed = false;
  for (const row of requested) {
    const id = Number(row.id), bunches = Number(row.bunches);
    const previous = byId.get(id);
    if (!previous || seen.has(id) || !Number.isSafeInteger(bunches) || bunches < 0 || bunches > 10000) throw new Error('Revisa las cantidades del pedido.');
    seen.add(id);
    if (bunches !== Number(previous.bunches)) changed = true;
    const price = Number(previous.price_per_bunch);
    if (!Number.isFinite(price) || price <= 0) throw new Error('No se pudo comprobar el precio anterior del pedido.');
    items.push({ id, color: previous.color, grade: previous.grade, bunches, price,
      subtotal: Math.round(bunches * price * 100) / 100,
      previousBunches: Number(previous.bunches) });
  }
  if (!items.some(item => item.bunches > 0)) throw new Error('Para quitar todos los productos, usa Cancelar pedido.');
  if (!changed) throw new Error('No cambiaste ninguna cantidad.');
  const total = Math.round(items.reduce((sum, item) => sum + item.subtotal, 0) * 100) / 100;
  return { items, total, changes: items.filter(item => item.bunches !== item.previousBunches)
    .map(item => ({ color: item.color, grade: item.grade, before: item.previousBunches, after: item.bunches })) };
}

module.exports = { planOrderEdit };
