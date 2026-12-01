const roseGrades = ['NACIONAL', 'BAJAS', 'NACIONAL GRANEL', 'BAJAS GRANEL'];
const exportGrade = '40';

function priceForColor(prices, color, grade) {
  const override = color === 'ROJOS' ? prices?.red?.[grade] : null;
  return Number(override ?? prices?.[grade]);
}

module.exports = { roseGrades, exportGrade, priceForColor };
