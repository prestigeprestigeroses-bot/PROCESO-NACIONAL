const varieties = ['FREEDOM', 'PINK FLOYD', 'MONDIAL', 'HUMMER', 'MOMENTUM', 'CORAL REEF', 'QUICK SAND', 'HILUX', 'CANDLELIGHT', 'DEEP PURPLE', 'SUMMERSAND', 'STAR PLATINUM', 'SHIMMER', 'PINK OHARA', 'WHITE OHARA', 'PINK MONDIAL', 'BLESSING', 'PINK AMARETO', 'TIFFANY', 'YELLOW BIKINI', 'QUEEN BERRY', 'MOODY BLUE', 'SWAN', 'HIGH MAGIC', 'EXPLORER', 'DANCING RED', 'VENDELA'];
// Datos proporcionados para las remisiones. Los números que en la foto dicen «cel» no son documentos.
const knownClientDocuments = [
  ['MAURICIO ANGARITA', 'CC 11.348.643'],
  ['LEON CAPURRO', 'CC 79.239.569'],
  ['LUIS MARTINEZ', 'CC 31.928.441'],
  ['JOSE LOPEZ', 'CC 3202271343'],
  ['JAIRO ACOSTA', 'CC 1075682166'],
  ['DIEGO ACOSTA', 'CC 81.721.097'],
  ['ANIBAL RODRIGUEZ', 'CC 27.970.724'],
  ['FABIO CELIS', 'CC 94702971'],
  ['FABIO CELIZ', 'CC 94702971'],
  ['WILLIAM CHAPARRO', 'CC 1.000.145.743'],
  ['ANDRES NAVARRETE', 'CC 79875314'],
  ['HARVY TAO', 'CC 1070006924'],
  ['RITA OCHOA', 'CC 51.712.615'],
  ['INES MORENO', 'CC 39.742.653'],
  ['BERTHA SANABRIA', 'CC 28.441.549'],
  ['MARIA PAULA SALAS', 'CC 11.340.934'],
  ['DANIELA QUEVEDO', 'CC 1.019.117.495'],
  ['ALICIA GUZMAN', 'CC 20.421.043'],
  ['DISTRIROSAS', 'CC 3.006.723'],
  ['24 FLORES', 'NIT 1032448967'],
  ['24 ROSAS AL DIA', 'NIT 1032448967'],
  ['MONSEÑOR', 'CC 11.201.246']
];
let lastDocumentClientKey = '';
const documentKey = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
function fillClientDocument() {
  const field = $('#remission-client-document');
  const name = documentKey($('#remission-client-name').value);
  if (name === lastDocumentClientKey) return;
  const match = knownClientDocuments.find(([client]) => documentKey(client) === name);
  field.value = match?.[1] || '';
  lastDocumentClientKey = name;
}
const state = { inventory: [], inventoryFingerprint: '', inventoryRefreshPromise: null, inventoryLastSyncedAt: null, inventorySyncError: '', refreshVersion: 0, reconciliationSources: [], adjustments: [], remissions: [], portalOrders: [], historyRows: [], historyHasMore: false, historyVersion: 0, historyLoading: false, prices: [], portalPrices: {}, transfers: [], gradeTransfers: [], waste: [], priceDrafts: [], editingPriceClientKey: null, expandedPriceClients: new Set(), selectedPriceGrades: new Map(), lines: [], activeRemission: null, editingDocumentPrices: false, reportsUnlocked: false, reportRows: [], wasteReport: [], movementsReport: { adjustments: [], transfers: [], gradeTransfers: [] }, inventoryReport: null, reportRange: '', stepGrade: 'ALL', config: {}, totals: {}, activeView: 'dashboard', selectedDate: '', selectedGrade: 'ALL' };
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const money = value => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', currencyDisplay: 'code', maximumFractionDigits: 0 }).format(Number(value || 0));
const number = value => new Intl.NumberFormat('es-CO').format(Number(value || 0));
const bunchLabel = value => `${number(value)} ${Number(value) === 1 ? 'ramo' : 'ramos'}`;
const shortDate = value => new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium' }).format(new Date(value));
const dateTime = value => new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
const inventoryDate = value => new Intl.DateTimeFormat('es-CO', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}T12:00:00Z`));
const escapeHtml = value => String(value ?? '').replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[char]);

async function api(url, options = {}) {
  const response = await fetch(url, { headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }, ...options });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && url !== '/api/auth/login') showLogin();
  if (!response.ok) throw new Error(data.error || 'No fue posible completar la operación.');
  return data;
}

function showLogin() {
  $('#login-screen').classList.remove('is-hidden');
  $('#app-shell').classList.add('is-hidden');
}

async function showApp() {
  $('#login-screen').classList.add('is-hidden');
  $('#app-shell').classList.remove('is-hidden');
  $('#today-label').textContent = new Intl.DateTimeFormat('es-CO', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date());
  await refreshAll();
}

async function refreshAll() {
  const version = ++state.refreshVersion;
  const fresh = { cache: 'no-store' };
  const inventoryRefresh = refreshInventory().catch(() => false);
  const shortageRefresh = refreshPortalShortages().catch(() => false);
  const ordersRefresh = ['orders', 'new-remission'].includes(state.activeView) ? refreshPortalOrders().catch(() => false) : Promise.resolve();
  const results = await Promise.allSettled([api('/api/dashboard', fresh), api('/api/config', fresh), api('/api/price-lists', fresh), api('/api/export-transfers', fresh), api('/api/inventory/reconciliation', fresh), api('/api/inventory/waste', fresh), api('/api/inventory/grade-transfers', fresh), api('/api/portal-prices', fresh)]);
  await Promise.all([inventoryRefresh, shortageRefresh, ordersRefresh]);
  if (version !== state.refreshVersion) return;
  const [dashboard, config, prices, transfers, reconciliation, waste, gradeTransfers, portalPrices] = results;
  if (dashboard.status === 'fulfilled') { state.remissions = dashboard.value.remissions; state.totals = dashboard.value.totals; renderDashboard(); }
  if (config.status === 'fulfilled') state.config = config.value;
  if (prices.status === 'fulfilled') { state.prices = normalizePriceList(prices.value); renderPrices(); }
  if (portalPrices.status === 'fulfilled') { state.portalPrices = portalPrices.value; renderActivePortalPrices(); renderLinkedOrderGuide(); }
  if (transfers.status === 'fulfilled') { state.transfers = transfers.value; renderTransfers(); }
  if (reconciliation.status === 'fulfilled') { state.reconciliationSources = reconciliation.value.sources; state.adjustments = reconciliation.value.adjustments; renderReconciliation(); }
  if (waste.status === 'fulfilled') { state.waste = waste.value; renderWaste(); }
  if (gradeTransfers.status === 'fulfilled') { state.gradeTransfers = gradeTransfers.value; renderGradeTransfers(); }
}

function renderInventorySyncStatus() {
  const time = state.inventoryLastSyncedAt ? new Intl.DateTimeFormat('es-CO', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(state.inventoryLastSyncedAt) : null;
  const message = state.inventorySyncError ? `No se pudo actualizar el inventario. ${time ? `Última actualización correcta: ${time}.` : 'No hay datos confirmados.'} Se reintentará automáticamente.` : time ? `Inventario actualizado a las ${time}.` : 'Consultando inventario...';
  for (const element of [$('#inventory-sync-status'), $('#remission-sync-status')]) { element.textContent = message; element.classList.toggle('is-error', Boolean(state.inventorySyncError)); }
}

let shortageFingerprint = '';
const portalGradeNames = { NACIONAL: 'Nacional bonchado', BAJAS: 'Bajas bonchadas', 'NACIONAL GRANEL': 'Nacional granel', 'BAJAS GRANEL': 'Bajas granel', '40': 'Exportación 40 cm', EUCALIPTO: 'Eucalipto' };
async function refreshPortalShortages() {
  const result = await api('/api/inventory/portal-shortages', { cache: 'no-store' });
  const shortages = result.enabled ? result.shortages : [];
  const fingerprint = JSON.stringify(shortages);
  if (fingerprint === shortageFingerprint) return;
  shortageFingerprint = fingerprint;
  const alert = $('#portal-shortage-alert');
  alert.classList.toggle('is-hidden', shortages.length === 0);
  if (!shortages.length) { alert.open = true; return; }
  const total = shortages.reduce((sum, item) => sum + Number(item.shortage), 0);
  $('#portal-shortage-total').textContent = `Faltan ${bunchLabel(total)} · ${shortages.length} ${shortages.length === 1 ? 'categoría' : 'categorías'}`;
  $('#portal-shortage-list').innerHTML = shortages.map(item => {
    return `<li><strong>${escapeHtml(item.color)} · ${escapeHtml(portalGradeNames[item.grade] || item.grade)}</strong><span>${bunchLabel(item.shortage)} por ingresar</span></li>`;
  }).join('');
}

let portalOrdersFingerprint = '';
function renderPortalOrderPicker(enabled = true) {
  const picker = $('#portal-order-id');
  const selected = picker.value;
  const approved = state.portalOrders.filter(order => order.status === 'APROBADO');
  picker.replaceChildren(new Option('Sin pedido del portal', ''), ...approved.map(order => new Option(`#${order.id} · ${order.name} · ${order.pickupDate || 'Sin fecha'}`, String(order.id))));
  if (selected && !approved.some(order => String(order.id) === selected)) picker.add(new Option(`#${selected} · ya no disponible`, selected));
  picker.disabled = !enabled || (!approved.length && !selected);
  if (selected) picker.value = selected;
  const order = approved.find(item => String(item.id) === picker.value);
  $('#linked-order-summary').textContent = order
    ? `Pedido #${order.id} de ${order.name}: ${order.items.map(item => `${item.color} · ${portalGradeNames[item.grade] || item.grade}: ${item.bunches} × ${money(item.pricePerBunch)}`).join('; ')}. La remisión debe cubrir todo el pedido.`
    : selected ? `El pedido #${selected} ya no está disponible. Selecciona otro antes de finalizar.` : enabled ? 'Selecciona un pedido para cerrarlo y liberar su reserva al finalizar esta remisión.' : 'Los pedidos estarán disponibles cuando ambos sistemas usen el mismo PostgreSQL.';
  renderLinkedOrderGuide();
}
function portalOrderQuantities(order) {
  return order.items.reduce((totals, item) => {
    if (item.grade === 'EUCALIPTO') totals.stems += Number(item.bunches);
    else totals.bunches += Number(item.bunches);
    return totals;
  }, { bunches: 0, stems: 0 });
}
async function refreshPortalOrders() {
  const status = $('#portal-orders-status');
  const result = await api('/api/portal/orders', { cache: 'no-store' });
  if (!result.enabled) {
    status.textContent = 'Los pedidos estarán disponibles cuando este sistema y el portal usen el mismo PostgreSQL.';
    state.portalOrders = [];
    renderPortalOrderPicker(false);
    $('#portal-orders-list').replaceChildren();
    portalOrdersFingerprint = '';
    return;
  }
  const orders = result.orders;
  state.portalOrders = orders;
  status.textContent = `${orders.length} ${orders.length === 1 ? 'pedido activo' : 'pedidos activos'} · se actualiza automáticamente`;
  const todayParts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map(part => [part.type, part.value]));
  const today = `${todayParts.year}-${todayParts.month}-${todayParts.day}`;
  const fingerprint = JSON.stringify([today, orders]);
  if (fingerprint === portalOrdersFingerprint) return;
  portalOrdersFingerprint = fingerprint;
  renderPortalOrderPicker();
  const container = $('#portal-orders-list');
  const openDays = new Set([...container.querySelectorAll('details[open]')].map(day => day.dataset.date));
  const days = new Map();
  for (const order of orders) {
    const date = order.pickupDate || 'sin-fecha';
    if (!days.has(date)) days.set(date, []);
    days.get(date).push(order);
  }
  container.innerHTML = [...days].map(([date, dayOrders], index) => {
    const label = date === 'sin-fecha' ? 'Sin fecha de recogida' : new Intl.DateTimeFormat('es-CO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));
    const todayClass = date === today ? 'portal-order-day--today' : 'portal-order-day--other';
    const dayTotals = dayOrders.reduce((totals, order) => {
      const quantities = portalOrderQuantities(order);
      totals.bunches += quantities.bunches;
      totals.stems += quantities.stems;
      totals.price += Number(order.total);
      return totals;
    }, { bunches: 0, stems: 0, price: 0 });
    const dayQuantity = `${bunchLabel(dayTotals.bunches)}${dayTotals.stems ? ` · ${number(dayTotals.stems)} tallos de eucalipto` : ''}`;
    const cards = dayOrders.map(order => {
      const byGrade = new Map();
      for (const item of order.items) {
        if (!byGrade.has(item.grade)) byGrade.set(item.grade, []);
        byGrade.get(item.grade).push(item);
      }
      const products = [...byGrade].map(([grade, items]) => `<section class="portal-order-grade"><h4>${escapeHtml(portalGradeNames[grade] || grade)}</h4><ul>${items.map(item => `<li><span>${escapeHtml(item.color)}</span><strong>${number(item.bunches)} ${grade === 'EUCALIPTO' ? (Number(item.bunches) === 1 ? 'tallo' : 'tallos') : (Number(item.bunches) === 1 ? 'ramo' : 'ramos')}</strong></li>`).join('')}</ul></section>`).join('');
      const hour = order.pickupHour == null ? '' : ` · ${String(order.pickupHour).padStart(2, '0')}:00`;
      const quantities = portalOrderQuantities(order);
      return `<article class="portal-order-card"><header><div><strong>Pedido #${number(order.id)} · ${escapeHtml(order.name)}</strong><small>${escapeHtml(order.phone)}${hour}</small></div><span class="portal-order-status">${escapeHtml(order.status)}</span></header><div class="portal-order-products">${products || '<p>Sin productos registrados.</p>'}</div>${order.notes ? `<p class="portal-order-notes"><strong>Observaciones:</strong> ${escapeHtml(order.notes)}</p>` : ''}<div class="portal-order-totals"><strong>${bunchLabel(quantities.bunches)}${quantities.stems ? ` · ${number(quantities.stems)} tallos de eucalipto` : ''}</strong><strong>Total estimado: ${money(order.total)}</strong></div>${order.status === 'APROBADO' ? `<button class="button button--primary portal-order-remission" type="button" data-remit-order="${number(order.id)}">Crear remisión para este pedido</button>` : ''}</article>`;
    }).join('');
    return `<details class="portal-order-day ${todayClass}" data-date="${escapeHtml(date)}" ${openDays.has(date) || (!openDays.size && index === 0) ? 'open' : ''}><summary><strong>${date === today ? 'HOY · ' : ''}${escapeHtml(label)}</strong><span>${dayOrders.length} ${dayOrders.length === 1 ? 'pedido' : 'pedidos'} · ${dayQuantity} · ${money(dayTotals.price)}</span></summary><div class="portal-order-cards">${cards}</div></details>`;
  }).join('') || '<p class="portal-orders-empty">No hay pedidos pendientes ni aprobados.</p>';
}

async function refreshInventory() {
  if (state.inventoryRefreshPromise) return state.inventoryRefreshPromise;
  const operation = (async () => {
    try {
      const rows = await api('/api/inventory', { cache: 'no-store' });
      const changed = applyInventory(rows);
      state.inventoryLastSyncedAt = new Date();
      state.inventorySyncError = '';
      renderInventorySyncStatus();
      renderDashboard(); renderInventory(); renderReconciliation(); renderTransfers(); renderWaste(); renderGradeTransfers();
      return changed;
    } catch (error) {
      state.inventorySyncError = error.message;
      renderInventorySyncStatus();
      throw error;
    }
  })();
  state.inventoryRefreshPromise = operation;
  try { return await operation; } finally { state.inventoryRefreshPromise = null; }
}

function applyInventory(rows) {
  const fingerprint = JSON.stringify(rows.map(row => [row.key, row.bunches, row.stems]));
  if (fingerprint === state.inventoryFingerprint) return false;
  state.inventory = rows;
  state.inventoryFingerprint = fingerprint;
  renderVarietyOptions();
  return true;
}

function normalizePriceList(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.prices)) return value.prices;
  if (Array.isArray(value?.data)) return value.data;
  return [];
}

function dateFilteredInventory() {
  return state.inventory.filter(item => {
    const matchesDate = !state.selectedDate || item.date === state.selectedDate;
    const matchesGrade = state.selectedGrade === 'ALL' || item.gradeCm === state.selectedGrade;
    return matchesDate && matchesGrade;
  });
}

function groupedInventory(rows) {
  const groups = new Map();
  rows.forEach(item => {
    const key = `${clientKey(item.variety)}|${item.gradeCm}`;
    const group = groups.get(key) || { variety: item.variety, gradeCm: item.gradeCm, bunches: 0, stems: 0 };
    group.bunches += Number(item.bunches || 0);
    group.stems += Number(item.stems || 0);
    groups.set(key, group);
  });
  return [...groups.values()].map(item => ({ ...item, stemsPerBunch: item.bunches ? item.stems / item.bunches : 0 })).sort((a, b) => a.variety.localeCompare(b.variety) || a.gradeCm.localeCompare(b.gradeCm));
}

function renderDashboard(totals = state.totals) {
  const visibleInventory = dateFilteredInventory();
  $('#metric-varieties').textContent = number(new Set(visibleInventory.map(item => item.variety)).size);
  $('#metric-bunches').textContent = number(visibleInventory.reduce((sum, item) => sum + item.bunches, 0));
  $('#metric-stems').textContent = number(visibleInventory.reduce((sum, item) => sum + item.stems, 0));
  $('#metric-sales').textContent = money(totals.todaySales);
  $('#dashboard-inventory').innerHTML = groupedInventory(visibleInventory).slice(0, 7).map(item => `<tr>
    <td><div class="variety-cell">${escapeHtml(item.variety)}</div></td>
    <td><span class="grade-chip">${escapeHtml(item.gradeCm)}</span></td><td class="quantity">${number(item.stemsPerBunch)}</td>
    <td class="quantity">${number(item.bunches)}</td><td class="quantity">${number(item.stems)}</td>
  </tr>`).join('') || '<tr><td colspan="5">No hay ramos disponibles en los grados del inventario.</td></tr>';
  $('#dashboard-remissions').innerHTML = state.remissions.slice(0, 6).map(item => `<button class="activity-item text-button" data-remission-action="${statusMeta(item.status).action}" data-remission-id="${item.id}">
    <span class="activity-icon">↗</span><span><strong>${escapeHtml(item.clientName)}</strong><span>${item.status === 'ANULADA' ? 'ANULADA' : escapeHtml(item.remissionNumber || 'Pendiente')} · ${statusMeta(item.status).label}</span></span><b class="activity-amount">${item.status === 'FINALIZADA' ? money(item.total) : bunchLabel(item.requestedBunches)}</b>
  </button>`).join('') || '<div class="empty-state"><strong>Aún no hay salidas</strong><span>La actividad aparecerá aquí.</span></div>';
}

function renderInventory() {
  const query = ($('#inventory-search').value || '').toLowerCase();
  const sourceRows = dateFilteredInventory().filter(item => `${item.date} ${item.variety} ${item.gradeCm}`.toLowerCase().includes(query));
  const rows = groupedInventory(sourceRows);
  $('#inventory-body').innerHTML = rows.map(item => `<tr>
    <td><div class="variety-cell">${escapeHtml(item.variety)}</div></td>
    <td><span class="grade-chip">${escapeHtml(item.gradeCm)}</span></td><td class="quantity">${number(item.stemsPerBunch)}</td>
    <td class="quantity">${number(item.bunches)}</td><td class="quantity">${number(item.stems)}</td>
  </tr>`).join('');
  $('#inventory-empty').classList.toggle('is-hidden', rows.length > 0);
  $('#stock-summary').textContent = `${number(rows.reduce((sum, row) => sum + row.bunches, 0))} ramos · ${number(rows.reduce((sum, row) => sum + row.stems, 0))} tallos`;
}

function renderReconciliation() {
  const gradeSelect = $('#reconcile-grade');
  const varietySelect = $('#reconcile-variety');
  const grades = [...new Set(state.reconciliationSources.map(row => row.gradeCm))].sort();
  const selectedGrade = gradeSelect.value;
  gradeSelect.innerHTML = '<option value="">Seleccione un grado</option>' + grades.map(grade => `<option value="${escapeHtml(grade)}">${escapeHtml(grade)}</option>`).join('');
  gradeSelect.value = selectedGrade;
  const varietiesInGrade = [...new Set(state.reconciliationSources.filter(row => row.gradeCm === gradeSelect.value).map(row => row.variety))].sort();
  const selectedVariety = varietySelect.value;
  varietySelect.innerHTML = '<option value="">Seleccione una variedad</option>' + varietiesInGrade.map(variety => `<option value="${escapeHtml(variety)}">${escapeHtml(variety)}</option>`).join('');
  varietySelect.value = selectedVariety;
  updateReconciliationDifference();
  const history = new Map();
  for (const row of state.adjustments) {
    const key = row.batchId || `legacy-${row.id}`;
    if (!history.has(key)) history.set(key, { ...row, lots: 0 });
    else {
      const entry = history.get(key);
      entry.beforeBunches += row.beforeBunches;
      entry.countedBunches += row.countedBunches;
      entry.deltaBunches += row.deltaBunches;
    }
    history.get(key).lots++;
  }
  $('#reconcile-history-body').innerHTML = [...history.values()].map(row => `<tr><td>${dateTime(row.createdAt)}</td><td><strong>${escapeHtml(row.variety)}</strong><br>${escapeHtml(row.gradeCm)}${row.batchId ? ` · ${number(row.lots)} ${row.lots === 1 ? 'lote' : 'lotes'}` : ` · ${inventoryDate(row.date)} · ${number(row.stemsPerBunch)} tallos/ramo`}</td><td>${number(row.groupBeforeBunches ?? row.beforeBunches)}</td><td><strong>${number(row.groupCountedBunches ?? row.countedBunches)}</strong></td><td>${row.deltaBunches > 0 ? '+' : ''}${number(row.deltaBunches)}</td><td><strong>${escapeHtml(row.responsible)}</strong><br>${escapeHtml(row.reason)}${row.cancellationReason ? `<br><small>Anulación: ${escapeHtml(row.cancellationReason)}</small>` : ''}</td><td>${row.canceledAt ? '<span class="workflow-status workflow-status--canceled">Anulado</span>' : '<span class="workflow-status workflow-status--done">Vigente</span>'}</td><td>${row.canceledAt ? '' : `<button class="small-button small-button--danger" type="button" data-cancel-adjustment="${row.id}">Anular</button>`}</td></tr>`).join('');
  $('#reconcile-history-empty').classList.toggle('is-hidden', state.adjustments.length > 0);
}

function updateReconciliationDifference() {
  const grade = $('#reconcile-grade').value;
  const variety = $('#reconcile-variety').value;
  const total = state.reconciliationSources.filter(row => row.gradeCm === grade && row.variety === variety).reduce((sum, row) => sum + Number(row.bunches), 0);
  $('#reconcile-current').value = grade && variety ? total : '';
  const countedValue = $('#reconcile-counted').value;
  if (!grade || !variety) return $('#reconcile-difference').textContent = 'Seleccione grado y variedad para comparar el conteo.';
  if (countedValue === '') return $('#reconcile-difference').textContent = `Sistema: ${number(total)} ramos. Ingrese el conteo físico.`;
  const difference = Number(countedValue) - total;
  $('#reconcile-difference').textContent = difference === 0 ? 'Sin diferencia: no hace falta registrar un ajuste.' : `Diferencia: ${difference > 0 ? '+' : ''}${number(difference)} ramos (${difference > 0 ? 'aumentará' : 'disminuirá'} el inventario).`;
}

function renderTransfers() {
  const available = groupedInventory(state.inventory.filter(row => row.gradeCm === 'BAJAS'));
  const select = $('#transfer-variety');
  const selected = select.value;
  select.innerHTML = '<option value="">Seleccione una variedad</option>' + available.map(row => `<option value="${escapeHtml(row.variety)}">${escapeHtml(row.variety)} · ${number(row.bunches)} ramos disponibles</option>`).join('');
  select.value = selected;
  $('#transfer-history-body').innerHTML = state.transfers.map(row => `<tr><td>${dateTime(row.createdAt)}</td><td><strong>${escapeHtml(row.variety)}</strong></td><td>${number(row.bunches)}</td><td>${number(row.stems)}</td><td>${escapeHtml(row.responsible)}</td><td>${escapeHtml(row.reason)}</td><td>${row.canceledAt ? '<span class="workflow-status workflow-status--canceled">Anulado</span>' : '<span class="workflow-status workflow-status--done">Registrado</span>'}</td><td>${row.canceledAt ? '' : `<button class="small-button small-button--danger" type="button" data-cancel-transfer="${row.id}">Anular</button>`}</td></tr>`).join('');
  $('#transfer-history-empty').classList.toggle('is-hidden', state.transfers.length > 0);
}

function renderGradeTransfers() {
  const fromGrade = $('#grade-transfer-from').value;
  const select = $('#grade-transfer-variety');
  const selected = select.value;
  const available = groupedInventory(state.inventory.filter(row => row.gradeCm === fromGrade && row.bunches > 0));
  select.innerHTML = '<option value="">Seleccione una variedad</option>' + available.map(row => `<option value="${escapeHtml(row.variety)}">${escapeHtml(row.variety)} · ${number(row.bunches)} ramos disponibles</option>`).join('');
  select.value = selected;
  const batches = new Map();
  state.gradeTransfers.forEach(row => {
    const entry = batches.get(row.batchId) || { ...row, bunches: 0, stems: 0, lots: [] };
    entry.bunches += row.bunches; entry.stems += row.stems;
    entry.lots.push(`${inventoryDate(row.date)} · ${number(row.bunches)} ramos de ${number(row.stemsPerBunch)} tallos`);
    batches.set(row.batchId, entry);
  });
  $('#grade-transfer-history-body').innerHTML = [...batches.values()].map(row => `<tr><td>${dateTime(row.createdAt)}</td><td><strong>${escapeHtml(row.variety)}</strong></td><td>${escapeHtml(row.fromGrade)} → ${escapeHtml(row.toGrade)}</td><td>${row.lots.map(escapeHtml).join('<br>')}</td><td>${number(row.bunches)}</td><td>${number(row.stems)}</td><td>${escapeHtml(row.responsible)}</td><td>${escapeHtml(row.reason)}</td></tr>`).join('');
  $('#grade-transfer-history-empty').classList.toggle('is-hidden', batches.size > 0);
}

function renderWaste() {
  const gradeSelect = $('#waste-grade');
  const groups = groupedInventory(state.inventory.filter(row => row.bunches > 0));
  const selectedGrade = gradeSelect.value;
  gradeSelect.innerHTML = '<option value="">Seleccione un grado</option>' + [...new Set(groups.map(row => row.gradeCm))].sort().map(grade => `<option value="${escapeHtml(grade)}">${escapeHtml(grade)}</option>`).join('');
  gradeSelect.value = selectedGrade;
  const select = $('#waste-source');
  const selected = select.value;
  select.innerHTML = '<option value="">Seleccione una variedad</option>' + groups.filter(row => row.gradeCm === gradeSelect.value).map(row => `<option value="${escapeHtml(JSON.stringify([row.variety, row.gradeCm]))}">${escapeHtml(row.variety)} · ${number(row.bunches)} ${row.bunches === 1 ? 'ramo disponible' : 'ramos disponibles'}</option>`).join('');
  select.value = selected;
  const history = new Map();
  state.waste.forEach(row => {
    const key = row.batchId || `legacy-${row.id}`;
    const entry = history.get(key) || { ...row, bunches: 0, stems: 0, lots: [] };
    entry.bunches += row.bunches; entry.stems += row.stems;
    entry.lots.push(`${inventoryDate(row.date)} · ${number(row.bunches)} ${row.bunches === 1 ? 'ramo' : 'ramos'} de ${number(row.stemsPerBunch)} tallos`);
    history.set(key, entry);
  });
  $('#waste-history-body').innerHTML = [...history.values()].map(row => `<tr><td>${dateTime(row.createdAt)}</td><td><strong>${escapeHtml(row.variety)} · ${escapeHtml(row.gradeCm)}</strong><br><small>${row.lots.map(escapeHtml).join('<br>')}</small></td><td>${number(row.bunches)}</td><td>${number(row.stems)}</td><td>${escapeHtml(row.responsible)}</td><td>${escapeHtml(row.reason)}${row.cancellationReason ? `<br><small>Anulación: ${escapeHtml(row.cancellationReason)}</small>` : ''}</td><td>${row.canceledAt ? '<span class="workflow-status workflow-status--canceled">Anulado</span>' : '<span class="workflow-status workflow-status--done">Descontado</span>'}</td><td>${row.canceledAt ? '' : `<button class="small-button small-button--danger" type="button" data-cancel-waste="${row.id}">Anular</button>`}</td></tr>`).join('');
  $('#waste-history-empty').classList.toggle('is-hidden', state.waste.length > 0);
}

function renderVarietyOptions() {
  const groups = remissionVarietyGroups();
  const selected = $('#line-variety').value;
  const pickerOpen = $('#line-variety-picker').classList.contains('is-open');
  const pickerScroll = $('#line-variety-picker .variety-picker-menu')?.scrollTop || 0;
  $('#line-variety').innerHTML = '<option value="">Seleccione una variedad</option>' + groups.map(group => `<option value="${escapeHtml(group.key)}">${escapeHtml(group.variety)} · ${group.availableBunches} ${group.availableBunches === 1 ? 'ramo disponible' : 'ramos disponibles'}</option>`).join('') + (groups.length ? '' : '<option disabled>Sin inventario para este grado</option>');
  $('#line-variety').value = selected;
  renderVarietyPicker(groups);
  $('#line-variety-picker').classList.toggle('is-open', pickerOpen);
  $('#line-variety-picker .variety-picker-trigger').setAttribute('aria-expanded', String(pickerOpen));
  if (pickerOpen) $('#line-variety-picker .variety-picker-menu').scrollTop = pickerScroll;
  renderStockPreview();
  renderLinkedOrderGuide();
}

async function refreshRemissionInventory(showMessage = false) {
  const button = $('#refresh-remission-inventory');
  button.disabled = true;
  try {
    const changed = await refreshInventory();
    if (showMessage) toast(changed ? 'Aparecieron nuevas existencias en la lista de variedades.' : 'Inventario al día; la remisión en curso se conserva.');
  } catch (error) {
    if (showMessage) toast(error.message);
  } finally {
    button.disabled = false;
  }
}

function remissionVarietyGroups() {
  const groups = new Map();
  state.inventory.filter(item => state.stepGrade === 'ALL' || item.gradeCm === state.stepGrade).forEach(item => {
    const key = clientKey(item.variety);
    const used = state.lines.filter(line => (line.sourceKey || line.key) === item.key).reduce((sum, line) => sum + line.bunches, 0);
    const group = groups.get(key) || { key, variety: item.variety, availableBunches: 0, grades: new Map() };
    const available = Math.max(0, Number(item.bunches) - used);
    group.availableBunches += available;
    group.grades.set(item.gradeCm, (group.grades.get(item.gradeCm) || 0) + available);
    groups.set(key, group);
  });
  return [...groups.values()].sort((a, b) => a.variety.localeCompare(b.variety));
}

function renderVarietyPicker(rows) {
  const select = $('#line-variety');
  const selected = rows.find(item => item.key === select.value);
  const description = group => [...group.grades.entries()].map(([grade, bunches]) => `${grade}: ${bunches}`).join(' · ');
  const label = selected ? `<strong>${escapeHtml(selected.variety)}</strong><span>${description(selected)} · ${selected.availableBunches} ${selected.availableBunches === 1 ? 'ramo disponible' : 'ramos disponibles'}</span>` : '<span>Seleccione una variedad</span>';
  $('#line-variety-picker').innerHTML = `<button class="variety-picker-trigger" type="button" aria-expanded="false">${label}<b>⌄</b></button><div class="variety-picker-menu"><button type="button" class="variety-picker-option" data-line-variety-option=""><span>Seleccione una variedad</span></button>${rows.map(item => `<button type="button" class="variety-picker-option${item.availableBunches === 0 ? ' is-used' : ''}" data-line-variety-option="${escapeHtml(item.key)}" ${item.availableBunches === 0 ? 'disabled' : ''}><strong>${escapeHtml(item.variety)}</strong><span>${item.availableBunches === 0 ? 'Usada completamente en esta remisión' : `${description(item)} · ${item.availableBunches} ${item.availableBunches === 1 ? 'ramo disponible' : 'ramos disponibles'}`}</span></button>`).join('')}</div>`;
}

function renderStockPreview() {
  const item = remissionVarietyGroups().find(row => row.key === $('#line-variety').value);
  if (!item) return $('#line-stock-preview').textContent = 'Seleccione una variedad para ver su disponibilidad.';
  $('#line-stock-preview').innerHTML = `<strong>${escapeHtml(item.variety)}</strong><span>${[...item.grades.entries()].map(([grade, bunches]) => `${escapeHtml(grade)}: <b>${number(bunches)} ramos</b>`).join(' · ')} · <b>${number(item.availableBunches)} ramos disponibles</b></span>`;
}

function linkedOrderProgress(order) {
  const supplied = new Map();
  for (const line of state.lines) {
    if (line.isDonation) continue;
    const grade = line.gradeCm === 'HOJA' ? 'EUCALIPTO' : line.gradeCm;
    const color = grade === 'EUCALIPTO' ? 'EUCALIPTO' : state.portalPrices.colors?.[clientKey(line.variety)];
    if (!color) continue;
    const key = `${color}|${grade}`;
    supplied.set(key, (supplied.get(key) || 0) + Number(grade === 'EUCALIPTO' ? line.stems : line.bunches));
  }
  const missing = new Array(order.items.length).fill(0);
  for (const [index, item] of order.items.entries()) {
    if (item.color === 'COLORES SURTIDOS') continue;
    const key = `${item.color}|${item.grade}`;
    const used = Math.min(Number(item.bunches), supplied.get(key) || 0);
    supplied.set(key, (supplied.get(key) || 0) - used);
    missing[index] = Number(item.bunches) - used;
  }
  for (const [index, item] of order.items.entries()) {
    if (item.color !== 'COLORES SURTIDOS') continue;
    let needed = Number(item.bunches);
    for (const [key, available] of supplied) {
      const [color, grade] = key.split('|');
      if (color === 'ROJOS' || grade !== item.grade || !available) continue;
      const used = Math.min(needed, available);
      supplied.set(key, available - used);
      needed -= used;
      if (!needed) break;
    }
    missing[index] = needed;
  }
  return missing;
}

function linkedOrderVarieties(item, replacingLineIndex = -1) {
  const groups = new Map();
  for (const source of state.inventory) {
    if (source.gradeCm !== item.grade) continue;
    const color = state.portalPrices.colors?.[clientKey(source.variety)];
    if (item.color === 'COLORES SURTIDOS' ? !color || color === 'ROJOS' : color !== item.color) continue;
    const used = state.lines.filter((line, index) => index !== replacingLineIndex && (line.sourceKey || line.key) === source.key).reduce((sum, line) => sum + Number(line.bunches), 0);
    const available = Math.max(0, Number(source.bunches) - used);
    if (!available) continue;
    const key = clientKey(source.variety);
    const group = groups.get(key) || { key, variety: source.variety, color, available: 0 };
    group.available += available;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => a.variety.localeCompare(b.variety));
}

function linkedOrderAssignedLines(item) {
  return state.lines.map((line, index) => ({ line, index })).filter(({ line }) => {
    if (line.isDonation || line.gradeCm !== item.grade) return false;
    const color = state.portalPrices.colors?.[clientKey(line.variety)];
    return item.color === 'COLORES SURTIDOS' ? Boolean(color && color !== 'ROJOS') : color === item.color;
  });
}

function renderLinkedOrderGuide() {
  const guide = $('#linked-order-guide');
  const order = state.portalOrders.find(item => String(item.id) === $('#portal-order-id').value);
  guide.classList.toggle('is-hidden', !order);
  if (!order) { guide.replaceChildren(); return; }
  const selected = new Map([...guide.querySelectorAll('select[data-guide-index]')].map(select => [select.dataset.guideIndex, select.value]));
  const quantities = new Map([...guide.querySelectorAll('input[data-guide-index]')].map(input => [input.dataset.guideIndex, input.value]));
  const replacements = new Map([...guide.querySelectorAll('select[data-guide-replace]')].map(select => [select.dataset.guideReplace, select.value]));
  const editedQuantities = new Map([...guide.querySelectorAll('input[data-guide-quantity]')].map(input => [input.dataset.guideQuantity, input.value]));
  const openEditors = new Set([...guide.querySelectorAll('details[data-guide-editor][open]')].map(editor => editor.dataset.guideEditor));
  const missing = linkedOrderProgress(order);
  const remaining = missing.reduce((sum, value) => sum + value, 0);
  guide.innerHTML = `<div class="linked-order-guide-head"><div><strong>Completa el pedido #${number(order.id)}</strong><p>Selecciona las variedades que entregarás en cada color y categoría.</p></div><span class="linked-order-guide-count ${remaining ? '' : 'is-complete'}">${remaining ? `${bunchLabel(remaining)} por asignar` : 'Pedido completo'}</span></div><div class="linked-order-guide-rows">${order.items.map((item, index) => {
    const pending = missing[index];
    const label = `${item.color} · ${portalGradeNames[item.grade] || item.grade}`;
    if (!['NACIONAL', 'BAJAS', 'NACIONAL GRANEL', 'BAJAS GRANEL'].includes(item.grade)) return `<div class="linked-order-guide-row"><div><strong>${escapeHtml(label)}</strong><span>${bunchLabel(item.bunches)} pedidos · ${pending ? `${bunchLabel(pending)} pendientes` : 'Completo'}</span></div><p>Agrega este producto en la sección ${item.grade === 'EUCALIPTO' ? 'Eucalipto' : 'Ramos de exportación'} de abajo.</p></div>`;
    const options = linkedOrderVarieties(item);
    const assigned = linkedOrderAssignedLines(item);
    const previous = selected.get(String(index));
    const status = `${bunchLabel(item.bunches)} pedidos · ${pending ? `${bunchLabel(pending)} pendientes` : 'Completo'}`;
    const heading = assigned.length ? `<details class="linked-order-guide-editor" data-guide-editor="${index}" ${openEditors.has(String(index)) ? 'open' : ''}><summary><strong>${escapeHtml(label)}</strong><span>${status} · <b>Modificar variedad o cantidad</b></span></summary><div class="linked-order-guide-assigned">${assigned.map(({ line, index: lineIndex }) => {
      const choices = linkedOrderVarieties(item, lineIndex);
      const currentKey = clientKey(line.variety);
      if (!choices.some(choice => choice.key === currentKey)) choices.unshift({ key: currentKey, variety: line.variety, available: 0 });
      const requestedKey = replacements.get(String(lineIndex));
      const chosenKey = choices.some(choice => choice.key === requestedKey) ? requestedKey : currentKey;
      const selectedChoice = choices.find(choice => choice.key === chosenKey);
      const max = Math.min(selectedChoice.available, Number(line.bunches) + pending);
      return `<div class="linked-order-guide-assigned-row"><label>Variedad<select data-guide-replace="${lineIndex}" aria-label="Cambiar variedad de ${escapeHtml(label)}">${choices.map(choice => `<option value="${escapeHtml(choice.key)}" data-available="${choice.available}" ${choice.key === chosenKey ? 'selected' : ''}>${escapeHtml(choice.variety)} · ${number(choice.available)} disponibles</option>`).join('')}</select><small>Actual: ${escapeHtml(line.variety)}${line.date ? ` · ${inventoryDate(line.date)}` : ''}</small></label><label>Ramos<input type="number" min="1" max="${max}" step="1" value="${escapeHtml(editedQuantities.get(String(lineIndex)) ?? line.bunches)}" data-guide-quantity="${lineIndex}" aria-label="Ramos de ${escapeHtml(label)}"></label><button type="button" class="small-button" data-guide-update="${lineIndex}" data-guide-item="${index}">Actualizar</button></div>`;
    }).join('')}</div><small>Elige otra variedad y actualiza sin quitar primero la anterior.</small></details>` : `<div class="linked-order-guide-title"><strong>${escapeHtml(label)}</strong><span>${status}</span></div>`;
    return `<div class="linked-order-guide-row ${pending ? '' : 'is-complete'}">${heading}${pending ? `<div class="linked-order-guide-controls"><select aria-label="Variedad para ${escapeHtml(label)}" data-guide-index="${index}"><option value="">Elige variedad</option>${options.map(option => `<option value="${escapeHtml(option.key)}" data-available="${option.available}" ${option.key === previous ? 'selected' : ''}>${escapeHtml(option.variety)}${item.color === 'COLORES SURTIDOS' ? ` · ${escapeHtml(option.color)}` : ''} · ${number(option.available)} disponibles</option>`).join('')}</select><input type="number" min="1" max="${pending}" step="1" value="${escapeHtml(quantities.get(String(index)) || Math.min(pending, 1))}" aria-label="Ramos de ${escapeHtml(label)}" data-guide-index="${index}"><button type="button" class="button button--dark" data-guide-add="${index}" ${options.length ? '' : 'disabled'}>Agregar</button></div>${options.length ? '' : '<small>Sin variedades registradas disponibles en esta categoría.</small>'}` : ''}</div>`;
  }).join('')}</div><p id="linked-order-guide-error" class="inline-error" role="alert"></p>`;
}

function renderHistory() {
  const rows = state.historyRows;
  $('#history-body').innerHTML = rows.map(item => { const meta = statusMeta(item.status); const cancelButton = item.status === 'ANULADA' ? '' : `<button class="small-button small-button--danger" data-cancel-remission="${item.id}">Anular</button>`; const numberLabel = item.status === 'ANULADA' ? `ANULADA${item.originalRemissionNumber ? `<br><small>Antes: ${escapeHtml(item.originalRemissionNumber)}</small>` : ''}` : escapeHtml(item.remissionNumber || 'Pendiente'); return `<tr><td><strong>${numberLabel}</strong></td><td>${dateTime(item.createdAt)}</td><td>${escapeHtml(item.clientName)}</td><td><strong>${bunchLabel(item.requestedBunches)}</strong> · ${number(item.requestedStems)} tallos</td><td><span class="workflow-status workflow-status--${meta.kind}">${meta.label}</span></td><td class="money"><strong>${item.status === 'FINALIZADA' ? money(item.total) : '—'}</strong></td><td><div class="table-actions"><button class="small-button" data-remission-action="${meta.action}" data-remission-id="${item.id}">${meta.button}</button>${cancelButton}</div></td></tr>`; }).join('');
  $('#history-empty').classList.toggle('is-hidden', rows.length > 0 || state.historyLoading);
  $('#history-count').textContent = state.historyLoading && !rows.length ? 'Buscando remisiones...' : rows.length ? `${number(rows.length)} remisiones cargadas${state.historyHasMore ? ' · hay más' : ''}` : '';
  $('#history-load-more').classList.toggle('is-hidden', !state.historyHasMore);
  $('#history-load-more').disabled = state.historyLoading;
}

function statusMeta(status) {
  if (status === 'PENDIENTE_VARIEDADES' || status === 'PENDIENTE_PRECIOS') return { label: 'Pendiente anterior', button: 'Ver detalle', action: 'view', kind: 'pending' };
  if (status === 'ANULADA') return { label: 'Anulada', button: 'Ver detalle', action: 'view', kind: 'canceled' };
  return { label: 'Finalizada', button: 'Ver / Imprimir', action: 'view', kind: 'done' };
}

function groupedRemissionLines() {
  const groups = new Map();
  for (const line of state.lines) {
    const key = `${clientKey(line.variety)}|${line.gradeCm}|${Boolean(line.isDonation)}`;
    if (!groups.has(key)) groups.set(key, { variety: line.variety, gradeCm: line.gradeCm, type: line.type, isDonation: line.isDonation, bunches: 0, stems: 0, subtotal: 0, keys: [] });
    const group = groups.get(key);
    group.bunches += Number(line.bunches || 0);
    group.stems += Number(line.stems || 0);
    group.subtotal += Number(line.subtotal || 0);
    group.keys.push(line.key);
  }
  return [...groups.values()];
}

function renderLines() {
  const groups = groupedRemissionLines();
  $('#remission-lines').innerHTML = groups.map((group, index) => `<div class="line-item line-item--complete${group.isDonation ? ' line-item--donation' : ''}"><strong>${escapeHtml(group.variety)}${group.isDonation ? ' · DONACIÓN' : ''}</strong><span>${group.type === 'eucalyptus' ? 'Hoja · precio por tallo' : group.type === 'export' ? `Exportación · ${escapeHtml(group.gradeCm)} cm` : escapeHtml(group.gradeCm)}${group.keys.length > 1 ? ` · ${group.keys.length} lotes` : ''}</span><span>${group.type === 'eucalyptus' ? '—' : bunchLabel(group.bunches)}</span><span>${number(group.stems)} tallos</span><b>${group.isDonation ? 'GRATIS' : money(group.subtotal)}</b><button type="button" class="remove-line" data-remove-line-group="${index}" aria-label="Quitar ${escapeHtml(group.variety)} · ${escapeHtml(group.gradeCm)}">×</button></div>`).join('');
  const bunches = state.lines.reduce((sum, row) => sum + row.bunches, 0);
  const stems = state.lines.reduce((sum, row) => sum + row.stems, 0);
  const total = state.lines.reduce((sum, row) => sum + row.subtotal, 0);
  $('#summary-count').textContent = `${groups.length} ${groups.length === 1 ? 'producto' : 'productos'}`;
  $('#summary-bunches').textContent = number(bunches);
  $('#summary-stems').textContent = number(stems);
  $('#summary-total').textContent = money(total);
  renderLinkedOrderGuide();
}

function clientKey(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toUpperCase();
}

const defaultPriceByGrade = { NACIONAL: 10500, BAJAS: 12000, 'NACIONAL GRANEL': 7500, 'BAJAS GRANEL': 9500, HOJA: 700 };
function renderActivePortalPrices() {
  const target = $('#active-portal-prices');
  if (!target) return;
  const prices = state.portalPrices;
  if (!prices || !Object.keys(prices).length) { target.textContent = 'Los precios del portal aún no están disponibles.'; return; }
  const labels = { NACIONAL: 'Nacional bonchado', BAJAS: 'Bajas bonchadas', 'NACIONAL GRANEL': 'Nacional granel', 'BAJAS GRANEL': 'Bajas granel', '40': 'Exportación 40 cm' };
  target.innerHTML = `<h3>Precios del sistema de ventas</h3><div class="price-client-items">${Object.entries(labels).map(([grade, label]) => `<div><strong>${label}</strong><b>${prices[grade] ? money(prices[grade]) : 'Sin precio'} / ramo${grade !== '40' ? `<small> · Rojos: ${money(prices.red?.[grade] ?? prices[grade])}</small>` : ''}</b></div>`).join('')}</div><p>Estos precios se aplican a los pedidos del portal. La remisión vinculada conserva el precio guardado en el pedido. Una remisión sin pedido usa la Lista de precios del inventario.</p>`;
}
function selectedPrice(clientName, variety, gradeCm) {
  const prices = Array.isArray(state.prices) ? state.prices : [];
  const client = clientKey(clientName);
  const order = state.portalOrders.find(item => String(item.id) === $('#portal-order-id')?.value);
  if ($('#portal-order-id')?.value) {
    if (!order) return null;
    if (gradeCm === 'HOJA' && clientKey(variety) === 'EUCALIPTO') {
      const savedEucalyptus = order.items.find(item => item.grade === 'EUCALIPTO');
      return savedEucalyptus?.bunches ? { pricePerBunch: Number(savedEucalyptus.subtotal) / Number(savedEucalyptus.bunches) } : { pricePerBunch: defaultPriceByGrade.HOJA };
    }
    const color = gradeCm === 'HOJA' ? 'EUCALIPTO' : state.portalPrices.colors?.[clientKey(variety)] || (order.items.some(item => item.color === clientKey(variety)) ? clientKey(variety) : null);
    const orderGrade = gradeCm === 'HOJA' ? 'EUCALIPTO' : gradeCm;
    const saved = order.items.find(item => item.grade === orderGrade && item.color === color)
      || order.items.find(item => item.grade === orderGrade && item.color === 'COLORES SURTIDOS' && color && color !== 'ROJOS');
    return saved?.bunches ? { pricePerBunch: Number(saved.subtotal) / Number(saved.bunches) } : null;
  }
  if (['PRESTIGE', 'PRESTIGIO PERSONAL'].includes(client) && gradeCm === 'NACIONAL') return { pricePerBunch: 5000 };
  const configured = prices.find(row => client && clientKey(row.clientName) === client && clientKey(row.variety) === clientKey(variety) && row.gradeCm === gradeCm)
    || prices.find(row => !row.clientName && clientKey(row.variety) === clientKey(variety) && row.gradeCm === gradeCm);
  if (configured) return configured;
  return defaultPriceByGrade[gradeCm] ? { pricePerBunch: defaultPriceByGrade[gradeCm] } : null;
}

function renderPrices() {
  const prices = Array.isArray(state.prices) ? state.prices : [];
  const clients = [...new Set([...prices.map(row => row.clientName), ...knownClientDocuments.map(([name]) => name)].filter(Boolean))].sort((a, b) => a.localeCompare(b));
  $('#known-clients').innerHTML = clients.map(client => `<option value="${escapeHtml(client)}"></option>`).join('');
  $('#price-count').textContent = `${prices.length} ${prices.length === 1 ? 'PRECIO' : 'PRECIOS'}`;
  const groups = new Map();
  prices.forEach(row => {
    const key = clientKey(row.clientName) || '__GENERAL__';
    if (!groups.has(key)) groups.set(key, { clientName: row.clientName || 'Precio general', rows: [] });
    groups.get(key).rows.push(row);
  });
  const cardColors = ['#176b57', '#265f99', '#7955a2', '#a05a28', '#9a3f58', '#28736e'];
  const gradeOrder = ['NACIONAL', 'NACIONAL GRANEL', 'BAJAS', 'BAJAS GRANEL', '40', '50', '60', 'HOJA'];
  const gradeLabel = grade => grade === 'HOJA' ? 'Eucalipto · Hoja' : ['40', '50', '60'].includes(grade) ? `Exportación ${grade} cm` : grade === 'NACIONAL GRANEL' ? 'Nacional granel' : grade === 'BAJAS GRANEL' ? 'Bajas granel' : grade === 'BAJAS' ? 'Bajas' : 'Nacional';
  $('#price-list-body').innerHTML = [...groups.entries()].map(([key, group], index) => {
    const grades = gradeOrder.filter(grade => group.rows.some(row => row.gradeCm === grade));
    const selectedGrade = grades.includes(state.selectedPriceGrades.get(key)) ? state.selectedPriceGrades.get(key) : grades[0];
    state.selectedPriceGrades.set(key, selectedGrade);
    const visibleRows = group.rows.filter(row => row.gradeCm === selectedGrade).sort((a, b) => a.variety.localeCompare(b.variety));
    const expanded = state.expandedPriceClients.has(key);
    return `<article class="price-client-card${expanded ? ' is-expanded' : ''}" style="--client-color:${cardColors[index % cardColors.length]}"><header><div><span>CLIENTE</span><h4>${escapeHtml(group.clientName)}</h4><small>${group.rows.length} ${group.rows.length === 1 ? 'precio configurado' : 'precios configurados'} · ${grades.length} ${grades.length === 1 ? 'grado' : 'grados'}</small></div><div class="price-client-actions"><button class="small-button" type="button" data-toggle-price-client="${escapeHtml(key)}">${expanded ? 'Ocultar detalle' : 'Ver precios'}</button><button class="small-button" type="button" data-edit-price-client="${escapeHtml(key)}">Editar lista</button><button class="small-button small-button--danger" type="button" data-delete-price-client="${escapeHtml(key)}">Eliminar precios</button></div></header><div class="price-client-detail"><nav class="price-grade-tabs" aria-label="Grados de ${escapeHtml(group.clientName)}">${grades.map(grade => `<button class="price-grade-tab${grade === selectedGrade ? ' is-active' : ''}" type="button" data-price-client="${escapeHtml(key)}" data-price-grade="${escapeHtml(grade)}" aria-pressed="${grade === selectedGrade}">${escapeHtml(gradeLabel(grade))}<span>${group.rows.filter(row => row.gradeCm === grade).length}</span></button>`).join('')}</nav><div class="price-grade-heading"><strong>${escapeHtml(gradeLabel(selectedGrade))}</strong><span>${visibleRows.length} ${visibleRows.length === 1 ? 'variedad' : 'variedades'}</span></div><div class="price-client-items">${visibleRows.map(row => `<div><strong>${escapeHtml(row.variety)}</strong><b>${money(row.pricePerBunch)} <small>/ ${row.gradeCm === 'HOJA' ? 'tallo' : 'ramo'}</small></b></div>`).join('')}</div></div></article>`;
  }).join('');
  $('#price-list-empty').classList.toggle('is-hidden', prices.length > 0);
  renderPriceEntry();
}

function renderPriceEntry() {
  const grade = $('#price-form').elements.gradeCm.value;
  const labels = { NACIONAL: 'Nacional', BAJAS: 'Bajas', 'NACIONAL GRANEL': 'Nacional granel', 'BAJAS GRANEL': 'Bajas granel', 40: 'Exportación 40 cm', 50: 'Exportación 50 cm', 60: 'Exportación 60 cm', HOJA: 'Eucalipto · Hoja' };
  $('#price-entry-tabs').innerHTML = [...$('#price-form').elements.gradeCm.options].map(option => {
    const count = state.priceDrafts.filter(row => row.gradeCm === option.value).length;
    return `<button class="price-grade-tab${grade === option.value ? ' is-active' : ''}" type="button" data-price-entry-grade="${escapeHtml(option.value)}" aria-pressed="${grade === option.value}">${labels[option.value] || escapeHtml(option.value)}${count ? `<span>${count}</span>` : ''}</button>`;
  }).join('');
  const select = $('#price-variety');
  const selected = select.value;
  const options = grade === 'HOJA' ? ['EUCALIPTO'] : varieties;
  select.innerHTML = '<option value="">Seleccione una variedad</option>' + options.map(variety => `<option value="${escapeHtml(variety)}">${escapeHtml(variety)}</option>`).join('');
  select.value = options.includes(selected) ? selected : '';
  $('#price-unit-label').firstChild.textContent = grade === 'HOJA' ? 'Precio por tallo (COP)' : 'Precio por ramo (COP)';
  renderPriceDrafts();
}

function renderPriceDrafts() {
  const element = $('#price-draft-lines');
  if (!element) return;
  const grade = $('#price-form').elements.gradeCm.value;
  const visible = state.priceDrafts.map((row, index) => ({ row, index })).filter(item => item.row.gradeCm === grade);
  $('#price-draft-heading').textContent = `${state.priceDrafts.length} precios preparados en total · ${visible.length} en este grado. Al guardar se incluyen todos los grados.`;
  element.innerHTML = visible.map(({ row, index }) => `<div class="price-draft-row"><strong>${escapeHtml(row.variety)}</strong><label><span class="sr-only">Precio de ${escapeHtml(row.variety)}</span><input type="number" min="1" step="1" inputmode="numeric" data-price-draft-index="${index}" value="${Number(row.pricePerBunch)}"><small>/ ${row.gradeCm === 'HOJA' ? 'tallo' : 'ramo'}</small></label><button type="button" class="remove-line" data-remove-price-draft="${index}" aria-label="Quitar ${escapeHtml(row.variety)}">×</button></div>`).join('') || '<span class="price-draft-empty">Aún no hay variedades agregadas en este grado.</span>';
}

function addPriceDraft() {
  const form = $('#price-form');
  const variety = $('#price-variety').value;
  const gradeCm = form.elements.gradeCm.value;
  const pricePerBunch = Math.max(0, Number(form.elements.pricePerBunch.value) || 0);
  const error = $('#price-error');
  error.textContent = '';
  if (!variety) return error.textContent = 'Seleccione una variedad.';
  if (variety === 'EUCALIPTO' ? gradeCm !== 'HOJA' : gradeCm === 'HOJA') return error.textContent = 'Eucalipto debe tener grado Hoja; las rosas usan los demás grados.';
  if (!pricePerBunch) return error.textContent = `Ingrese un precio por ${gradeCm === 'HOJA' ? 'tallo' : 'ramo'} en COP.`;
  const existing = state.priceDrafts.find(row => row.variety === variety && row.gradeCm === gradeCm);
  if (existing) existing.pricePerBunch = pricePerBunch;
  else state.priceDrafts.push({ variety, gradeCm, pricePerBunch });
  $('#price-variety').value = '';
  form.elements.pricePerBunch.value = '';
  renderPriceEntry();
}

function addRemainingPriceDrafts() {
  const form = $('#price-form');
  const gradeCm = form.elements.gradeCm.value;
  const pricePerBunch = Math.max(0, Number(form.elements.pricePerBunch.value) || 0);
  const error = $('#price-error');
  error.textContent = '';
  if (!pricePerBunch) return error.textContent = 'Ingrese el precio por ramo que aplicará a las variedades restantes.';
  if (gradeCm === 'HOJA') return error.textContent = 'El precio de Eucalipto se agrega directamente, por tallo.';
  const currentClient = clientKey(form.elements.clientName.value) || '__GENERAL__';
  const alreadyAdded = new Set([
    ...state.priceDrafts.filter(row => row.gradeCm === gradeCm).map(row => clientKey(row.variety)),
    ...state.prices.filter(row => (clientKey(row.clientName) || '__GENERAL__') === currentClient && row.gradeCm === gradeCm).map(row => clientKey(row.variety))
  ]);
  const remaining = varieties.filter(variety => !alreadyAdded.has(clientKey(variety)));
  if (!remaining.length) return error.textContent = `Ya están agregadas todas las variedades para ${gradeCm}.`;
  state.priceDrafts.push(...remaining.map(variety => ({ variety, gradeCm, pricePerBunch })));
  form.elements.pricePerBunch.value = '';
  renderPriceEntry();
  toast(`${remaining.length} variedades agregadas con el mismo precio.`);
}

function applyAllPriceDrafts() {
  const form = $('#price-form');
  const gradeCm = form.elements.gradeCm.value;
  const pricePerBunch = Number(form.elements.pricePerBunch.value);
  const error = $('#price-error');
  error.textContent = '';
  if (!Number.isFinite(pricePerBunch) || pricePerBunch <= 0) return error.textContent = 'Ingrese el precio que aplicará a todo el grado.';
  const options = gradeCm === 'HOJA' ? ['EUCALIPTO'] : varieties;
  for (const variety of options) {
    const existing = state.priceDrafts.find(row => row.gradeCm === gradeCm && clientKey(row.variety) === clientKey(variety));
    if (existing) existing.pricePerBunch = pricePerBunch;
    else state.priceDrafts.push({ variety, gradeCm, pricePerBunch });
  }
  form.elements.pricePerBunch.value = '';
  renderPriceEntry();
  toast(`Precio aplicado a ${options.length} variedades de este grado. Pulsa Guardar precios para confirmar.`);
}

function switchView(view) {
  if (view === 'reports' && !state.reportsUnlocked) {
    $('#reports-access-error').textContent = '';
    $('#reports-password').value = '';
    $('#reports-access-dialog').showModal();
    return;
  }
  state.activeView = view;
  $$('.view').forEach(element => element.classList.toggle('active', element.id === `view-${view}`));
  $$('.nav-link').forEach(element => element.classList.toggle('active', element.dataset.view === view));
  const titles = { dashboard: 'Resumen', inventory: 'Inventario', orders: 'Pedidos', prices: 'Lista de precios', 'new-remission': 'Nueva remisión', history: 'Historial', reports: 'Informes' };
  $('#view-title').textContent = titles[view];
  $('#sidebar').classList.remove('open');
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (view === 'history') loadFullHistory();
  if (view === 'orders') refreshPortalOrders().catch(error => { $('#portal-orders-status').textContent = `No se pudieron cargar los pedidos: ${error.message}`; });
  if (view === 'new-remission') {
    refreshRemissionInventory();
    refreshPortalOrders().catch(error => { $('#linked-order-summary').textContent = `No se pudieron cargar los pedidos: ${error.message}`; });
  }
}

function reportGroups(rows) {
  const groups = new Map();
  rows.forEach(row => {
    const key = `${clientKey(row.variety)}|${row.gradeCm}`;
    const group = groups.get(key) || { variety: row.variety, gradeCm: row.gradeCm, bunches: 0, stems: 0, subtotal: 0 };
    group.bunches += Number(row.bunches || 0); group.stems += Number(row.stems || 0); group.subtotal += Number(row.subtotal || 0);
    groups.set(key, group);
  });
  return [...groups.values()].sort((a, b) => a.variety.localeCompare(b.variety) || a.gradeCm.localeCompare(b.gradeCm));
}

function reportGradeBreakdown(rows) {
  const varieties = new Map();
  for (const row of rows) {
    const key = clientKey(row.variety);
    const item = varieties.get(key) || { variety: row.variety, soldStems: 0, donatedStems: 0 };
    item[row.isDonation ? 'donatedStems' : 'soldStems'] += Number(row.stems || 0);
    varieties.set(key, item);
  }
  const groups = [
    { title: 'Rojo · Freedom', rows: [...varieties.values()].filter(row => clientKey(row.variety) === 'FREEDOM') },
    { title: 'Color · demás variedades', rows: [...varieties.values()].filter(row => clientKey(row.variety) !== 'FREEDOM').sort((a, b) => a.variety.localeCompare(b.variety)) }
  ];
  if (!rows.length) return '<p class="report-grade-empty">No hubo ventas ni donaciones de este grado en el período.</p>';
  return `<div class="report-grade-breakdown">${groups.map(group => {
    const sold = group.rows.reduce((sum, row) => sum + row.soldStems, 0);
    const donated = group.rows.reduce((sum, row) => sum + row.donatedStems, 0);
    return `<section class="report-grade-group"><div class="report-grade-group-total"><b>${group.title}</b><strong>${number(sold)} tallos vendidos</strong><small>${number(donated)} donados · ${number(sold + donated)} entregados</small></div>${group.rows.length ? `<div class="report-grade-varieties">${group.rows.map(row => `<div class="report-grade-variety"><span>${escapeHtml(row.variety)}</span><b>${number(row.soldStems)} vendidos</b><small>${number(row.donatedStems)} donados</small></div>`).join('')}</div>` : ''}</section>`;
  }).join('')}</div>`;
}

function renderReport() {
  const rows = state.reportRows.filter(row => !row.isDonation);
  const donatedRows = state.reportRows.filter(row => row.isDonation);
  const donations = reportGroups(donatedRows);
  const total = rows.reduce((sum, row) => sum + Number(row.subtotal || 0), 0);
  const bunches = rows.reduce((sum, row) => sum + Number(row.bunches || 0), 0);
  const stems = rows.reduce((sum, row) => sum + Number(row.stems || 0), 0);
  const donatedBunches = donatedRows.reduce((sum, row) => sum + Number(row.bunches || 0), 0);
  const donatedStems = donatedRows.reduce((sum, row) => sum + Number(row.stems || 0), 0);
  $('#report-money').textContent = money(total); $('#report-bunches').textContent = number(bunches); $('#report-stems').textContent = number(stems);
  $('#report-delivered-stems').textContent = number(stems + donatedStems);
  $('#report-donated-bunches').textContent = number(donatedBunches);
  $('#report-donated-stems').textContent = number(donatedStems);
  $('#report-grades').innerHTML = ['NACIONAL', 'BAJAS', 'BAJAS GRANEL', 'NACIONAL GRANEL', '40', '50', '60', 'HOJA'].map(grade => {
    const subset = rows.filter(row => row.gradeCm === grade);
    const gifted = donatedRows.filter(row => row.gradeCm === grade);
    const soldStems = subset.reduce((sum, row) => sum + Number(row.stems || 0), 0);
    const giftStems = gifted.reduce((sum, row) => sum + Number(row.stems || 0), 0);
    return `<details class="report-grade"><summary><span>${grade === 'HOJA' ? 'EUCALIPTO · HOJA' : ['40', '50', '60'].includes(grade) ? `EXPORTACIÓN ${grade} CM` : escapeHtml(grade)}</span><strong>${number(soldStems + giftStems)} tallos entregados</strong><small>${number(soldStems)} vendidos · ${number(giftStems)} donados · ${money(subset.reduce((sum, row) => sum + Number(row.subtotal || 0), 0))}</small><em>Ver variedades</em></summary>${reportGradeBreakdown([...subset, ...gifted])}</details>`;
  }).join('');
  const groups = reportGroups(state.reportRows);
  const soldGroups = new Map(reportGroups(rows).map(row => [`${clientKey(row.variety)}|${row.gradeCm}`, row]));
  const donatedGroups = new Map(donations.map(row => [`${clientKey(row.variety)}|${row.gradeCm}`, row]));
  $('#report-body').innerHTML = groups.map(row => { const key = `${clientKey(row.variety)}|${row.gradeCm}`; const sold = soldGroups.get(key); const gifted = donatedGroups.get(key); return `<tr><td><strong>${escapeHtml(row.variety)}</strong></td><td><span class="grade-chip">${escapeHtml(row.gradeCm)}</span></td><td class="quantity">${number(sold?.bunches)}</td><td class="quantity">${number(sold?.stems)}</td><td class="quantity">${number(gifted?.bunches)}</td><td class="quantity">${number(gifted?.stems)}</td><td class="quantity"><strong>${number(row.stems)}</strong></td><td class="money"><strong>${money(sold?.subtotal)}</strong></td></tr>`; }).join('');
  $('#report-empty').classList.toggle('is-hidden', groups.length > 0);
  if (!groups.length) $('#report-empty').innerHTML = '<strong>Sin salidas registradas</strong><span>No hay remisiones finalizadas en el período elegido.</span>';
  $('#report-donations-body').innerHTML = donations.map(row => `<tr><td><strong>${escapeHtml(row.variety)}</strong></td><td><span class="grade-chip">${escapeHtml(row.gradeCm)}</span></td><td class="quantity">${number(row.bunches)}</td><td class="quantity">${number(row.stems)}</td></tr>`).join('');
  $('#report-donations-empty').classList.toggle('is-hidden', donations.length > 0);
}

function renderInventoryReport() {
  const report = state.inventoryReport;
  if (!report) return;
  for (const [period, rows] of [['opening', report.opening], ['closing', report.closing]]) {
    $(`#report-${period}-bunches`).textContent = number(rows.reduce((sum, row) => sum + Number(row.bunches || 0), 0));
    $(`#report-${period}-stems`).textContent = number(rows.reduce((sum, row) => sum + Number(row.stems || 0), 0));
  }
  const groups = new Map();
  for (const [period, rows] of [['opening', report.opening], ['closing', report.closing]]) {
    for (const row of rows) {
      const key = `${row.variety}|${row.gradeCm}`;
      const group = groups.get(key) || { variety: row.variety, gradeCm: row.gradeCm, openingBunches: 0, openingStems: 0, closingBunches: 0, closingStems: 0 };
      group[`${period}Bunches`] += Number(row.bunches || 0);
      group[`${period}Stems`] += Number(row.stems || 0);
      groups.set(key, group);
    }
  }
  $('#report-inventory-body').innerHTML = [...groups.values()].sort((a, b) => a.variety.localeCompare(b.variety) || a.gradeCm.localeCompare(b.gradeCm)).map(row => `<tr><td><strong>${escapeHtml(row.variety)}</strong></td><td><span class="grade-chip">${escapeHtml(row.gradeCm)}</span></td><td class="quantity">${number(row.openingBunches)}</td><td class="quantity">${number(row.openingStems)}</td><td class="quantity">${number(row.closingBunches)}</td><td class="quantity">${number(row.closingStems)}</td></tr>`).join('');
  $('#report-inventory-empty').classList.toggle('is-hidden', groups.size > 0);
  if (!groups.size) $('#report-inventory-empty').innerHTML = '<strong>Sin inventario</strong><span>No hay flor nacional registrada en las fechas elegidas.</span>';
}

function renderWasteReport() {
  const rows = state.wasteReport;
  $('#report-waste-bunches').textContent = `${number(rows.reduce((sum, row) => sum + Number(row.bunches || 0), 0))} ramos`;
  $('#report-waste-stems').textContent = `${number(rows.reduce((sum, row) => sum + Number(row.stems || 0), 0))} tallos`;
  $('#report-waste-body').innerHTML = rows.map(row => `<tr><td>${dateTime(row.createdAt)}</td><td><strong>${escapeHtml(row.variety)}</strong></td><td><span class="grade-chip">${escapeHtml(row.gradeCm)}</span></td><td>${inventoryDate(row.date)} · ${number(row.stemsPerBunch)} tallos/ramo</td><td class="quantity">${number(row.bunches)}</td><td class="quantity">${number(row.stems)}</td><td>${escapeHtml(row.responsible)}</td><td>${escapeHtml(row.reason)}</td></tr>`).join('');
  $('#report-waste-empty').classList.toggle('is-hidden', rows.length > 0);
}

function renderMovementsReport() {
  const { adjustments, transfers, gradeTransfers = [] } = state.movementsReport;
  $('#report-adjustments-body').innerHTML = adjustments.map(row => `<tr><td>${dateTime(row.createdAt)}</td><td><strong>${escapeHtml(row.variety)}</strong></td><td>${escapeHtml(row.gradeCm)}</td><td>${inventoryDate(row.date)} · ${number(row.stemsPerBunch)} tallos/ramo</td><td>${number(row.beforeBunches)}</td><td>${number(row.countedBunches)}</td><td>${row.deltaBunches > 0 ? '+' : ''}${number(row.deltaBunches)}</td><td>${escapeHtml(row.responsible)}<br>${escapeHtml(row.reason)}${row.cancellationReason ? `<br><small>Anulación: ${escapeHtml(row.cancellationReason)}</small>` : ''}</td><td>${row.canceledAt ? 'Anulado' : 'Vigente'}</td></tr>`).join('');
  $('#report-adjustments-empty').classList.toggle('is-hidden', adjustments.length > 0);
  $('#report-transfers-body').innerHTML = transfers.map(row => `<tr><td>${dateTime(row.createdAt)}</td><td><strong>${escapeHtml(row.variety)}</strong></td><td>${number(row.bunches)}</td><td>${number(row.stems)}</td><td>${escapeHtml(row.responsible)}</td><td>${escapeHtml(row.reason)}</td></tr>`).join('');
  $('#report-transfers-empty').classList.toggle('is-hidden', transfers.length > 0);
  $('#report-grade-transfers-body').innerHTML = gradeTransfers.map(row => `<tr><td>${dateTime(row.createdAt)}</td><td><strong>${escapeHtml(row.variety)}</strong></td><td>${escapeHtml(row.fromGrade)} → ${escapeHtml(row.toGrade)}</td><td>${number(row.bunches)}</td><td>${number(row.stems)}</td><td>${escapeHtml(row.responsible)}</td><td>${escapeHtml(row.reason)}</td></tr>`).join('');
  $('#report-grade-transfers-empty').classList.toggle('is-hidden', gradeTransfers.length > 0);
}

async function generateReport() {
  const from = $('#report-from').value; const to = $('#report-to').value;
  if (!from || !to) return toast('Seleccione las dos fechas para generar el informe.');
  if (from > to) return toast('La fecha inicial no puede ser posterior a la final.');
  try {
    const query = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    const [rows, inventory, waste, movements] = await Promise.all([api(`/api/reports/sales?${query}`), api(`/api/reports/inventory?${query}`), api(`/api/reports/waste?${query}`), api(`/api/reports/movements?${query}`)]);
    state.reportRows = rows; state.inventoryReport = inventory; state.wasteReport = waste; state.movementsReport = movements; state.reportRange = `${from}|${to}`;
    renderReport(); renderInventoryReport(); renderWasteReport(); renderMovementsReport();
  }
  catch (error) { toast(error.message); }
}

function exportReport() {
  if (!state.inventoryReport || state.reportRange !== `${$('#report-from').value}|${$('#report-to').value}`) return toast('Genere primero el informe para las fechas elegidas.');
  window.location.href = `/api/reports/sales.xlsx?from=${encodeURIComponent($('#report-from').value)}&to=${encodeURIComponent($('#report-to').value)}`;
}

async function loadFullHistory(silent = false) {
  const version = ++state.historyVersion;
  const limit = silent ? Math.max(50, state.historyRows.length) : 50;
  state.historyLoading = true;
  renderHistory();
  try {
    const query = new URLSearchParams({ q: $('#history-search').value.trim(), limit: String(limit), offset: '0' });
    const result = await api(`/api/remissions/search?${query}`, { cache: 'no-store' });
    if (version !== state.historyVersion) return;
    state.historyRows = result.rows;
    state.historyHasMore = result.hasMore;
  } catch (error) { if (!silent) toast(error.message); }
  finally { if (version === state.historyVersion) { state.historyLoading = false; renderHistory(); } }
}

async function loadMoreHistory() {
  if (state.historyLoading || !state.historyHasMore) return;
  const version = ++state.historyVersion;
  state.historyLoading = true;
  renderHistory();
  try {
    const query = new URLSearchParams({ q: $('#history-search').value.trim(), limit: '50', offset: String(state.historyRows.length) });
    const result = await api(`/api/remissions/search?${query}`, { cache: 'no-store' });
    if (version !== state.historyVersion) return;
    const seen = new Set(state.historyRows.map(row => row.id));
    state.historyRows.push(...result.rows.filter(row => !seen.has(row.id)));
    state.historyHasMore = result.hasMore;
  } catch (error) { toast(error.message); }
  finally { if (version === state.historyVersion) { state.historyLoading = false; renderHistory(); } }
}

function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => element.classList.remove('show'), 3200);
}

function clearRemission() {
  $('#remission-form').reset();
  lastDocumentClientKey = '';
  renderPortalOrderPicker();
  $('#export-entry').open = false; $('#eucalyptus-entry').open = false;
  state.lines = []; state.stepGrade = 'ALL';
  $('#step-grade-filter').value = 'ALL';
  $('#line-bunches').value = 1;
  $('#export-bunches').value = 1; $('#export-stems').value = 25;
  $('#eucalyptus-stems').value = 25;
  renderVarietyOptions(); renderLines();
  $('#remission-error').textContent = '';
  $('#line-error').textContent = '';
  $('#export-error').textContent = '';
  $('#eucalyptus-error').textContent = '';
}

function continueRemission(remission) {
  state.activeRemission = remission;
  state.editingDocumentPrices = false;
  renderDocument(remission); $('#remission-dialog').showModal();
}

async function openRemission(id) {
  try {
    const documentData = await api(`/api/remissions/${id}`);
    continueRemission(documentData);
  } catch (error) { toast(error.message); }
}

function openCancelRemission(id) {
  const remission = state.remissions.find(item => item.id === Number(id));
  if (!remission) return toast('Actualice el historial e intente nuevamente.');
  state.activeRemission = remission;
  $('#cancel-remission-heading').textContent = `${remission.remissionNumber || 'Remisión'} · ${remission.clientName}`;
  $('#cancellation-reason').value = '';
  $('#cancel-remission-error').textContent = '';
  $('#cancel-remission-dialog').showModal();
}

function renderDocument(data) {
  state.activeRemission = data;
  const company = state.config;
  const totalBunches = data.items.reduce((sum, item) => sum + Number(item.bunches || 0), 0);
  const totalStems = data.items.reduce((sum, item) => sum + Number(item.stems || 0), 0);
  const displayItems = Object.values(data.items.reduce((groups, item) => {
    const key = `${clientKey(item.variety)}|${item.gradeCm}|${Boolean(item.isDonation)}`;
    const group = groups[key] || { ...item, ids: [], originalPrices: [], bunches: 0, stems: 0, subtotal: 0 };
    group.ids.push(item.id);
    group.originalPrices.push(Number(item.gradeCm === 'HOJA' ? item.unitPriceStem : item.unitPriceBunch));
    group.bunches += Number(item.bunches || 0);
    group.stems += Number(item.stems || 0);
    group.subtotal += Number(item.subtotal || 0);
    group.stemsPerBunch = group.bunches ? group.stems / group.bunches : 0;
    group.unitPriceBunch = group.gradeCm === 'HOJA' ? 0 : group.bunches ? group.subtotal / group.bunches : 0;
    group.unitPriceStem = group.gradeCm === 'HOJA' ? group.subtotal / group.stems : 0;
    groups[key] = group;
    return groups;
  }, {}));
  const documentElement = $('#printable-document');
  documentElement.dataset.filename = data.remissionNumber || `anulada-${data.id}`;
  documentElement.innerHTML = `
    ${data.status === 'ANULADA' ? '<div class="doc-canceled-mark">ANULADA</div>' : ''}
    <header class="doc-head"><div class="doc-brand"><span class="brand-logo brand-logo--document"><img src="/logo-prestige.jpeg" alt="Prestige Roses"></span><div><h2>${escapeHtml(company.companyName)}</h2><p>${escapeHtml(company.companyNit ? `NIT: ${company.companyNit}` : 'Salida nacional de flor')}</p></div></div><div class="doc-number"><span>REMISIÓN</span><strong>${data.status === 'ANULADA' ? 'ANULADA' : escapeHtml(data.remissionNumber || 'Pendiente')}</strong><p>${dateTime(data.createdAt)}</p></div></header>
    <section class="doc-client"><div class="doc-field"><span>Cliente</span><strong>${escapeHtml(data.clientName)}</strong>${data.portalOrderId ? `<small>Pedido del portal #${number(data.portalOrderId)}</small>` : ''}</div><div class="doc-field"><span>NIT / Documento</span><strong>${escapeHtml(data.clientDocument || '—')}</strong></div><div class="doc-field"><span>Entregado por</span><strong>${escapeHtml(data.deliveredBy || '—')}</strong></div></section>
    <table class="doc-table"><thead><tr><th>Variedad</th><th>Grado</th><th>Tallos/ramo</th><th>Ramos</th><th>Total tallos</th><th>Precio / unidad</th><th>Subtotal</th></tr></thead><tbody>${displayItems.map(item => `<tr${item.isDonation ? ' class="doc-donation-row"' : ''}><td><strong>${escapeHtml(item.variety)}</strong>${item.isDonation ? '<br><span>DONACIÓN</span>' : ''}</td><td>${['40', '50', '60'].includes(item.gradeCm) ? `Exportación ${item.gradeCm} cm` : escapeHtml(item.gradeCm || '—')}</td><td>${item.gradeCm === 'HOJA' ? '—' : number(item.stemsPerBunch)}</td><td>${item.gradeCm === 'HOJA' ? '—' : number(item.bunches)}</td><td>${number(item.stems)}</td><td>${item.isDonation ? 'GRATIS' : state.editingDocumentPrices ? `<input class="doc-price-input" type="number" min="1" step="1" value="${Number(item.gradeCm === 'HOJA' ? item.unitPriceStem : item.unitPriceBunch)}" data-document-price="${item.ids.join(',')}" data-document-original-prices="${item.originalPrices.join(',')}" data-document-display-price="${Number(item.gradeCm === 'HOJA' ? item.unitPriceStem : item.unitPriceBunch)}" aria-label="Precio por ${item.gradeCm === 'HOJA' ? 'tallo' : 'ramo'} de ${escapeHtml(item.variety)}">` : `${money(item.gradeCm === 'HOJA' ? item.unitPriceStem : item.unitPriceBunch)} / ${item.gradeCm === 'HOJA' ? 'tallo' : 'ramo'}`}</td><td>${money(item.subtotal)}</td></tr>`).join('')}</tbody><tfoot><tr class="doc-table-totals"><td colspan="3"><strong>TOTALES</strong></td><td><strong>${number(totalBunches)} ramos</strong></td><td><strong>${number(totalStems)} tallos</strong></td><td></td><td><strong>${money(data.total)}</strong></td></tr></tfoot></table>
    <div class="doc-total"><span>TOTAL</span><span>${money(data.total)}</span></div>
    ${data.notes ? `<div class="doc-notes"><strong>Observaciones:</strong> ${escapeHtml(data.notes)}</div>` : ''}
    ${data.status === 'ANULADA' ? `<div class="doc-cancellation"><strong>Remisión anulada:</strong> ${escapeHtml(data.cancellationReason || 'Sin motivo registrado')} · ${data.canceledAt ? dateTime(data.canceledAt) : ''}</div>` : ''}
    <div class="doc-company-contact"><span>${escapeHtml(company.companyAddress)}</span><span>${escapeHtml(company.companyPhone)}</span><span>${escapeHtml(company.companyEmail || '')}</span></div>
    <footer class="doc-approval"><div class="doc-signature-card"><div class="doc-signature-space"></div><strong>Firma de quien recibe la flor</strong><span>Nombre y documento</span></div><div class="doc-signature-card"><div class="doc-signature-space"></div><strong>Firma de quien recibe el pago</strong><span>Nombre, firma y documento</span></div></footer>`;
  const canEditPrices = data.status === 'FINALIZADA';
  $('#edit-document-notes').classList.toggle('is-hidden', !canEditPrices || state.editingDocumentPrices);
  $('#edit-document-prices').classList.toggle('is-hidden', !canEditPrices || state.editingDocumentPrices);
  $('#save-document-prices').classList.toggle('is-hidden', !state.editingDocumentPrices);
  $('#cancel-document-prices').classList.toggle('is-hidden', !state.editingDocumentPrices);
}

$('#login-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type=submit]');
  const form = new FormData(event.currentTarget);
  button.disabled = true; $('#login-error').textContent = '';
  try { await api('/api/auth/login', { method: 'POST', body: JSON.stringify(Object.fromEntries(form)) }); await showApp(); }
  catch (error) { $('#login-error').textContent = error.message; }
  finally { button.disabled = false; }
});

$('#logout-button').addEventListener('click', async () => { await api('/api/auth/logout', { method: 'POST', body: '{}' }); showLogin(); });
$$('[data-view]').forEach(button => button.addEventListener('click', () => switchView(button.dataset.view)));
$$('[data-go]').forEach(button => button.addEventListener('click', () => switchView(button.dataset.go)));
$('#menu-button').addEventListener('click', () => $('#sidebar').classList.toggle('open'));
$('#inventory-search').addEventListener('input', renderInventory);
$('#reconcile-grade').addEventListener('change', () => { $('#reconcile-variety').value = ''; $('#reconcile-counted').value = ''; renderReconciliation(); });
$('#reconcile-variety').addEventListener('change', () => { $('#reconcile-counted').value = ''; renderReconciliation(); });
$('#waste-grade').addEventListener('change', () => { $('#waste-source').value = ''; renderWaste(); });
$('#grade-transfer-from').addEventListener('change', () => {
  $('#grade-transfer-variety').value = '';
  if ($('#grade-transfer-to').value === $('#grade-transfer-from').value) $('#grade-transfer-to').value = '';
  renderGradeTransfers();
});
$('#grade-transfer-to').addEventListener('change', () => { $('#grade-transfer-error').textContent = ''; });
$('#reconcile-counted').addEventListener('input', updateReconciliationDifference);
$('#reconcile-form').addEventListener('submit', async event => {
  event.preventDefault();
  const gradeCm = $('#reconcile-grade').value;
  const variety = $('#reconcile-variety').value;
  const expectedBunches = Number($('#reconcile-current').value);
  const countedBunches = Number($('#reconcile-counted').value);
  const responsible = $('#reconcile-responsible').value.trim();
  const reason = $('#reconcile-reason').value.trim();
  const error = $('#reconcile-error'); error.textContent = '';
  if (!gradeCm || !variety) return error.textContent = 'Seleccione grado y variedad.';
  if (!Number.isSafeInteger(countedBunches) || countedBunches < 0) return error.textContent = 'Ingrese un conteo válido de ramos.';
  if (countedBunches === expectedBunches) return error.textContent = 'El conteo coincide con el sistema; no hay diferencia que registrar.';
  if (!responsible || !reason) return error.textContent = 'Responsable y motivo son obligatorios.';
  if (!window.confirm(`¿Registrar el ajuste de ${variety} · ${gradeCm} de ${expectedBunches} a ${countedBunches} ramos? Quedará en el historial.`)) return;
  const button = event.submitter; button.disabled = true;
  try {
    await api('/api/inventory/reconciliation', { method: 'POST', body: JSON.stringify({ variety, gradeCm, expectedBunches, countedBunches, responsible, reason }) });
    $('#reconcile-counted').value = ''; $('#reconcile-reason').value = '';
    await refreshAll();
    toast('Inventario conciliado. El ajuste quedó registrado en el historial.');
  } catch (requestError) { error.textContent = requestError.message; }
  finally { button.disabled = false; }
});
$('#export-transfer-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = event.submitter;
  const error = $('#transfer-error');
  error.textContent = '';
  button.disabled = true;
  try {
    const payload = Object.fromEntries(new FormData(form));
    await api('/api/export-transfers', { method: 'POST', body: JSON.stringify(payload) });
    form.reset();
    await refreshAll();
    toast('Traslado registrado. Los ramos salieron de Bajas.');
  } catch (requestError) { error.textContent = requestError.message; }
  finally { button.disabled = false; }
});
$('#grade-transfer-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const payload = Object.fromEntries(new FormData(form));
  const error = $('#grade-transfer-error'); error.textContent = '';
  if (payload.fromGrade === payload.toGrade) return error.textContent = 'El grado de destino debe ser diferente al de origen.';
  if (!window.confirm(`¿Trasladar ${payload.bunches} ramos de ${payload.variety} de ${payload.fromGrade} a ${payload.toGrade}?`)) return;
  const button = event.submitter; button.disabled = true;
  try {
    await api('/api/inventory/grade-transfers', { method: 'POST', body: JSON.stringify(payload) });
    form.reset();
    await refreshAll();
    toast('Cambio de grado registrado. El inventario se actualizó.');
  } catch (requestError) { error.textContent = requestError.message; }
  finally { button.disabled = false; }
});
$('#waste-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = event.submitter;
  const error = $('#waste-error');
  error.textContent = '';
  if (!window.confirm('¿Confirmar el desecho? Los ramos se descontarán del inventario.')) return;
  button.disabled = true;
  try {
    await api('/api/inventory/waste', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(form))) });
    form.reset();
    await refreshAll();
    toast('Desecho registrado y descontado del inventario.');
  } catch (requestError) { error.textContent = requestError.message; }
  finally { button.disabled = false; }
});
let historySearchTimer;
$('#history-search').addEventListener('input', () => {
  clearTimeout(historySearchTimer);
  state.historyVersion++;
  state.historyRows = [];
  state.historyHasMore = false;
  state.historyLoading = true;
  renderHistory();
  historySearchTimer = setTimeout(() => loadFullHistory(), 300);
});
$('#history-load-more').addEventListener('click', loadMoreHistory);
function setDateFilter(value) {
  state.selectedDate = value;
  $('#dashboard-date').value = value;
  $('#inventory-date').value = value;
  renderDashboard();
  renderInventory();
}
function setGradeFilter(value) {
  state.selectedGrade = value;
  $('#dashboard-grade').value = value;
  $('#inventory-grade').value = value;
  renderDashboard();
  renderInventory();
}
$('#dashboard-date').addEventListener('change', event => setDateFilter(event.target.value));
$('#inventory-date').addEventListener('change', event => setDateFilter(event.target.value));
$('#dashboard-grade').addEventListener('change', event => setGradeFilter(event.target.value));
$('#inventory-grade').addEventListener('change', event => setGradeFilter(event.target.value));
$$('[data-clear-filters]').forEach(button => button.addEventListener('click', () => { setDateFilter(''); setGradeFilter('ALL'); }));
$('#step-grade-filter').addEventListener('change', event => { state.stepGrade = event.target.value; renderVarietyOptions(); });
$('#refresh-remission-inventory').addEventListener('click', () => refreshRemissionInventory(true));
$('#portal-shortage-remissions').addEventListener('click', () => switchView('orders'));
$('#portal-orders-refresh').addEventListener('click', () => refreshPortalOrders().catch(error => { $('#portal-orders-status').textContent = `No se pudieron cargar los pedidos: ${error.message}`; }));
$('#portal-order-id').addEventListener('change', () => {
  renderPortalOrderPicker();
  const order = state.portalOrders.find(item => String(item.id) === $('#portal-order-id').value);
  if (order) { $('#remission-client-name').value = order.name; fillClientDocument(); }
  if (state.lines.length) {
    state.lines = [];
    renderVarietyOptions();
    toast('Pedido seleccionado. Agrega de nuevo los productos para ver sus precios guardados.');
  }
  renderLines();
});
$('#linked-order-guide').addEventListener('click', event => {
  const update = event.target.closest('[data-guide-update]');
  if (update) {
    const lineIndex = Number(update.dataset.guideUpdate);
    const itemIndex = Number(update.dataset.guideItem);
    const line = state.lines[lineIndex];
    const order = state.portalOrders.find(item => String(item.id) === $('#portal-order-id').value);
    const item = order?.items[itemIndex];
    const editor = update.closest('.linked-order-guide-assigned-row');
    const input = editor?.querySelector('input[data-guide-quantity]');
    const selectedVariety = editor?.querySelector('select[data-guide-replace]')?.value;
    const quantity = Number(input?.value);
    const error = $('#linked-order-guide-error');
    error.textContent = '';
    if (!line || !item || !selectedVariety || !Number.isSafeInteger(quantity) || quantity < 1) { error.textContent = 'Elige una variedad e ingresa al menos un ramo.'; return; }
    const orderMax = Number(line.bunches) + linkedOrderProgress(order)[itemIndex];
    if (quantity > orderMax) { error.textContent = `Para esta categoría puedes asignar hasta ${orderMax} ramos de esta variedad.`; return; }
    if (!linkedOrderVarieties(item, lineIndex).some(choice => choice.key === selectedVariety)) { error.textContent = 'La variedad elegida ya no está disponible en esta categoría. Actualiza el inventario.'; return; }
    const nextLines = state.lines.filter((_, index) => index !== lineIndex).map(row => ({ ...row }));
    const sources = state.inventory.filter(row => row.gradeCm === item.grade && clientKey(row.variety) === selectedVariety).sort((a, b) => a.date.localeCompare(b.date));
    const allocations = [];
    let remaining = quantity;
    for (const source of sources) {
      if (!remaining) break;
      const used = nextLines.filter(row => (row.sourceKey || row.key) === source.key).reduce((sum, row) => sum + Number(row.bunches), 0);
      const available = Math.max(0, Number(source.bunches) - used);
      const use = Math.min(remaining, available);
      if (!use) continue;
      const price = selectedPrice($('#remission-client-name').value, source.variety, source.gradeCm);
      if (!price) { error.textContent = `No hay precio para ${source.variety} en este pedido.`; return; }
      allocations.push({ source, use, price: Number(price.pricePerBunch) });
      remaining -= use;
    }
    if (remaining) { error.textContent = `Faltan ${remaining} ramos de la variedad elegida. Selecciona otra o reduce la cantidad.`; return; }
    for (const { source, use, price } of allocations) {
      const key = `${source.key}:${source.gradeCm}:venta`;
      const existing = nextLines.find(row => row.key === key);
      if (existing) {
        existing.bunches += use;
        existing.stems = existing.bunches * existing.stemsPerBunch;
        existing.subtotal = existing.bunches * existing.unitPriceBunch;
      } else nextLines.push({ key, sourceKey: source.key, date: source.date, variety: source.variety, gradeCm: source.gradeCm, stemsPerBunch: source.stemsPerBunch, bunches: use, stems: use * source.stemsPerBunch, unitPriceBunch: price, subtotal: use * price, isDonation: false });
    }
    state.lines = nextLines;
    renderVarietyOptions();
    renderLines();
    return;
  }
  const button = event.target.closest('[data-guide-add]');
  if (!button) return;
  const order = state.portalOrders.find(item => String(item.id) === $('#portal-order-id').value);
  const index = Number(button.dataset.guideAdd);
  const item = order?.items[index];
  if (!item) return;
  const row = button.closest('.linked-order-guide-row');
  const variety = row.querySelector('select[data-guide-index]')?.value;
  const quantity = Number(row.querySelector('input[data-guide-index]')?.value);
  const pending = linkedOrderProgress(order)[index];
  const error = $('#linked-order-guide-error');
  error.textContent = '';
  if (!variety) { error.textContent = 'Elige una variedad para esta línea.'; return; }
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > pending) { error.textContent = `Indica entre 1 y ${pending} ramos para esta línea.`; return; }
  $('#step-grade-filter').value = item.grade;
  state.stepGrade = item.grade;
  renderVarietyOptions();
  $('#line-variety').value = variety;
  $('#line-bunches').value = quantity;
  $('#line-donation').checked = false;
  $('#add-line-button').click();
  if ($('#line-error').textContent) $('#linked-order-guide-error').textContent = $('#line-error').textContent;
});
$('#linked-order-guide').addEventListener('change', event => {
  const replacement = event.target.closest('select[data-guide-replace]');
  if (replacement) {
    const row = replacement.closest('.linked-order-guide-assigned-row');
    const input = row.querySelector('input[data-guide-quantity]');
    const order = state.portalOrders.find(item => String(item.id) === $('#portal-order-id').value);
    const itemIndex = Number(replacement.closest('[data-guide-editor]')?.dataset.guideEditor);
    const line = state.lines[Number(replacement.dataset.guideReplace)];
    const available = Number(replacement.selectedOptions[0]?.dataset.available || 0);
    const orderMax = line && order ? Number(line.bunches) + linkedOrderProgress(order)[itemIndex] : 0;
    input.max = Math.min(available, orderMax);
    if (Number(input.value) > Number(input.max) && Number(input.max) > 0) input.value = input.max;
    return;
  }
  const select = event.target.closest('select[data-guide-index]');
  if (!select?.value) return;
  const order = state.portalOrders.find(item => String(item.id) === $('#portal-order-id').value);
  if (!order) return;
  const pending = linkedOrderProgress(order)[Number(select.dataset.guideIndex)];
  const available = Number(select.selectedOptions[0].dataset.available);
  const input = select.closest('.linked-order-guide-row').querySelector('input[data-guide-index]');
  input.value = Math.min(pending, available);
  input.max = Math.min(pending, available);
});
$('#portal-orders-list').addEventListener('click', event => {
  const button = event.target.closest('[data-remit-order]');
  if (!button) return;
  switchView('new-remission');
  $('#portal-order-id').value = button.dataset.remitOrder;
  $('#portal-order-id').dispatchEvent(new Event('change'));
});
$('#line-variety').addEventListener('change', renderStockPreview);
$('#remission-client-name').addEventListener('input', () => { fillClientDocument(); renderStockPreview(); });
$('#remission-client-name').addEventListener('change', () => {
  fillClientDocument();
  if (!state.lines.length) return;
  state.lines = [];
  renderLines();
  toast('Se ajustó el cliente; agregue nuevamente las variedades para aplicar sus precios.');
});

document.addEventListener('click', async event => {
  const remissionButton = event.target.closest('[data-remission-id]');
  const cancelButton = event.target.closest('[data-cancel-remission]');
  const cancelTransferButton = event.target.closest('[data-cancel-transfer]');
  const cancelWasteButton = event.target.closest('[data-cancel-waste]');
  const cancelAdjustmentButton = event.target.closest('[data-cancel-adjustment]');
  const removeButton = event.target.closest('[data-remove-line-group]');
  const removePriceDraft = event.target.closest('[data-remove-price-draft]');
  const editPriceClient = event.target.closest('[data-edit-price-client]');
  const deletePriceClient = event.target.closest('[data-delete-price-client]');
  const togglePriceClient = event.target.closest('[data-toggle-price-client]');
  const priceGradeButton = event.target.closest('[data-price-grade]');
  const priceEntryGradeButton = event.target.closest('[data-price-entry-grade]');
  const varietyPickerToggle = event.target.closest('.variety-picker-trigger');
  const varietyPickerOption = event.target.closest('[data-line-variety-option]');
  const closeButton = event.target.closest('[data-close-dialog]');
  if (remissionButton) {
    openRemission(remissionButton.dataset.remissionId);
  }
  if (cancelButton) openCancelRemission(cancelButton.dataset.cancelRemission);
  if (cancelTransferButton && window.confirm('¿Anular este traslado y devolver los ramos a Bajas?')) {
    cancelTransferButton.disabled = true;
    try {
      await api(`/api/export-transfers/${cancelTransferButton.dataset.cancelTransfer}/cancel`, { method: 'PUT', body: '{}' });
      await refreshAll();
      toast('Traslado anulado. Los ramos volvieron a Bajas.');
    } catch (requestError) { toast(requestError.message); cancelTransferButton.disabled = false; }
  }
  if (cancelWasteButton) {
    const reason = window.prompt('Motivo para anular el desecho y devolver los ramos al inventario:');
    if (reason === null) return;
    if (!reason.trim()) return toast('Indique el motivo de la anulación.');
    cancelWasteButton.disabled = true;
    try {
      await api(`/api/inventory/waste/${cancelWasteButton.dataset.cancelWaste}/cancel`, { method: 'PUT', body: JSON.stringify({ reason: reason.trim() }) });
      await refreshAll();
      toast('Desecho anulado. Los ramos volvieron al inventario.');
    } catch (requestError) { toast(requestError.message); cancelWasteButton.disabled = false; }
  }
  if (cancelAdjustmentButton) {
    const reason = window.prompt('Motivo para anular el ajuste y revertir su efecto en el inventario:');
    if (reason === null) return;
    if (!reason.trim()) return toast('Indique el motivo de la anulación.');
    if (!window.confirm('¿Confirmar la anulación de este ajuste? Quedará registrada en el historial.')) return;
    cancelAdjustmentButton.disabled = true;
    try {
      await api(`/api/inventory/reconciliation/${cancelAdjustmentButton.dataset.cancelAdjustment}/cancel`, { method: 'PUT', body: JSON.stringify({ reason: reason.trim() }) });
      await refreshAll();
      toast('Ajuste anulado. El inventario se actualizó.');
    } catch (requestError) { toast(requestError.message); cancelAdjustmentButton.disabled = false; }
  }
  if (removeButton) {
    const group = groupedRemissionLines()[Number(removeButton.dataset.removeLineGroup)];
    const quantity = group?.type === 'eucalyptus' ? `${group.stems} tallos` : `${group?.bunches} ramos`;
    if (group && (group.keys.length === 1 || window.confirm(`¿Quitar todos los ${quantity} de ${group.variety} · ${group.gradeCm} de esta remisión?`))) {
      const keys = new Set(group.keys);
      state.lines = state.lines.filter(row => !keys.has(row.key));
      $('#remission-error').textContent = '';
      renderVarietyOptions();
      renderLines();
    }
  }
  if (removePriceDraft) { state.priceDrafts.splice(Number(removePriceDraft.dataset.removePriceDraft), 1); renderPriceEntry(); }
  if (varietyPickerToggle) {
    const picker = $('#line-variety-picker');
    const open = picker.classList.toggle('is-open');
    varietyPickerToggle.setAttribute('aria-expanded', String(open));
  } else if (varietyPickerOption) {
    $('#line-variety').value = varietyPickerOption.dataset.lineVarietyOption;
    renderVarietyPicker(remissionVarietyGroups());
    renderStockPreview();
  } else if (!event.target.closest('#line-variety-picker')) {
    $('#line-variety-picker')?.classList.remove('is-open');
  }
  if (togglePriceClient) {
    const key = togglePriceClient.dataset.togglePriceClient;
    if (state.expandedPriceClients.has(key)) state.expandedPriceClients.delete(key);
    else state.expandedPriceClients.add(key);
    renderPrices();
  }
  if (priceGradeButton) {
    state.selectedPriceGrades.set(priceGradeButton.dataset.priceClient, priceGradeButton.dataset.priceGrade);
    renderPrices();
  }
  if (priceEntryGradeButton) {
    $('#price-form').elements.gradeCm.value = priceEntryGradeButton.dataset.priceEntryGrade;
    $('#price-error').textContent = '';
    renderPriceEntry();
  }
  if (editPriceClient) {
    const key = editPriceClient.dataset.editPriceClient;
    const rows = state.prices.filter(row => (clientKey(row.clientName) || '__GENERAL__') === key);
    if (rows.length) {
      state.editingPriceClientKey = key;
      state.priceDrafts = rows.map(row => ({ variety: varieties.find(variety => clientKey(variety) === clientKey(row.variety)) || row.variety, gradeCm: row.gradeCm, pricePerBunch: row.pricePerBunch }));
      $('#price-client-name').value = rows[0].clientName || '';
      $('#price-form').elements.gradeCm.value = rows.some(row => row.gradeCm === 'NACIONAL') ? 'NACIONAL' : rows[0].gradeCm;
      $('#price-variety').value = '';
      $('#price-form').elements.pricePerBunch.value = '';
      $('#price-error').textContent = 'Editando la lista completa: puede cambiar, agregar o quitar variedades y luego guardar.';
      renderPriceEntry();
      switchView('prices');
    }
  }
  if (deletePriceClient) {
    const key = deletePriceClient.dataset.deletePriceClient;
    const rows = state.prices.filter(row => (clientKey(row.clientName) || '__GENERAL__') === key);
    const label = rows[0]?.clientName || 'el precio general';
    if (rows.length && window.confirm(`Se eliminarán los ${rows.length} precios de ${label}. ¿Desea continuar?`)) {
      deletePriceClient.disabled = true;
      try {
        await Promise.all(rows.map(row => api(`/api/price-lists/${row.id}`, { method: 'DELETE' })));
        if (state.editingPriceClientKey === key) { state.priceDrafts = []; state.editingPriceClientKey = null; $('#price-form').reset(); }
        await refreshAll();
        toast(`Precios de ${label} eliminados.`);
      } catch (error) { $('#price-error').textContent = error.message; }
      finally { deletePriceClient.disabled = false; }
    }
  }
  if (closeButton) $(`#${closeButton.dataset.closeDialog}`).close();
});

$('#add-line-button').addEventListener('click', () => {
  const isDonation = $('#line-donation').checked;
  const item = remissionVarietyGroups().find(row => row.key === $('#line-variety').value);
  const bunches = Math.max(0, Number.parseInt($('#line-bunches').value, 10) || 0);
  const error = $('#line-error'); error.textContent = '';
  if (!item) return error.textContent = 'Seleccione una variedad.';
  if (!bunches) return error.textContent = 'Ingrese al menos un ramo.';
  if (bunches > item.availableBunches) return error.textContent = `Disponibles: ${item.availableBunches} ramos.`;
  let pending = bunches;
  const sourceRows = state.inventory.filter(row => clientKey(row.variety) === item.key && (state.stepGrade === 'ALL' || row.gradeCm === state.stepGrade)).sort((a, b) => a.date.localeCompare(b.date));
  const remainingFor = source => Math.max(0, source.bunches - state.lines.filter(row => (row.sourceKey || row.key) === source.key).reduce((sum, row) => sum + row.bunches, 0));
  const allocations = [];
  for (const source of sourceRows) {
    if (!pending) break;
    const gradeCm = source.gradeCm;
    const available = remainingFor(source);
    if (!available) continue;
    const price = selectedPrice($('#remission-client-name').value, source.variety, gradeCm);
    if (!isDonation && !price) return error.textContent = $('#portal-order-id').value ? `${source.variety} · ${gradeCm} no coincide con un producto del pedido seleccionado.` : `No hay precio para ${source.variety} · ${gradeCm}. Regístrelo en Lista de precios.`;
    const use = Math.min(pending, available);
    allocations.push({ source, gradeCm, price, use });
    pending -= use;
  }
  for (const { source, gradeCm, price, use } of allocations) {
    const lineKey = `${source.key}:${gradeCm}:${isDonation ? 'donacion' : 'venta'}`;
    const existing = state.lines.find(row => row.key === lineKey);
    if (existing) { existing.bunches += use; existing.stems = existing.bunches * existing.stemsPerBunch; existing.subtotal = existing.bunches * existing.unitPriceBunch; }
    else state.lines.push({ key: lineKey, sourceKey: source.key, date: source.date, variety: source.variety, gradeCm, stemsPerBunch: source.stemsPerBunch, bunches: use, stems: use * source.stemsPerBunch, unitPriceBunch: isDonation ? 0 : price.pricePerBunch, subtotal: isDonation ? 0 : use * price.pricePerBunch, isDonation });
  }
  $('#remission-error').textContent = '';
  $('#line-variety').value = ''; $('#line-bunches').value = 1; $('#line-donation').checked = false; renderVarietyOptions(); renderLines();
});

$('#export-variety').innerHTML = '<option value="">Seleccione una variedad</option>' + varieties.map(variety => `<option value="${escapeHtml(variety)}">${escapeHtml(variety)}</option>`).join('');
$('#price-form').elements.gradeCm.addEventListener('change', renderPriceEntry);
$('#add-export-button').addEventListener('click', () => {
  const isDonation = $('#export-donation').checked;
  const variety = $('#export-variety').value;
  const gradeCm = $('#export-grade').value;
  const bunches = Number($('#export-bunches').value);
  const stemsPerBunch = Number($('#export-stems').value);
  const error = $('#export-error'); error.textContent = '';
  if (!variety) return error.textContent = 'Seleccione una variedad de exportación.';
  if (!Number.isSafeInteger(bunches) || bunches < 1 || !Number.isSafeInteger(stemsPerBunch) || stemsPerBunch < 1) return error.textContent = 'Ingrese ramos y tallos por ramo válidos.';
  const price = selectedPrice($('#remission-client-name').value, variety, gradeCm);
  if (!isDonation && !price) return error.textContent = $('#portal-order-id').value ? `${variety} · exportación ${gradeCm} cm no coincide con el pedido seleccionado.` : `No hay precio para ${variety} · exportación ${gradeCm} cm. Regístrelo en Lista de precios.`;
  const key = `export:${clientKey(variety)}:${gradeCm}:${stemsPerBunch}:${isDonation ? 'donacion' : 'venta'}`;
  const existing = state.lines.find(row => row.key === key);
  if (existing) { existing.bunches += bunches; existing.stems = existing.bunches * stemsPerBunch; existing.subtotal = existing.bunches * existing.unitPriceBunch; }
  else state.lines.push({ type: 'export', key, variety, gradeCm, stemsPerBunch, bunches, stems: bunches * stemsPerBunch, unitPriceBunch: isDonation ? 0 : Number(price.pricePerBunch), subtotal: isDonation ? 0 : bunches * Number(price.pricePerBunch), isDonation });
  $('#export-variety').value = ''; $('#export-bunches').value = 1; $('#export-donation').checked = false; renderLines();
});
$('#add-eucalyptus-button').addEventListener('click', () => {
  const isDonation = $('#eucalyptus-donation').checked;
  const stems = Number($('#eucalyptus-stems').value);
  const error = $('#eucalyptus-error'); error.textContent = '';
  if (!Number.isSafeInteger(stems) || stems < 1) return error.textContent = 'Ingrese una cantidad válida de tallos.';
  if (isDonation && $('#portal-order-id').value) return error.textContent = 'En una remisión vinculada no se pueden agregar donaciones de Eucalipto.';
  const price = selectedPrice($('#remission-client-name').value, 'EUCALIPTO', 'HOJA');
  if (!isDonation && !price) return error.textContent = 'No hay precio por tallo de Eucalipto para este cliente. Regístrelo en Lista de precios.';
  const existing = state.lines.find(row => row.type === 'eucalyptus' && row.isDonation === isDonation);
  const totalStems = stems + (existing?.stems || 0);
  const order = state.portalOrders.find(item => String(item.id) === $('#portal-order-id').value);
  const orderedEucalyptus = order?.items.filter(item => item.grade === 'EUCALIPTO').reduce((sum, item) => sum + Number(item.bunches), 0) || 0;
  const subtotal = isDonation ? 0 : Math.min(totalStems, orderedEucalyptus) * Number(price.pricePerBunch) + Math.max(0, totalStems - orderedEucalyptus) * (orderedEucalyptus ? defaultPriceByGrade.HOJA : Number(price.pricePerBunch));
  if (existing) { existing.stems = totalStems; existing.subtotal = subtotal; }
  else state.lines.push({ type: 'eucalyptus', key: `eucalyptus:${isDonation ? 'donacion' : 'venta'}`, variety: 'EUCALIPTO', gradeCm: 'HOJA', stemsPerBunch: 0, bunches: 0, stems, unitPriceStem: isDonation ? 0 : Number(price.pricePerBunch), subtotal, isDonation });
  $('#eucalyptus-stems').value = 25; $('#eucalyptus-donation').checked = false; renderLines();
});

$('#remission-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.submitter;
  $('#remission-error').textContent = '';
  if (!state.lines.length) return $('#remission-error').textContent = 'Agregue al menos una variedad.';
  const payload = { ...Object.fromEntries(new FormData(event.currentTarget)), items: state.lines.map(line => line.type === 'eucalyptus' ? { type: 'eucalyptus', stems: line.stems, isDonation: line.isDonation } : line.type === 'export' ? { type: 'export', variety: line.variety, gradeCm: line.gradeCm, stemsPerBunch: line.stemsPerBunch, bunches: line.bunches, isDonation: line.isDonation } : { key: line.sourceKey || line.key, bunches: line.bunches, isDonation: line.isDonation }) };
  button.disabled = true;
  try {
    const remission = await api('/api/remissions', { method: 'POST', body: JSON.stringify(payload) });
    renderDocument(remission);
    clearRemission();
    $('#remission-dialog').showModal();
    try {
      await refreshAll();
      toast(remission.portalOrderId ? `Remisión finalizada. Pedido #${remission.portalOrderId} despachado y reserva liberada.` : 'Remisión finalizada. Inventario y resumen actualizados.');
    } catch {
      toast('Remisión guardada. No se pudo actualizar la pantalla; use Actualizar inventario.');
    }
  } catch (error) { $('#remission-error').textContent = error.message; }
  finally { button.disabled = false; }
});

$('#add-price-draft').addEventListener('click', addPriceDraft);
$('#add-remaining-price-drafts').addEventListener('click', addRemainingPriceDrafts);
$('#apply-all-price-drafts').addEventListener('click', applyAllPriceDrafts);
$('#price-draft-lines').addEventListener('input', event => {
  const input = event.target.closest('[data-price-draft-index]');
  if (!input) return;
  const row = state.priceDrafts[Number(input.dataset.priceDraftIndex)];
  if (row) row.pricePerBunch = Number(input.value);
});

$('#price-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = event.submitter;
  const error = $('#price-error');
  error.textContent = '';
  if (!state.priceDrafts.length) return error.textContent = 'Agregue al menos una variedad a la lista antes de guardar.';
  if (state.priceDrafts.some(row => !Number.isFinite(row.pricePerBunch) || row.pricePerBunch <= 0)) return error.textContent = 'Revise los precios: todos deben ser mayores que cero.';
  button.disabled = true;
  try {
    const clientName = form.elements.clientName.value.trim();
    const currentKey = clientKey(clientName) || '__GENERAL__';
    await Promise.all(state.priceDrafts.map(row => api('/api/price-lists', { method: 'PUT', body: JSON.stringify({ clientName, ...row }) })));
    if (state.editingPriceClientKey === currentKey) {
      const stillPresent = row => state.priceDrafts.some(draft => clientKey(draft.variety) === clientKey(row.variety) && draft.gradeCm === row.gradeCm);
      await Promise.all(state.prices.filter(row => (clientKey(row.clientName) || '__GENERAL__') === currentKey && !stillPresent(row)).map(row => api(`/api/price-lists/${row.id}`, { method: 'DELETE' })));
    }
    form.reset();
    state.priceDrafts = [];
    state.editingPriceClientKey = null;
    await refreshAll();
    toast('Precios guardados. Las próximas remisiones usarán estos valores.');
  } catch (requestError) { error.textContent = requestError.message; }
  finally { button.disabled = false; }
});

$('#cancel-remission-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.submitter; const error = $('#cancel-remission-error'); error.textContent = '';
  const reason = $('#cancellation-reason').value.trim();
  if (!reason) return error.textContent = 'Ingrese el motivo de la anulación.';
  button.disabled = true;
  try {
    const remission = await api(`/api/remissions/${state.activeRemission.id}/cancel`, { method: 'PUT', body: JSON.stringify({ reason }) });
    $('#cancel-remission-dialog').close(); await refreshAll(); switchView('history'); toast('Remisión anulada. La flor volvió al inventario y se actualizó el consecutivo.');
  } catch (requestError) { error.textContent = requestError.message; }
  finally { button.disabled = false; }
});

$('#clear-remission').addEventListener('click', clearRemission);
$('#reports-access-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.submitter; const error = $('#reports-access-error'); error.textContent = '';
  button.disabled = true;
  try {
    await api('/api/reports/unlock', { method: 'POST', body: JSON.stringify({ password: $('#reports-password').value }) });
    state.reportsUnlocked = true;
    $('#reports-access-dialog').close();
    switchView('reports');
  } catch (requestError) { error.textContent = requestError.message; }
  finally { button.disabled = false; }
});
$('#generate-report').addEventListener('click', generateReport);
$('#export-report').addEventListener('click', exportReport);
$('#close-document').addEventListener('click', () => $('#remission-dialog').close());
$('#edit-document-notes').addEventListener('click', () => {
  const remission = state.activeRemission;
  if (!remission || remission.status !== 'FINALIZADA') return;
  $('#remission-notes-heading').textContent = `${remission.remissionNumber} · ${remission.clientName}`;
  $('#remission-notes-input').value = remission.notes || '';
  $('#remission-notes-error').textContent = '';
  $('#remission-notes-dialog').showModal();
});
$('#remission-notes-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.submitter;
  const error = $('#remission-notes-error'); error.textContent = '';
  button.disabled = true;
  try {
    const remission = await api(`/api/remissions/${state.activeRemission.id}/notes`, { method: 'PUT', body: JSON.stringify({ notes: $('#remission-notes-input').value }) });
    $('#remission-notes-dialog').close();
    renderDocument(remission);
    await refreshAll();
    toast('Observación de la remisión actualizada.');
  } catch (requestError) { error.textContent = requestError.message; }
  finally { button.disabled = false; }
});
$('#edit-document-prices').addEventListener('click', () => {
  if (!state.activeRemission) return;
  state.editingDocumentPrices = true;
  renderDocument(state.activeRemission);
});
$('#cancel-document-prices').addEventListener('click', () => {
  if (!state.activeRemission) return;
  state.editingDocumentPrices = false;
  renderDocument(state.activeRemission);
});
$('#save-document-prices').addEventListener('click', async event => {
  if (!state.activeRemission) return;
  const items = $$('[data-document-price]').flatMap(input => {
    const ids = input.dataset.documentPrice.split(',').map(Number);
    const originalPrices = input.dataset.documentOriginalPrices.split(',').map(Number);
    const currentPrice = Number(input.value);
    const unchanged = currentPrice === Number(input.dataset.documentDisplayPrice);
    return ids.map((id, index) => ({ id, unitPriceBunch: unchanged ? originalPrices[index] : currentPrice }));
  });
  if (items.some(item => !(item.unitPriceBunch > 0))) return toast('Ingrese un precio por unidad mayor que cero para cada variedad.');
  event.currentTarget.disabled = true;
  try {
    const remission = await api(`/api/remissions/${state.activeRemission.id}/prices`, { method: 'PUT', body: JSON.stringify({ items }) });
    state.activeRemission = remission;
    state.editingDocumentPrices = false;
    renderDocument(remission);
    await refreshAll();
    toast('Precios de la remisión actualizados. La lista de precios no cambió.');
  } catch (error) { toast(error.message); }
  finally { event.currentTarget.disabled = false; }
});
$('#print-document').addEventListener('click', () => {
  const originalTitle = document.title;
  document.title = $('#printable-document').dataset.filename || 'remision';
  window.addEventListener('afterprint', () => { document.title = originalTitle; }, { once: true });
  window.print();
});

(async function init() {
  const today = new Date().toISOString().slice(0, 10);
  $('#report-from').value = today; $('#report-to').value = today;
  try { const session = await api('/api/auth/session'); if (session.authenticated) await showApp(); else showLogin(); }
  catch { showLogin(); }
})();

setInterval(async () => {
  const appVisible = !$('#app-shell').classList.contains('is-hidden');
  if (!appVisible) return;
  await refreshAll();
  if (state.activeView === 'history') await loadFullHistory(true);
  if (state.activeView === 'reports' && state.reportsUnlocked && $('#report-from').value && $('#report-to').value) await generateReport();
}, 10000);

let lastResumeRefresh = 0;
function refreshWhenReturning() {
  if (document.visibilityState !== 'visible' || $('#app-shell').classList.contains('is-hidden') || Date.now() - lastResumeRefresh < 2000) return;
  lastResumeRefresh = Date.now();
  refreshAll();
}
document.addEventListener('visibilitychange', refreshWhenReturning);
window.addEventListener('focus', refreshWhenReturning);

setInterval(() => {
  if (!$('#app-shell').classList.contains('is-hidden') && state.activeView === 'new-remission' && document.visibilityState === 'visible') {
    refreshRemissionInventory();
  }
}, 3000);
