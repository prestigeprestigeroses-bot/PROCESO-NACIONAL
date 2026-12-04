function manualBalance(manual, baselineReal, currentReal) {
  const registeredSinceBaseline = Math.max(0, currentReal - baselineReal);
  const pendingReconciliation = Math.min(manual, registeredSinceBaseline);
  return { pendingReconciliation, visibleManual: manual - pendingReconciliation };
}

module.exports = { manualBalance };
