const { colorOf, normalizeVariety } = require('../portal-clientes/colors');

function priceLinkedRemissionItems(orderItems, remissionItems, orderId) {
  const remaining = remissionItems.map(item => ({ item, quantity: item.gradeCm === 'HOJA' ? Number(item.stems) : Number(item.bunches) }));
  const priced = [];
  for (const orderItem of [...orderItems].sort((a, b) => (a.color === 'COLORES SURTIDOS') - (b.color === 'COLORES SURTIDOS'))) {
    const grade = orderItem.grade === 'EUCALIPTO' ? 'HOJA' : orderItem.grade;
    const quantity = Number(orderItem.bunches);
    const unitPrice = Number(orderItem.subtotal) / quantity;
    if (!Number.isSafeInteger(quantity) || quantity <= 0 || !Number.isFinite(unitPrice) || unitPrice <= 0) {
      throw new Error(`El pedido #${orderId} tiene un producto sin cantidad o precio válido.`);
    }
    let needed = quantity;
    let assignedSubtotal = 0;
    for (const entry of remaining) {
      if (!needed) break;
      const color = colorOf.get(normalizeVariety(entry.item.variety));
      const matches = entry.item.gradeCm === grade && (grade === 'HOJA'
        ? normalizeVariety(entry.item.variety) === 'EUCALIPTO'
        : orderItem.color === 'COLORES SURTIDOS' ? color && color !== 'ROJOS' : color === orderItem.color);
      if (!matches || !entry.quantity || entry.item.isDonation) continue;
      const taken = Math.min(needed, entry.quantity);
      const lastPart = taken === needed;
      const subtotal = lastPart ? Number(orderItem.subtotal) - assignedSubtotal : Number((taken * unitPrice).toFixed(2));
      const isEucalyptus = grade === 'HOJA';
      priced.push({ ...entry.item, bunches: isEucalyptus ? 0 : taken, stems: isEucalyptus ? taken : taken * Number(entry.item.stemsPerBunch),
        unitPriceBunch: isEucalyptus ? 0 : unitPrice, unitPriceStem: isEucalyptus ? unitPrice : 0, subtotal });
      entry.quantity -= taken;
      needed -= taken;
      assignedSubtotal += subtotal;
    }
    if (needed) throw new Error(`La remisión no cubre todos los productos del pedido #${orderId}. Revisa el color, grado y cantidad.`);
  }
  if (remaining.some(entry => entry.quantity > 0 && (entry.item.gradeCm !== 'HOJA' || normalizeVariety(entry.item.variety) !== 'EUCALIPTO' || entry.item.isDonation))) {
    throw new Error(`La remisión tiene productos adicionales al pedido #${orderId}. Haz una remisión aparte para ellos.`);
  }
  for (const entry of remaining.filter(row => row.quantity > 0)) {
    priced.push({ ...entry.item, bunches: 0, stems: entry.quantity, unitPriceBunch: 0, unitPriceStem: 700, subtotal: entry.quantity * 700, isManualExtra: true });
  }
  return priced;
}

module.exports = { priceLinkedRemissionItems };
