require('dotenv').config();
const crypto = require('node:crypto');
const path = require('node:path');
const express = require('express');
const XLSX = require('xlsx');
const store = require('./src/store');
const { buildPortalShortages } = require('./src/portal-shortages');

const app = express();
const port = Number(process.env.PORT) || 3000;
const production = process.env.NODE_ENV === 'production';
const appUser = process.env.APP_USER || 'administrador';
const appPassword = process.env.APP_PASSWORD || 'admin123';
const reportsPassword = process.env.REPORTS_PASSWORD || appPassword;
const sessionSecret = process.env.SESSION_SECRET || (production ? '' : 'desarrollo-local-flora-remisiones');

if (production && (!process.env.APP_USER || !process.env.APP_PASSWORD || !sessionSecret)) {
  throw new Error('Configure APP_USER, APP_PASSWORD y SESSION_SECRET antes de iniciar en producción.');
}

app.disable('x-powered-by');
app.use(express.json({ limit: '200kb' }));
app.use(express.urlencoded({ extended: false }));

function parseCookies(request) {
  return Object.fromEntries((request.headers.cookie || '').split(';').filter(Boolean).map(part => {
    const index = part.indexOf('=');
    return [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1))];
  }));
}

function sign(value) {
  return crypto.createHmac('sha256', sessionSecret).update(value).digest('base64url');
}

function createSession() {
  const payload = Buffer.from(JSON.stringify({ user: appUser, expires: Date.now() + 12 * 60 * 60 * 1000 })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

function createReportsSession() {
  const payload = Buffer.from(JSON.stringify({ scope: 'reports', expires: Date.now() + 30 * 60 * 1000 })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

function hasReportsAccess(request) {
  const token = parseCookies(request).flora_reports;
  if (!token) return false;
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return false;
  const expected = sign(payload);
  if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return false;
  try { const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); return data.scope === 'reports' && data.expires > Date.now(); } catch { return false; }
}

function isAuthenticated(request) {
  const token = parseCookies(request).flora_session;
  if (!token) return false;
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return false;
  const expected = sign(payload);
  if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return data.user === appUser && data.expires > Date.now();
  } catch { return false; }
}

function requireAuth(request, response, next) {
  if (!isAuthenticated(request)) return response.status(401).json({ error: 'Sesión vencida. Inicie sesión nuevamente.' });
  next();
}

function requireReportsAccess(request, response, next) {
  if (!isAuthenticated(request)) return response.status(401).json({ error: 'Sesión vencida. Inicie sesión nuevamente.' });
  if (!hasReportsAccess(request)) return response.status(403).json({ error: 'Ingrese la contraseña de informes para continuar.' });
  next();
}

app.get('/api/health', (_request, response) => response.json({ ok: true, database: store.usePostgres ? 'postgresql' : 'local' }));
app.get('/api/auth/session', (request, response) => response.json({ authenticated: isAuthenticated(request), user: isAuthenticated(request) ? appUser : null }));
app.post('/api/auth/login', (request, response) => {
  const validUser = String(request.body.user || '') === appUser;
  const candidate = Buffer.from(String(request.body.password || ''));
  const expected = Buffer.from(appPassword);
  const validPassword = candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
  if (!validUser || !validPassword) return response.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
  response.setHeader('Set-Cookie', `flora_session=${encodeURIComponent(createSession())}; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200${production ? '; Secure' : ''}`);
  response.json({ ok: true, user: appUser });
});
app.post('/api/auth/logout', (_request, response) => {
  response.setHeader('Set-Cookie', [`flora_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${production ? '; Secure' : ''}`, `flora_reports=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${production ? '; Secure' : ''}`]);
  response.json({ ok: true });
});

app.post('/api/reports/unlock', requireAuth, (request, response) => {
  const candidate = Buffer.from(String(request.body.password || ''));
  const expected = Buffer.from(reportsPassword);
  if (candidate.length !== expected.length || !crypto.timingSafeEqual(candidate, expected)) return response.status(401).json({ error: 'Contraseña de informes incorrecta.' });
  response.setHeader('Set-Cookie', `flora_reports=${encodeURIComponent(createReportsSession())}; Path=/; HttpOnly; SameSite=Strict; Max-Age=1800${production ? '; Secure' : ''}`);
  response.json({ ok: true });
});

app.get('/api/config', requireAuth, (_request, response) => response.json({
  companyName: process.env.COMPANY_NAME || 'Prestige Roses',
  companyNit: process.env.COMPANY_NIT || '900 149 336-5',
  companyPhone: process.env.COMPANY_PHONE || 'Oficina: (0571) 880 9538 · Cels.: 315 291 3753 · 315 294 4064',
  companyAddress: process.env.COMPANY_ADDRESS || 'Nemocón - Vereda Checua (Finca Rincón)',
  companyEmail: process.env.COMPANY_EMAIL || 'administracion@prestigeroses.com · ventas@prestigeroses.com'
}));
app.get('/api/dashboard', requireAuth, async (_request, response, next) => { try { response.json(await store.dashboard()); } catch (error) { next(error); } });
app.get('/api/reports/sales', requireReportsAccess, async (request, response, next) => { try { response.json(await store.salesReport(request.query.from, request.query.to)); } catch (error) { next(error); } });
app.get('/api/reports/inventory', requireReportsAccess, async (request, response, next) => { try { response.json(await store.inventoryReport(request.query.from, request.query.to)); } catch (error) { next(error); } });
app.get('/api/reports/waste', requireReportsAccess, async (request, response, next) => { try { response.json(await store.wasteReport(request.query.from, request.query.to)); } catch (error) { next(error); } });
app.get('/api/reports/movements', requireReportsAccess, async (request, response, next) => { try { response.json(await store.movementsReport(request.query.from, request.query.to)); } catch (error) { next(error); } });
app.get('/api/reports/sales.xlsx', requireReportsAccess, async (request, response, next) => {
  try {
    const [allRows, inventory, waste, movements] = await Promise.all([store.salesReport(request.query.from, request.query.to), store.inventoryReport(request.query.from, request.query.to), store.wasteReport(request.query.from, request.query.to), store.movementsReport(request.query.from, request.query.to)]);
    const rows = allRows.filter(row => !row.isDonation);
    const donations = allRows.filter(row => row.isDonation);
    const byVariety = new Map(); const byGrade = new Map();
    allRows.forEach(row => {
      const varietyKey = `${row.variety}|${row.gradeCm}`;
      const variety = byVariety.get(varietyKey) || { Variedad: row.variety, Grado: row.gradeCm, 'Ramos vendidos': 0, 'Tallos vendidos': 0, 'Ramos donados': 0, 'Tallos donados': 0, 'Total ramos entregados': 0, 'Total tallos entregados': 0, 'Total vendido COP': 0 };
      const grade = byGrade.get(row.gradeCm) || { Grado: row.gradeCm, 'Ramos vendidos': 0, 'Tallos vendidos': 0, 'Ramos donados': 0, 'Tallos donados': 0, 'Total ramos entregados': 0, 'Total tallos entregados': 0, 'Total vendido COP': 0 };
      for (const group of [variety, grade]) {
        group[row.isDonation ? 'Ramos donados' : 'Ramos vendidos'] += row.bunches;
        group[row.isDonation ? 'Tallos donados' : 'Tallos vendidos'] += row.stems;
        group['Total ramos entregados'] += row.bunches;
        group['Total tallos entregados'] += row.stems;
        group['Total vendido COP'] += row.subtotal;
      }
      byVariety.set(varietyKey, variety); byGrade.set(row.gradeCm, grade);
    });
    const total = rows.reduce((sum, row) => sum + row.subtotal, 0);
    const workbook = XLSX.utils.book_new();
    const sumStock = (items, field) => items.reduce((sum, row) => sum + Number(row[field] || 0), 0);
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([{ 'Desde': request.query.from, 'Hasta': request.query.to, 'Total vendido COP': total, 'Ramos vendidos': sumStock(rows, 'bunches'), 'Tallos vendidos': sumStock(rows, 'stems'), 'Ramos donados': sumStock(donations, 'bunches'), 'Tallos donados': sumStock(donations, 'stems'), 'Total ramos entregados': sumStock(allRows, 'bunches'), 'Total tallos entregados': sumStock(allRows, 'stems'), 'Ramos desechados': sumStock(waste, 'bunches'), 'Tallos desechados': sumStock(waste, 'stems'), 'Ramos inventario inicial': sumStock(inventory.opening, 'bunches'), 'Tallos inventario inicial': sumStock(inventory.opening, 'stems'), 'Ramos inventario final': sumStock(inventory.closing, 'bunches'), 'Tallos inventario final': sumStock(inventory.closing, 'stems') }]), 'Resumen');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([...byVariety.values()]), 'Por variedad');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([...byGrade.values()]), 'Por grado');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(allRows.map(row => ({ Fecha: new Date(row.createdAt).toLocaleDateString('es-CO'), Remisión: row.remissionNumber, Cliente: row.clientName, Tipo: row.isDonation ? 'Donación' : 'Venta', Variedad: row.variety, Grado: row.gradeCm, Ramos: row.bunches, Tallos: row.stems, 'Unidad de precio': row.gradeCm === 'HOJA' ? 'Tallo' : 'Ramo', 'Precio unitario COP': row.isDonation ? 0 : row.gradeCm === 'HOJA' ? row.unitPriceStem : row.unitPriceBunch, 'Total COP': row.isDonation ? 0 : row.subtotal }))), 'Detalle remisiones');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Fecha', 'Remisión', 'Cliente', 'Variedad', 'Grado', 'Ramos donados', 'Tallos donados'], ...donations.map(row => [new Date(row.createdAt).toLocaleDateString('es-CO'), row.remissionNumber, row.clientName, row.variety, row.gradeCm, row.bunches, row.stems])]), 'Donaciones');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Fecha del desecho', 'Fecha de ingreso', 'Variedad', 'Grado', 'Tallos por ramo', 'Ramos desechados', 'Tallos desechados', 'Responsable', 'Motivo'], ...waste.map(row => [new Date(row.createdAt).toLocaleDateString('es-CO'), row.date, row.variety, row.gradeCm, row.stemsPerBunch, row.bunches, row.stems, row.responsible, row.reason])]), 'Desechos');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Fecha del cuadre', 'Fecha de ingreso', 'Variedad', 'Grado', 'Tallos por ramo', 'Ramos antes', 'Ramos después', 'Diferencia de ramos', 'Responsable', 'Motivo', 'Estado', 'Motivo de anulación'], ...movements.adjustments.map(row => [new Date(row.createdAt).toLocaleDateString('es-CO'), row.date, row.variety, row.gradeCm, row.stemsPerBunch, row.beforeBunches, row.countedBunches, row.deltaBunches, row.responsible, row.reason, row.canceledAt ? 'Anulado' : 'Vigente', row.cancellationReason || ''])]), 'Cuadres de inventario');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Fecha del traslado', 'Variedad', 'Grado de origen', 'Destino', 'Ramos', 'Tallos', 'Responsable', 'Motivo'], ...movements.transfers.map(row => [new Date(row.createdAt).toLocaleDateString('es-CO'), row.variety, 'BAJAS', 'EXPORTACIÓN', row.bunches, row.stems, row.responsible, row.reason])]), 'Traslados exportacion');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Fecha del traslado', 'Fecha de ingreso', 'Variedad', 'Grado de origen', 'Grado de destino', 'Tallos por ramo', 'Ramos', 'Tallos', 'Responsable', 'Motivo'], ...movements.gradeTransfers.map(row => [new Date(row.createdAt).toLocaleDateString('es-CO'), row.date, row.variety, row.fromGrade, row.toGrade, row.stemsPerBunch, row.bunches, row.stems, row.responsible, row.reason])]), 'Cambios de grado');
    const stockSheet = items => XLSX.utils.aoa_to_sheet([['Fecha de ingreso', 'Variedad', 'Grado', 'Tallos por ramo', 'Ramos', 'Tallos'], ...items.map(row => [row.date, row.variety, row.gradeCm, row.stemsPerBunch, row.bunches, row.stems])]);
    XLSX.utils.book_append_sheet(workbook, stockSheet(inventory.opening), 'Inventario inicial');
    XLSX.utils.book_append_sheet(workbook, stockSheet(inventory.closing), 'Inventario final');
    const output = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', `attachment; filename="informe-ventas-${request.query.from}-a-${request.query.to}.xlsx"`);
    response.send(output);
  } catch (error) { next(error); }
});
app.get('/api/inventory', requireAuth, async (_request, response, next) => { try { response.json(await store.listInventory()); } catch (error) { next(error); } });
app.get('/api/inventory/portal-shortages', requireAuth, async (_request, response, next) => {
  try {
    const reservations = await store.listPortalReservations();
    if (reservations === null) return response.json({ enabled: false, shortages: [] });
    const inventory = await store.listInventory();
    response.json({ enabled: true, shortages: buildPortalShortages(inventory, reservations) });
  } catch (error) { next(error); }
});
app.get('/api/portal/orders', requireAuth, async (_request, response, next) => {
  try {
    const orders = await store.listPortalOrders();
    response.json({ enabled: orders !== null, orders: orders || [] });
  } catch (error) { next(error); }
});
app.get('/api/inventory/reconciliation', requireAuth, async (_request, response, next) => { try { response.json({ sources: await store.listInventory(true), adjustments: await store.listInventoryAdjustments() }); } catch (error) { next(error); } });
app.post('/api/inventory/reconciliation', requireAuth, async (request, response, next) => { try { response.status(201).json(await store.reconcileInventory(request.body)); } catch (error) { next(error); } });
app.put('/api/inventory/reconciliation/:id/cancel', requireAuth, async (request, response, next) => { try { response.json(await store.cancelInventoryAdjustment(request.params.id, request.body)); } catch (error) { next(error); } });
app.get('/api/export-transfers', requireAuth, async (_request, response, next) => { try { response.json(await store.listExportTransfers()); } catch (error) { next(error); } });
app.post('/api/export-transfers', requireAuth, async (request, response, next) => { try { response.status(201).json(await store.createExportTransfer(request.body)); } catch (error) { next(error); } });
app.put('/api/export-transfers/:id/cancel', requireAuth, async (request, response, next) => { try { response.json(await store.cancelExportTransfer(request.params.id)); } catch (error) { next(error); } });
app.get('/api/inventory/grade-transfers', requireAuth, async (_request, response, next) => { try { response.json(await store.listGradeTransfers()); } catch (error) { next(error); } });
app.post('/api/inventory/grade-transfers', requireAuth, async (request, response, next) => { try { response.status(201).json(await store.createGradeTransfer(request.body)); } catch (error) { next(error); } });
app.get('/api/inventory/waste', requireAuth, async (_request, response, next) => { try { response.json(await store.listWaste()); } catch (error) { next(error); } });
app.post('/api/inventory/waste', requireAuth, async (request, response, next) => { try { response.status(201).json(await store.createWaste(request.body)); } catch (error) { next(error); } });
app.put('/api/inventory/waste/:id/cancel', requireAuth, async (request, response, next) => { try { response.json(await store.cancelWaste(request.params.id, request.body)); } catch (error) { next(error); } });
app.get('/api/price-lists', requireAuth, async (_request, response, next) => { try { response.json(await store.listPriceLists()); } catch (error) { next(error); } });
app.get('/api/portal-prices', requireAuth, async (_request, response, next) => { try { response.json(await store.portalPrices() || {}); } catch (error) { next(error); } });
app.put('/api/price-lists', requireAuth, async (request, response, next) => { try { response.json(await store.savePriceList(request.body)); } catch (error) { next(error); } });
app.delete('/api/price-lists/:id', requireAuth, async (request, response, next) => { try { response.json(await store.deletePriceList(request.params.id)); } catch (error) { next(error); } });
app.get('/api/remissions', requireAuth, async (_request, response, next) => { try { response.json(await store.listRemissions()); } catch (error) { next(error); } });
app.get('/api/remissions/search', requireAuth, async (request, response, next) => { try { response.json(await store.searchRemissions(request.query.q, request.query.limit, request.query.offset)); } catch (error) { next(error); } });
app.get('/api/remissions/:id', requireAuth, async (request, response, next) => { try { const row = await store.getRemission(request.params.id); if (!row) return response.status(404).json({ error: 'Remisión no encontrada.' }); response.json(row); } catch (error) { next(error); } });
app.post('/api/remissions', requireAuth, async (request, response, next) => { try { response.status(201).json(await store.createRemission(request.body)); } catch (error) { next(error); } });
app.put('/api/remissions/:id/notes', requireAuth, async (request, response, next) => { try { response.json(await store.updateRemissionNotes(request.params.id, request.body)); } catch (error) { next(error); } });
app.put('/api/remissions/:id/items', requireAuth, async (request, response, next) => { try { response.json(await store.assignRemissionItems(request.params.id, request.body)); } catch (error) { next(error); } });
app.put('/api/remissions/:id/prices', requireAuth, async (request, response, next) => { try { response.json(await store.setRemissionPrices(request.params.id, request.body)); } catch (error) { next(error); } });
app.put('/api/remissions/:id/cancel', requireAuth, async (request, response, next) => { try { response.json(await store.cancelRemission(request.params.id, request.body)); } catch (error) { next(error); } });

app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0, etag: true }));
app.use((_request, response) => response.sendFile(path.join(__dirname, 'public', 'index.html')));

app.use((error, _request, response, _next) => {
  console.error(error);
  const known = /obligatori|insuficiente|suficientes|negativ|no encontr|repetida|no es válida|no válido|cantidad válida|conteo válido|inventario cambió|coincide con el sistema|seleccione una variedad|ingrese el responsable|ingrese el motivo|precio por ramo|precio por tallo|precio mayor que cero|precio configurado|quedan|pendiente|exactamente|superar|asignadas|bloqueada|desbloquear|anulada|anulación|pedido seleccionado|pedido válido|pedido #|cliente de la remisión|vincular un pedido|reabrir el pedido|pedido ya está vinculado/i.test(error.message);
  response.status(known ? 400 : 500).json({ error: known ? error.message : 'No fue posible completar la operación.' });
});

store.init().then(() => {
  app.listen(port, '0.0.0.0', () => console.log(`Flora Remisiones disponible en el puerto ${port}`));
}).catch(error => {
  console.error('No fue posible inicializar la base de datos.', error);
  process.exit(1);
});
