function granelStock(real, manual, active) {
  return active ? manual : real;
}

function targetStock(available, reserved, hidden) {
  return available + reserved + hidden;
}

module.exports = { granelStock, targetStock };
