const $ = id => document.getElementById(id);
const format = n => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(Number(n || 0));
const gradeNames = { NACIONAL: 'Nacional bonchado', BAJAS: 'Bajas bonchadas', 'NACIONAL GRANEL': 'Nacional granel', 'BAJAS GRANEL': 'Bajas granel', '40': 'Exportación 40 cm', EUCALIPTO: 'Eucalipto' };
const gradeOrder = ['NACIONAL', 'BAJAS', 'NACIONAL GRANEL', 'BAJAS GRANEL', '40'];
const matrixGradeOrder = ['NACIONAL', 'NACIONAL GRANEL', 'BAJAS', 'BAJAS GRANEL', '40'];
const priceUnit = grade => grade === 'EUCALIPTO' ? 'tallo' : grade === 'NACIONAL GRANEL' || grade === 'BAJAS GRANEL' ? 'tabaco' : 'ramo';
const unit = (grade, quantity) => grade === 'EUCALIPTO' ? `${quantity} ${quantity === 1 ? 'tallo' : 'tallos'}` : `${quantity} ${quantity === 1 ? 'ramo' : 'ramos'}`;
let myOrders = [], editingOrder = null;
let priceFormDirty = false;
function showAdminView(view) {
  const selected = ['orders', 'recurring', 'inventory', 'granel', 'prices', 'customers', 'export'].includes(view) ? view : 'orders';
  document.querySelectorAll('[data-admin-view]').forEach(button => {
    if (button.dataset.adminView === selected) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  document.querySelectorAll('[data-admin-panel]').forEach(panel => { panel.hidden = panel.dataset.adminPanel !== selected; });
}
const swatches = { ROJOS:'#bb2137',BLANCOS:'#ece9e2','ROSADOS CLAROS':'#f5b4ca','ROSADOS MEDIOS':'#e77aa4','ROSADOS FUERTES':'#ca4178',AMARILLOS:'#efc84d',MORADOS:'#80619b',NARANJAS:'#e88745',PEACH:'#f3a98e',ARENA:'#c4ac88',EUCALIPTO:'#3d8a60','COLORES SURTIDOS':'linear-gradient(135deg,#d74453,#f2cf55,#83bb9c,#9d7ac3)' };
const colorTints = { ROJOS:'#ffe5e8',BLANCOS:'#f0efeb','ROSADOS CLAROS':'#ffe8f0','ROSADOS MEDIOS':'#ffd9e8','ROSADOS FUERTES':'#ffd2e4',AMARILLOS:'#fff0b5',MORADOS:'#eee1fa',NARANJAS:'#ffe2cb',PEACH:'#ffe8d9',ARENA:'#eee2d1',EUCALIPTO:'#e1f3e6','COLORES SURTIDOS':'#e8ebfa' };
const rainbow = 'linear-gradient(135deg,#e74f59,#f3b64c,#e9db56,#74c993,#70b4e4,#a68bd1)';
const pickupHourSelect = document.getElementById('pickup-hour');
function updatePickupHours() {
  const date = $('pickup-date').value;
  const previous = pickupHourSelect.value;
  pickupHourSelect.replaceChildren(new Option(date ? 'Selecciona la hora' : 'Elige primero el día', ''));
  pickupHourSelect.disabled = !date;
  $('existing-order-hint').textContent = '';
  if (!date) { if ($('review-dialog').open) { renderReviewSummary(); renderCart(); } return; }
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  const lastHour = day === 2 ? 14 : 13;
  for (let hour = 6; hour <= lastHour; hour += 1) pickupHourSelect.add(new Option(new Intl.DateTimeFormat('es-CO', { hour: 'numeric', hour12: true, timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 1, hour))), String(hour)));
  const existing = existingPickupOrder(date);
  if (existing) {
    pickupHourSelect.value = String(existing.pickup_hour);
    pickupHourSelect.disabled = true;
    $('existing-order-hint').textContent = existing.modifications_locked ? `El pedido #${existing.id} ya está en preparación y no admite más productos para este día.` : `Ya tienes el pedido #${existing.id} para este día. Los productos nuevos se agregarán a ese pedido y se conservará la hora de recogida.`;
  } else if ([...pickupHourSelect.options].some(option => option.value === previous)) pickupHourSelect.value = previous;
  if ($('review-dialog').open) { renderReviewSummary(); renderCart(); }
  syncOrderState();
}
$('pickup-date').addEventListener('change', updatePickupHours);
$('pickup-date').addEventListener('click', event => { try { event.currentTarget.showPicker?.(); } catch { event.currentTarget.focus(); } });
let role = null, catalog = [], prices = {}, cart = new Map(), lastOrderId = null, automaticWhatsApp = false, previewMode = false, pricingPolicy = '', salesPaused = false, adminCustomers = [], adminInventory = [], adminVisibleReductions = [], adminExportStock = [], adminGranelStock = [], recurringRules = [], recurringDraft = [], catalogEvents = null, ordering = false;
updatePickupHours();
async function api(url, options = {}) { const res = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', ...options.headers } }); const body = await res.json(); if (!res.ok) { const error = new Error(body.error || 'No se pudo completar la solicitud.'); error.status = res.status; throw error; } return body; }
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
function show(id) { for (const name of ['login','customer','admin']) $(name).classList.toggle('hidden', name !== id); $('logout').classList.toggle('hidden', id === 'login'); $('cart-bar').classList.toggle('hidden', id !== 'customer' || salesPaused || cart.size === 0); }
function toast(message) { $('toast').textContent = message; $('toast').classList.remove('hidden'); setTimeout(() => $('toast').classList.add('hidden'), 4200); }
function renderSalesPause() {
  $('sales-pause-notice').classList.toggle('hidden', !salesPaused);
  $('sales-control').classList.toggle('sales-control--paused', salesPaused);
  $('sales-control-title').textContent = salesPaused ? 'Pedidos en pausa' : 'Pedidos activos';
  $('sales-control-description').textContent = salesPaused ? 'Los clientes pueden consultar o cancelar sus pedidos. Los pedidos fijos tampoco se crearán hasta reanudar.' : 'Los clientes pueden realizar pedidos.';
  $('toggle-sales').textContent = salesPaused ? 'Reanudar pedidos' : 'Pausar pedidos';
  $('toggle-sales').className = salesPaused ? 'primary' : 'danger';
}
function cartKey(color, grade) { return `${color}|${grade}`; }
function existingPickupOrder(date) {
  return myOrders.filter(order => order.status === 'APROBADO' && String(order.pickup_date || '').slice(0, 10) === date)
    .sort((a, b) => Number(a.id) - Number(b.id))[0] || null;
}
function previousUnitPrice(item) {
  const saved = Number(item?.price_per_bunch);
  if (Number.isFinite(saved) && saved > 0) return saved;
  const quantity = Number(item?.bunches), subtotal = Number(item?.subtotal);
  if (Number.isFinite(quantity) && quantity > 0 && Number.isFinite(subtotal) && subtotal > 0) return subtotal / quantity;
  return null;
}
function currentPrice(color, grade) {
  return Number((color === 'ROJOS' ? prices.red?.[grade] : null) ?? prices[grade] ?? 0);
}
function priceTier(color, grade) { return `${color === 'ROJOS' ? 'ROJOS' : 'OTROS'}|${grade}`; }
function priceForPickup(color, grade) {
  const prior = existingPickupOrder($('pickup-date').value)?.items?.find(item => priceTier(item.color, item.grade) === priceTier(color, grade));
  return previousUnitPrice(prior) ?? currentPrice(color, grade);
}
function priceIssueForOrder(existing) {
  if (!existing) return '';
  for (const [key] of cart) {
    const [color, grade] = key.split('|');
    const previous = existing.items?.find(item => priceTier(item.color, item.grade) === priceTier(color, grade));
    if (!previous) continue;
    const saved = previousUnitPrice(previous);
    if (saved === null) return `No se pudo comprobar el precio anterior de ${gradeNames[grade] || grade}. Comunícate con el administrador antes de actualizar el pedido.`;
    if (saved !== currentPrice(color, grade) && pricingPolicy !== 'locked_by_tier') return 'El precio anterior ya se ve en pantalla, pero el servidor aún no está actualizado para conservarlo. Espera a que se publique la actualización antes de agregar productos.';
  }
  return '';
}
function renderReviewSummary() {
  const existing = existingPickupOrder($('pickup-date').value);
  const additions = [...cart].map(([key, quantity]) => {
    const [color, grade] = key.split('|');
    return { color, grade, quantity, price: priceForPickup(color, grade) };
  });
  const addedTotal = additions.reduce((sum, item) => sum + item.quantity * item.price, 0);
  const priorPrices = new Map();
  for (const { color, grade } of additions) {
    const previous = existing?.items?.find(item => priceTier(item.color, item.grade) === priceTier(color, grade));
    const saved = previousUnitPrice(previous);
    if (saved !== null && saved !== currentPrice(color, grade)) priorPrices.set(priceTier(color, grade), { color, grade, old: saved, current: currentPrice(color, grade) });
  }
  const products = additions.map(({ color, grade, quantity, price }) => {
    const background = color === 'COLORES SURTIDOS' ? rainbow : (colorTints[color] || '#f7eff2');
    return `<div class="review-product" style="--review-tint:${background}"><div class="review-product-name"><span class="review-swatch" style="background:${color === 'COLORES SURTIDOS' ? rainbow : (swatches[color] || '#ddd')}"></span><div><strong>${esc(color)}</strong><small>${esc(gradeNames[grade] || grade)}</small></div></div><div class="review-product-numbers"><span>${unit(grade, quantity)}</span><small>${format(price)} / ${priceUnit(grade)}</small><strong>${format(quantity * price)}</strong></div></div>`;
  }).join('');
  const notice = priorPrices.size ? `<div class="review-price-notice" role="status"><strong>Tu pedido #${existing.id} mantiene el precio anterior:</strong><ul>${[...priorPrices.values()].map(({ color, grade, old, current }) => `<li><strong>${color === 'ROJOS' ? 'Rojos · ' : ''}${esc(gradeNames[grade] || grade)}: ${format(old)} / ${priceUnit(grade)}</strong> (precio nuevo: ${format(current)})</li>`).join('')}</ul><p>Si pides estas categorías para otro día, se aplicará el precio nuevo.</p></div>` : '';
  const total = existing ? `<div class="review-total"><span>Productos que agregas</span><strong>${format(addedTotal)}</strong></div><div class="review-total review-total--accumulated"><span>Nuevo total del pedido</span><strong>${format(Number(existing.total) + addedTotal)}</strong></div>` : `<div class="review-total"><span>Total estimado</span><strong>${format(addedTotal)}</strong></div>`;
  $('review-items').innerHTML = `${notice}<div class="review-list">${products}</div>${total}`;
}
function cartIssue() {
  const byColor = new Map(catalog.map(row => [row.color, row]));
  for (const [key, quantity] of cart) {
    const [color, grade] = key.split('|');
    if (currentPrice(color, grade) <= 0) return `Falta configurar el precio de ${gradeNames[grade] || grade}.`;
    const available = byColor.get(color)?.grades[grade]?.bunches || 0;
    if (quantity > available) return `${gradeNames[grade] || grade} de ${color}: quedan ${available} ramos. Ajusta el pedido según el inventario actualizado.`;
  }
  for (const grade of gradeOrder) {
    const stock = catalog.filter(row => !['ROJOS', 'COLORES SURTIDOS'].includes(row.color))
      .reduce((sum, row) => sum + (row.grades[grade]?.bunches || 0), 0);
    const selected = [...cart].filter(([key]) => {
      const [color, itemGrade] = key.split('|');
      return itemGrade === grade && color !== 'ROJOS';
    }).reduce((sum, [, quantity]) => sum + quantity, 0);
    if (selected > stock) return `${gradeNames[grade]}: los colores surtidos y los colores individuales comparten ${stock} ramos. Reduce el pedido para continuar.`;
  }
  return '';
}
function syncOrderState(updateError = true) {
  const existing = existingPickupOrder($('pickup-date').value);
  const issue = salesPaused ? 'Estamos actualizando el sistema. Espera unos minutos para realizar o modificar pedidos.' : existing?.modifications_locked ? `El pedido #${existing.id} ya está en preparación. No puedes agregar más productos para este día.` : priceIssueForOrder(existing) || cartIssue();
  $('submit-order').textContent = existing ? 'Agregar al pedido existente' : 'Realizar pedido';
  $('submit-order').disabled = ordering || !automaticWhatsApp || !cart.size || Boolean(issue);
  if (updateError && $('review-dialog').open) $('order-error').textContent = issue;
  return issue;
}
function renderCatalog() {
  const available = catalog;
  if (!available.length) { $('catalog').innerHTML = '<p class="catalog-hint">No hay flor disponible por ahora.</p>'; renderCart(); return; }
  const column = grade => `<th scope="col" data-grade="${grade}"><span>${esc(gradeNames[grade])}</span><small>${prices[grade] ? `${format(prices[grade])} / ${priceUnit(grade)}` : 'Sin precio'}</small></th>`;
  const rows = available.map(row => `<tr><th scope="row"><span class="matrix-color"><span class="swatch" style="background:${row.color === 'COLORES SURTIDOS' ? rainbow : (swatches[row.color] || '#ddd')}"></span>${esc(row.color)}</span></th>${matrixGradeOrder.map(grade => {
    const stock = row.grades[grade]?.bunches || 0;
    const qty = cart.get(cartKey(row.color, grade)) || 0;
    const price = currentPrice(row.color, grade), priced = price > 0, canSelect = priced && !salesPaused;
    return `<td>${stock || qty ? `<div class="matrix-cell ${qty ? 'matrix-cell--selected' : ''}"><button data-action="minus" data-color="${esc(row.color)}" data-grade="${esc(grade)}" ${qty && canSelect ? '' : 'disabled'} aria-label="Quitar ${esc(gradeNames[grade])} de ${esc(row.color)}">−</button><input data-color="${esc(row.color)}" data-grade="${esc(grade)}" type="number" inputmode="numeric" min="0" max="${stock}" value="${qty}" ${canSelect ? '' : 'disabled'} aria-label="Ramos de ${esc(row.color)}, ${esc(gradeNames[grade])}"><button data-action="plus" data-color="${esc(row.color)}" data-grade="${esc(grade)}" ${qty >= stock || !canSelect ? 'disabled' : ''} aria-label="Agregar ${esc(gradeNames[grade])} de ${esc(row.color)}">+</button><small>● ${stock} unds</small>${!priced ? '<small>Sin precio</small>' : row.color === 'ROJOS' && prices.red?.[grade] ? `<small class="matrix-special-price">${format(price)} / ${priceUnit(grade)} rojo</small>` : ''}</div>` : '<div class="matrix-empty" aria-label="Sin disponibilidad">—</div>'}</td>`;
  }).join('')}</tr>`).join('');
  $('catalog').innerHTML = `<div class="matrix-availability-key"><span>CANTIDAD DISPONIBLE</span></div><div class="order-matrix-scroll"><table class="order-matrix"><thead><tr class="matrix-desktop-header"><th scope="col">Color</th>${matrixGradeOrder.map(column).join('')}</tr><tr class="matrix-mobile-group"><th scope="col" rowspan="2">Color</th><th scope="colgroup" colspan="2" data-family="nacional">NACIONAL</th><th scope="colgroup" colspan="2" data-family="bajas">BAJAS</th><th scope="col" rowspan="2" data-grade="40">Exportación 40 cm<small>${format(prices['40'])} / ramo</small></th></tr><tr class="matrix-mobile-grades">${matrixGradeOrder.slice(0, 4).map(grade => `<th scope="col" data-grade="${grade}"><span>${esc(({ NACIONAL: 'Bonchado', 'NACIONAL GRANEL': 'Granel', BAJAS: 'Bonchadas', 'BAJAS GRANEL': 'Granel' })[grade])}</span><small>${format(prices[grade])} / ${priceUnit(grade)}</small></th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;  $('catalog').querySelector('.matrix-help')?.remove();
  if (!prices['40']) $('catalog').querySelector('.matrix-mobile-group th[data-grade="40"] small').textContent = 'Sin precio';
  $('catalog').querySelectorAll('.matrix-cell').forEach(cell => {
    const input = cell.querySelector('input[data-color]');
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'mobile-quantity-trigger';
    trigger.dataset.quantityOpen = 'true';
    trigger.dataset.color = input.dataset.color;
    trigger.dataset.grade = input.dataset.grade;
    trigger.disabled = input.disabled;
    trigger.setAttribute('aria-label', `Cambiar cantidad de ${input.getAttribute('aria-label')}`);
    const stock = Number(input.max), selected = Number(input.value); trigger.innerHTML = `<span class="mobile-stock-value">${stock}</span><small>${input.disabled && !salesPaused ? 'Sin precio' : 'unds'}</small>${selected ? `<span class="mobile-picked">${selected} elegidos</span>` : ''}`;
    const specialPrice = cell.querySelector('.matrix-special-price');
    if (specialPrice) {
      cell.closest('tr').classList.add('matrix-row--special-price');
      trigger.setAttribute('aria-label', `${trigger.getAttribute('aria-label')}. Precio ${specialPrice.textContent}`);
      trigger.insertAdjacentHTML('beforeend', `<span class="mobile-special-price">${esc(specialPrice.textContent.replace(/\$\s+/, '$').replace(/\s*\/\s*/, '/'))}</span>`);
    }
    cell.append(trigger);
  });
  renderCart();
  syncOrderState();
}
let quantityTarget = null;
function openQuantityDialog(color, grade) {
  const stock = catalog.find(row => row.color === color)?.grades[grade]?.bunches || 0;
  quantityTarget = { color, grade, stock };
  $('quantity-title').textContent = `${color} · ${gradeNames[grade] || grade}`;
  $('quantity-available').textContent = `${stock} unds · ${format(currentPrice(color, grade))} / ${priceUnit(grade)}`;
  $('quantity-value').max = String(stock);
  $('quantity-value').value = String(cart.get(cartKey(color, grade)) || 0);
  $('quantity-dialog').showModal();
  $('quantity-value').focus();
}
function setQuantity(color, grade, value) {
  if (currentPrice(color, grade) <= 0 && Number(value) > 0) { toast(`Falta configurar el precio de ${gradeNames[grade] || grade}.`); return; }
  const stock = catalog.find(x => x.color === color)?.grades[grade]?.bunches || 0;
  const quantity = Math.max(0, Math.min(stock, Math.trunc(Number(value) || 0)));
  const key = cartKey(color, grade), previous = cart.get(key) || 0;
  if (quantity) cart.set(key, quantity); else cart.delete(key);
  const issue = cartIssue();
  if (issue && quantity > previous) { if (previous) cart.set(key, previous); else cart.delete(key); toast(issue); }
  renderCatalog();
}
function renderCart() { const count = [...cart.values()].reduce((a,b) => a+b,0), total = [...cart].reduce((sum,[key,n]) => { const [color, grade] = key.split('|'); return sum+n*priceForPickup(color, grade); },0); $('cart-count').textContent = count ? `${count} unidades` : 'Sin productos'; $('cart-total').textContent = format(total); $('cart-bar').classList.toggle('hidden', role !== 'customer' || salesPaused || !count); }
async function loadCatalog() {
  const priorIssue = cartIssue();
  const data = await api('/api/catalog'); catalog = data.colors; prices = data.prices; automaticWhatsApp = data.automaticWhatsApp; previewMode = Boolean(data.previewMode); pricingPolicy = data.pricingPolicy || ''; salesPaused = Boolean(data.salesPaused);
  renderSalesPause();
  if (salesPaused && $('quantity-dialog').open) $('quantity-dialog').close();
  if (salesPaused && $('edit-order-dialog').open) { $('edit-order-dialog').close(); toast('Los pedidos se pausaron. Podrás modificarlos al reanudar.'); }
  for (const key of cart.keys()) { const [color, grade] = key.split('|'); if (currentPrice(color, grade) <= 0) cart.delete(key); }
  $('notification-hint').textContent = salesPaused ? 'Estamos actualizando el sistema. Espera unos minutos para realizar o modificar pedidos.' : previewMode ? 'Vista previa: los pedidos son de muestra. No se usa la base de datos real ni se envían mensajes de WhatsApp.' : automaticWhatsApp ? '' : 'Los pedidos están temporalmente deshabilitados: falta configurar la confirmación automática de WhatsApp.';
  $('submit-order').textContent = 'Realizar pedido';
  const picker = $('color-select'), selected = picker.value; picker.replaceChildren(new Option('Selecciona un color', ''));
  const available = catalog.filter(row => gradeOrder.some(grade => row.grades[grade].bunches > 0) || [...cart.keys()].some(key => key.startsWith(`${row.color}|`)));
  for (const row of available) picker.add(new Option(row.color, row.color));
  $('color-options').innerHTML = available.map(row => `<button type="button" class="color-option ${row.color === 'COLORES SURTIDOS' ? 'assorted' : ''}" data-color-option="${esc(row.color)}" style="background-color:${colorTints[row.color] || '#fff'}"><span class="swatch" style="background:${swatches[row.color] || '#ddd'}"></span>${esc(row.color)}</button>`).join('');
  if ([...picker.options].some(option => option.value === selected)) picker.value = selected;
  renderCatalog();
  if ($('review-dialog').open) renderReviewSummary();
  if (!priorIssue && cartIssue()) toast('El inventario cambió. Ajusta tu pedido antes de continuar.');
}
async function loadMyOrders() {
  myOrders = await api('/api/my-orders');
  const container = $('my-orders');
  const historyOpen = container.querySelector('.order-history')?.open || false;
  const openFinished = new Set([...container.querySelectorAll('details.order-card--finished[open]')].map(card => card.id));
  const finishedStatuses = ['DESPACHADO', 'DESPACHADO_MANUAL', 'CANCELADO', 'RECHAZADO'];
  const finishedOrders = myOrders.filter(order => finishedStatuses.includes(order.status));
  const currentOrders = myOrders.filter(order => !finishedStatuses.includes(order.status));
  container.innerHTML = (currentOrders.map(order => orderHtml(order,false)).join('') || '<p>No tienes pedidos activos.</p>')
    + (finishedOrders.length ? `<details class="order-history" ${historyOpen ? 'open' : ''}><summary><span>Historial de pedidos finalizados</span><small>${finishedOrders.length} pedido${finishedOrders.length === 1 ? '' : 's'}</small></summary><div class="orders">${finishedOrders.map(order => orderHtml(order,false)).join('')}</div></details>` : '');
  for (const order of myOrders) {
    const card = container.querySelector(`#order-${order.id}`);
    if (!card) continue;
    if (openFinished.has(card.id)) card.open = true;
    if (Number(order.revision) > 1) card.insertAdjacentHTML('beforeend', `<p class="pickup-summary">Actualizado ${Number(order.revision) - 1} ${Number(order.revision) === 2 ? 'vez' : 'veces'} · ${new Date(order.updated_at).toLocaleString('es-CO')}</p>`);
    if (order.modifications_locked && order.status === 'APROBADO') card.insertAdjacentHTML('beforeend', '<p class="pickup-summary">En preparación: ya no se pueden agregar productos.</p>');
  }
  if ($('review-dialog').open) updatePickupHours();
  else renderCart();
}
function orderProductsHtml(items) {
  const groups = new Map();
  for (const item of items) {
    const grade = String(item.grade);
    if (!groups.has(grade)) groups.set(grade, new Map());
    const colors = groups.get(grade);
    colors.set(item.color, (colors.get(item.color) || 0) + Number(item.bunches));
  }
  const grades = [...groups.keys()].sort((a, b) => {
    const ai = gradeOrder.indexOf(a), bi = gradeOrder.indexOf(b);
    return (ai < 0 ? gradeOrder.length : ai) - (bi < 0 ? gradeOrder.length : bi) || a.localeCompare(b, 'es');
  });
  let totalBunches = 0, totalStems = 0;
  const sections = grades.map(grade => {
    const colors = [...groups.get(grade)].sort(([a], [b]) => a.localeCompare(b, 'es'));
    const total = colors.reduce((sum, [, quantity]) => sum + quantity, 0);
    if (grade === 'EUCALIPTO') totalStems += total;
    else totalBunches += total;
    const category = { NACIONAL: 'national', BAJAS: 'bajas', 'NACIONAL GRANEL': 'national-bulk', 'BAJAS GRANEL': 'bajas-bulk', '40': 'export', EUCALIPTO: 'eucalyptus' }[grade] || 'other';
    const rows = colors.map(([color, quantity]) => `<li><span class="order-color"><span class="order-color-swatch" style="background:${color === 'COLORES SURTIDOS' ? rainbow : (swatches[color] || '#ddd')}"></span>${esc(color)}</span><strong>${unit(grade, quantity)}</strong></li>`).join('');
    return `<section class="order-category order-category--${category}"><div class="order-category-head"><h4>${esc(gradeNames[grade] || grade)}</h4><strong>${unit(grade, total)}</strong></div><ul>${rows}</ul></section>`;
  }).join('');
  return `<div class="order-product-summary"><strong>Total: ${unit('NACIONAL', totalBunches)}</strong>${totalStems ? `<strong>${unit('EUCALIPTO', totalStems)}</strong>` : ''}</div><div class="order-category-list">${sections}</div>`;
}
function orderHtml(order, admin) {
  const shipped = ['DESPACHADO_MANUAL','DESPACHADO'].includes(order.status);
  const finished = shipped || (!admin && ['CANCELADO', 'RECHAZADO'].includes(order.status));
  const status = shipped ? 'shipped' : order.status === 'APROBADO' ? 'approved' : ['RECHAZADO','CANCELADO'].includes(order.status) ? 'rejected' : '';
  const statusLabel = order.status === 'DESPACHADO_MANUAL' ? 'DESPACHADO' : order.status;
  const active = ['PENDIENTE','APROBADO'].includes(order.status);
  const opening = finished ? `<details class="order-card order-card--finished ${shipped ? 'order-card--shipped' : 'order-card--closed'}" id="order-${order.id}">` : `<article class="order-card ${status === 'approved' ? 'order-card--approved' : ''}" id="order-${order.id}">`;
  const title = `Pedido #${order.id}${admin ? ` · ${esc(order.name)}` : ''}`;
  const subtitle = `${new Date(order.created_at).toLocaleString('es-CO')}${admin ? ` · ${esc(order.phone)}` : ''}`;
  const header = finished
    ? `<summary class="order-top"><span class="order-title-block"><strong class="order-title">${title}</strong><small>${subtitle}</small></span><span class="pill ${status}">${esc(statusLabel)}</span></summary>`
    : `<div class="order-top"><div><h3>${title}</h3><p>${subtitle}</p></div><span class="pill ${status}">${esc(statusLabel)}</span></div>`;
  const products = orderProductsHtml(order.items);
  const pending = new Map();
  for (const item of order.pending_items || []) if (Number(item.missing) > 0) {
    const key = `${item.color}|${item.grade}`;
    pending.set(key, (pending.get(key) || 0) + Number(item.missing));
  }
  const pendingHtml = pending.size ? `<div class="order-pending"><strong>Pendientes de disponibilidad · ${[...pending.values()].reduce((sum, value) => sum + value, 0)} ramos</strong><p>Estos ramos aún no están reservados ni incluidos en el valor total.</p><ul>${[...pending].map(([key, quantity]) => { const [color, grade] = key.split('|'); return `<li>${esc(color)} · ${esc(gradeNames[grade] || grade)}: <strong>${quantity} ramos</strong></li>`; }).join('')}</ul></div>` : '';
  const pickup = order.pickup_date ? `<p class="pickup-summary">Recogida: ${esc(String(order.pickup_date).slice(0,10))} · ${String(order.pickup_hour).padStart(2,'0')}:00</p>` : '';
  const price = `<p class="order-price"><strong>Valor total: ${format(order.total)}</strong>${order.notes ? ` · ${esc(order.notes)}` : ''}</p>`;
  const whatsapp = admin && order.whatsapp_status ? `<p class="notice-status">Aviso WhatsApp: ${order.whatsapp_status === 'SOLICITADO' ? 'aceptado por Meta' : order.whatsapp_status === 'ERROR' ? 'falló; se reintentará' : order.whatsapp_status === 'CANCELADO' ? 'cancelado' : automaticWhatsApp ? 'en proceso' : 'pendiente de configurar'}${order.whatsapp_status === 'ERROR' && order.whatsapp_error ? `<br><strong>${esc(order.whatsapp_error)}</strong>` : ''}</p>` : '';
  const rejection = order.rejection_reason ? `<p>Motivo: ${esc(order.rejection_reason)}</p>` : '';
  const actions = admin ? `<div class="order-actions">${order.status === 'PENDIENTE' ? `<button class="primary" data-decision="APROBADO" data-id="${order.id}">Aprobar pedido</button><button class="danger" data-decision="RECHAZADO" data-id="${order.id}">Rechazar</button>` : ''}${active ? `<button class="secondary" data-cancel-order="${order.id}">Cancelar pedido</button>` : ''}<button class="danger" data-delete-order="${order.id}">Eliminar pedido</button></div>` : active && !order.modifications_locked ? `<div class="order-actions">${order.status === 'APROBADO' && !salesPaused ? `<button class="primary" type="button" data-edit-order="${order.id}">Modificar pedido</button>` : ''}<button class="danger" data-customer-cancel-order="${order.id}">Cancelar pedido</button></div>` : '';
  return `${opening}${header}<div class="order-card-content">${products}${pendingHtml}${pickup}${price}${whatsapp}${rejection}${actions}</div>${finished ? '</details>' : '</article>'}`;
}
function updateEditOrderSummary() {
  if (!editingOrder) return;
  let total = 0, count = 0, changed = false, valid = true;
  for (const item of editingOrder.items) {
    const input = $('edit-order-items').querySelector(`[data-edit-id="${item.id}"]`);
    const quantity = Number(input.value);
    if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > 10000) { valid = false; continue; }
    if (quantity !== Number(item.bunches)) changed = true;
    count += quantity;
    total += quantity * previousUnitPrice(item);
    input.closest('.edit-order-row').classList.toggle('edit-order-row--removed', quantity === 0);
  }
  $('edit-order-total').textContent = format(total);
  $('edit-order-count').textContent = `${count} ${count === 1 ? 'unidad' : 'unidades'}`;
  $('save-order-edit').disabled = !valid || !changed || !count;
  $('edit-order-error').textContent = !valid ? 'Ingresa cantidades enteras entre 0 y 10.000.' : changed && !count ? 'Para quitar todos los productos, usa Cancelar pedido.' : '';
}
function openEditOrder(id) {
  if (salesPaused) return toast('Estamos actualizando el sistema. Espera unos minutos para modificar pedidos.');
  const order = myOrders.find(row => String(row.id) === String(id));
  if (!order || order.status !== 'APROBADO' || order.modifications_locked) return toast('Este pedido ya no se puede modificar.');
  if (order.items.some(item => !Number.isSafeInteger(Number(item.id)) || !(previousUnitPrice(item) > 0))) return toast('Actualiza la página para cargar los productos y precios del pedido.');
  editingOrder = order;
  $('edit-order-title').textContent = `Modificar pedido #${order.id}`;
  $('edit-order-pickup').textContent = `Recogida: ${String(order.pickup_date).slice(0,10)} · ${String(order.pickup_hour).padStart(2,'0')}:00`;
  $('edit-order-items').innerHTML = order.items.map(item => `<div class="edit-order-row"><div class="edit-order-product"><strong>${esc(item.color)}</strong><span>${esc(gradeNames[item.grade] || item.grade)} · ${format(previousUnitPrice(item))} / ${priceUnit(item.grade)}</span></div><div class="edit-order-controls"><button type="button" data-edit-step="-1" aria-label="Quitar una unidad de ${esc(item.color)}">−</button><input data-edit-id="${Number(item.id)}" type="number" inputmode="numeric" min="0" max="10000" step="1" value="${Number(item.bunches)}" aria-label="Cantidad de ${esc(item.color)} · ${esc(gradeNames[item.grade] || item.grade)}"><button type="button" data-edit-step="1" aria-label="Agregar una unidad de ${esc(item.color)}">+</button><button type="button" class="edit-order-remove" data-edit-remove="true">Quitar</button></div></div>`).join('');
  $('edit-order-error').textContent = '';
  updateEditOrderSummary();
  $('edit-order-dialog').showModal();
}
function renderCustomers(customers) {
  adminCustomers = customers;
  $('customer-count').textContent = customers.length;
  $('admin-customers').innerHTML = customers.map(customer => `<div class="customer-row"><div><strong>${esc(customer.name)}</strong><span>${customer.login_identifier ? `Usuario: ${esc(customer.login_identifier)} · ` : ''}WhatsApp: ${esc(customer.phone)} · ${customer.active ? 'Activo' : 'Inactivo'}</span></div><div class="customer-actions"><button class="secondary" type="button" data-edit-customer="${customer.id}">Editar</button><button class="danger" type="button" data-delete-customer="${customer.id}">Eliminar</button></div></div>`).join('') || '<p class="catalog-hint">Todavía no hay clientes registrados.</p>';
}
const weekdayNames = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
function renderRecurringDraft() {
  $('recurring-draft').innerHTML = recurringDraft.map((item, index) => `<div class="recurring-item"><span>${esc(item.color)} · ${esc(gradeNames[item.grade] || item.grade)}</span><strong>${item.bunches} ramos</strong><button class="danger" type="button" data-remove-recurring-item="${index}" aria-label="Quitar ${esc(item.color)}">Quitar</button></div>`).join('') || '<p>Agrega al menos un producto.</p>';
}
function resetRecurringForm() {
  $('recurring-form').reset();
  $('recurring-form').elements.ruleId.value = '';
  $('recurring-hour').value = '8';
  recurringDraft = [];
  renderRecurringDraft();
  $('recurring-message').textContent = '';
  $('recurring-form').querySelector('[type="submit"]').textContent = 'Guardar programación';
}
function renderRecurringRules() {
  const alerts = recurringRules.filter(rule => rule.active && (rule.last_error || ['PARCIAL', 'SIN_EXISTENCIAS'].includes(rule.last_status)));
  $('recurring-alert-count').hidden = !alerts.length;
  $('recurring-alert-count').textContent = alerts.length;
  $('recurring-rules').innerHTML = recurringRules.map(rule => {
    const days = rule.weekdays.map(day => weekdayNames[Number(day)]).join(', ');
    const products = rule.items.map(item => `${item.color} · ${gradeNames[item.grade] || item.grade}: ${item.bunches}`).join('; ');
    const missing = (rule.shortages || []).map(item => `${item.color} · ${gradeNames[item.grade] || item.grade}: faltaron ${item.missing}`).join('; ');
    const latest = rule.last_pickup_date ? `Última fecha creada: ${rule.last_pickup_date}${rule.order_id ? ` · Pedido #${rule.order_id}` : ''}` : 'La próxima fecha se creará al guardar.';
    return `<article class="recurring-rule${missing || rule.last_error ? ' recurring-rule--alert' : ''}"><div><strong>${esc(rule.name)}</strong><span>${esc(days)} · ${String(rule.pickup_hour).padStart(2,'0')}:00 · ${rule.active ? 'Activa' : 'Pausada'}</span><p>${esc(products)}</p><small>${esc(latest)}</small>${missing ? `<p class="recurring-warning">Pedido incompleto: ${esc(missing)}.</p>` : ''}${rule.last_error ? `<p class="recurring-warning">No se pudo crear: ${esc(rule.last_error)}</p>` : ''}</div><div class="recurring-rule-actions"><button class="secondary" type="button" data-edit-recurring="${rule.id}">Editar</button><button class="secondary" type="button" data-toggle-recurring="${rule.id}">${rule.active ? 'Pausar' : 'Reactivar'}</button><button class="danger" type="button" data-delete-recurring="${rule.id}">Eliminar</button></div></article>`;
  }).join('') || '<p>Aún no hay pedidos fijos programados.</p>';
}
async function loadRecurringRules() {
  recurringRules = await api('/api/admin/recurring');
  const select = $('recurring-customer');
  const selected = select.value;
  select.replaceChildren(new Option('Selecciona un cliente', ''), ...adminCustomers.filter(row => row.active).map(row => new Option(row.name, row.id)));
  if (selected) select.value = selected;
  renderRecurringRules();
}
function renderAdminInventory() {
  const container = $('admin-inventory');
  const openCells = new Set([...container.querySelectorAll('details[open]')].map(details => details.dataset.cell));
  const grade = $('inventory-grade').value;
  const cells = adminInventory.filter(cell => (!grade || cell.grade === grade) && (cell.real || cell.manual || cell.pending || cell.approved || cell.hidden));
  const totals = cells.reduce((sum, cell) => {
    for (const key of ['real', 'manual', 'pending', 'approved', 'hidden', 'available', 'shortage']) sum[key] += Number(cell[key] ?? 0);
    return sum;
  }, { real: 0, manual: 0, pending: 0, approved: 0, hidden: 0, available: 0, shortage: 0 });
  $('inventory-summary').innerHTML = `<strong>Inventario real: ${totals.real}</strong><span>Bajas granel sin registrar: ${totals.manual}</span><span>Pendientes: ${totals.pending}</span><span>Aprobados: ${totals.approved}</span><span>Ocultos en ventas: ${totals.hidden}</span><strong>Disponible: ${totals.available}</strong>${totals.shortage ? `<strong class="inventory-shortage">Faltan ${totals.shortage} ramos para cubrir pedidos pendientes y aprobados</strong>` : ''}`;
  cells.sort((a, b) => gradeOrder.indexOf(a.grade) - gradeOrder.indexOf(b.grade) || Object.keys(swatches).indexOf(a.color) - Object.keys(swatches).indexOf(b.color));
  container.innerHTML = cells.map(cell => {
    const cellKey = `${cell.color}|${cell.grade}`;
    const activeOrders = cell.orders.filter(order => ['PENDIENTE', 'APROBADO'].includes(order.status));
    return `<article class="inventory-card ${cell.shortage ? 'inventory-card--shortage' : ''}" style="--inventory-color:${swatches[cell.color] || '#5f8c70'}"><h3>${esc(cell.color)}<small>${esc(gradeNames[cell.grade] || cell.grade)}</small></h3><div class="inventory-figures"><span>Real<strong>${cell.real}</strong></span>${cell.grade === 'BAJAS GRANEL' ? `<span>Sin registrar<strong>${cell.manual || 0}</strong></span>` : ''}<span>Pendientes<strong>${cell.pending}</strong></span><span>Aprobados<strong>${cell.approved}</strong></span><span>Ocultos<strong>${cell.hidden || 0}</strong></span><span>Disponible<strong>${cell.available}</strong></span></div>${cell.shortage ? `<p class="inventory-shortage">Faltan ${cell.shortage} ramos para cubrir pedidos pendientes y aprobados.</p>` : ''}${activeOrders.length ? `<details data-cell="${esc(cellKey)}" ${openCells.has(cellKey) ? 'open' : ''}><summary>Ver ${activeOrders.length} pedido${activeOrders.length === 1 ? '' : 's'}</summary><ul>${activeOrders.map(order => `<li><strong>#${esc(order.id)}</strong> · ${esc(order.name)} · ${order.bunches} ramos · ${esc(order.status.toLowerCase())}</li>`).join('')}</ul></details>` : ''}</article>`;
  }).join('') || '<p>No hay ramos ni reservas para este grado.</p>';
}
function visibleStockSelection() {
  return { color: $('visible-stock-color').value, grade: $('visible-stock-grade').value };
}
function updateVisibleStockSelection() {
  const { color, grade } = visibleStockSelection();
  const hidden = adminVisibleReductions.reduce((sum, row) => sum + Number(row.bunches), 0);
  const selected = adminVisibleReductions.filter(row => (!color || row.color === color) && (!grade || row.grade === grade))
    .reduce((sum, row) => sum + Number(row.bunches), 0);
  $('visible-stock-state').textContent = hidden ? `${hidden} ramos ocultos en ventas.${color || grade ? ` En esta selección: ${selected}.` : ''}` : 'Sin ajustes de disponibilidad.';
  $('restore-visible-stock').disabled = selected === 0;
  $('restore-visible-stock').textContent = color || grade ? 'Restaurar selección' : 'Restaurar todos los ajustes';
}
async function loadAdminInventory() {
  const data = await api('/api/admin/inventory');
  adminInventory = data.inventory;
  adminVisibleReductions = data.reductions;
  updateVisibleStockSelection();
  renderAdminInventory();
}
function renderAdminOrders(orders) {
  const container = $('admin-orders');
  const previousGroups = [...container.querySelectorAll('.order-day:not([data-history])')];
  const openDays = new Set(previousGroups.filter(group => group.open).map(group => group.dataset.day));
  const openHistoryDays = new Set([...container.querySelectorAll('.order-day[data-history][open]')].map(group => group.dataset.day));
  const historyOpen = container.querySelector('.order-history')?.open || false;
  const openShipped = new Set([...container.querySelectorAll('details.order-card--shipped[open]')].map(card => card.id));
  const shippedOrders = orders.filter(order => ['DESPACHADO', 'DESPACHADO_MANUAL'].includes(order.status));
  const currentOrders = orders.filter(order => !['DESPACHADO', 'DESPACHADO_MANUAL'].includes(order.status));
  const target = new URLSearchParams(location.search).get('pedido');
  const targetOrder = orders.find(order => String(order.id) === target);
  const targetDay = targetOrder ? (targetOrder.pickup_date ? String(targetOrder.pickup_date).slice(0,10) : 'Sin fecha') : null;
  const targetShipped = targetOrder && ['DESPACHADO', 'DESPACHADO_MANUAL'].includes(targetOrder.status);
  const renderDays = (source, history) => {
    const grouped = new Map();
    for (const order of source) {
      const day = order.pickup_date ? String(order.pickup_date).slice(0,10) : 'Sin fecha';
      if (!grouped.has(day)) grouped.set(day, []);
      grouped.get(day).push(order);
    }
    const days = [...grouped.keys()].sort((a,b) => a === 'Sin fecha' ? 1 : b === 'Sin fecha' ? -1 : a.localeCompare(b));
    const defaultDay = days.find(day => grouped.get(day).some(order => order.status === 'PENDIENTE')) || days[0];
    return days.map(day => {
      const dayOrders = grouped.get(day);
      const pending = dayOrders.filter(order => order.status === 'PENDIENTE').length;
      const label = day === 'Sin fecha' ? day : new Date(`${day}T12:00:00Z`).toLocaleDateString('es-CO', { weekday:'long', day:'numeric', month:'long', year:'numeric', timeZone:'UTC' });
      const open = (day === targetDay && history === targetShipped) || (history ? openHistoryDays.has(day) : previousGroups.length ? openDays.has(day) : day === defaultDay);
      return `<details class="order-day" data-day="${esc(day)}" ${history ? 'data-history="true"' : ''} ${open ? 'open' : ''}><summary><span>${esc(label)}</span><span class="day-count">${dayOrders.length} pedido${dayOrders.length === 1 ? '' : 's'}${pending ? ` · ${pending} pendiente${pending === 1 ? '' : 's'}` : ''}</span></summary><div class="orders">${dayOrders.map(order => orderHtml(order,true)).join('')}</div></details>`;
    }).join('');
  };
  container.innerHTML = (renderDays(currentOrders, false) || '<p>No hay pedidos activos.</p>')
    + (shippedOrders.length ? `<details class="order-history" ${historyOpen || targetShipped ? 'open' : ''}><summary><span>Historial de pedidos despachados</span><small>${shippedOrders.length} pedido${shippedOrders.length === 1 ? '' : 's'}</small></summary><div class="orders">${renderDays(shippedOrders, true)}</div></details>` : '');
  for (const order of orders) {
    const card = container.querySelector(`#order-${order.id}`);
    if (!card) continue;
    if (card.matches('details.order-card--shipped') && (openShipped.has(card.id) || String(order.id) === target)) card.open = true;
    if (Number(order.revision) > 1) card.insertAdjacentHTML('beforeend', `<p class="pickup-summary">Pedido actualizado ${Number(order.revision) - 1} ${Number(order.revision) === 2 ? 'vez' : 'veces'} · ${new Date(order.updated_at).toLocaleString('es-CO')}</p>`);
    if (order.status === 'APROBADO') card.insertAdjacentHTML('beforeend', `<div class="order-actions"><button class="primary" type="button" data-dispatch-order="${order.id}">Despachar pedido</button><button class="secondary" type="button" data-toggle-modifications="${order.id}" data-locked="${order.modifications_locked ? 'true' : 'false'}">${order.modifications_locked ? 'Permitir más productos' : 'Cerrar modificaciones'}</button></div>${order.modifications_locked ? '<p class="pickup-summary">En preparación: el cliente no puede agregar productos.</p>' : ''}`);
    if (['DESPACHADO', 'DESPACHADO_MANUAL'].includes(order.status)) { card.querySelector('[data-delete-order]')?.remove(); card.insertAdjacentHTML('beforeend', `<p class="pickup-summary">Pedido terminado.</p>${order.status === 'DESPACHADO_MANUAL' ? `<div class="order-actions"><button class="secondary" type="button" data-undo-dispatch="${order.id}">Reabrir pedido</button></div>` : ''}`); }
    if (!order.customer_whatsapp_status) continue;
    const status = order.customer_whatsapp_status;
    const label = status === 'SOLICITADO' ? 'aceptada por Meta' : status === 'ERROR' ? 'falló; se reintentará' : status === 'CANCELADO' ? 'cancelada' : 'en proceso';
    card.insertAdjacentHTML('beforeend', `<p class="notice-status">Confirmación WhatsApp al cliente: ${label}${status === 'ERROR' && order.customer_whatsapp_error ? `<br><strong>${esc(order.customer_whatsapp_error)}</strong>` : ''}</p>`);
  }
}
async function loadAdmin() {
  const data = await api('/api/admin');
  prices = data.prices;
  salesPaused = Boolean(data.salesPaused);
  renderSalesPause();
  automaticWhatsApp = data.automaticWhatsApp;
  $('whatsapp-state').textContent = automaticWhatsApp ? 'Cada pedido nuevo se aprueba al registrarse. Se solicita un aviso a tu WhatsApp y una confirmación al cliente.' : 'La confirmación automática no está configurada: ' + data.whatsappConfigurationIssues.join('; ');
  if (!priceFormDirty && !$('prices-form').contains(document.activeElement)) {
    const descriptions = { NACIONAL: 'Ramos bonchados de todos los colores.', BAJAS: 'Ramos de bajas bonchadas de todos los colores.', 'NACIONAL GRANEL': 'Nacional a granel. El precio se muestra por tabaco.', 'BAJAS GRANEL': 'Bajas a granel. El precio se muestra por tabaco.', '40': 'Ramos de Exportación 40 cm. Configura sus existencias en la sección Exportación.' };
    const field = (grade, red = false) => `<label class="price-field"><strong>${red ? 'Rojos · ' : ''}${gradeNames[grade]}</strong><small>${red ? 'Solo cambia el precio de los rojos en esta categoría. Vacío = precio general.' : descriptions[grade]}</small><span>COP por ${priceUnit(grade)}</span><input name="${red ? `red:${grade}` : grade}" type="number" min="1" step="1" value="${red ? (prices.red?.[grade] ?? '') : (prices[grade] || '')}" ${red ? `placeholder="General: ${format(prices[grade])}"` : grade === '40' ? 'placeholder="Sin precio: no se puede pedir"' : 'required'}></label>`;
    $('prices-form').innerHTML = `<div class="price-group"><h3>Precios generales</h3><p>Aplican a todos los colores, excepto cuando los rojos tienen un valor especial.</p><div class="price-group-grid">${gradeOrder.slice(0,4).map(grade => field(grade)).join('')}</div></div><div class="price-group price-group--red"><h3>Precios especiales para rojos</h3><p>Si una casilla queda vacía, los rojos usan el precio general de esa categoría.</p><div class="price-group-grid">${gradeOrder.slice(0,4).map(grade => field(grade,true)).join('')}</div></div><div class="price-group price-group--export"><h3>Exportación 40 cm</h3><p>Precio por ramo de exportación para todos los colores. La cantidad disponible se ajusta en «Exportación 40 cm» del menú.</p><div class="price-group-grid">${field('40')}</div></div><p class="price-exception"><strong>Excepción:</strong> el cliente PRESTIGE conserva COP 5.000 en Nacional bonchado. Los pedidos ya realizados mantienen el precio con el que se registraron.</p><button class="primary">Guardar todos los precios</button>`;
  }
  $('pending-count').textContent = data.orders.filter(order => !['DESPACHADO', 'DESPACHADO_MANUAL'].includes(order.status)).length;
  renderAdminOrders(data.orders);
  const target = new URLSearchParams(location.search).get('pedido');
  if (target && /^\d+$/.test(target)) { const card = $('admin-orders').querySelector(`#order-${target}`); if (card) { card.classList.add('highlighted-order'); if (!loadAdmin.highlighted) { card.scrollIntoView({ behavior:'smooth', block:'center' }); loadAdmin.highlighted = true; } } }
  const newestId = data.orders.reduce((max, order) => Math.max(max, Number(order.id)), 0);
  if (lastOrderId !== null && newestId > lastOrderId) { toast('Llegó un pedido nuevo.'); if (Notification.permission === 'granted') new Notification('Prestige Roses', { body: 'Llegó un pedido nuevo aprobado automáticamente.' }); }
  lastOrderId = newestId;
  renderCustomers(data.customers);
  await loadRecurringRules().catch(error => { $('recurring-message').textContent = `No se pudieron cargar las programaciones: ${error.message}`; });
  await loadExportStock().catch(error => { $('export-stock-message').textContent = `No se pudieron cargar las existencias: ${error.message}`; });
  await loadGranelStock().catch(error => { $('granel-stock-message').textContent = `No se pudo cargar Bajas granel: ${error.message}`; });
  await loadAdminInventory().catch(error => { $('inventory-summary').textContent = `No se pudo cargar el inventario: ${error.message}`; });
}
async function loadGranelStock() {
  adminGranelStock = (await api('/api/admin/granel-manual-stock')).stocks;
  const summary = $('granel-stock-summary');
  summary.innerHTML = adminGranelStock.map(row => `<div><strong>${esc(row.color)}</strong><span>Real: ${row.real} · Carga manual: ${row.manual} · Visible de la carga: ${row.visibleManual}${row.newlyRegistered ? ` · Por conciliar: ${row.newlyRegistered}` : ''}</span></div>`).join('');
  for (const id of ['granel-stock-color', 'granel-reconcile-color']) {
    const select = $(id), previous = select.value;
    select.replaceChildren(...adminGranelStock.map(row => new Option(row.color, row.color)));
    select.value = adminGranelStock.some(row => row.color === previous) ? previous : adminGranelStock[0]?.color || '';
  }
  if (!$('granel-stock-form').contains(document.activeElement)) {
    $('granel-stock-manual').value = adminGranelStock.find(row => row.color === $('granel-stock-color').value)?.manual ?? 0;
  }
  $('granel-reconcile-bunches').max = adminGranelStock.find(row => row.color === $('granel-reconcile-color').value)?.newlyRegistered || 0;
}
async function loadExportStock() {
  const data = await api('/api/admin/export-stock');
  adminExportStock = data.stocks;
  const form = $('export-stock-form');
  if (form.contains(document.activeElement)) return;
  const picker = $('export-stock-color');
  const previous = picker.value;
  picker.replaceChildren(...adminExportStock.map(row => new Option(row.color, row.color)));
  picker.value = adminExportStock.some(row => row.color === previous) ? previous : adminExportStock[0]?.color || '';
  $('export-stock-available').value = adminExportStock.find(row => row.color === picker.value)?.available ?? '';
}
async function init() { const s = await api('/api/session'); role = s.role; catalogEvents?.close(); catalogEvents = null; if (role === 'customer') { show('customer'); $('greeting').textContent = `Hola, ${s.name} 👋`; await loadCatalog(); await loadMyOrders(); catalogEvents = new EventSource('/api/catalog/events'); catalogEvents.addEventListener('inventory', () => { if (!ordering) void loadCatalog().catch(() => {}); }); } else if (role === 'admin') { priceFormDirty = false; show('admin'); showAdminView('orders'); await loadAdmin(); if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); } else show('login'); }
$('login-form').addEventListener('submit', async e => { e.preventDefault(); $('login-error').textContent=''; try { await api('/api/login', { method:'POST',body:JSON.stringify({ role:$('admin-mode').checked?'admin':'customer',phone:$('phone').value,password:$('password').value }) }); $('password').value=''; await init(); } catch (err) { $('login-error').textContent=err.message; } });
$('logout').addEventListener('click', async () => { await api('/api/logout',{method:'POST'}); catalogEvents?.close(); catalogEvents = null; cart.clear(); role=null; show('login'); });
$('catalog').addEventListener('click', e => { const open=e.target.closest('[data-quantity-open]'); if (open) { openQuantityDialog(open.dataset.color,open.dataset.grade); return; } const b=e.target.closest('button[data-action]'); if (!b) return; const key=cartKey(b.dataset.color,b.dataset.grade); setQuantity(b.dataset.color,b.dataset.grade,(cart.get(key)||0)+(b.dataset.action==='plus'?1:-1)); });
$('catalog').addEventListener('change', e => { const input=e.target.closest('input[data-color]'); if(input) setQuantity(input.dataset.color,input.dataset.grade,input.value); });
$('close-quantity').addEventListener('click', () => $('quantity-dialog').close());
document.querySelectorAll('[data-quantity-step]').forEach(button => button.addEventListener('click', () => {
  if (!quantityTarget) return;
  const input = $('quantity-value');
  input.value = String(Math.max(0, Math.min(quantityTarget.stock, (Math.trunc(Number(input.value)) || 0) + Number(button.dataset.quantityStep))));
}));
$('quantity-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!quantityTarget) return;
  const { color, grade } = quantityTarget;
  $('quantity-dialog').close();
  setQuantity(color, grade, $('quantity-value').value);
  quantityTarget = null;
});
$('color-select').addEventListener('change', renderCatalog);
$('color-options').addEventListener('click', e => { const option = e.target.closest('[data-color-option]'); if (!option) return; $('color-select').value = option.dataset.colorOption; $('color-menu').open = false; renderCatalog(); });
$('refresh').addEventListener('click', async () => { try { await loadCatalog(); toast('Inventario actualizado.'); } catch(e) { toast(e.message); } });
$('review').addEventListener('click', () => {
  $('order-error').textContent = '';
  const today = new Date();
  $('pickup-date').min = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`;
  $('review-dialog').showModal();
  updatePickupHours();
  renderReviewSummary();
  syncOrderState();
});
$('submit-order').addEventListener('click', async () => {
  if (ordering) return;
  ordering = true;
  syncOrderState();
  try {
    const date = $('pickup-date').value, hour = $('pickup-hour').value;
    if (!date || hour === '') throw new Error('Selecciona el día y la hora de recogida.');
    await loadCatalog();
    const issue = syncOrderState();
    if (issue) throw new Error(issue);
    const items = [...cart].map(([key,bunches]) => { const [color,grade] = key.split('|'); return { color,grade,bunches }; });
    const expectedAddedTotal = items.reduce((sum, item) => sum + item.bunches * priceForPickup(item.color, item.grade), 0);
    const result = await api('/api/orders', { method:'POST', body:JSON.stringify({ items, notes:$('order-notes').value, pickupDate:date, pickupHour:hour, expectedAddedTotal }) });
    cart.clear();
    $('review-dialog').close();
    $('order-notes').value = ''; $('pickup-date').value = ''; updatePickupHours();
    $('order-success-title').textContent = result.updated ? '¡Pedido actualizado!' : '¡Pedido confirmado!';
    $('order-success-summary').textContent = `Pedido #${result.id} · Total acumulado ${format(result.total)} · Recogida ${date} a las ${String(result.pickupHour).padStart(2,'0')}:00`;
    $('order-success-message').textContent = previewMode ? 'Pedido de muestra guardado. No se envió ningún WhatsApp.' : result.updated ? 'Agregamos los productos al mismo pedido. Te enviaremos el resumen actualizado por WhatsApp.' : 'Tu pedido quedó aprobado. Te enviaremos la confirmación por WhatsApp.';
    $('order-success-dialog').showModal();
    void Promise.all([loadCatalog(), loadMyOrders()]).catch(() => toast('Actualiza la página para ver el pedido y la disponibilidad.'));
  } catch (error) { if (error.status === 409 || error.status === 503) { await loadMyOrders().catch(() => {}); await loadCatalog().catch(() => {}); } $('order-error').textContent = error.message; }
  finally { ordering = false; syncOrderState(false); }
});
$('close-order-success').addEventListener('click', () => $('order-success-dialog').close());
$('prices-form').addEventListener('input', () => { priceFormDirty = true; });
$('prices-form').addEventListener('submit', async e => { e.preventDefault(); try { const values=Object.fromEntries(new FormData(e.target)); const red={}; for (const grade of gradeOrder.slice(0,4)) { red[grade]=values[`red:${grade}`]; delete values[`red:${grade}`]; } await api('/api/admin/prices',{method:'PUT',body:JSON.stringify({ ...values,red })}); priceFormDirty = false; $('prices-message').textContent='Precios actualizados. Los pedidos existentes conservan sus precios anteriores.'; await loadAdmin(); } catch(err) { $('prices-message').textContent=err.message; } });
$('admin').addEventListener('click', event => { const button = event.target.closest('[data-admin-view]'); if (button) showAdminView(button.dataset.adminView); });
for (const color of Object.keys(swatches).filter(value => !['EUCALIPTO', 'COLORES SURTIDOS'].includes(value))) $('visible-stock-color').add(new Option(color, color));
for (const grade of gradeOrder) $('visible-stock-grade').add(new Option(gradeNames[grade], grade));
$('toggle-sales').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const result = await api('/api/admin/sales-pause', { method: 'PUT', body: JSON.stringify({ paused: !salesPaused }) });
    salesPaused = Boolean(result.salesPaused);
    renderSalesPause();
    toast(salesPaused ? 'Pedidos pausados. Los clientes ya no pueden registrar pedidos.' : 'Pedidos reanudados. Los clientes ya pueden registrar pedidos.');
  } catch (error) { toast(error.message); }
  finally { button.disabled = false; }
});
for (const color of Object.keys(swatches).filter(value => value !== 'EUCALIPTO')) $('recurring-color').add(new Option(color, color));
for (const grade of gradeOrder) $('recurring-grade').add(new Option(gradeNames[grade] || grade, grade));
for (let hour = 6; hour <= 14; hour += 1) $('recurring-hour').add(new Option(`${hour > 12 ? hour - 12 : hour}:00 ${hour < 12 ? 'a. m.' : 'p. m.'}`, String(hour)));
resetRecurringForm();
$('recurring-add-item').addEventListener('click', () => {
  const color = $('recurring-color').value, grade = $('recurring-grade').value, bunches = Number($('recurring-quantity').value);
  if (!color || !grade || !Number.isSafeInteger(bunches) || bunches < 1 || bunches > 10000) return toast('Selecciona color, categoría y cantidad válida.');
  if (recurringDraft.some(item => item.color === color && item.grade === grade)) return toast('Ese color y categoría ya están agregados.');
  recurringDraft.push({ color, grade, bunches });
  renderRecurringDraft();
  $('recurring-quantity').value = '1';
});
$('recurring-draft').addEventListener('click', event => {
  const button = event.target.closest('[data-remove-recurring-item]');
  if (!button) return;
  recurringDraft.splice(Number(button.dataset.removeRecurringItem), 1);
  renderRecurringDraft();
});
$('recurring-clear').addEventListener('click', resetRecurringForm);
$('recurring-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget, button = form.querySelector('[type="submit"]'), message = $('recurring-message');
  const ruleId = form.elements.ruleId.value;
  const body = { customerId: Number(form.elements.customerId.value), weekdays: [...form.querySelectorAll('[name="weekdays"]:checked')].map(input => Number(input.value)), pickupHour: Number(form.elements.pickupHour.value), items: recurringDraft };
  if (!body.weekdays.length || !body.items.length) return message.textContent = 'Elige un día y agrega al menos un producto.';
  button.disabled = true;
  message.textContent = '';
  try {
    const result = await api(ruleId ? `/api/admin/recurring/${ruleId}` : '/api/admin/recurring', { method: ruleId ? 'PUT' : 'POST', body: JSON.stringify(body) });
    resetRecurringForm();
    await loadRecurringRules();
    message.textContent = result.warning ? `Programación guardada. No se pudo crear el primer pedido: ${result.warning}` : ruleId ? 'Programación actualizada. El pedido ya creado conserva sus cantidades y precios.' : result.run?.status === 'PARCIAL' ? `Pedido #${result.run.orderId} creado para ${result.run.date} con lo disponible. Revisa el faltante resaltado abajo.` : result.run?.status === 'SIN_EXISTENCIAS' ? `No había flor disponible para ${result.run.date}. Revisa el faltante resaltado abajo.` : result.run?.orderId ? `Pedido #${result.run.orderId} creado y reservado para ${result.run.date}.` : 'Programación guardada.';
  } catch (error) { message.textContent = error.message; }
  finally { button.disabled = false; }
});
$('recurring-rules').addEventListener('click', async event => {
  const button = event.target.closest('[data-edit-recurring],[data-toggle-recurring],[data-delete-recurring]');
  if (!button) return;
  const id = Number(button.dataset.editRecurring || button.dataset.toggleRecurring || button.dataset.deleteRecurring);
  const rule = recurringRules.find(row => Number(row.id) === id);
  if (!rule) return;
  if (button.dataset.editRecurring) {
    const form = $('recurring-form');
    form.elements.ruleId.value = String(id);
    form.elements.customerId.value = String(rule.customer_id);
    form.elements.pickupHour.value = String(rule.pickup_hour);
    form.querySelectorAll('[name="weekdays"]').forEach(input => { input.checked = rule.weekdays.includes(Number(input.value)); });
    recurringDraft = rule.items.map(item => ({ color: item.color, grade: item.grade, bunches: Number(item.bunches) }));
    renderRecurringDraft();
    form.querySelector('[type="submit"]').textContent = 'Guardar cambios';
    $('recurring-message').textContent = 'Los cambios se aplicarán a las siguientes fechas. El pedido ya creado no cambia.';
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  if (button.dataset.deleteRecurring && !confirm(`¿Eliminar la programación de ${rule.name}? Los pedidos ya creados se conservarán.`)) return;
  button.disabled = true;
  try {
    if (button.dataset.deleteRecurring) await api(`/api/admin/recurring/${id}`, { method: 'DELETE' });
    else await api(`/api/admin/recurring/${id}/active`, { method: 'POST', body: JSON.stringify({ active: !rule.active }) });
    if (String($('recurring-form').elements.ruleId.value) === String(id)) resetRecurringForm();
    await loadRecurringRules();
    toast(button.dataset.deleteRecurring ? 'Programación eliminada. Los pedidos existentes se conservaron.' : rule.active ? 'Programación pausada.' : 'Programación reactivada.');
  } catch (error) { toast(error.message); button.disabled = false; }
});
$('export-stock-color').addEventListener('change', event => { $('export-stock-available').value = adminExportStock.find(row => row.color === event.target.value)?.available ?? ''; });
$('export-stock-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const message = $('export-stock-message');
  button.disabled = true;
  try {
    const color = form.elements.color.value;
    const available = Number(form.elements.available.value);
    await api('/api/admin/export-stock', { method: 'PUT', body: JSON.stringify({ color, available }) });
    message.textContent = `${color}: ${available} ramos disponibles en Exportación 40 cm.`;
    form.elements.available.blur();
    await loadExportStock();
  } catch (error) { message.textContent = error.message; }
  finally { button.disabled = false; }
});
$('granel-stock-color').addEventListener('change', event => {
  $('granel-stock-manual').value = adminGranelStock.find(row => row.color === event.target.value)?.manual ?? 0;
});
$('granel-reconcile-color').addEventListener('change', event => {
  $('granel-reconcile-bunches').value = '';
  $('granel-reconcile-bunches').max = adminGranelStock.find(row => row.color === event.target.value)?.newlyRegistered || 0;
});
$('granel-stock-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget, button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const color = form.elements.color.value, manual = Number(form.elements.manual.value);
    await api('/api/admin/granel-manual-stock', { method: 'PUT', body: JSON.stringify({ color, manual }) });
    $('granel-stock-message').textContent = `${color}: ${manual} ramos sin registrar guardados. Las reservas se descuentan aparte.`;
    form.elements.manual.blur();
    await loadGranelStock();
    await loadAdminInventory();
  } catch (error) { $('granel-stock-message').textContent = error.message; }
  finally { button.disabled = false; }
});
$('granel-reconcile-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget, button = form.querySelector('button[type="submit"]');
  const color = form.elements.color.value, bunches = Number(form.elements.bunches.value);
  if (!confirm(`¿Confirmas que ${bunches} ramos de ${color} · Bajas granel ya se registraron en el inventario real? Se restarán de la carga manual.`)) return;
  button.disabled = true;
  try {
    await api('/api/admin/granel-manual-stock/reconcile', { method: 'POST', body: JSON.stringify({ color, bunches }) });
    $('granel-reconcile-message').textContent = `${bunches} ramos conciliados. El inventario principal y los pedidos no cambiaron.`;
    form.elements.bunches.value = '';
    await loadGranelStock();
    await loadAdminInventory();
  } catch (error) { $('granel-reconcile-message').textContent = error.message; }
  finally { button.disabled = false; }
});
$('granel-reconcile-form').insertAdjacentHTML('afterend', '<button id="granel-new-real" class="secondary" type="button">Es flor nueva, sumar al disponible</button>');
$('granel-new-real').addEventListener('click', async event => {
  const button = event.currentTarget, color = $('granel-reconcile-color').value;
  const bunches = Number($('granel-reconcile-bunches').value);
  if (!Number.isSafeInteger(bunches) || bunches < 1) { $('granel-reconcile-message').textContent = 'Indica primero cuántos ramos nuevos registraste.'; return; }
  if (!confirm(`¿Confirmas que ${bunches} ramos de ${color} son flor nueva y distinta de la carga manual? Se sumarán a lo disponible.`)) return;
  button.disabled = true;
  try {
    await api('/api/admin/granel-manual-stock/new-real', { method: 'POST', body: JSON.stringify({ color, bunches }) });
    $('granel-reconcile-message').textContent = `${bunches} ramos reales nuevos añadidos al disponible. La carga manual sigue igual.`;
    $('granel-reconcile-bunches').value = '';
    await loadGranelStock();
    await loadAdminInventory();
  } catch (error) { $('granel-reconcile-message').textContent = error.message; }
  finally { button.disabled = false; }
});
$('customer-form').addEventListener('submit', async e => { e.preventDefault(); try { await api('/api/admin/customers',{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(e.target)))}); e.target.reset(); $('customer-message').textContent='Cliente creado. Comparte sus datos de acceso por privado.'; await loadAdmin(); } catch(err) { $('customer-message').textContent=err.message; } });
$('admin-customers').addEventListener('click', e => { const button = e.target.closest('[data-edit-customer]'); if (!button) return; const customer = adminCustomers.find(row => String(row.id) === button.dataset.editCustomer); if (!customer) return; const form = $('edit-customer-form'); form.elements.id.value = customer.id; form.elements.name.value = customer.name; form.elements.phone.value = customer.phone; form.elements.loginIdentifier.value = customer.login_identifier || ''; form.elements.password.value = ''; $('edit-customer-error').textContent = ''; $('edit-customer-dialog').showModal(); });
$('admin-customers').addEventListener('click', async e => { const button = e.target.closest('[data-delete-customer]'); if (!button) return; const customer = adminCustomers.find(row => String(row.id) === button.dataset.deleteCustomer); if (!customer) return; const count = Number(customer.order_count || 0); if (!confirm(`¿Eliminar a ${customer.name} y sus ${count} pedido(s)? Esta acción no se puede deshacer.`)) return; button.disabled = true; try { await api(`/api/admin/customers/${customer.id}`, { method:'DELETE' }); await loadAdmin(); toast('Cliente y pedidos eliminados.'); } catch (error) { toast(error.message); button.disabled = false; } });
$('close-customer-dialog').addEventListener('click', () => $('edit-customer-dialog').close());
$('edit-customer-form').addEventListener('submit', async e => { e.preventDefault(); const form = e.currentTarget, button = form.querySelector('[type="submit"]'); button.disabled = true; $('edit-customer-error').textContent = ''; try { const values = Object.fromEntries(new FormData(form)); await api(`/api/admin/customers/${values.id}`, { method:'PUT', body:JSON.stringify({ name:values.name, phone:values.phone, loginIdentifier:values.loginIdentifier, password:values.password }) }); $('edit-customer-dialog').close(); await loadAdmin(); toast('Cliente actualizado.'); } catch(err) { $('edit-customer-error').textContent = err.message; } finally { button.disabled = false; } });
$('admin-orders').addEventListener('click', async e => { const b=e.target.closest('[data-decision]'); if(!b)return; const reason=b.dataset.decision==='RECHAZADO'?prompt('Motivo para el cliente:'):''; if(b.dataset.decision==='RECHAZADO'&&reason===null)return; b.disabled=true; try { const result=await api(`/api/admin/orders/${b.dataset.id}`,{method:'PUT',body:JSON.stringify({decision:b.dataset.decision,reason})}); await loadAdmin(); toast(result.automaticConfirmation ? 'Pedido aprobado. Se está enviando la confirmación al cliente.' : 'Pedido actualizado. Abre WhatsApp para enviar la respuesta.'); if (result.whatsappUrl) window.open(result.whatsappUrl,'_blank','noopener,noreferrer'); } catch(err) { toast(err.message); b.disabled=false; } });
$('admin-orders').addEventListener('click', async e => { const button = e.target.closest('[data-delete-order]'); if (!button) return; if (!confirm(`¿Eliminar el pedido #${button.dataset.deleteOrder}? Esta acción no se puede deshacer.`)) return; button.disabled = true; try { await api(`/api/admin/orders/${button.dataset.deleteOrder}`, { method:'DELETE' }); await loadAdmin(); toast('Pedido eliminado.'); } catch (error) { toast(error.message); button.disabled = false; } });
$('admin-orders').addEventListener('click', async e => { const button = e.target.closest('[data-cancel-order]'); if (!button) return; if (!confirm(`¿Cancelar el pedido #${button.dataset.cancelOrder} y devolver sus ramos al portal?`)) return; button.disabled = true; try { await api(`/api/admin/orders/${button.dataset.cancelOrder}/cancel`, { method:'POST' }); await loadAdmin(); toast('Pedido cancelado. Los ramos volvieron a estar disponibles.'); } catch (error) { toast(error.message); button.disabled = false; } });
$('my-orders').addEventListener('click', async e => { const button = e.target.closest('[data-customer-cancel-order]'); if (!button) return; const id = button.dataset.customerCancelOrder; if (!confirm(`¿Cancelar el pedido #${id}? Los productos volverán al inventario del portal. Esta acción no se puede deshacer.`)) return; button.disabled = true; try { await api(`/api/my-orders/${id}/cancel`, { method:'POST' }); await loadMyOrders(); await loadCatalog(); toast('Pedido cancelado. Los productos volvieron al inventario del portal.'); } catch (error) { toast(error.message); button.disabled = false; } });
$('my-orders').addEventListener('click', event => { const button = event.target.closest('[data-edit-order]'); if (button) openEditOrder(button.dataset.editOrder); });
$('close-order-edit').addEventListener('click', () => { $('edit-order-dialog').close(); editingOrder = null; });
$('edit-order-dialog').addEventListener('close', () => { editingOrder = null; });
$('edit-order-items').addEventListener('input', event => { if (event.target.matches('input[data-edit-id]')) updateEditOrderSummary(); });
$('edit-order-items').addEventListener('click', event => {
  const button = event.target.closest('[data-edit-step],[data-edit-remove]');
  if (!button) return;
  const input = button.closest('.edit-order-row').querySelector('input[data-edit-id]');
  input.value = button.dataset.editRemove ? '0' : String(Math.max(0, Math.min(10000, (Number(input.value) || 0) + Number(button.dataset.editStep))));
  updateEditOrderSummary();
});
$('edit-order-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!editingOrder) return;
  const order = editingOrder;
  const button = $('save-order-edit');
  button.disabled = true;
  $('edit-order-error').textContent = '';
  try {
    const items = order.items.map(item => ({ id: Number(item.id), bunches: Number($('edit-order-items').querySelector(`[data-edit-id="${item.id}"]`).value) }));
    await api(`/api/my-orders/${order.id}`, { method: 'PUT', body: JSON.stringify({ revision: Number(order.revision), items }) });
    $('edit-order-dialog').close();
    editingOrder = null;
    await Promise.all([loadMyOrders(), loadCatalog()]);
    toast('Pedido modificado. Las cantidades, la reserva y el total quedaron actualizados.');
  } catch (error) {
    if (error.status === 503) { await loadCatalog().catch(() => {}); button.disabled = false; toast(error.message); return; }
    if (error.status === 409) await loadCatalog().catch(() => {});
    updateEditOrderSummary();
    $('edit-order-error').textContent = error.message;
  }
});
$('admin-orders').addEventListener('click', async e => { const button = e.target.closest('[data-toggle-modifications]'); if (!button) return; button.disabled = true; try { const locked = button.dataset.locked !== 'true'; await api(`/api/admin/orders/${button.dataset.toggleModifications}/modifications`, { method:'POST', body:JSON.stringify({ locked }) }); await loadAdmin(); toast(locked ? 'Pedido en preparación: no admite más productos.' : 'El cliente puede volver a agregar productos a este pedido.'); } catch (error) { toast(error.message); button.disabled = false; } });
$('admin-orders').addEventListener('click', async e => { const button = e.target.closest('[data-dispatch-order]'); if (!button) return; if (!confirm(`¿Marcar el pedido #${button.dataset.dispatchOrder} como despachado? Confirma que la flor ya salió y el inventario real ya refleja esa salida.`)) return; button.disabled = true; try { await api(`/api/admin/orders/${button.dataset.dispatchOrder}/dispatch`, { method:'POST' }); await loadAdmin(); toast('Pedido despachado. Sus ramos ya no se descuentan por segunda vez.'); } catch (error) { toast(error.message); button.disabled = false; } });
$('admin-orders').addEventListener('click', async e => { const button = e.target.closest('[data-undo-dispatch]'); if (!button) return; if (!confirm(`¿Revertir el despacho manual del pedido #${button.dataset.undoDispatch}? El pedido volverá a aprobado y sus ramos volverán a reservarse en el portal.`)) return; button.disabled = true; try { await api(`/api/admin/orders/${button.dataset.undoDispatch}/undo-dispatch`, { method:'POST' }); await loadAdmin(); toast('Despacho revertido. El pedido volvió a reservar sus ramos.'); } catch (error) { toast(error.message); button.disabled = false; } });
$('admin-refresh').addEventListener('click', () => loadAdmin().catch(e => toast(e.message)));
$('inventory-refresh').addEventListener('click', () => loadAdminInventory().then(() => toast('Inventario actualizado.')).catch(error => toast(error.message)));
$('inventory-grade').addEventListener('change', renderAdminInventory);
$('visible-stock-color').addEventListener('change', updateVisibleStockSelection);
$('visible-stock-grade').addEventListener('change', updateVisibleStockSelection);
$('visible-stock-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.target.querySelector('button[type="submit"]');
  const percent = Number(new FormData(event.target).get('percent'));
  const selection = visibleStockSelection();
  button.disabled = true;
  try {
    const result = await api('/api/admin/visible-stock/reduce', { method: 'POST', body: JSON.stringify({ percent, ...selection }) });
    $('visible-stock-message').textContent = `Se redujeron ${result.reduced} ramos de la disponibilidad visible${selection.color || selection.grade ? ' en la selección' : ''}.`;
    await loadAdminInventory();
  } catch (error) { $('visible-stock-message').textContent = error.message; }
  finally { button.disabled = false; }
});
$('restore-visible-stock').addEventListener('click', async event => {
  const selection = visibleStockSelection();
  const scoped = Boolean(selection.color || selection.grade);
  if (!confirm(`¿Restaurar ${scoped ? 'los ramos ocultos de esta selección' : 'todos los ramos ocultos'}? Las reservas de pedidos seguirán iguales.`)) return;
  event.target.disabled = true;
  try {
    const query = new URLSearchParams(selection);
    await api(`/api/admin/visible-stock/reductions?${query}`, { method: 'DELETE' });
    $('visible-stock-message').textContent = `Disponibilidad visible restaurada${scoped ? ' para esta selección' : ''}. Las reservas no cambiaron.`;
    await loadAdminInventory();
  } catch (error) { $('visible-stock-message').textContent = error.message; event.target.disabled = false; }
});
setInterval(() => { if(role==='customer' && !ordering) Promise.all([loadCatalog(),loadMyOrders()]).catch(()=>{}); if(role==='admin') loadAdmin().catch(()=>{}); },10000);
init().catch(e => { $('login-error').textContent=e.message; show('login'); });
