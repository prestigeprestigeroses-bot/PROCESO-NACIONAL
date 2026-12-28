const roseGrades = ['NACIONAL', 'BAJAS', 'NACIONAL GRANEL', 'BAJAS GRANEL'];
const exportGrade = '40';

function priceForColor(prices, color, grade) {
  const legacyOverride = grade === 'BAJAS GRANEL'
    ? prices?.granelColors?.[color] ?? (color === 'ROJOS' ? prices?.red?.[grade] : null)
    : color === 'ROJOS' ? prices?.red?.[grade] : null;
  return Number(prices?.colorPrices?.[grade]?.[color] ?? legacyOverride ?? prices?.[grade]);
}

const priceTier = (color, grade) => `${color}|${grade}`;

module.exports = { roseGrades, exportGrade, priceForColor, priceTier };
