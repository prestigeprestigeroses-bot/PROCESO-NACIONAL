const { priceForColor } = require('./pricing');

function nextPickupDate(days, today, pickupHour, currentHour) {
  const date = new Date(`${today}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) throw new Error('Fecha actual no válida.');
  for (let offset = 0; offset <= 7; offset += 1) {
    const candidate = new Date(date);
    candidate.setUTCDate(candidate.getUTCDate() + offset);
    if (!days.includes(candidate.getUTCDay()) || (offset === 0 && currentHour >= pickupHour)) continue;
    return candidate.toISOString().slice(0, 10);
  }
  throw new Error('Selecciona al menos un día de recogida.');
}

function planRecurringOrder(catalog, requested, assortedColors, currentPrices) {
  const remaining = new Map(catalog.flatMap(row => Object.entries(row.grades).map(([grade, stock]) => [`${row.color}|${grade}`, Number(stock.bunches)])));
  const items = [];
  const allocations = [];
  const shortages = [];
  for (const item of [...requested].sort((a, b) => (a.color === 'COLORES SURTIDOS') - (b.color === 'COLORES SURTIDOS'))) {
    const price = Number(item.price ?? priceForColor(currentPrices, item.color, item.grade));
    if (!Number.isFinite(price) || price <= 0) throw new Error(`Falta configurar el precio de ${item.grade}.`);
    let needed = item.bunches;
    if (item.color === 'COLORES SURTIDOS') {
      for (const color of assortedColors) {
        const key = `${color}|${item.grade}`;
        const taken = Math.min(needed, remaining.get(key) || 0);
        if (taken) {
          remaining.set(key, (remaining.get(key) || 0) - taken);
          allocations.push({ color, grade: item.grade, bunches: taken });
          needed -= taken;
        }
        if (!needed) break;
      }
    } else {
      const key = `${item.color}|${item.grade}`;
      const taken = Math.min(needed, remaining.get(key) || 0);
      if (taken) {
        remaining.set(key, (remaining.get(key) || 0) - taken);
        allocations.push({ color: item.color, grade: item.grade, bunches: taken });
        needed -= taken;
      }
    }
    const reserved = item.bunches - needed;
    if (reserved) {
      items.push({ color: item.color, grade: item.grade, bunches: reserved, price, subtotal: reserved * price });
    }
    if (needed) shortages.push({ color: item.color, grade: item.grade, requested: item.bunches, reserved, missing: needed, price });
  }
  return { items, allocations, shortages, total: items.reduce((sum, item) => sum + item.subtotal, 0) };
}

function retainUnchangedShortages(shortages, previousItems, nextItems) {
  const previous = new Map(previousItems.map(item => [`${item.color}|${item.grade}`, Number(item.bunches)]));
  const next = new Map(nextItems.map(item => [`${item.color}|${item.grade}`, Number(item.bunches)]));
  return shortages.filter(item => {
    const key = `${item.color}|${item.grade}`;
    return previous.has(key) && next.has(key) && previous.get(key) === next.get(key);
  });
}

function removeChangedShortages(shortages, changes) {
  const changed = new Set(changes.map(item => `${item.color}|${item.grade}`));
  return shortages.filter(item => !changed.has(`${item.color}|${item.grade}`));
}

module.exports = { nextPickupDate, planRecurringOrder, retainUnchangedShortages, removeChangedShortages };
