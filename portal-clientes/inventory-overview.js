function buildInventoryOverview(root, reservations, grades, assortedColor, reductions = [], manualStock = []) {
  const cells = new Map();
  for (const row of root) {
    if (row.color === assortedColor || row.color === 'EUCALIPTO') continue;
    for (const grade of grades) {
      if (grade === 'EXPORTACION GRANEL' || grade === 'EUCALIPTO') continue;
      cells.set(`${row.color}|${grade}`, { color: row.color, grade, real: Number(row.grades[grade].bunches), manual: 0, manualActive: false, pending: 0, approved: 0, dispatched: 0, orders: [] });
    }
  }
  for (const reservation of reservations) {
    const cell = cells.get(`${reservation.color}|${reservation.grade}`);
    if (!cell) continue;
    const bunches = Number(reservation.bunches);
    if (reservation.status === 'PENDIENTE') cell.pending += bunches;
    else if (reservation.status === 'DESPACHADO_MANUAL') cell.dispatched += bunches;
    else cell.approved += bunches;
    cell.orders.push({ id: reservation.order_id, name: reservation.name, status: reservation.status, bunches });
  }
  for (const reduction of reductions) {
    const cell = cells.get(`${reduction.color}|${reduction.grade}`);
    if (cell) cell.hidden = Number(reduction.bunches);
  }
  for (const stock of manualStock) {
    const cell = cells.get(`${stock.color}|BAJAS GRANEL`);
    if (cell && stock.active) { cell.manual = Number(stock.bunches); cell.manualActive = true; }
  }
  return [...cells.values()].filter(cell => cell.real || cell.manualActive || cell.pending || cell.approved || cell.dispatched || cell.hidden).map(cell => ({
    ...cell, ...(cell.hidden ? { hidden: cell.hidden } : {}), available: Math.max(0, (cell.manualActive ? cell.manual : cell.real) - cell.pending - cell.approved - (cell.hidden || 0)),
    shortage: Math.max(0, cell.pending + cell.approved - (cell.manualActive ? cell.manual : cell.real))
  }));
}

module.exports = { buildInventoryOverview };
