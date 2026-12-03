function applyVisibleReduction(catalog, reductions, assortedColors) {
  const byKey = new Map(reductions.map(row => [`${row.color}|${row.grade}`, Number(row.bunches)]));
  const result = catalog.map(row => ({ color: row.color, grades: Object.fromEntries(Object.entries(row.grades).map(([grade, stock]) => {
    const hidden = Math.max(0, byKey.get(`${row.color}|${grade}`) || 0);
    return [grade, { ...stock, bunches: Math.max(0, Number(stock.bunches) - hidden) }];
  })) }));
  const assorted = result.find(row => row.color === 'COLORES SURTIDOS');
  if (assorted) for (const grade of Object.keys(assorted.grades)) {
    assorted.grades[grade].bunches = assortedColors.reduce((sum, color) =>
      sum + Number(result.find(row => row.color === color)?.grades[grade]?.bunches || 0), 0);
  }
  return result;
}

function planVisibleReduction(catalog, percent, assortedColor, selection = {}, random = Math.random) {
  if (!Number.isInteger(percent) || percent < 1 || percent > 100) throw new Error('Elige un porcentaje entre 1 y 100.');
  const cells = catalog.flatMap(row => row.color === assortedColor || (selection.color && row.color !== selection.color) ? [] : Object.entries(row.grades)
    .filter(([grade, stock]) => (!selection.grade || grade === selection.grade) && Number(stock.bunches) > 0)
    .map(([grade, stock]) => ({ color: row.color, grade, available: Number(stock.bunches) })));
  const total = cells.reduce((sum, cell) => sum + cell.available, 0);
  const target = Math.round(total * percent / 100);
  const reductions = cells.map(cell => ({ ...cell, bunches: Math.floor(cell.available * percent / 100) }));
  let remaining = target - reductions.reduce((sum, cell) => sum + cell.bunches, 0);
  const candidates = reductions.filter(cell => cell.bunches < cell.available);
  while (remaining > 0 && candidates.length) {
    const index = Math.min(candidates.length - 1, Math.floor(random() * candidates.length));
    candidates[index].bunches += 1;
    remaining -= 1;
    if (candidates[index].bunches === candidates[index].available) candidates.splice(index, 1);
  }
  return { target, reductions: reductions.filter(cell => cell.bunches > 0) };
}

module.exports = { applyVisibleReduction, planVisibleReduction };
