function customerPrices(basePrices, customerName, loginIdentifier) {
  const name = String(customerName || '').trim().replace(/\s+/g, ' ').toUpperCase();
  const user = String(loginIdentifier || '').trim().toUpperCase();
  return user === 'PRESTIGE' || name === 'PRESTIGE' ? { ...basePrices, NACIONAL: 5000 } : basePrices;
}

function planAdditions(requested, previousItems, prices) {
  const previousByKey = new Map(previousItems.map(item => [`${item.color}|${item.grade}`, item]));
  const previousByGrade = new Map();
  for (const item of previousItems) {
    if (!previousByGrade.has(item.grade)) previousByGrade.set(item.grade, Number(item.price_per_bunch));
  }
  const additions = [...requested].map(([key, bunches]) => {
    const [color, grade] = key.split('|');
    const price = Number(previousByGrade.get(grade) ?? prices[grade]);
    if (!Number.isFinite(price) || price <= 0) throw new Error(`Falta configurar el precio de ${grade}.`);
    return { color, grade, bunches, price, subtotal: bunches * price };
  });
  const addedTotal = additions.reduce((sum, item) => sum + item.subtotal, 0);
  return { additions, previousByKey, addedTotal };
}

module.exports = { customerPrices, planAdditions };
