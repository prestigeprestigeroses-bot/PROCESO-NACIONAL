const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { priceLinkedRemissionItems } = require('./linked-order-pricing');
const { consumeManualGranelForRemission, restoreManualGranelForRemission } = require('./manual-granel-remission');
const { colorOf, normalizeVariety } = require('../portal-clientes/colors');

const usePostgres = Boolean(process.env.DATABASE_URL);
const dataDirectory = path.join(process.cwd(), '.data');
const dataFile = path.join(dataDirectory, 'flor-data.json');
const allowedGrades = ['BAJAS', 'BAJAS GRANEL', 'NACIONAL', 'NACIONAL GRANEL'];
const exportGrades = ['40', '50', '60'];
const priceGrades = [...allowedGrades, ...exportGrades];
const businessTimeZone = process.env.BUSINESS_TIME_ZONE || 'America/Cancun';

let pool;
let memory;

const initialData = () => ({
  nextInventoryId: 6,
  nextRemissionId: 1,
  inventory: [
    { id: 1, variety: 'Freedom', color: 'Rojo', bunches: 86, stems: 2150, stemsPerBunch: 25, pricePerBunch: 18.5, pricePerStem: 0.74, updatedAt: new Date().toISOString() },
    { id: 2, variety: 'Mondial', color: 'Blanco', bunches: 64, stems: 1600, stemsPerBunch: 25, pricePerBunch: 20, pricePerStem: 0.8, updatedAt: new Date().toISOString() },
    { id: 3, variety: 'Explorer', color: 'Rojo oscuro', bunches: 42, stems: 1050, stemsPerBunch: 25, pricePerBunch: 21.25, pricePerStem: 0.85, updatedAt: new Date().toISOString() },
    { id: 4, variety: 'Pink Floyd', color: 'Rosado', bunches: 37, stems: 925, stemsPerBunch: 25, pricePerBunch: 22.5, pricePerStem: 0.9, updatedAt: new Date().toISOString() },
    { id: 5, variety: 'Tibet', color: 'Blanco', bunches: 29, stems: 725, stemsPerBunch: 25, pricePerBunch: 19.75, pricePerStem: 0.79, updatedAt: new Date().toISOString() }
  ],
  remissions: [],
  transfers: [],
  nextTransferId: 1,
  gradeTransfers: [],
  nextGradeTransferId: 1,
  waste: [],
  nextWasteId: 1,
  adjustments: [],
  nextAdjustmentId: 1,
  nextPriceListId: 1,
  priceLists: []
});

const generalPriceKey = '__GENERAL__';
const defaultPriceByGrade = { NACIONAL: 10500, BAJAS: 12000, 'NACIONAL GRANEL': 7500, 'BAJAS GRANEL': 9500, HOJA: 700 };
const prestigePrice = 5000;
const prestigeClientKeys = new Set(['PRESTIGE', 'PRESTIGIO PERSONAL']);

function normalizedText(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toUpperCase();
}

function dateOnly(value = new Date()) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function businessToday() {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: businessTimeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const part = type => parts.find(item => item.type === type).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function inventoryStartDate() {
  return '2026-09-21';
}

function inventoryKey(item) {
  return Buffer.from(JSON.stringify([
    dateOnly(item.date ?? item.sourceDate ?? item.updatedAt),
    String(item.variety || '').trim(),
    String(item.gradeCm || 'NACIONAL').trim().toUpperCase(),
    Number(item.stemsPerBunch) || 0
  ])).toString('base64url');
}

function decodeInventoryKey(key) {
  try {
    const [sourceDate, variety, gradeCm, stemsPerBunch] = JSON.parse(Buffer.from(String(key), 'base64url').toString('utf8'));
    if (!sourceDate || !variety || !allowedGrades.includes(gradeCm) || !Number(stemsPerBunch)) throw new Error();
    return { sourceDate, variety, gradeCm, stemsPerBunch: Number(stemsPerBunch) };
  } catch {
    throw new Error('La selección de inventario no es válida. Actualice la página e intente nuevamente.');
  }
}

function persistMemory() {
  fs.mkdirSync(dataDirectory, { recursive: true });
  const temporary = `${dataFile}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(memory, null, 2));
  fs.renameSync(temporary, dataFile);
}

async function init() {
  if (!usePostgres) {
    if (fs.existsSync(dataFile)) {
      memory = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
      memory.priceLists ||= [];
      memory.nextPriceListId ||= 1;
      memory.transfers ||= [];
      memory.nextTransferId ||= 1;
      memory.gradeTransfers ||= [];
      memory.nextGradeTransferId ||= 1;
      memory.waste ||= [];
      memory.nextWasteId ||= 1;
      memory.adjustments ||= [];
      memory.nextAdjustmentId ||= 1;
    } else {
      memory = initialData();
      persistMemory();
    }
    let corrected = false;
    for (const row of memory.priceLists) {
      if (prestigeClientKeys.has(normalizedText(row.clientName)) && row.gradeCm === 'NACIONAL' && Number(row.pricePerBunch) !== prestigePrice) {
        row.pricePerBunch = prestigePrice;
        row.updatedAt = new Date().toISOString();
        corrected = true;
      }
    }
    const clients = new Map();
    for (const row of [...memory.priceLists, ...memory.remissions]) {
      const name = String(row.clientName || '').trim();
      if (name) clients.set(normalizedText(name), name);
    }
    for (const [clientKey, clientName] of clients) {
      if (memory.priceLists.some(row => row.clientKey === clientKey && normalizedText(row.variety) === 'EUCALIPTO' && row.gradeCm === 'HOJA')) continue;
      memory.priceLists.push({ id: memory.nextPriceListId++, clientName, clientKey, variety: 'EUCALIPTO', gradeCm: 'HOJA', pricePerBunch: 700, updatedAt: new Date().toISOString() });
      corrected = true;
    }
    if (corrected) persistMemory();
    return;
  }

  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
  });

  await pool.query(`
    CREATE TABLE IF NOT EXISTS inventory (
      id BIGSERIAL PRIMARY KEY,
      variety VARCHAR(120) NOT NULL UNIQUE,
      color VARCHAR(80) NOT NULL DEFAULT '',
      bunches INTEGER NOT NULL DEFAULT 0 CHECK (bunches >= 0),
      stems INTEGER NOT NULL DEFAULT 0 CHECK (stems >= 0),
      stems_per_bunch INTEGER NOT NULL DEFAULT 25 CHECK (stems_per_bunch > 0),
      price_per_bunch NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (price_per_bunch >= 0),
      price_per_stem NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (price_per_stem >= 0),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS remissions (
      id BIGSERIAL PRIMARY KEY,
      remission_number VARCHAR(30) UNIQUE,
      original_remission_number VARCHAR(30),
      client_name VARCHAR(160) NOT NULL,
      client_document VARCHAR(80) NOT NULL DEFAULT '',
      client_phone VARCHAR(50) NOT NULL DEFAULT '',
      destination VARCHAR(160) NOT NULL DEFAULT '',
      delivered_by VARCHAR(160) NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      total NUMERIC(14,2) NOT NULL DEFAULT 0,
      status VARCHAR(40) NOT NULL DEFAULT 'FINALIZADA',
      requested_bunches INTEGER NOT NULL DEFAULT 0,
      requested_stems INTEGER NOT NULL DEFAULT 0,
      finalized_at TIMESTAMPTZ,
      cancellation_reason TEXT NOT NULL DEFAULT '',
      canceled_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS remission_items (
      id BIGSERIAL PRIMARY KEY,
      remission_id BIGINT NOT NULL REFERENCES remissions(id) ON DELETE CASCADE,
      inventory_id BIGINT REFERENCES inventory(id),
      variety VARCHAR(120) NOT NULL,
      source_date DATE,
      grade_cm VARCHAR(40),
      stems_per_bunch INTEGER,
      bunches INTEGER NOT NULL DEFAULT 0 CHECK (bunches >= 0),
      stems INTEGER NOT NULL DEFAULT 0 CHECK (stems >= 0),
      unit_price_bunch NUMERIC(12,2) NOT NULL DEFAULT 0,
      unit_price_stem NUMERIC(12,2) NOT NULL DEFAULT 0,
      is_donation BOOLEAN NOT NULL DEFAULT FALSE,
      subtotal NUMERIC(14,2) NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS price_lists (
      id BIGSERIAL PRIMARY KEY,
      client_name VARCHAR(160) NOT NULL DEFAULT '',
      client_key VARCHAR(160) NOT NULL,
      variety VARCHAR(120) NOT NULL,
      grade_cm VARCHAR(40) NOT NULL,
      price_per_bunch NUMERIC(12,2) NOT NULL CHECK (price_per_bunch > 0),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(client_key,variety,grade_cm)
    );
    CREATE TABLE IF NOT EXISTS export_transfers (
      id BIGSERIAL PRIMARY KEY,
      variety VARCHAR(120) NOT NULL,
      bunches INTEGER NOT NULL CHECK (bunches > 0),
      stems INTEGER NOT NULL CHECK (stems > 0),
      responsible VARCHAR(160) NOT NULL,
      reason TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      canceled_at TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS export_transfer_items (
      id BIGSERIAL PRIMARY KEY,
      transfer_id BIGINT NOT NULL REFERENCES export_transfers(id),
      source_date DATE NOT NULL,
      variety VARCHAR(120) NOT NULL,
      stems_per_bunch INTEGER NOT NULL,
      bunches INTEGER NOT NULL CHECK (bunches > 0)
    );
    CREATE TABLE IF NOT EXISTS inventory_grade_transfers (
      id BIGSERIAL PRIMARY KEY,
      source_date DATE NOT NULL,
      variety VARCHAR(120) NOT NULL,
      from_grade VARCHAR(40) NOT NULL CHECK (from_grade IN ('NACIONAL','NACIONAL GRANEL','BAJAS','BAJAS GRANEL')),
      to_grade VARCHAR(40) NOT NULL CHECK (to_grade IN ('NACIONAL','NACIONAL GRANEL','BAJAS','BAJAS GRANEL')),
      stems_per_bunch INTEGER NOT NULL CHECK (stems_per_bunch > 0),
      bunches INTEGER NOT NULL CHECK (bunches > 0),
      responsible VARCHAR(160) NOT NULL,
      reason TEXT NOT NULL,
      batch_id UUID NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS inventory_waste (
      id BIGSERIAL PRIMARY KEY,
      source_date DATE NOT NULL,
      variety VARCHAR(120) NOT NULL,
      grade_cm VARCHAR(40) NOT NULL,
      stems_per_bunch INTEGER NOT NULL CHECK (stems_per_bunch > 0),
      bunches INTEGER NOT NULL CHECK (bunches > 0),
      responsible VARCHAR(160) NOT NULL,
      reason TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      canceled_at TIMESTAMPTZ,
      cancellation_reason TEXT,
      batch_id UUID
    );
    CREATE TABLE IF NOT EXISTS inventory_adjustments (
      id BIGSERIAL PRIMARY KEY,
      source_date DATE NOT NULL,
      variety VARCHAR(120) NOT NULL,
      grade_cm VARCHAR(40) NOT NULL,
      stems_per_bunch INTEGER NOT NULL CHECK (stems_per_bunch > 0),
      before_bunches INTEGER NOT NULL CHECK (before_bunches >= 0),
      counted_bunches INTEGER NOT NULL CHECK (counted_bunches >= 0),
      delta_bunches INTEGER NOT NULL,
      responsible VARCHAR(160) NOT NULL,
      reason TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      canceled_at TIMESTAMPTZ,
      cancellation_reason TEXT,
      batch_id UUID,
      group_before_bunches INTEGER,
      group_counted_bunches INTEGER
    );
    ALTER TABLE inventory_adjustments ADD COLUMN IF NOT EXISTS canceled_at TIMESTAMPTZ;
    ALTER TABLE inventory_adjustments ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;
    ALTER TABLE inventory_adjustments ADD COLUMN IF NOT EXISTS batch_id UUID;
    ALTER TABLE inventory_adjustments ADD COLUMN IF NOT EXISTS group_before_bunches INTEGER;
    ALTER TABLE inventory_adjustments ADD COLUMN IF NOT EXISTS group_counted_bunches INTEGER;
    ALTER TABLE remission_items ALTER COLUMN inventory_id DROP NOT NULL;
    ALTER TABLE inventory ADD COLUMN IF NOT EXISTS color VARCHAR(80) NOT NULL DEFAULT '';
    ALTER TABLE inventory ADD COLUMN IF NOT EXISTS bunches INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE inventory ADD COLUMN IF NOT EXISTS stems INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE inventory ADD COLUMN IF NOT EXISTS stems_per_bunch INTEGER NOT NULL DEFAULT 25;
    ALTER TABLE inventory ADD COLUMN IF NOT EXISTS price_per_bunch NUMERIC(12,2) NOT NULL DEFAULT 0;
    ALTER TABLE inventory ADD COLUMN IF NOT EXISTS price_per_stem NUMERIC(12,2) NOT NULL DEFAULT 0;
    ALTER TABLE inventory ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
    ALTER TABLE remissions ALTER COLUMN remission_number DROP NOT NULL;
    ALTER TABLE remissions ADD COLUMN IF NOT EXISTS original_remission_number VARCHAR(30);
    ALTER TABLE remission_items ADD COLUMN IF NOT EXISTS source_date DATE;
    ALTER TABLE remission_items ADD COLUMN IF NOT EXISTS grade_cm VARCHAR(40);
    ALTER TABLE remission_items ADD COLUMN IF NOT EXISTS source_grade_cm VARCHAR(40);
    UPDATE remission_items SET source_grade_cm=CASE WHEN grade_cm='BAJAS GRANEL' THEN 'BAJAS' ELSE grade_cm END
      WHERE source_grade_cm IS NULL AND source_date IS NOT NULL;
    ALTER TABLE inventory_grade_transfers DROP CONSTRAINT IF EXISTS inventory_grade_transfers_from_grade_check;
    ALTER TABLE inventory_grade_transfers DROP CONSTRAINT IF EXISTS inventory_grade_transfers_to_grade_check;
    ALTER TABLE inventory_grade_transfers ADD CONSTRAINT inventory_grade_transfers_from_grade_check
      CHECK (from_grade IN ('NACIONAL','NACIONAL GRANEL','BAJAS','BAJAS GRANEL'));
    ALTER TABLE inventory_grade_transfers ADD CONSTRAINT inventory_grade_transfers_to_grade_check
      CHECK (to_grade IN ('NACIONAL','NACIONAL GRANEL','BAJAS','BAJAS GRANEL'));
    ALTER TABLE remission_items ADD COLUMN IF NOT EXISTS stems_per_bunch INTEGER;
    ALTER TABLE remission_items ADD COLUMN IF NOT EXISTS is_donation BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE inventory_waste ADD COLUMN IF NOT EXISTS batch_id UUID;
    ALTER TABLE remissions ADD COLUMN IF NOT EXISTS delivered_by VARCHAR(160) NOT NULL DEFAULT '';
    ALTER TABLE remissions ADD COLUMN IF NOT EXISTS status VARCHAR(40) NOT NULL DEFAULT 'FINALIZADA';
    ALTER TABLE remissions ADD COLUMN IF NOT EXISTS requested_bunches INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE remissions ADD COLUMN IF NOT EXISTS requested_stems INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE remissions ADD COLUMN IF NOT EXISTS finalized_at TIMESTAMPTZ;
    ALTER TABLE remissions ADD COLUMN IF NOT EXISTS cancellation_reason TEXT NOT NULL DEFAULT '';
    ALTER TABLE remissions ADD COLUMN IF NOT EXISTS canceled_at TIMESTAMPTZ;
    ALTER TABLE remissions ADD COLUMN IF NOT EXISTS portal_order_id BIGINT;
    UPDATE remissions r SET
      requested_bunches = totals.bunches,
      requested_stems = totals.stems,
      finalized_at = COALESCE(r.finalized_at, r.created_at)
    FROM (
      SELECT remission_id, COALESCE(SUM(bunches),0)::int AS bunches, COALESCE(SUM(stems),0)::int AS stems
      FROM remission_items GROUP BY remission_id
    ) totals
    WHERE r.id = totals.remission_id AND r.requested_bunches = 0;
    CREATE INDEX IF NOT EXISTS idx_remissions_created_at ON remissions(created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_remissions_active_portal_order ON remissions(portal_order_id) WHERE portal_order_id IS NOT NULL AND status <> 'ANULADA';
    CREATE TABLE IF NOT EXISTS portal_granel_remission_dispatch (
      remission_id BIGINT NOT NULL REFERENCES remissions(id) ON DELETE CASCADE,
      color VARCHAR(40) NOT NULL,
      bunches INTEGER NOT NULL CHECK (bunches > 0),
      PRIMARY KEY (remission_id,color)
    );
    CREATE INDEX IF NOT EXISTS idx_remission_items_source ON remission_items(source_date,variety,grade_cm,stems_per_bunch);
    CREATE INDEX IF NOT EXISTS idx_price_lists_lookup ON price_lists(client_key,variety,grade_cm);
    CREATE INDEX IF NOT EXISTS idx_export_transfer_items_source ON export_transfer_items(source_date,variety,stems_per_bunch);
    CREATE INDEX IF NOT EXISTS idx_inventory_adjustments_source ON inventory_adjustments(source_date,variety,grade_cm,stems_per_bunch);
    CREATE INDEX IF NOT EXISTS idx_inventory_waste_source ON inventory_waste(source_date,variety,grade_cm,stems_per_bunch);
  `);

  await pool.query("UPDATE price_lists SET price_per_bunch=$1,updated_at=NOW() WHERE client_key=ANY($2::text[]) AND grade_cm='NACIONAL' AND price_per_bunch<>$1", [prestigePrice, [...prestigeClientKeys]]);
  await pool.query(`INSERT INTO price_lists (client_name,client_key,variety,grade_cm,price_per_bunch)
    SELECT DISTINCT ON (client_key) client_name,client_key,'EUCALIPTO','HOJA',700
    FROM price_lists WHERE client_key<>$1 AND client_name<>'' ORDER BY client_key,updated_at DESC
    ON CONFLICT (client_key,variety,grade_cm) DO NOTHING`, [generalPriceKey]);
  await pool.query(`INSERT INTO price_lists (client_name,client_key,variety,grade_cm,price_per_bunch)
    SELECT DISTINCT ON (UPPER(TRIM(client_name))) client_name,UPPER(TRIM(client_name)),'EUCALIPTO','HOJA',700
    FROM remissions WHERE TRIM(client_name)<>'' ORDER BY UPPER(TRIM(client_name)),created_at DESC
    ON CONFLICT (client_key,variety,grade_cm) DO NOTHING`);
  const portalCustomersTable = await pool.query("SELECT to_regclass('public.portal_customers') AS name");
  if (portalCustomersTable.rows[0].name) await pool.query(`INSERT INTO price_lists (client_name,client_key,variety,grade_cm,price_per_bunch)
    SELECT DISTINCT ON (UPPER(TRIM(name))) name,UPPER(TRIM(name)),'EUCALIPTO','HOJA',700
    FROM portal_customers WHERE TRIM(name)<>'' ORDER BY UPPER(TRIM(name)),id DESC
    ON CONFLICT (client_key,variety,grade_cm) DO NOTHING`);

  const countResult = await pool.query('SELECT COUNT(*)::int AS count FROM inventory');
  const shouldSeedDemo = process.env.SEED_DEMO_DATA === 'true';
  if (countResult.rows[0].count === 0 && shouldSeedDemo) {
    const seed = initialData().inventory;
    for (const item of seed) {
      await pool.query(
        `INSERT INTO inventory (variety, color, bunches, stems, stems_per_bunch, price_per_bunch, price_per_stem)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (variety) DO NOTHING`,
        [item.variety, item.color, item.bunches, item.stems, item.stemsPerBunch, item.pricePerBunch, item.pricePerStem]
      );
    }
  }
}

function mapInventory(row) {
  return {
    id: Number(row.id),
    variety: row.variety,
    color: row.color,
    bunches: Number(row.bunches),
    stems: Number(row.stems),
    stemsPerBunch: Number(row.stems_per_bunch ?? row.stemsPerBunch),
    pricePerBunch: Number(row.price_per_bunch ?? row.pricePerBunch),
    pricePerStem: Number(row.price_per_stem ?? row.pricePerStem),
    updatedAt: row.updated_at ?? row.updatedAt
  };
}

function mapRemission(row, items = []) {
  return {
    id: Number(row.id),
    remissionNumber: row.remission_number !== undefined ? row.remission_number : (row.remissionNumber ?? null),
    originalRemissionNumber: row.original_remission_number ?? row.originalRemissionNumber ?? null,
    portalOrderId: row.portal_order_id == null ? (row.portalOrderId ?? null) : Number(row.portal_order_id),
    clientName: row.client_name ?? row.clientName,
    clientDocument: row.client_document ?? row.clientDocument,
    clientPhone: row.client_phone ?? row.clientPhone,
    destination: row.destination,
    deliveredBy: row.delivered_by ?? row.deliveredBy ?? '',
    notes: row.notes,
    total: Number(row.total),
    status: row.status || 'FINALIZADA',
    requestedBunches: Number(row.requested_bunches ?? row.requestedBunches ?? 0),
    requestedStems: Number(row.requested_stems ?? row.requestedStems ?? 0),
    finalizedAt: row.finalized_at ?? row.finalizedAt ?? null,
    cancellationReason: row.cancellation_reason ?? row.cancellationReason ?? '',
    canceledAt: row.canceled_at ?? row.canceledAt ?? null,
    createdAt: row.created_at ?? row.createdAt,
    items
  };
}

async function listInventory(includeZero = false) {
  if (!usePostgres) {
    return [...memory.inventory].map(item => {
      const normalized = { ...item, date: dateOnly(item.date ?? item.updatedAt), gradeCm: item.gradeCm || 'NACIONAL' };
      return { ...normalized, id: inventoryKey(normalized), key: inventoryKey(normalized) };
    }).filter(item => item.date >= inventoryStartDate() && (includeZero || item.bunches > 0)).sort((a, b) => b.date.localeCompare(a.date) || a.variety.localeCompare(b.variety));
  }
  const result = await pool.query(`
    WITH scanned AS (
      SELECT ts::date AS source_date,
             TRIM(variedad_nombre) AS variety,
             UPPER(TRIM(grado_cm)) AS grade_cm,
             tallos AS stems_per_bunch,
             COUNT(*)::int AS source_bunches,
             SUM(tallos)::int AS source_stems,
             MAX(ts) AS updated_at
      FROM public.scans
      WHERE UPPER(TRIM(grado_cm)) = ANY($1::text[])
        AND ts::date >= $2::date
        AND variedad_nombre IS NOT NULL AND TRIM(variedad_nombre) <> ''
        AND tallos IS NOT NULL AND tallos > 0
      GROUP BY ts::date,TRIM(variedad_nombre),UPPER(TRIM(grado_cm)),tallos
    ), source AS (
      SELECT source_date,variety,grade_cm,stems_per_bunch,
             SUM(source_bunches)::int AS source_bunches,SUM(source_stems)::int AS source_stems,MAX(updated_at) AS updated_at
      FROM (
        SELECT * FROM scanned
        UNION ALL
        SELECT source_date,variety,to_grade AS grade_cm,stems_per_bunch,
               SUM(bunches)::int,SUM(bunches*stems_per_bunch)::int,MAX(created_at)
        FROM inventory_grade_transfers GROUP BY source_date,variety,to_grade,stems_per_bunch
      ) entries GROUP BY source_date,variety,grade_cm,stems_per_bunch
    ), used AS (
      SELECT source_date,variety,COALESCE(source_grade_cm,grade_cm) AS grade_cm,stems_per_bunch,
             COALESCE(SUM(bunches),0)::int AS used_bunches,
             COALESCE(SUM(stems),0)::int AS used_stems
      FROM remission_items ri
      JOIN remissions r ON r.id = ri.remission_id
      WHERE source_date IS NOT NULL AND r.status <> 'ANULADA'
      GROUP BY source_date,variety,COALESCE(source_grade_cm,grade_cm),stems_per_bunch
    ), adjusted AS (
      SELECT source_date,variety,grade_cm,stems_per_bunch,SUM(delta_bunches)::int AS delta_bunches
      FROM inventory_adjustments WHERE canceled_at IS NULL
      GROUP BY source_date,variety,grade_cm,stems_per_bunch
    ), transferred AS (
      SELECT ti.source_date,ti.variety,ti.stems_per_bunch,
             SUM(ti.bunches)::int AS transferred_bunches
      FROM export_transfer_items ti JOIN export_transfers t ON t.id=ti.transfer_id
      WHERE t.canceled_at IS NULL
      GROUP BY ti.source_date,ti.variety,ti.stems_per_bunch
    ), regraded AS (
      SELECT source_date,variety,from_grade AS grade_cm,stems_per_bunch,SUM(bunches)::int AS bunches
      FROM inventory_grade_transfers GROUP BY source_date,variety,from_grade,stems_per_bunch
    ), discarded AS (
      SELECT source_date,variety,grade_cm,stems_per_bunch,SUM(bunches)::int AS waste_bunches
      FROM inventory_waste WHERE canceled_at IS NULL
      GROUP BY source_date,variety,grade_cm,stems_per_bunch
    )
    SELECT source.source_date,source.variety,source.grade_cm,source.stems_per_bunch,source.updated_at,
           GREATEST(source.source_bunches-COALESCE(used.used_bunches,0)-CASE WHEN source.grade_cm='BAJAS' THEN COALESCE(transferred.transferred_bunches,0) ELSE 0 END-COALESCE(regraded.bunches,0)-COALESCE(discarded.waste_bunches,0)+COALESCE(adjusted.delta_bunches,0),0)::int AS bunches,
           GREATEST(source.source_stems-COALESCE(used.used_stems,0)-CASE WHEN source.grade_cm='BAJAS' THEN COALESCE(transferred.transferred_bunches,0)*source.stems_per_bunch ELSE 0 END-COALESCE(regraded.bunches,0)*source.stems_per_bunch-COALESCE(discarded.waste_bunches,0)*source.stems_per_bunch+COALESCE(adjusted.delta_bunches,0)*source.stems_per_bunch,0)::int AS stems
    FROM source
    LEFT JOIN used USING (source_date,variety,grade_cm,stems_per_bunch)
    LEFT JOIN adjusted USING (source_date,variety,grade_cm,stems_per_bunch)
    LEFT JOIN regraded USING (source_date,variety,grade_cm,stems_per_bunch)
    LEFT JOIN transferred ON transferred.source_date=source.source_date AND transferred.variety=source.variety AND transferred.stems_per_bunch=source.stems_per_bunch AND source.grade_cm='BAJAS'
    LEFT JOIN discarded ON discarded.source_date=source.source_date AND discarded.variety=source.variety AND discarded.grade_cm=source.grade_cm AND discarded.stems_per_bunch=source.stems_per_bunch
    WHERE $3::boolean OR source.source_bunches-COALESCE(used.used_bunches,0)-CASE WHEN source.grade_cm='BAJAS' THEN COALESCE(transferred.transferred_bunches,0) ELSE 0 END-COALESCE(regraded.bunches,0)-COALESCE(discarded.waste_bunches,0)+COALESCE(adjusted.delta_bunches,0) > 0
    ORDER BY source.source_date DESC,source.variety,source.grade_cm,source.stems_per_bunch
  `, [allowedGrades, inventoryStartDate(), includeZero]);
  return result.rows.map(row => {
    const item = {
      date: dateOnly(row.source_date),
      variety: row.variety,
      gradeCm: row.grade_cm,
      stemsPerBunch: Number(row.stems_per_bunch),
      bunches: Number(row.bunches),
      stems: Number(row.stems),
      updatedAt: row.updated_at
    };
    return { ...item, id: inventoryKey(item), key: inventoryKey(item) };
  });
}

async function availableLot(client, lot) {
  const result = await client.query(`SELECT
    (SELECT COUNT(*)::int FROM public.scans WHERE ts::date=$1::date AND TRIM(variedad_nombre)=$2 AND UPPER(TRIM(grado_cm))=$3 AND tallos=$4) AS scanned,
    (SELECT COALESCE(SUM(bunches),0)::int FROM inventory_grade_transfers WHERE source_date=$1::date AND variety=$2 AND stems_per_bunch=$4 AND to_grade=$3) AS incoming,
    (SELECT COALESCE(SUM(bunches),0)::int FROM inventory_grade_transfers WHERE source_date=$1::date AND variety=$2 AND stems_per_bunch=$4 AND from_grade=$3) AS outgoing,
    (SELECT COALESCE(SUM(ri.bunches),0)::int FROM remission_items ri JOIN remissions r ON r.id=ri.remission_id WHERE ri.source_date=$1::date AND ri.variety=$2 AND COALESCE(ri.source_grade_cm,ri.grade_cm)=$3 AND ri.stems_per_bunch=$4 AND r.status<>'ANULADA') AS sold,
    (SELECT COALESCE(SUM(ti.bunches),0)::int FROM export_transfer_items ti JOIN export_transfers t ON t.id=ti.transfer_id WHERE ti.source_date=$1::date AND ti.variety=$2 AND ti.stems_per_bunch=$4 AND t.canceled_at IS NULL AND $3='BAJAS') AS exported,
    (SELECT COALESCE(SUM(bunches),0)::int FROM inventory_waste WHERE source_date=$1::date AND variety=$2 AND grade_cm=$3 AND stems_per_bunch=$4 AND canceled_at IS NULL) AS wasted,
    (SELECT COALESCE(SUM(delta_bunches),0)::int FROM inventory_adjustments WHERE source_date=$1::date AND variety=$2 AND grade_cm=$3 AND stems_per_bunch=$4 AND canceled_at IS NULL) AS adjusted`,
  [lot.date ?? lot.sourceDate, lot.variety, lot.gradeCm, lot.stemsPerBunch]);
  const row = result.rows[0];
  return Number(row.scanned) + Number(row.incoming) - Number(row.outgoing) - Number(row.sold) - Number(row.exported) - Number(row.wasted) + Number(row.adjusted);
}

async function listInventoryAdjustments(limit = 1000) {
  if (!usePostgres) return [...memory.adjustments].reverse().slice(0, limit);
  const result = await pool.query('SELECT * FROM inventory_adjustments ORDER BY created_at DESC,id DESC LIMIT $1', [limit]);
  return result.rows.map(mapAdjustment);
}

function mapAdjustment(row) {
  return { id: Number(row.id), batchId: row.batch_id ?? row.batchId ?? null, groupBeforeBunches: row.group_before_bunches ?? row.groupBeforeBunches ?? null, groupCountedBunches: row.group_counted_bunches ?? row.groupCountedBunches ?? null, date: dateOnly(row.source_date ?? row.date), variety: row.variety, gradeCm: row.grade_cm ?? row.gradeCm, stemsPerBunch: Number(row.stems_per_bunch ?? row.stemsPerBunch), beforeBunches: Number(row.before_bunches ?? row.beforeBunches), countedBunches: Number(row.counted_bunches ?? row.countedBunches), deltaBunches: Number(row.delta_bunches ?? row.deltaBunches), responsible: row.responsible, reason: row.reason, createdAt: row.created_at ?? row.createdAt, canceledAt: row.canceled_at ?? row.canceledAt ?? null, cancellationReason: row.cancellation_reason ?? row.cancellationReason ?? '' };
}

async function cancelInventoryAdjustment(id, input) {
  const adjustmentId = Number(id);
  const reason = String(input.reason || '').trim();
  if (!Number.isSafeInteger(adjustmentId) || adjustmentId < 1) throw new Error('Ajuste no válido.');
  if (!reason) throw new Error('Indique el motivo de la anulación.');
  if (!usePostgres) {
    const adjustment = memory.adjustments.find(row => row.id === adjustmentId);
    if (!adjustment || adjustment.canceledAt) throw new Error('Ajuste no encontrado o ya anulado.');
    const rows = adjustment.batchId ? memory.adjustments.filter(row => row.batchId === adjustment.batchId && !row.canceledAt) : [adjustment];
    const stocks = rows.map(row => memory.inventory.find(stock => dateOnly(stock.date ?? stock.updatedAt) === row.date && normalizedText(stock.variety) === normalizedText(row.variety) && (stock.gradeCm || 'NACIONAL') === row.gradeCm && Number(stock.stemsPerBunch) === row.stemsPerBunch));
    if (stocks.some((stock, index) => !stock || stock.bunches - rows[index].deltaBunches < 0)) throw new Error('No se puede anular: los ramos agregados por el ajuste ya no están disponibles.');
    rows.forEach((row, index) => { stocks[index].bunches -= row.deltaBunches; stocks[index].stems -= row.deltaBunches * row.stemsPerBunch; row.canceledAt = new Date().toISOString(); row.cancellationReason = reason; });
    persistMemory(); return mapAdjustment(adjustment);
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const selected = await client.query('SELECT * FROM inventory_adjustments WHERE id=$1 FOR UPDATE', [adjustmentId]);
    const row = selected.rows[0];
    if (!row || row.canceled_at) throw new Error('Ajuste no encontrado o ya anulado.');
    const rows = row.batch_id ? (await client.query('SELECT * FROM inventory_adjustments WHERE batch_id=$1 ORDER BY id FOR UPDATE', [row.batch_id])).rows : [row];
    if (rows.some(item => item.canceled_at)) throw new Error('Ajuste no encontrado o ya anulado.');
    const lots = rows.map(item => ({ date: dateOnly(item.source_date), variety: item.variety, gradeCm: item.grade_cm, stemsPerBunch: Number(item.stems_per_bunch) }));
    for (const key of [...new Set(lots.map(inventoryKey))].sort()) await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
    for (let index = 0; index < rows.length; index++) {
      const available = await availableLot(client, lots[index]);
      if (available - Number(rows[index].delta_bunches) < 0) throw new Error('No se puede anular: los ramos agregados por el ajuste ya no están disponibles.');
    }
    const updated = row.batch_id
      ? await client.query('UPDATE inventory_adjustments SET canceled_at=NOW(),cancellation_reason=$2 WHERE batch_id=$1 RETURNING *', [row.batch_id, reason])
      : await client.query('UPDATE inventory_adjustments SET canceled_at=NOW(),cancellation_reason=$2 WHERE id=$1 RETURNING *', [adjustmentId, reason]);
    await client.query('COMMIT'); return mapAdjustment(updated.rows.find(item => Number(item.id) === adjustmentId));
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

async function reconcileInventoryGroup(input) {
  const variety = String(input.variety || '').trim();
  const gradeCm = String(input.gradeCm || '').trim().toUpperCase();
  const expectedBunches = Number(input.expectedBunches);
  const countedBunches = Number(input.countedBunches);
  const responsible = String(input.responsible || '').trim();
  const reason = String(input.reason || '').trim();
  if (!variety || !allowedGrades.includes(gradeCm)) throw new Error('Seleccione una variedad y un grado válidos.');
  if (![expectedBunches, countedBunches].every(value => Number.isSafeInteger(value) && value >= 0)) throw new Error('Ingrese un conteo válido de ramos.');
  if (!responsible || !reason) throw new Error('Responsable y motivo son obligatorios.');
  if (expectedBunches === countedBunches) throw new Error('El conteo coincide con el sistema; no hay diferencia que registrar.');
  const sources = (await listInventory(true)).filter(row => row.variety === variety && row.gradeCm === gradeCm);
  if (!sources.length) throw new Error('No se encontró inventario de esta variedad y grado.');
  sources.sort((a, b) => a.date.localeCompare(b.date) || a.stemsPerBunch - b.stemsPerBunch);
  const batchId = randomUUID();
  const makePlan = rows => {
    const total = rows.reduce((sum, row) => sum + row.bunches, 0);
    if (total !== expectedBunches) throw new Error('El inventario cambió. Actualice la página antes de conciliar.');
    let remaining = Math.abs(countedBunches - total);
    const plan = [];
    if (countedBunches < total) {
      for (const row of rows) {
        const removed = Math.min(row.bunches, remaining);
        if (removed) plan.push({ row, delta: -removed });
        remaining -= removed;
        if (!remaining) break;
      }
    } else plan.push({ row: rows[rows.length - 1], delta: remaining });
    return plan;
  };
  if (!usePostgres) {
    const plan = makePlan(sources);
    const createdAt = new Date().toISOString();
    const adjustments = plan.map(({ row, delta }) => {
      const stock = memory.inventory.find(item => inventoryKey({ ...item, date: dateOnly(item.date ?? item.updatedAt), gradeCm: item.gradeCm || 'NACIONAL' }) === row.key);
      if (!stock) throw new Error('El inventario cambió. Actualice la página antes de conciliar.');
      return { stock, adjustment: { id: memory.nextAdjustmentId++, batchId, groupBeforeBunches: expectedBunches, groupCountedBunches: countedBunches, date: row.date, variety, gradeCm, stemsPerBunch: row.stemsPerBunch, beforeBunches: row.bunches, countedBunches: row.bunches + delta, deltaBunches: delta, responsible, reason, createdAt } };
    });
    for (const { stock, adjustment } of adjustments) { stock.bunches += adjustment.deltaBunches; stock.stems += adjustment.deltaBunches * adjustment.stemsPerBunch; memory.adjustments.push(adjustment); }
    persistMemory();
    return { batchId, variety, gradeCm, beforeBunches: expectedBunches, countedBunches };
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const key of [...new Set(sources.map(row => row.key))].sort()) await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
    const latestSources = (await listInventory(true)).filter(row => row.variety === variety && row.gradeCm === gradeCm);
    if (latestSources.length !== sources.length || latestSources.some(row => !sources.some(source => source.key === row.key))) throw new Error('El inventario cambió. Actualice la página antes de conciliar.');
    const current = [];
    for (const row of sources) current.push({ ...row, bunches: await availableLot(client, row) });
    const plan = makePlan(current);
    for (const { row, delta } of plan) await client.query(`INSERT INTO inventory_adjustments (source_date,variety,grade_cm,stems_per_bunch,before_bunches,counted_bunches,delta_bunches,responsible,reason,batch_id,group_before_bunches,group_counted_bunches) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [row.date, variety, gradeCm, row.stemsPerBunch, row.bunches, row.bunches + delta, delta, responsible, reason, batchId, expectedBunches, countedBunches]);
    await client.query('COMMIT');
    return { batchId, variety, gradeCm, beforeBunches: expectedBunches, countedBunches };
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

async function reconcileInventory(input) {
  if (!input.key) return reconcileInventoryGroup(input);
  const key = String(input.key || '');
  const source = decodeInventoryKey(key);
  const expectedBunches = Number(input.expectedBunches);
  const countedBunches = Number(input.countedBunches);
  const responsible = String(input.responsible || '').trim();
  const reason = String(input.reason || '').trim();
  if (!Number.isSafeInteger(expectedBunches) || expectedBunches < 0 || !Number.isSafeInteger(countedBunches) || countedBunches < 0) throw new Error('Ingrese un conteo válido de ramos.');
  if (!responsible || !reason) throw new Error('Responsable y motivo son obligatorios.');
  if (expectedBunches === countedBunches) throw new Error('El conteo coincide con el sistema; no hay diferencia que registrar.');
  if (!usePostgres) {
    const row = memory.inventory.find(item => inventoryKey({ ...item, date: dateOnly(item.date ?? item.updatedAt), gradeCm: item.gradeCm || 'NACIONAL' }) === key);
    if (!row) throw new Error('Lote de inventario no encontrado.');
    if (row.bunches !== expectedBunches) throw new Error('El inventario cambió. Actualice la página antes de conciliar.');
    const deltaBunches = countedBunches - row.bunches;
    row.bunches = countedBunches; row.stems = countedBunches * source.stemsPerBunch;
    const adjustment = { id: memory.nextAdjustmentId++, date: source.sourceDate, variety: source.variety, gradeCm: source.gradeCm, stemsPerBunch: source.stemsPerBunch, beforeBunches: expectedBunches, countedBunches, deltaBunches, responsible, reason, createdAt: new Date().toISOString() };
    memory.adjustments.push(adjustment); persistMemory(); return adjustment;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
    const current = await availableLot(client, source);
    if (current !== expectedBunches) throw new Error('El inventario cambió. Actualice la página antes de conciliar.');
    const deltaBunches = countedBunches - current;
    const saved = await client.query(`INSERT INTO inventory_adjustments (source_date,variety,grade_cm,stems_per_bunch,before_bunches,counted_bunches,delta_bunches,responsible,reason) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`, [source.sourceDate, source.variety, source.gradeCm, source.stemsPerBunch, current, countedBunches, deltaBunches, responsible, reason]);
    await client.query('COMMIT');
    const row = saved.rows[0];
    return { id: Number(row.id), date: dateOnly(row.source_date), variety: row.variety, gradeCm: row.grade_cm, stemsPerBunch: Number(row.stems_per_bunch), beforeBunches: Number(row.before_bunches), countedBunches: Number(row.counted_bunches), deltaBunches: Number(row.delta_bunches), responsible: row.responsible, reason: row.reason, createdAt: row.created_at };
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

async function saveInventory(input) {
  const clean = {
    variety: String(input.variety || '').trim(),
    color: String(input.color || '').trim(),
    bunches: Math.max(0, Number.parseInt(input.bunches, 10) || 0),
    stems: Math.max(0, Number.parseInt(input.stems, 10) || 0),
    stemsPerBunch: Math.max(1, Number.parseInt(input.stemsPerBunch, 10) || 25),
    pricePerBunch: Math.max(0, Number(input.pricePerBunch) || 0),
    pricePerStem: Math.max(0, Number(input.pricePerStem) || 0)
  };
  if (!clean.variety) throw new Error('La variedad es obligatoria.');

  if (!usePostgres) {
    const existing = memory.inventory.find(item => item.variety.toLowerCase() === clean.variety.toLowerCase());
    if (existing) Object.assign(existing, clean, { updatedAt: new Date().toISOString() });
    else memory.inventory.push({ id: memory.nextInventoryId++, ...clean, updatedAt: new Date().toISOString() });
    persistMemory();
    return existing || memory.inventory.at(-1);
  }
  const result = await pool.query(
    `INSERT INTO inventory (variety,color,bunches,stems,stems_per_bunch,price_per_bunch,price_per_stem)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (variety) DO UPDATE SET color=EXCLUDED.color,bunches=EXCLUDED.bunches,stems=EXCLUDED.stems,
       stems_per_bunch=EXCLUDED.stems_per_bunch,price_per_bunch=EXCLUDED.price_per_bunch,
       price_per_stem=EXCLUDED.price_per_stem,updated_at=NOW()
     RETURNING *`,
    [clean.variety, clean.color, clean.bunches, clean.stems, clean.stemsPerBunch, clean.pricePerBunch, clean.pricePerStem]
  );
  return mapInventory(result.rows[0]);
}

async function adjustInventory(id, change) {
  const bunches = Number.parseInt(change.bunches, 10) || 0;
  const stems = Number.parseInt(change.stems, 10) || 0;
  if (!usePostgres) {
    const item = memory.inventory.find(row => row.id === Number(id));
    if (!item) throw new Error('Variedad no encontrada.');
    if (item.bunches + bunches < 0 || item.stems + stems < 0) throw new Error('El ajuste dejaría existencias negativas.');
    item.bunches += bunches;
    item.stems += stems;
    item.updatedAt = new Date().toISOString();
    persistMemory();
    return item;
  }
  const result = await pool.query(
    `UPDATE inventory SET bunches=bunches+$1, stems=stems+$2, updated_at=NOW()
     WHERE id=$3 AND bunches+$1 >= 0 AND stems+$2 >= 0 RETURNING *`,
    [bunches, stems, id]
  );
  if (!result.rows[0]) throw new Error('Variedad no encontrada o el ajuste dejaría existencias negativas.');
  return mapInventory(result.rows[0]);
}

function cleanRemissionInput(input) {
  const details = {
    clientName: String(input.clientName || '').trim(),
    clientDocument: String(input.clientDocument || '').trim(),
    clientPhone: '',
    destination: '',
    deliveredBy: String(input.deliveredBy || '').trim(),
    notes: String(input.notes || '').trim()
  };
  if (!details.clientName) throw new Error('El nombre del cliente es obligatorio.');
  if (!details.deliveredBy) throw new Error('El nombre de quien entrega es obligatorio.');
  const items = (Array.isArray(input.items) ? input.items : []).map(row => {
    if (row.type === 'eucalyptus') {
      const stems = Number(row.stems);
      if (!Number.isSafeInteger(stems) || stems <= 0) throw new Error('Ingrese una cantidad válida de tallos de Eucalipto.');
      return { type: 'eucalyptus', key: 'eucalyptus', stems, bunches: 0, isDonation: row.isDonation === true };
    }
    const bunches = Number(row.bunches);
    if (!Number.isSafeInteger(bunches) || bunches <= 0) throw new Error('Ingrese una cantidad válida de ramos.');
    if (row.type === 'export') {
      const variety = String(row.variety || '').trim();
      const gradeCm = String(row.gradeCm || '').trim();
      const stemsPerBunch = Number(row.stemsPerBunch);
      if (!variety || !exportGrades.includes(gradeCm) || !Number.isSafeInteger(stemsPerBunch) || stemsPerBunch <= 0) throw new Error('Revise variedad, grado y tallos por ramo de exportación.');
      return { type: 'export', key: `export:${normalizedText(variety)}:${gradeCm}:${stemsPerBunch}`, variety, gradeCm, stemsPerBunch, bunches, isDonation: row.isDonation === true };
    }
    const key = String(row.key || '');
    const selected = decodeInventoryKey(key);
    if (row.presentation && row.presentation !== selected.gradeCm) throw new Error('El grado de la remisión debe coincidir con el grado del inventario.');
    return { key, bunches, isDonation: row.isDonation === true };
  });
  if (!items.length) throw new Error('Agregue al menos una variedad a la remisión.');
  const keys = new Set();
  for (const item of items) {
    const uniqueKey = `${item.key}:${item.presentation || ''}:${item.isDonation}`;
    if (keys.has(uniqueKey)) throw new Error('Una variedad está repetida en la remisión.');
    keys.add(uniqueKey);
  }
  return { details, items };
}

function cleanPriceInput(input) {
  const clientName = String(input.clientName || '').trim();
  const variety = String(input.variety || '').trim();
  const gradeCm = normalizedText(input.gradeCm);
  const pricePerBunch = Number(input.pricePerBunch);
  if (!variety) throw new Error('Seleccione una variedad.');
  if (normalizedText(variety) === 'EUCALIPTO' ? gradeCm !== 'HOJA' : !priceGrades.includes(gradeCm)) throw new Error('Seleccione un grado válido para esta variedad.');
  if (!(pricePerBunch > 0)) throw new Error(gradeCm === 'HOJA' ? 'Ingrese un precio por tallo mayor que cero.' : 'Ingrese un precio por ramo mayor que cero.');
  return { clientName, clientKey: clientName ? normalizedText(clientName) : generalPriceKey, variety, gradeCm, pricePerBunch };
}

function mapPriceList(row) {
  return {
    id: Number(row.id),
    clientName: row.client_name ?? row.clientName ?? '',
    variety: row.variety,
    gradeCm: row.grade_cm ?? row.gradeCm,
    pricePerBunch: Number(row.price_per_bunch ?? row.pricePerBunch),
    updatedAt: row.updated_at ?? row.updatedAt
  };
}

async function listPriceLists() {
  if (!usePostgres) return [...memory.priceLists].map(mapPriceList).sort((a, b) => a.clientName.localeCompare(b.clientName) || a.variety.localeCompare(b.variety) || a.gradeCm.localeCompare(b.gradeCm));
  const result = await pool.query('SELECT * FROM price_lists ORDER BY client_name,variety,grade_cm');
  return result.rows.map(mapPriceList);
}

async function portalPrices(connection = pool) {
  if (!usePostgres) return null;
  const exists = await connection.query("SELECT to_regclass('public.portal_prices') AS base, to_regclass('public.portal_color_prices') AS overrides");
  if (!exists.rows[0]?.base) return null;
  const rows = await connection.query('SELECT grade,price_per_bunch FROM portal_prices');
  const result = Object.fromEntries(rows.rows.map(row => [row.grade, Number(row.price_per_bunch)]));
  result.red = {};
  result.colors = Object.fromEntries(colorOf);
  if (exists.rows[0].overrides) {
    const red = await connection.query("SELECT grade,price_per_bunch FROM portal_color_prices WHERE color='ROJOS'");
    result.red = Object.fromEntries(red.rows.map(row => [row.grade, Number(row.price_per_bunch)]));
  }
  return result;
}

async function savePriceList(input) {
  const clean = cleanPriceInput(input);
  if (prestigeClientKeys.has(clean.clientKey) && clean.gradeCm === 'NACIONAL') clean.pricePerBunch = prestigePrice;
  if (!usePostgres) {
    const existing = memory.priceLists.find(row => row.clientKey === clean.clientKey && normalizedText(row.variety) === normalizedText(clean.variety) && row.gradeCm === clean.gradeCm);
    const now = new Date().toISOString();
    if (existing) Object.assign(existing, clean, { updatedAt: now });
    else memory.priceLists.push({ id: memory.nextPriceListId++, ...clean, updatedAt: now });
    persistMemory();
    return mapPriceList(existing || memory.priceLists.at(-1));
  }
  const result = await pool.query(
    `INSERT INTO price_lists (client_name,client_key,variety,grade_cm,price_per_bunch)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (client_key,variety,grade_cm) DO UPDATE SET client_name=EXCLUDED.client_name,price_per_bunch=EXCLUDED.price_per_bunch,updated_at=NOW()
     RETURNING *`,
    [clean.clientName, clean.clientKey, clean.variety, clean.gradeCm, clean.pricePerBunch]
  );
  return mapPriceList(result.rows[0]);
}

async function deletePriceList(id) {
  const priceId = Number(id);
  if (!Number.isInteger(priceId) || priceId < 1) throw new Error('El precio seleccionado no es válido.');
  if (!usePostgres) {
    const index = memory.priceLists.findIndex(row => Number(row.id) === priceId);
    if (index < 0) throw new Error('Precio no encontrado.');
    memory.priceLists.splice(index, 1);
    persistMemory();
    return { id: priceId };
  }
  const result = await pool.query('DELETE FROM price_lists WHERE id=$1 RETURNING id', [priceId]);
  if (!result.rows[0]) throw new Error('Precio no encontrado.');
  return { id: Number(result.rows[0].id) };
}

function resolveMemoryPrice(clientName, variety, gradeCm) {
  const clientKey = normalizedText(clientName);
  if (prestigeClientKeys.has(clientKey) && gradeCm === 'NACIONAL') return { pricePerBunch: prestigePrice };
  return memory.priceLists.find(row => row.clientKey === clientKey && normalizedText(row.variety) === normalizedText(variety) && row.gradeCm === gradeCm)
    || memory.priceLists.find(row => row.clientKey === generalPriceKey && normalizedText(row.variety) === normalizedText(variety) && row.gradeCm === gradeCm)
    || (defaultPriceByGrade[gradeCm] ? { pricePerBunch: defaultPriceByGrade[gradeCm] } : null);
}

async function ensureMemoryPrice(clientName, variety, gradeCm) {
  const price = resolveMemoryPrice(clientName, variety, gradeCm);
  if (!price) return null;
  const key = normalizedText(clientName);
  const existing = memory.priceLists.find(row => row.clientKey === key && normalizedText(row.variety) === normalizedText(variety) && row.gradeCm === gradeCm);
  if (existing) {
    if (prestigeClientKeys.has(key) && gradeCm === 'NACIONAL' && Number(existing.pricePerBunch) !== prestigePrice) {
      existing.pricePerBunch = prestigePrice;
      existing.updatedAt = new Date().toISOString();
      persistMemory();
    }
    return price;
  }
  await savePriceList({ clientName, variety, gradeCm, pricePerBunch: Number(price.pricePerBunch) });
  return price;
}

async function ensurePostgresPrice(connection, clientName, variety, gradeCm) {
  const key = normalizedText(clientName);
  const special = prestigeClientKeys.has(key) && gradeCm === 'NACIONAL';
  if (special) return prestigePrice;
  const result = await connection.query(
    `SELECT id,client_key,price_per_bunch FROM price_lists
     WHERE UPPER(TRIM(variety))=UPPER(TRIM($1)) AND grade_cm=$2 AND client_key = ANY($3::text[])
     ORDER BY CASE WHEN client_key=$4 THEN 0 ELSE 1 END LIMIT 1`,
    [variety, gradeCm, [key, generalPriceKey], key]
  );
  let price = Number(result.rows[0]?.price_per_bunch);
  if (!Number.isFinite(price) || price <= 0) price = Number(defaultPriceByGrade[gradeCm]);
  if (!Number.isFinite(price) || price <= 0) return null;
  if (result.rows[0]?.client_key === key) {
    return price;
  }
  await connection.query(
    `INSERT INTO price_lists (client_name,client_key,variety,grade_cm,price_per_bunch)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (client_key,variety,grade_cm) DO NOTHING`,
    [clientName, key, variety, gradeCm, price]
  );
  return price;
}

function cleanVarietyItems(input) {
  const items = (Array.isArray(input.items) ? input.items : [])
    .map(row => ({ key: String(row.key || ''), bunches: Math.max(0, Number.parseInt(row.bunches, 10) || 0) }))
    .filter(row => row.key && row.bunches > 0);
  if (!items.length) throw new Error('Agregue al menos una variedad a la remisión.');
  const ids = new Set();
  for (const item of items) {
    if (ids.has(item.key)) throw new Error('Una variedad está repetida en la remisión.');
    ids.add(item.key);
  }
  return items;
}

function nextNumber(sequence, date = new Date()) {
  return `REM-${date.getFullYear()}-${String(sequence).padStart(5, '0')}`;
}

async function renumberRemissions(client = null) {
  if (!usePostgres) {
    const counts = new Map();
    [...memory.remissions].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt) || a.id - b.id).forEach(row => {
      row.originalRemissionNumber ||= row.remissionNumber;
      if (row.status === 'ANULADA') { row.remissionNumber = null; return; }
      if (row.status !== 'FINALIZADA') return;
      const year = new Date(row.createdAt).getFullYear();
      const count = (counts.get(year) || 0) + 1;
      counts.set(year, count);
      row.remissionNumber = `REM-${year}-${String(count).padStart(5, '0')}`;
    });
    persistMemory();
    return memory.remissions.map(row => ({ id: row.id, remissionNumber: row.remissionNumber, originalRemissionNumber: row.originalRemissionNumber }));
  }
  const connection = client || await pool.connect();
  try {
    if (!client) await connection.query('BEGIN');
    await connection.query('LOCK TABLE remissions IN EXCLUSIVE MODE');
    const result = await connection.query(`SELECT id,status,remission_number,original_remission_number,
      EXTRACT(YEAR FROM created_at AT TIME ZONE $1)::int AS business_year
      FROM remissions ORDER BY created_at,id`, [businessTimeZone]);
    await connection.query('UPDATE remissions SET original_remission_number=remission_number WHERE original_remission_number IS NULL AND remission_number IS NOT NULL');
    await connection.query("UPDATE remissions SET remission_number=NULL WHERE status='ANULADA'");
    await connection.query("UPDATE remissions SET remission_number='TMP-' || id WHERE status='FINALIZADA'");
    const counts = new Map();
    for (const row of result.rows) {
      if (row.status !== 'FINALIZADA') continue;
      const count = (counts.get(row.business_year) || 0) + 1;
      counts.set(row.business_year, count);
      await connection.query('UPDATE remissions SET remission_number=$1 WHERE id=$2', [`REM-${row.business_year}-${String(count).padStart(5, '0')}`, row.id]);
    }
    if (!client) await connection.query('COMMIT');
    return result.rows.map(row => ({ id: Number(row.id), previousNumber: row.remission_number, status: row.status, businessYear: row.business_year }));
  } catch (error) {
    if (!client) await connection.query('ROLLBACK');
    throw error;
  } finally { if (!client) connection.release(); }
}

function bunchText(value) {
  return `${value} ${Number(value) === 1 ? 'ramo' : 'ramos'}`;
}

async function createRemission(input) {
  const { details, items } = cleanRemissionInput(input);
  const portalOrderId = input.portalOrderId === '' || input.portalOrderId == null ? null : Number(input.portalOrderId);
  if (portalOrderId !== null && (!Number.isSafeInteger(portalOrderId) || portalOrderId < 1)) throw new Error('Seleccione un número de pedido válido.');
  if (!usePostgres) {
    if (portalOrderId !== null) throw new Error('Para vincular un pedido, la remisión y el portal deben usar la misma base PostgreSQL.');
    const selected = items.map(requested => {
      if (requested.type === 'eucalyptus') return { stock: null, requested, decoded: { variety: 'EUCALIPTO', gradeCm: 'HOJA', stemsPerBunch: 0, sourceDate: null } };
      if (requested.type === 'export') return { stock: null, requested, decoded: { variety: requested.variety, gradeCm: requested.gradeCm, stemsPerBunch: requested.stemsPerBunch, sourceDate: null } };
      const decoded = decodeInventoryKey(requested.key);
      const stock = memory.inventory.find(row => inventoryKey({ ...row, date: dateOnly(row.date ?? row.updatedAt), gradeCm: row.gradeCm || 'NACIONAL' }) === requested.key);
      const totalRequested = items.filter(item => item.key === requested.key).reduce((sum, item) => sum + item.bunches, 0);
      if (!stock || totalRequested > stock.bunches) throw new Error(`Stock insuficiente de ${decoded.variety}.`);
      return { stock, requested, decoded };
    });
    const detailRows = [];
    for (const [index, { requested, decoded }] of selected.entries()) {
      const saleGrade = decoded.gradeCm;
      const price = requested.isDonation ? null : await ensureMemoryPrice(details.clientName, decoded.variety, saleGrade);
      if (!requested.isDonation && !price) throw new Error(`No hay precio configurado para ${decoded.variety} · ${saleGrade}. Regístrelo en Lista de precios.`);
      const unitPriceBunch = requested.isDonation ? 0 : Number(price.pricePerBunch);
      detailRows.push({
        id: index + 1, inventoryId: null, variety: decoded.variety, sourceDate: decoded.sourceDate,
        gradeCm: saleGrade, sourceGradeCm: decoded.gradeCm, stemsPerBunch: decoded.stemsPerBunch, bunches: requested.bunches,
        stems: requested.type === 'eucalyptus' ? requested.stems : requested.bunches * decoded.stemsPerBunch,
        unitPriceBunch: requested.type === 'eucalyptus' ? 0 : unitPriceBunch,
        unitPriceStem: requested.type === 'eucalyptus' ? unitPriceBunch : 0,
        subtotal: requested.type === 'eucalyptus' ? requested.stems * unitPriceBunch : requested.bunches * unitPriceBunch,
        isDonation: requested.isDonation
      });
    }
    const requestedBunches = detailRows.reduce((sum, row) => sum + row.bunches, 0);
    const requestedStems = detailRows.reduce((sum, row) => sum + row.stems, 0);
    const total = detailRows.reduce((sum, row) => sum + row.subtotal, 0);
    const id = memory.nextRemissionId++;
    const now = new Date().toISOString();
    const year = new Date(now).getFullYear();
    const next = memory.remissions.filter(row => row.status === 'FINALIZADA' && new Date(row.createdAt).getFullYear() === year).length + 1;
    const remission = { id, remissionNumber: nextNumber(next), ...details, requestedBunches, requestedStems, total, status: 'FINALIZADA', finalizedAt: now, createdAt: now, items: detailRows };
    selected.forEach(({ stock, requested, decoded }) => { if (stock) { stock.bunches -= requested.bunches; stock.stems -= requested.bunches * decoded.stemsPerBunch; } });
    memory.remissions.unshift(remission);
    persistMemory();
    return remission;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE remissions IN EXCLUSIVE MODE');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('portal-orders'))");
    let portalOrder = null;
    let portalOrderItems = [];
    if (portalOrderId !== null) {
      const result = await client.query(`SELECT o.id,o.status,c.name FROM portal_orders o
        JOIN portal_customers c ON c.id=o.customer_id WHERE o.id=$1 FOR UPDATE OF o`, [portalOrderId]);
      portalOrder = result.rows[0];
      if (!portalOrder || portalOrder.status !== 'APROBADO') throw new Error('El pedido seleccionado no existe o ya fue terminado. Actualice la lista.');
      if (normalizedText(details.clientName) !== normalizedText(portalOrder.name)) throw new Error(`El cliente de la remisión debe ser ${portalOrder.name}, como en el pedido #${portalOrderId}.`);
      const orderItems = await client.query('SELECT color,grade,bunches,price_per_bunch,subtotal FROM portal_order_items WHERE order_id=$1 ORDER BY id', [portalOrderId]);
      portalOrderItems = orderItems.rows;
      if (!portalOrderItems.length) throw new Error('El pedido seleccionado no tiene productos.');
    }
    let detailRows = [];
    const selectedInThisRemission = new Map();
    for (const requested of items) {
      const selected = requested.type === 'eucalyptus' ? { variety: 'EUCALIPTO', gradeCm: 'HOJA', stemsPerBunch: 0, sourceDate: null } : requested.type === 'export' ? { variety: requested.variety, gradeCm: requested.gradeCm, stemsPerBunch: requested.stemsPerBunch, sourceDate: null } : decodeInventoryKey(requested.key);
      const saleGrade = selected.gradeCm;
      if (requested.type !== 'export' && requested.type !== 'eucalyptus') {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [requested.key]);
        const available = await availableLot(client, selected) - (selectedInThisRemission.get(requested.key) || 0);
        if (requested.bunches > available) throw new Error(`Stock insuficiente de ${selected.variety}. Quedan ${Math.max(available, 0)} ramos.`);
        selectedInThisRemission.set(requested.key, (selectedInThisRemission.get(requested.key) || 0) + requested.bunches);
      }
      const price = portalOrder ? 0 : requested.isDonation ? 0 : await ensurePostgresPrice(client, details.clientName, selected.variety, saleGrade);
      if (!portalOrder && !requested.isDonation && !price) throw new Error(`No hay precio configurado para ${selected.variety} · ${saleGrade}. Regístrelo en Lista de precios.`);
      const stems = requested.type === 'eucalyptus' ? requested.stems : requested.bunches * selected.stemsPerBunch;
      detailRows.push({ ...selected, gradeCm: saleGrade, sourceGradeCm: requested.type === 'eucalyptus' || requested.type === 'export' ? null : selected.gradeCm, bunches: requested.bunches, stems, unitPriceBunch: requested.type === 'eucalyptus' ? 0 : price, unitPriceStem: requested.type === 'eucalyptus' ? price : 0, subtotal: (requested.type === 'eucalyptus' ? stems : requested.bunches) * price, isDonation: requested.isDonation });
    }
    if (portalOrder) detailRows = priceLinkedRemissionItems(portalOrderItems, detailRows, portalOrderId);
    const requestedBunches = detailRows.reduce((sum, row) => sum + row.bunches, 0);
    const requestedStems = detailRows.reduce((sum, row) => sum + row.stems, 0);
    const total = detailRows.reduce((sum, row) => sum + row.subtotal, 0);
    const orderTotal = detailRows.filter(row => !row.isManualExtra).reduce((sum, row) => sum + row.subtotal, 0);
    if (portalOrder && Math.abs(orderTotal - Number(portalOrder.total)) > 0.01) throw new Error(`El total del pedido #${portalOrderId} no coincide con sus productos guardados. Revisa el pedido antes de crear la remisión.`);
    const sequenceResult = await client.query("SELECT nextval(pg_get_serial_sequence('remissions','id')) AS id");
    const id = Number(sequenceResult.rows[0].id);
    const businessYear = Number(businessToday().slice(0, 4));
    const numberResult = await client.query("SELECT COUNT(*)::int AS count FROM remissions WHERE status='FINALIZADA' AND EXTRACT(YEAR FROM created_at AT TIME ZONE $1)::int=$2", [businessTimeZone, businessYear]);
    const remissionNumber = `REM-${businessYear}-${String(Number(numberResult.rows[0].count) + 1).padStart(5, '0')}`;
    const header = await client.query(
      `INSERT INTO remissions (id,remission_number,client_name,client_document,client_phone,destination,delivered_by,notes,total,status,requested_bunches,requested_stems,portal_order_id,finalized_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'FINALIZADA',$10,$11,$12,NOW()) RETURNING *`,
      [id, remissionNumber, details.clientName, details.clientDocument, details.clientPhone, details.destination, details.deliveredBy, details.notes, total, requestedBunches, requestedStems, portalOrderId]
    );
    const savedItems = [];
    for (const row of detailRows) {
      const saved = await client.query(
        `INSERT INTO remission_items (remission_id,inventory_id,variety,source_date,grade_cm,source_grade_cm,stems_per_bunch,bunches,stems,unit_price_bunch,unit_price_stem,subtotal,is_donation)
         VALUES ($1,NULL,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
        [id, row.variety, row.sourceDate, row.gradeCm, row.sourceGradeCm, row.stemsPerBunch, row.bunches, row.stems, row.unitPriceBunch, row.unitPriceStem, row.subtotal, row.isDonation]
      );
      savedItems.push(saved.rows[0]);
    }
    await consumeManualGranelForRemission(client, id, detailRows, portalOrderId);
    if (portalOrder) await client.query("UPDATE portal_orders SET status='DESPACHADO',updated_at=NOW() WHERE id=$1", [portalOrderId]);
    await client.query('COMMIT');
    return mapRemission(header.rows[0], savedItems.map(mapRemissionItem));
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.constraint === 'idx_remissions_active_portal_order') throw new Error('Este pedido ya está vinculado a otra remisión activa.');
    throw error;
  }
  finally { client.release(); }
}

async function assignRemissionItems(id, input) {
  const items = cleanVarietyItems(input);
  if (!usePostgres) {
    const remission = memory.remissions.find(row => row.id === Number(id));
    if (!remission) throw new Error('Remisión no encontrada.');
    if (remission.status !== 'PENDIENTE_VARIEDADES') throw new Error('Esta remisión ya no está pendiente de variedades.');
    const selected = items.map(requested => {
      const decoded = decodeInventoryKey(requested.key);
      const stock = memory.inventory.find(row => inventoryKey({ ...row, date: dateOnly(row.date ?? row.updatedAt), gradeCm: row.gradeCm || 'NACIONAL' }) === requested.key);
      if (!stock || requested.bunches > stock.bunches) throw new Error(`Stock insuficiente de ${decoded.variety}.`);
      return { stock, requested, decoded };
    });
    const detailRows = selected.map(({ requested, decoded }, index) => ({ id: index + 1, inventoryId: null, variety: decoded.variety, sourceDate: decoded.sourceDate, gradeCm: decoded.gradeCm, stemsPerBunch: decoded.stemsPerBunch, bunches: requested.bunches, stems: requested.bunches * decoded.stemsPerBunch, unitPriceBunch: 0, unitPriceStem: 0, subtotal: 0 }));
    const bunches = detailRows.reduce((sum, row) => sum + row.bunches, 0);
    const stems = detailRows.reduce((sum, row) => sum + row.stems, 0);
    if (bunches > remission.requestedBunches || stems > remission.requestedStems) throw new Error(`La selección no puede superar ${bunchText(remission.requestedBunches)} ni ${remission.requestedStems} tallos.`);
    selected.forEach(({ stock, requested, decoded }) => { stock.bunches -= requested.bunches; stock.stems -= requested.bunches * decoded.stemsPerBunch; });
    remission.items = detailRows; remission.status = 'PENDIENTE_PRECIOS';
    persistMemory();
    return remission;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const header = await client.query('SELECT * FROM remissions WHERE id=$1 FOR UPDATE', [id]);
    if (!header.rows[0]) throw new Error('Remisión no encontrada.');
    if (header.rows[0].status !== 'PENDIENTE_VARIEDADES') throw new Error('Esta remisión ya no está pendiente de variedades.');
    const detailRows = [];
    for (const requested of items) {
      const selected = decodeInventoryKey(requested.key);
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [requested.key]);
      const source = await client.query(`SELECT COUNT(*)::int AS source_bunches FROM public.scans WHERE ts::date=$1::date AND TRIM(variedad_nombre)=$2 AND UPPER(TRIM(grado_cm))=$3 AND tallos=$4`, [selected.sourceDate, selected.variety, selected.gradeCm, selected.stemsPerBunch]);
      const used = await client.query(`SELECT COALESCE(SUM(ri.bunches),0)::int AS used_bunches FROM remission_items ri JOIN remissions r ON r.id=ri.remission_id WHERE ri.source_date=$1::date AND ri.variety=$2 AND ri.grade_cm=$3 AND ri.stems_per_bunch=$4 AND r.status <> 'ANULADA'`, [selected.sourceDate, selected.variety, selected.gradeCm, selected.stemsPerBunch]);
      const transferred = selected.gradeCm === 'BAJAS' ? await client.query(`SELECT COALESCE(SUM(ti.bunches),0)::int AS bunches FROM export_transfer_items ti JOIN export_transfers t ON t.id=ti.transfer_id WHERE ti.source_date=$1::date AND ti.variety=$2 AND ti.stems_per_bunch=$3 AND t.canceled_at IS NULL`, [selected.sourceDate, selected.variety, selected.stemsPerBunch]) : null;
      const adjusted = await client.query(`SELECT COALESCE(SUM(delta_bunches),0)::int AS bunches FROM inventory_adjustments WHERE source_date=$1::date AND variety=$2 AND grade_cm=$3 AND stems_per_bunch=$4 AND canceled_at IS NULL`, [selected.sourceDate, selected.variety, selected.gradeCm, selected.stemsPerBunch]);
      const discarded = await client.query(`SELECT COALESCE(SUM(bunches),0)::int AS bunches FROM inventory_waste WHERE source_date=$1::date AND variety=$2 AND grade_cm=$3 AND stems_per_bunch=$4 AND canceled_at IS NULL`, [selected.sourceDate, selected.variety, selected.gradeCm, selected.stemsPerBunch]);
      const available = Number(source.rows[0].source_bunches) - Number(used.rows[0].used_bunches) - Number(transferred?.rows[0].bunches || 0) - Number(discarded.rows[0].bunches) + Number(adjusted.rows[0].bunches);
      if (requested.bunches > available) throw new Error(`Stock insuficiente de ${selected.variety}. Quedan ${Math.max(available, 0)} ramos.`);
      detailRows.push({ ...selected, bunches: requested.bunches, stems: requested.bunches * selected.stemsPerBunch });
    }
    const bunches = detailRows.reduce((sum, row) => sum + row.bunches, 0);
    const stems = detailRows.reduce((sum, row) => sum + row.stems, 0);
    const expectedBunches = Number(header.rows[0].requested_bunches);
    const expectedStems = Number(header.rows[0].requested_stems);
    if (bunches > expectedBunches || stems > expectedStems) throw new Error(`La selección no puede superar ${bunchText(expectedBunches)} ni ${expectedStems} tallos.`);
    const savedItems = [];
    for (const row of detailRows) {
      const saved = await client.query(`INSERT INTO remission_items (remission_id,inventory_id,variety,source_date,grade_cm,stems_per_bunch,bunches,stems,unit_price_bunch,unit_price_stem,subtotal) VALUES ($1,NULL,$2,$3,$4,$5,$6,$7,0,0,0) RETURNING *`, [id, row.variety, row.sourceDate, row.gradeCm, row.stemsPerBunch, row.bunches, row.stems]);
      savedItems.push(saved.rows[0]);
    }
    const updated = await client.query("UPDATE remissions SET status='PENDIENTE_PRECIOS' WHERE id=$1 RETURNING *", [id]);
    await client.query('COMMIT');
    return mapRemission(updated.rows[0], savedItems.map(mapRemissionItem));
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

function mapRemissionItem(row) {
  return { id: Number(row.id), inventoryId: row.inventory_id ? Number(row.inventory_id) : null, variety: row.variety, sourceDate: row.source_date ? dateOnly(row.source_date) : null, gradeCm: row.grade_cm || '', stemsPerBunch: Number(row.stems_per_bunch || 0), bunches: Number(row.bunches), stems: Number(row.stems), unitPriceBunch: Number(row.unit_price_bunch), unitPriceStem: Number(row.unit_price_stem), subtotal: Number(row.subtotal), isDonation: row.is_donation ?? row.isDonation ?? false };
}

async function setRemissionPrices(id, input) {
  const prices = new Map((Array.isArray(input.items) ? input.items : []).map(row => [Number(row.id), Number(row.unitPriceBunch)]));
  if (!usePostgres) {
    const remission = memory.remissions.find(row => row.id === Number(id));
    if (!remission) throw new Error('Remisión no encontrada.');
    if (!['PENDIENTE_PRECIOS', 'FINALIZADA'].includes(remission.status)) throw new Error('Solo se pueden editar precios de remisiones finalizadas.');
    remission.items.forEach(item => { if (item.isDonation) return; const price = prices.get(Number(item.id)); if (!(price > 0)) throw new Error('Ingrese un precio mayor que cero para cada variedad.'); if (item.gradeCm === 'HOJA') item.unitPriceStem = price; else item.unitPriceBunch = price; item.subtotal = (item.gradeCm === 'HOJA' ? item.stems : item.bunches) * price; });
    remission.total = remission.items.reduce((sum, row) => sum + row.subtotal, 0); remission.status = 'FINALIZADA'; remission.finalizedAt ||= new Date().toISOString();
    persistMemory(); return remission;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const header = await client.query('SELECT * FROM remissions WHERE id=$1 FOR UPDATE', [id]);
    if (!header.rows[0]) throw new Error('Remisión no encontrada.');
    if (!['PENDIENTE_PRECIOS', 'FINALIZADA'].includes(header.rows[0].status)) throw new Error('Solo se pueden editar precios de remisiones finalizadas.');
    const details = await client.query('SELECT * FROM remission_items WHERE remission_id=$1 ORDER BY id FOR UPDATE', [id]);
    if (!details.rows.length) throw new Error('La remisión no tiene variedades asignadas.');
    let total = 0;
    for (const row of details.rows) {
      if (row.is_donation) continue;
      const price = prices.get(Number(row.id));
      if (!(price > 0)) throw new Error('Ingrese un precio mayor que cero para cada variedad.');
      const subtotal = Number(row.grade_cm === 'HOJA' ? row.stems : row.bunches) * price; total += subtotal;
      await client.query('UPDATE remission_items SET unit_price_bunch=$1, unit_price_stem=$2, subtotal=$3 WHERE id=$4', [row.grade_cm === 'HOJA' ? 0 : price, row.grade_cm === 'HOJA' ? price : 0, subtotal, row.id]);
    }
    const updated = await client.query("UPDATE remissions SET total=$1,status='FINALIZADA',finalized_at=COALESCE(finalized_at,NOW()) WHERE id=$2 RETURNING *", [total, id]);
    const finalItems = await client.query('SELECT * FROM remission_items WHERE remission_id=$1 ORDER BY id', [id]);
    await client.query('COMMIT');
    return mapRemission(updated.rows[0], finalItems.rows.map(mapRemissionItem));
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

async function cancelRemission(id, input) {
  const reason = String(input.reason || '').trim();
  if (!reason) throw new Error('El motivo de anulación es obligatorio.');
  if (!usePostgres) {
    const remission = memory.remissions.find(row => row.id === Number(id));
    if (!remission) throw new Error('Remisión no encontrada.');
    if (remission.status === 'ANULADA') throw new Error('Esta remisión ya está anulada.');
    if (Array.isArray(remission.items)) {
      for (const item of remission.items) {
        if (!item.sourceDate) continue;
        const stock = memory.inventory.find(row => inventoryKey({ ...row, date: dateOnly(row.date ?? row.updatedAt), gradeCm: row.gradeCm || 'NACIONAL' }) === inventoryKey({ ...item, gradeCm: item.sourceGradeCm || (item.gradeCm === 'BAJAS GRANEL' ? 'BAJAS' : item.gradeCm) }));
        if (stock) { stock.bunches += item.bunches; stock.stems += item.stems; }
      }
    }
    remission.status = 'ANULADA'; remission.cancellationReason = reason; remission.canceledAt = new Date().toISOString();
    await renumberRemissions(); return remission;
  }
  const connection = await pool.connect();
  try {
    await connection.query('BEGIN');
    await connection.query('LOCK TABLE remissions IN EXCLUSIVE MODE');
    await connection.query("SELECT pg_advisory_xact_lock(hashtext('portal-orders'))");
    const result = await connection.query(
      `UPDATE remissions SET status='ANULADA',cancellation_reason=$1,canceled_at=NOW()
       WHERE id=$2 AND status <> 'ANULADA' RETURNING *`, [reason, id]);
    if (!result.rows[0]) {
      const exists = await connection.query('SELECT status FROM remissions WHERE id=$1', [id]);
      throw new Error(exists.rows[0] ? 'Esta remisión ya está anulada.' : 'Remisión no encontrada.');
    }
    await restoreManualGranelForRemission(connection, id);
    if (result.rows[0].portal_order_id != null) {
      const reopened = await connection.query("UPDATE portal_orders SET status='APROBADO',updated_at=NOW() WHERE id=$1 AND status='DESPACHADO' RETURNING id", [result.rows[0].portal_order_id]);
      if (!reopened.rowCount) throw new Error('No se pudo reabrir el pedido del portal vinculado. Revise su estado antes de anular la remisión.');
    }
    await renumberRemissions(connection);
    await connection.query('COMMIT');
  } catch (error) { await connection.query('ROLLBACK'); throw error; }
  finally { connection.release(); }
  return getRemission(id);
}

function cleanTransferInput(input) {
  const variety = String(input.variety || '').trim();
  const bunches = Number(input.bunches);
  const responsible = String(input.responsible || '').trim();
  const reason = String(input.reason || '').trim();
  if (!variety) throw new Error('Seleccione una variedad de Bajas.');
  if (!Number.isInteger(bunches) || bunches < 1) throw new Error('Ingrese una cantidad válida de ramos.');
  if (!responsible) throw new Error('Ingrese el responsable del traslado.');
  if (!reason) throw new Error('Ingrese el motivo del traslado.');
  return { variety, bunches, responsible, reason };
}

async function listExportTransfers(limit = 100) {
  if (!usePostgres) return [...memory.transfers].reverse().slice(0, limit);
  const result = await pool.query('SELECT id,variety,bunches,stems,responsible,reason,created_at,canceled_at FROM export_transfers ORDER BY created_at DESC,id DESC LIMIT $1', [limit]);
  return result.rows.map(row => ({ id: Number(row.id), variety: row.variety, bunches: Number(row.bunches), stems: Number(row.stems), responsible: row.responsible, reason: row.reason, createdAt: row.created_at, canceledAt: row.canceled_at }));
}

function mapGradeTransfer(row) {
  return { id: Number(row.id), batchId: row.batch_id ?? row.batchId, date: dateOnly(row.source_date ?? row.date), variety: row.variety, fromGrade: row.from_grade ?? row.fromGrade, toGrade: row.to_grade ?? row.toGrade, stemsPerBunch: Number(row.stems_per_bunch ?? row.stemsPerBunch), bunches: Number(row.bunches), stems: Number(row.bunches) * Number(row.stems_per_bunch ?? row.stemsPerBunch), responsible: row.responsible, reason: row.reason, createdAt: row.created_at ?? row.createdAt };
}

async function listGradeTransfers(limit = 200) {
  if (!usePostgres) return [...memory.gradeTransfers].reverse().slice(0, limit).map(mapGradeTransfer);
  const result = await pool.query('SELECT * FROM inventory_grade_transfers ORDER BY created_at DESC,id DESC LIMIT $1', [limit]);
  return result.rows.map(mapGradeTransfer);
}

async function createGradeTransfer(input) {
  const variety = String(input.variety || '').trim();
  const fromGrade = String(input.fromGrade || '').trim().toUpperCase();
  const toGrade = String(input.toGrade || '').trim().toUpperCase();
  const bunches = Number(input.bunches);
  const responsible = String(input.responsible || '').trim();
  const reason = String(input.reason || '').trim();
  if (!variety || !allowedGrades.includes(fromGrade) || !allowedGrades.includes(toGrade) || fromGrade === toGrade) throw new Error('Seleccione una variedad y dos grados diferentes del inventario.');
  if (!Number.isSafeInteger(bunches) || bunches < 1) throw new Error('Ingrese una cantidad válida de ramos.');
  if (!responsible || !reason) throw new Error('Responsable y motivo son obligatorios.');
  const candidates = (await listInventory()).filter(row => row.gradeCm === fromGrade && normalizedText(row.variety) === normalizedText(variety)).sort((a, b) => a.date.localeCompare(b.date) || a.stemsPerBunch - b.stemsPerBunch);
  const batchId = randomUUID();
  if (!usePostgres) {
    let pending = bunches;
    const moved = [];
    for (const row of candidates) {
      const origin = memory.inventory.find(item => inventoryKey({ ...item, date: dateOnly(item.date ?? item.updatedAt), gradeCm: item.gradeCm || 'NACIONAL' }) === row.key);
      const use = Math.min(pending, origin?.bunches || 0);
      if (!use) continue;
      moved.push({ row, origin, use }); pending -= use;
      if (!pending) break;
    }
    if (pending) throw new Error(`Stock insuficiente. Quedan ${bunches - pending} ramos disponibles en ${fromGrade}.`);
    const createdAt = new Date().toISOString();
    for (const { row, origin, use } of moved) {
      origin.bunches -= use; origin.stems -= use * row.stemsPerBunch;
      let destination = memory.inventory.find(item => dateOnly(item.date ?? item.updatedAt) === row.date && normalizedText(item.variety) === normalizedText(row.variety) && (item.gradeCm || 'NACIONAL') === toGrade && item.stemsPerBunch === row.stemsPerBunch);
      if (!destination) { destination = { id: memory.nextInventoryId++, date: row.date, variety: row.variety, gradeCm: toGrade, stemsPerBunch: row.stemsPerBunch, bunches: 0, stems: 0, updatedAt: createdAt }; memory.inventory.push(destination); }
      destination.bunches += use; destination.stems += use * row.stemsPerBunch;
      memory.gradeTransfers.push({ id: memory.nextGradeTransferId++, batchId, date: row.date, variety: row.variety, fromGrade, toGrade, stemsPerBunch: row.stemsPerBunch, bunches: use, responsible, reason, createdAt });
    }
    persistMemory(); return memory.gradeTransfers.filter(row => row.batchId === batchId).map(mapGradeTransfer);
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('inventory-grade-transfers'))");
    let pending = bunches;
    const moved = [];
    for (const row of candidates) {
      if (!pending) break;
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [row.key]);
      const available = Math.max(0, await availableLot(client, row));
      const use = Math.min(pending, available);
      if (!use) continue;
      const saved = await client.query('INSERT INTO inventory_grade_transfers (source_date,variety,from_grade,to_grade,stems_per_bunch,bunches,responsible,reason,batch_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *', [row.date, row.variety, fromGrade, toGrade, row.stemsPerBunch, use, responsible, reason, batchId]);
      moved.push(mapGradeTransfer(saved.rows[0])); pending -= use;
    }
    if (pending) throw new Error(`Stock insuficiente. Quedan ${bunches - pending} ramos disponibles en ${fromGrade}.`);
    await client.query('COMMIT'); return moved;
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

async function createExportTransfer(input) {
  const clean = cleanTransferInput(input);
  const candidates = (await listInventory()).filter(row => row.gradeCm === 'BAJAS' && normalizedText(row.variety) === normalizedText(clean.variety)).sort((a, b) => a.date.localeCompare(b.date) || a.stemsPerBunch - b.stemsPerBunch);
  if (!usePostgres) {
    let pending = clean.bunches;
    const items = [];
    for (const row of candidates) {
      const stock = memory.inventory.find(item => inventoryKey({ ...item, date: dateOnly(item.date ?? item.updatedAt), gradeCm: item.gradeCm || 'NACIONAL' }) === row.key);
      const use = Math.min(pending, stock?.bunches || 0);
      if (use) { items.push({ key: row.key, bunches: use, stems: use * row.stemsPerBunch }); pending -= use; }
    }
    if (pending) throw new Error(`No hay suficientes ramos de Bajas. Disponibles: ${clean.bunches - pending}.`);
    items.forEach(item => { const stock = memory.inventory.find(row => inventoryKey({ ...row, date: dateOnly(row.date ?? row.updatedAt), gradeCm: row.gradeCm || 'NACIONAL' }) === item.key); stock.bunches -= item.bunches; stock.stems -= item.stems; });
    const transfer = { id: memory.nextTransferId++, variety: clean.variety, bunches: clean.bunches, stems: items.reduce((sum, row) => sum + row.stems, 0), responsible: clean.responsible, reason: clean.reason, createdAt: new Date().toISOString(), canceledAt: null, items };
    memory.transfers.push(transfer); persistMemory(); return transfer;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let pending = clean.bunches;
    const items = [];
    for (const row of candidates) {
      if (!pending) break;
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [row.key]);
      const available = Math.max(0, await availableLot(client, row));
      const use = Math.min(pending, available);
      if (use) { items.push({ sourceDate: row.date, variety: row.variety, stemsPerBunch: row.stemsPerBunch, bunches: use }); pending -= use; }
    }
    if (pending) throw new Error(`No hay suficientes ramos de Bajas. Disponibles: ${clean.bunches - pending}. Actualice el inventario.`);
    const stems = items.reduce((sum, row) => sum + row.bunches * row.stemsPerBunch, 0);
    const header = await client.query('INSERT INTO export_transfers (variety,bunches,stems,responsible,reason) VALUES ($1,$2,$3,$4,$5) RETURNING *', [clean.variety, clean.bunches, stems, clean.responsible, clean.reason]);
    for (const item of items) await client.query('INSERT INTO export_transfer_items (transfer_id,source_date,variety,stems_per_bunch,bunches) VALUES ($1,$2,$3,$4,$5)', [header.rows[0].id, item.sourceDate, item.variety, item.stemsPerBunch, item.bunches]);
    await client.query('COMMIT');
    return { id: Number(header.rows[0].id), variety: clean.variety, bunches: clean.bunches, stems, responsible: clean.responsible, reason: clean.reason, createdAt: header.rows[0].created_at, canceledAt: null };
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

async function cancelExportTransfer(id) {
  const transferId = Number(id);
  if (!Number.isInteger(transferId) || transferId < 1) throw new Error('Traslado no válido.');
  if (!usePostgres) {
    const transfer = memory.transfers.find(row => row.id === transferId);
    if (!transfer || transfer.canceledAt) throw new Error('Traslado no encontrado o ya anulado.');
    transfer.items.forEach(item => { const stock = memory.inventory.find(row => inventoryKey({ ...row, date: dateOnly(row.date ?? row.updatedAt), gradeCm: row.gradeCm || 'NACIONAL' }) === item.key); if (stock) { stock.bunches += item.bunches; stock.stems += item.stems; } });
    transfer.canceledAt = new Date().toISOString(); persistMemory(); return transfer;
  }
  const result = await pool.query('UPDATE export_transfers SET canceled_at=NOW() WHERE id=$1 AND canceled_at IS NULL RETURNING *', [transferId]);
  if (!result.rows[0]) throw new Error('Traslado no encontrado o ya anulado.');
  return { id: transferId, canceledAt: result.rows[0].canceled_at };
}

function mapWaste(row) {
  return { id: Number(row.id), date: row.source_date ? dateOnly(row.source_date) : row.date, variety: row.variety, gradeCm: row.grade_cm ?? row.gradeCm, stemsPerBunch: Number(row.stems_per_bunch ?? row.stemsPerBunch), bunches: Number(row.bunches), stems: Number(row.bunches) * Number(row.stems_per_bunch ?? row.stemsPerBunch), responsible: row.responsible, reason: row.reason, createdAt: row.created_at ?? row.createdAt, canceledAt: row.canceled_at ?? row.canceledAt ?? null, cancellationReason: row.cancellation_reason ?? row.cancellationReason ?? '', batchId: row.batch_id ?? row.batchId ?? null };
}

async function listWaste(limit = 100) {
  if (!usePostgres) return [...memory.waste].reverse().slice(0, limit).map(mapWaste);
  const result = await pool.query('SELECT * FROM inventory_waste ORDER BY created_at DESC,id DESC LIMIT $1', [limit]);
  return result.rows.map(mapWaste);
}

async function listPortalReservations() {
  if (!usePostgres) return null;
  const { rows: tables } = await pool.query("SELECT to_regclass('public.portal_inventory_reservations') AS reservations, to_regclass('public.portal_orders') AS orders, to_regclass('public.portal_customers') AS customers");
  if (!tables[0].reservations || !tables[0].orders || !tables[0].customers) return null;
  const { rows } = await pool.query(`
    SELECT r.order_id, c.name, o.pickup_date::text AS pickup_date,
           r.color, r.grade, SUM(r.bunches)::int AS bunches
    FROM portal_inventory_reservations r
    JOIN portal_orders o ON o.id = r.order_id
    JOIN portal_customers c ON c.id = o.customer_id
    WHERE o.status IN ('PENDIENTE', 'APROBADO') AND r.grade <> '40'
    GROUP BY r.order_id, c.name, o.pickup_date, r.color, r.grade
    ORDER BY o.pickup_date, r.order_id
  `);
  return rows;
}

async function listPortalOrders() {
  if (!usePostgres) return null;
  const { rows: tables } = await pool.query("SELECT to_regclass('public.portal_orders') AS orders, to_regclass('public.portal_order_items') AS items, to_regclass('public.portal_customers') AS customers");
  if (!tables[0].orders || !tables[0].items || !tables[0].customers) return null;
  const { rows } = await pool.query(`
    SELECT o.id, o.status, o.total, o.notes, o.pickup_date::text AS pickup_date, o.pickup_hour,
           o.created_at, c.name, c.phone, i.color, i.grade, i.bunches, i.price_per_bunch, i.subtotal
    FROM portal_orders o
    JOIN portal_customers c ON c.id = o.customer_id
    LEFT JOIN portal_order_items i ON i.order_id = o.id
    WHERE o.status IN ('PENDIENTE', 'APROBADO')
    ORDER BY CASE WHEN o.pickup_date >= (NOW() AT TIME ZONE 'America/Bogota')::date THEN 0 ELSE 1 END,
             CASE WHEN o.pickup_date >= (NOW() AT TIME ZONE 'America/Bogota')::date THEN o.pickup_date END ASC NULLS LAST,
             o.pickup_date DESC NULLS LAST, o.id DESC, i.grade, i.color
  `);
  const orders = new Map();
  for (const row of rows) {
    if (!orders.has(row.id)) orders.set(row.id, {
      id: Number(row.id), status: row.status, total: Number(row.total), pickupDate: row.pickup_date,
      pickupHour: row.pickup_hour == null ? null : Number(row.pickup_hour),
      createdAt: row.created_at, name: row.name, phone: row.phone, notes: row.notes || '', items: []
    });
    if (row.color && row.grade) orders.get(row.id).items.push({ color: row.color, grade: row.grade, bunches: Number(row.bunches), pricePerBunch: Number(row.price_per_bunch), subtotal: Number(row.subtotal) });
  }
  return [...orders.values()];
}

async function createWaste(input) {
  if (input.group) return createGroupedWaste(input);
  const key = String(input.key || '');
  const source = decodeInventoryKey(key);
  const bunches = Number(input.bunches);
  const responsible = String(input.responsible || '').trim();
  const reason = String(input.reason || '').trim();
  if (!Number.isSafeInteger(bunches) || bunches < 1) throw new Error('Ingrese una cantidad válida de ramos para desechar.');
  if (!responsible || !reason) throw new Error('Responsable y motivo son obligatorios.');
  if (!usePostgres) {
    const stock = memory.inventory.find(row => inventoryKey({ ...row, date: dateOnly(row.date ?? row.updatedAt), gradeCm: row.gradeCm || 'NACIONAL' }) === key);
    if (!stock || stock.bunches < bunches) throw new Error('No hay suficientes ramos disponibles para desechar.');
    stock.bunches -= bunches; stock.stems -= bunches * source.stemsPerBunch;
    const waste = { id: memory.nextWasteId++, date: source.sourceDate, variety: source.variety, gradeCm: source.gradeCm, stemsPerBunch: source.stemsPerBunch, bunches, responsible, reason, createdAt: new Date().toISOString(), canceledAt: null, cancellationReason: '' };
    memory.waste.push(waste); persistMemory(); return mapWaste(waste);
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
    const stock = await client.query(`SELECT
      (SELECT COUNT(*)::int FROM public.scans WHERE ts::date=$1::date AND TRIM(variedad_nombre)=$2 AND UPPER(TRIM(grado_cm))=$3 AND tallos=$4) AS source_bunches,
      (SELECT COALESCE(SUM(ri.bunches),0)::int FROM remission_items ri JOIN remissions r ON r.id=ri.remission_id WHERE ri.source_date=$1::date AND ri.variety=$2 AND COALESCE(ri.source_grade_cm,ri.grade_cm)=$3 AND ri.stems_per_bunch=$4 AND r.status <> 'ANULADA') AS used_bunches,
      (SELECT COALESCE(SUM(ti.bunches),0)::int FROM export_transfer_items ti JOIN export_transfers t ON t.id=ti.transfer_id WHERE ti.source_date=$1::date AND ti.variety=$2 AND ti.stems_per_bunch=$4 AND t.canceled_at IS NULL) AS transferred_bunches,
      (SELECT COALESCE(SUM(delta_bunches),0)::int FROM inventory_adjustments WHERE source_date=$1::date AND variety=$2 AND grade_cm=$3 AND stems_per_bunch=$4 AND canceled_at IS NULL) AS adjusted_bunches,
      (SELECT COALESCE(SUM(bunches),0)::int FROM inventory_waste WHERE source_date=$1::date AND variety=$2 AND grade_cm=$3 AND stems_per_bunch=$4 AND canceled_at IS NULL) AS waste_bunches`,
    [source.sourceDate, source.variety, source.gradeCm, source.stemsPerBunch]);
    const current = Number(stock.rows[0].source_bunches) - Number(stock.rows[0].used_bunches) - (source.gradeCm === 'BAJAS' ? Number(stock.rows[0].transferred_bunches) : 0) + Number(stock.rows[0].adjusted_bunches) - Number(stock.rows[0].waste_bunches);
    if (bunches > current) throw new Error(`No hay suficientes ramos para desechar. Disponibles: ${Math.max(current, 0)}.`);
    const result = await client.query('INSERT INTO inventory_waste (source_date,variety,grade_cm,stems_per_bunch,bunches,responsible,reason) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [source.sourceDate, source.variety, source.gradeCm, source.stemsPerBunch, bunches, responsible, reason]);
    await client.query('COMMIT');
    return mapWaste(result.rows[0]);
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

async function createGroupedWaste(input) {
  let group;
  try { group = JSON.parse(String(input.group || '')); } catch { throw new Error('Seleccione una variedad y grado válidos.'); }
  if (!Array.isArray(group) || group.length !== 2) throw new Error('Seleccione una variedad y grado válidos.');
  const [variety, gradeCm] = group.map(value => String(value || '').trim());
  const bunches = Number(input.bunches);
  const responsible = String(input.responsible || '').trim();
  const reason = String(input.reason || '').trim();
  if (!variety || !allowedGrades.includes(gradeCm)) throw new Error('Seleccione una variedad y grado válidos.');
  if (!Number.isSafeInteger(bunches) || bunches < 1) throw new Error('Ingrese una cantidad válida de ramos para desechar.');
  if (!responsible || !reason) throw new Error('Responsable y motivo son obligatorios.');
  const candidates = (await listInventory()).filter(row => normalizedText(row.variety) === normalizedText(variety) && row.gradeCm === gradeCm).sort((a, b) => a.date.localeCompare(b.date) || a.stemsPerBunch - b.stemsPerBunch);
  const batchId = randomUUID();
  if (!usePostgres) {
    const available = candidates.reduce((sum, row) => sum + row.bunches, 0);
    if (bunches > available) throw new Error(`No hay suficientes ramos para desechar. Disponibles: ${available}.`);
    let pending = bunches;
    const result = [];
    for (const row of candidates) {
      if (!pending) break;
      const stock = memory.inventory.find(item => inventoryKey({ ...item, date: dateOnly(item.date ?? item.updatedAt), gradeCm: item.gradeCm || 'NACIONAL' }) === row.key);
      const used = Math.min(pending, stock.bunches);
      if (!used) continue;
      stock.bunches -= used; stock.stems -= used * row.stemsPerBunch; pending -= used;
      const waste = { id: memory.nextWasteId++, date: row.date, variety: row.variety, gradeCm, stemsPerBunch: row.stemsPerBunch, bunches: used, responsible, reason, createdAt: new Date().toISOString(), canceledAt: null, cancellationReason: '', batchId };
      memory.waste.push(waste); result.push(mapWaste(waste));
    }
    persistMemory(); return result;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let pending = bunches;
    const result = [];
    for (const row of candidates) {
      if (!pending) break;
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [row.key]);
      const available = Math.max(0, await availableLot(client, row));
      const used = Math.min(pending, available);
      if (!used) continue;
      const saved = await client.query('INSERT INTO inventory_waste (source_date,variety,grade_cm,stems_per_bunch,bunches,responsible,reason,batch_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *', [row.date, row.variety, gradeCm, row.stemsPerBunch, used, responsible, reason, batchId]);
      result.push(mapWaste(saved.rows[0])); pending -= used;
    }
    if (pending) throw new Error(`No hay suficientes ramos para desechar. Disponibles: ${bunches - pending}. Actualice el inventario.`);
    await client.query('COMMIT'); return result;
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

async function cancelWaste(id, input) {
  const wasteId = Number(id);
  const reason = String(input.reason || '').trim();
  if (!Number.isSafeInteger(wasteId) || wasteId < 1) throw new Error('Desecho no válido.');
  if (!reason) throw new Error('Indique el motivo de la anulación.');
  if (!usePostgres) {
    const waste = memory.waste.find(row => row.id === wasteId);
    if (!waste || waste.canceledAt) throw new Error('Desecho no encontrado o ya anulado.');
    const related = waste.batchId ? memory.waste.filter(row => row.batchId === waste.batchId && !row.canceledAt) : [waste];
    for (const item of related) {
      const stock = memory.inventory.find(row => inventoryKey({ ...row, date: dateOnly(row.date ?? row.updatedAt), gradeCm: row.gradeCm || 'NACIONAL' }) === inventoryKey({ sourceDate: item.date, variety: item.variety, gradeCm: item.gradeCm, stemsPerBunch: item.stemsPerBunch }));
      if (stock) { stock.bunches += item.bunches; stock.stems += item.bunches * item.stemsPerBunch; }
      item.canceledAt = new Date().toISOString(); item.cancellationReason = reason;
    }
    persistMemory(); return related.map(mapWaste);
  }
  const result = await pool.query('UPDATE inventory_waste SET canceled_at=NOW(),cancellation_reason=$2 WHERE canceled_at IS NULL AND (id=$1 OR batch_id=(SELECT batch_id FROM inventory_waste WHERE id=$1)) RETURNING *', [wasteId, reason]);
  if (!result.rows.length) throw new Error('Desecho no encontrado o ya anulado.');
  return result.rows.map(mapWaste);
}

async function listRemissions(limit = 100) {
  if (!usePostgres) return memory.remissions.slice(0, limit);
  const result = await pool.query('SELECT * FROM remissions ORDER BY created_at DESC LIMIT $1', [limit]);
  return result.rows.map(row => mapRemission(row));
}

async function searchRemissions(query = '', limit = 50, offset = 0) {
  const term = String(query || '').trim().slice(0, 160);
  const pageSize = Math.min(Math.max(Number(limit) || 50, 1), 5000);
  const start = Math.max(Number(offset) || 0, 0);
  if (!Number.isSafeInteger(pageSize) || !Number.isSafeInteger(start)) throw new Error('Paginación no válida.');
  if (!usePostgres) {
    const matches = memory.remissions.filter(row => !term || [row.remissionNumber, row.originalRemissionNumber, row.clientName].some(value => String(value || '').toLocaleLowerCase('es-CO').includes(term.toLocaleLowerCase('es-CO'))));
    const page = matches.slice(start, start + pageSize + 1);
    return { rows: page.slice(0, pageSize), hasMore: page.length > pageSize };
  }
  const result = await pool.query(`SELECT * FROM remissions
    WHERE $1='' OR COALESCE(remission_number,'') ILIKE '%' || $1 || '%'
      OR COALESCE(original_remission_number,'') ILIKE '%' || $1 || '%'
      OR client_name ILIKE '%' || $1 || '%'
    ORDER BY created_at DESC,id DESC LIMIT $2 OFFSET $3`, [term, pageSize + 1, start]);
  return { rows: result.rows.slice(0, pageSize).map(mapRemission), hasMore: result.rows.length > pageSize };
}

async function getRemission(id) {
  if (!usePostgres) return memory.remissions.find(row => row.id === Number(id)) || null;
  const [header, details] = await Promise.all([
    pool.query('SELECT * FROM remissions WHERE id=$1', [id]),
    pool.query('SELECT * FROM remission_items WHERE remission_id=$1 ORDER BY id', [id])
  ]);
  if (!header.rows[0]) return null;
  const items = details.rows.map(mapRemissionItem);
  return mapRemission(header.rows[0], items);
}

async function updateRemissionNotes(id, input) {
  const remissionId = Number(id);
  const notes = String(input.notes ?? '').trim();
  if (!Number.isSafeInteger(remissionId) || remissionId < 1) throw new Error('Remisión no válida.');
  if (notes.length > 2000) throw new Error('La observación no puede superar 2000 caracteres.');
  if (!usePostgres) {
    const remission = memory.remissions.find(row => row.id === remissionId);
    if (!remission || remission.status !== 'FINALIZADA') throw new Error('Solo se pueden editar observaciones de remisiones finalizadas.');
    remission.notes = notes;
    persistMemory(); return remission;
  }
  const updated = await pool.query("UPDATE remissions SET notes=$2 WHERE id=$1 AND status='FINALIZADA' RETURNING *", [remissionId, notes]);
  if (!updated.rows[0]) throw new Error('Solo se pueden editar observaciones de remisiones finalizadas.');
  return getRemission(remissionId);
}

async function dashboard() {
  const [inventory, remissions, todaySalesResult] = await Promise.all([
    listInventory(),
    listRemissions(8),
    usePostgres ? pool.query("SELECT COALESCE(SUM(total),0) AS total FROM remissions WHERE status='FINALIZADA' AND (created_at AT TIME ZONE $1)::date=(NOW() AT TIME ZONE $1)::date", [businessTimeZone]) : Promise.resolve(null)
  ]);
  return {
    totals: {
      varieties: new Set(inventory.map(row => row.variety)).size,
      bunches: inventory.reduce((sum, row) => sum + row.bunches, 0),
      stems: inventory.reduce((sum, row) => sum + row.stems, 0),
      todaySales: usePostgres ? Number(todaySalesResult.rows[0].total) : memory.remissions.filter(row => row.status === 'FINALIZADA' && new Date(row.createdAt).toDateString() === new Date().toDateString()).reduce((sum, row) => sum + row.total, 0)
    },
    inventory,
    remissions
  };
}

async function salesReport(from, to) {
  const start = String(from || '').slice(0, 10);
  const end = String(to || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || start > end) throw new Error('Seleccione un rango de fechas válido.');
  if (!usePostgres) {
    return memory.remissions.filter(row => row.status === 'FINALIZADA' && dateOnly(row.createdAt) >= start && dateOnly(row.createdAt) <= end).flatMap(remission => (remission.items || []).map(item => ({ remissionNumber: remission.remissionNumber, createdAt: remission.createdAt, clientName: remission.clientName, ...item })));
  }
  const result = await pool.query(`
    SELECT r.remission_number,r.created_at,r.client_name,
           ri.variety,ri.grade_cm,ri.bunches,ri.stems,ri.unit_price_bunch,ri.unit_price_stem,ri.subtotal,ri.is_donation
    FROM remissions r
    JOIN remission_items ri ON ri.remission_id=r.id
    WHERE r.status='FINALIZADA'
      AND (r.created_at AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date
    ORDER BY r.created_at DESC,ri.variety`, [start, end, businessTimeZone]);
  return result.rows.map(row => ({ remissionNumber: row.remission_number, createdAt: row.created_at, clientName: row.client_name, variety: row.variety, gradeCm: row.grade_cm, bunches: Number(row.bunches), stems: Number(row.stems), unitPriceBunch: Number(row.unit_price_bunch), unitPriceStem: Number(row.unit_price_stem), subtotal: Number(row.subtotal), isDonation: row.is_donation }));
}

async function wasteReport(from, to) {
  const start = String(from || '').slice(0, 10);
  const end = String(to || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || start > end) throw new Error('Seleccione un rango de fechas válido.');
  if (!usePostgres) return memory.waste.filter(row => !row.canceledAt && dateOnly(row.createdAt) >= start && dateOnly(row.createdAt) <= end).map(mapWaste);
  const result = await pool.query(`SELECT * FROM inventory_waste WHERE canceled_at IS NULL AND (created_at AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date ORDER BY created_at DESC,id DESC`, [start, end, businessTimeZone]);
  return result.rows.map(mapWaste);
}

async function movementsReport(from, to) {
  const start = String(from || '').slice(0, 10);
  const end = String(to || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || start > end) throw new Error('Seleccione un rango de fechas válido.');
  if (!usePostgres) return {
    adjustments: memory.adjustments.filter(row => dateOnly(row.createdAt) >= start && dateOnly(row.createdAt) <= end),
    transfers: memory.transfers.filter(row => !row.canceledAt && dateOnly(row.createdAt) >= start && dateOnly(row.createdAt) <= end),
    gradeTransfers: memory.gradeTransfers.filter(row => dateOnly(row.createdAt) >= start && dateOnly(row.createdAt) <= end).map(mapGradeTransfer)
  };
  const [adjustments, transfers, gradeTransfers] = await Promise.all([
    pool.query('SELECT * FROM inventory_adjustments WHERE (created_at AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date ORDER BY created_at DESC,id DESC', [start, end, businessTimeZone]),
    pool.query('SELECT * FROM export_transfers WHERE canceled_at IS NULL AND (created_at AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date ORDER BY created_at DESC,id DESC', [start, end, businessTimeZone]),
    pool.query('SELECT * FROM inventory_grade_transfers WHERE (created_at AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date ORDER BY created_at DESC,id DESC', [start, end, businessTimeZone])
  ]);
  return {
    adjustments: adjustments.rows.map(mapAdjustment),
    transfers: transfers.rows.map(row => ({ id: Number(row.id), variety: row.variety, bunches: Number(row.bunches), stems: Number(row.stems), responsible: row.responsible, reason: row.reason, createdAt: row.created_at })),
    gradeTransfers: gradeTransfers.rows.map(mapGradeTransfer)
  };
}

async function inventorySnapshot(cutoffDate) {
  if (!usePostgres) throw new Error('El informe histórico de inventario requiere PostgreSQL.');
  const result = await pool.query(`
    WITH scanned AS (
      SELECT ts::date AS source_date,TRIM(variedad_nombre) AS variety,UPPER(TRIM(grado_cm)) AS grade_cm,
             tallos AS stems_per_bunch,COUNT(*)::int AS source_bunches
      FROM public.scans
      WHERE ts::date >= $1::date AND ts::date < $2::date
        AND UPPER(TRIM(grado_cm)) = ANY($3::text[])
        AND variedad_nombre IS NOT NULL AND TRIM(variedad_nombre) <> '' AND tallos > 0
      GROUP BY ts::date,TRIM(variedad_nombre),UPPER(TRIM(grado_cm)),tallos
    ), source AS (
      SELECT source_date,variety,grade_cm,stems_per_bunch,SUM(source_bunches)::int AS source_bunches
      FROM (
        SELECT * FROM scanned
        UNION ALL
        SELECT source_date,variety,to_grade AS grade_cm,stems_per_bunch,SUM(bunches)::int
        FROM inventory_grade_transfers
        WHERE (created_at AT TIME ZONE $4)::date < $2::date
        GROUP BY source_date,variety,to_grade,stems_per_bunch
      ) entries GROUP BY source_date,variety,grade_cm,stems_per_bunch
    ), used AS (
      SELECT ri.source_date,ri.variety,
             COALESCE(ri.source_grade_cm,ri.grade_cm) AS grade_cm,
             ri.stems_per_bunch,SUM(ri.bunches)::int AS bunches
      FROM remission_items ri JOIN remissions r ON r.id=ri.remission_id
      WHERE ri.source_date IS NOT NULL AND r.finalized_at IS NOT NULL
        AND (r.finalized_at AT TIME ZONE $4)::date < $2::date
        AND (r.canceled_at IS NULL OR (r.canceled_at AT TIME ZONE $4)::date >= $2::date)
      GROUP BY ri.source_date,ri.variety,COALESCE(ri.source_grade_cm,ri.grade_cm),ri.stems_per_bunch
    ), transferred AS (
      SELECT ti.source_date,ti.variety,ti.stems_per_bunch,SUM(ti.bunches)::int AS bunches
      FROM export_transfer_items ti JOIN export_transfers t ON t.id=ti.transfer_id
      WHERE (t.created_at AT TIME ZONE $4)::date < $2::date
        AND (t.canceled_at IS NULL OR (t.canceled_at AT TIME ZONE $4)::date >= $2::date)
      GROUP BY ti.source_date,ti.variety,ti.stems_per_bunch
    ), adjusted AS (
      SELECT source_date,variety,grade_cm,stems_per_bunch,SUM(delta_bunches)::int AS bunches
      FROM inventory_adjustments
      WHERE (created_at AT TIME ZONE $4)::date < $2::date
        AND (canceled_at IS NULL OR (canceled_at AT TIME ZONE $4)::date >= $2::date)
      GROUP BY source_date,variety,grade_cm,stems_per_bunch
    ), regraded AS (
      SELECT source_date,variety,from_grade AS grade_cm,stems_per_bunch,SUM(bunches)::int AS bunches
      FROM inventory_grade_transfers
      WHERE (created_at AT TIME ZONE $4)::date < $2::date
      GROUP BY source_date,variety,from_grade,stems_per_bunch
    ), discarded AS (
      SELECT source_date,variety,grade_cm,stems_per_bunch,SUM(bunches)::int AS bunches
      FROM inventory_waste
      WHERE (created_at AT TIME ZONE $4)::date < $2::date
        AND (canceled_at IS NULL OR (canceled_at AT TIME ZONE $4)::date >= $2::date)
      GROUP BY source_date,variety,grade_cm,stems_per_bunch
    )
    SELECT source.source_date,source.variety,source.grade_cm,source.stems_per_bunch,
           GREATEST(source.source_bunches-COALESCE(used.bunches,0)
             -CASE WHEN source.grade_cm='BAJAS' THEN COALESCE(transferred.bunches,0) ELSE 0 END
             -COALESCE(regraded.bunches,0)
             -COALESCE(discarded.bunches,0)
             +COALESCE(adjusted.bunches,0),0)::int AS bunches
    FROM source
    LEFT JOIN used USING (source_date,variety,grade_cm,stems_per_bunch)
    LEFT JOIN adjusted USING (source_date,variety,grade_cm,stems_per_bunch)
    LEFT JOIN regraded USING (source_date,variety,grade_cm,stems_per_bunch)
    LEFT JOIN discarded ON discarded.source_date=source.source_date AND discarded.variety=source.variety AND discarded.grade_cm=source.grade_cm AND discarded.stems_per_bunch=source.stems_per_bunch
    LEFT JOIN transferred ON transferred.source_date=source.source_date AND transferred.variety=source.variety
      AND transferred.stems_per_bunch=source.stems_per_bunch AND source.grade_cm='BAJAS'
    ORDER BY source.variety,source.grade_cm,source.source_date,source.stems_per_bunch
  `, [inventoryStartDate(), cutoffDate, allowedGrades, businessTimeZone]);
  return result.rows.filter(row => Number(row.bunches) > 0).map(row => ({ date: dateOnly(row.source_date), variety: row.variety, gradeCm: row.grade_cm, stemsPerBunch: Number(row.stems_per_bunch), bunches: Number(row.bunches), stems: Number(row.bunches) * Number(row.stems_per_bunch) }));
}

async function inventoryReport(from, to) {
  const start = String(from || '').slice(0, 10);
  const end = String(to || '').slice(0, 10);
  const endDate = new Date(`${end}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || start > end || Number.isNaN(endDate.getTime())) throw new Error('Seleccione un rango de fechas válido.');
  endDate.setUTCDate(endDate.getUTCDate() + 1);
  const closingCutoff = endDate.toISOString().slice(0, 10);
  const [opening, closing] = await Promise.all([inventorySnapshot(start), inventorySnapshot(closingCutoff)]);
  return { from: start, to: end, opening, closing };
}

module.exports = { init, listInventory, listInventoryAdjustments, reconcileInventory, cancelInventoryAdjustment, saveInventory, adjustInventory, listPriceLists, portalPrices, savePriceList, deletePriceList, ensurePostgresPrice, createRemission, assignRemissionItems, setRemissionPrices, updateRemissionNotes, cancelRemission, renumberRemissions, listExportTransfers, createExportTransfer, cancelExportTransfer, listGradeTransfers, createGradeTransfer, listWaste, listPortalReservations, listPortalOrders, createWaste, cancelWaste, listRemissions, searchRemissions, getRemission, dashboard, salesReport, wasteReport, movementsReport, inventoryReport, usePostgres };
