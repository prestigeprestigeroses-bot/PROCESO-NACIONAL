const test = require('node:test');
const assert = require('node:assert/strict');
const { applyVisibleReduction, planVisibleReduction } = require('./visible-stock');

const catalog = [
  { color: 'ROJOS', grades: { NACIONAL: { bunches: 10 } } },
  { color: 'BLANCOS', grades: { NACIONAL: { bunches: 5 } } },
  { color: 'COLORES SURTIDOS', grades: { NACIONAL: { bunches: 5 } } }
];

test('reduce un porcentaje del disponible sin duplicar surtidos', () => {
  const plan = planVisibleReduction(catalog, 40, 'COLORES SURTIDOS', {}, () => 0);
  assert.equal(plan.target, 6);
  assert.equal(plan.reductions.reduce((sum, row) => sum + row.bunches, 0), 6);
  const visible = applyVisibleReduction(catalog, plan.reductions, ['BLANCOS']);
  assert.equal(visible[2].grades.NACIONAL.bunches, visible[1].grades.NACIONAL.bunches);
  assert.equal(catalog[0].grades.NACIONAL.bunches, 10);
});

test('no puede retirar más de lo disponible', () => {
  const plan = planVisibleReduction(catalog, 100, 'COLORES SURTIDOS');
  assert.equal(plan.target, 15);
  assert.ok(plan.reductions.every(row => row.bunches <= row.available));
});

test('reduce solo el color y grado elegidos; surtidos refleja el cambio', () => {
  const inventory = [
    { color: 'ROJOS', grades: { NACIONAL: { bunches: 10 }, BAJAS: { bunches: 8 } } },
    { color: 'BLANCOS', grades: { NACIONAL: { bunches: 6 }, BAJAS: { bunches: 4 } } },
    { color: 'COLORES SURTIDOS', grades: { NACIONAL: { bunches: 6 }, BAJAS: { bunches: 4 } } }
  ];
  const plan = planVisibleReduction(inventory, 50, 'COLORES SURTIDOS', { color: 'BLANCOS', grade: 'BAJAS' });
  assert.deepEqual(plan.reductions.map(({ color, grade, bunches }) => ({ color, grade, bunches })),
    [{ color: 'BLANCOS', grade: 'BAJAS', bunches: 2 }]);
  const visible = applyVisibleReduction(inventory, plan.reductions, ['BLANCOS']);
  assert.equal(visible[0].grades.BAJAS.bunches, 8);
  assert.equal(visible[1].grades.NACIONAL.bunches, 6);
  assert.equal(visible[1].grades.BAJAS.bunches, 2);
  assert.equal(visible[2].grades.BAJAS.bunches, 2);
});
