const roseGrades = ['NACIONAL', 'BAJAS', 'NACIONAL GRANEL', 'BAJAS GRANEL'];
const exportGrade = '40';

function priceForColor(prices, color, grade) {
  const override = grade === 'BAJAS GRANEL'
    ? prices?.granelColors?.[color] ?? (color === 'ROJOS' ? prices?.red?.[grade] : null)
    : color === 'ROJOS' ? prices?.red?.[grade] : null;
  return Number(override ?? prices?.[grade]);
}

const priceTier = (color, grade) => `${grade === 'BAJAS GRANEL' ? color : color === 'ROJOS' ? 'ROJOS' : 'OTROS'}|${grade}`;

module.exports = { roseGrades, exportGrade, priceForColor, priceTier };
