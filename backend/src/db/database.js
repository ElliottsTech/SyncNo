import Database from 'better-sqlite3';
import { readFileSync, copyFileSync, existsSync, statSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { isDemo } from '../demo.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const PROD_DB = process.env.SYNCNO_DB || join(__dirname, '../../data/syncro.db');
const DEMO_SEED = join(__dirname, '../../data/demo.seed.db');
const DEMO_LIVE = join(__dirname, '../../data/demo.db');

let db = null;

export function getDb() {
  if (!db) {
    if (isDemo()) {
      // Reset-to-seed on startup: copy seed over live when seed is newer or live missing.
      // If seed itself is absent, fall through to an empty demo.db (initDb will run schema).
      const seedExists = existsSync(DEMO_SEED);
      const liveExists = existsSync(DEMO_LIVE);
      if (seedExists && (!liveExists || statSync(DEMO_SEED).mtimeMs > statSync(DEMO_LIVE).mtimeMs)) {
        copyFileSync(DEMO_SEED, DEMO_LIVE);
      }
      db = new Database(DEMO_LIVE);
    } else {
      db = new Database(PROD_DB);
    }
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
  }
  return db;
}

export function initDb() {
  const db = getDb();
  const schema = readFileSync(join(__dirname, 'schema.sql'), 'utf-8');
  db.exec(schema);

  // Add new columns to logs table if they don't exist
  const alterLogs = [
    'ALTER TABLE logs ADD COLUMN ip_address TEXT',
    'ALTER TABLE logs ADD COLUMN user_agent TEXT',
    'ALTER TABLE logs ADD COLUMN browser TEXT',
    'ALTER TABLE logs ADD COLUMN os TEXT',
    'ALTER TABLE logs ADD COLUMN device_type TEXT',
    'ALTER TABLE logs ADD COLUMN country TEXT',
  ];

  for (const alt of alterLogs) {
    try { db.exec(alt); } catch (e) { /* column may already exist */ }
  }

  // Migrate sync_events table: add missing columns if they don't exist
  const alterSyncEvents = [
    'ALTER TABLE sync_events ADD COLUMN current_record_id TEXT',
    'ALTER TABLE sync_events ADD COLUMN current_record_name TEXT',
  ];
  for (const alt of alterSyncEvents) {
    try { db.exec(alt); } catch (e) { /* column may already exist */ }
  }

  // Migrate leads table: expand to capture full API shape.
  const alterLeads = [
    'ALTER TABLE leads ADD COLUMN first_name TEXT',
    'ALTER TABLE leads ADD COLUMN last_name TEXT',
    'ALTER TABLE leads ADD COLUMN address TEXT',
    'ALTER TABLE leads ADD COLUMN city TEXT',
    'ALTER TABLE leads ADD COLUMN state TEXT',
    'ALTER TABLE leads ADD COLUMN zip TEXT',
    'ALTER TABLE leads ADD COLUMN contact_id INTEGER',
    'ALTER TABLE leads ADD COLUMN ticket_id INTEGER',
    'ALTER TABLE leads ADD COLUMN ticket_subject TEXT',
    'ALTER TABLE leads ADD COLUMN ticket_description TEXT',
    'ALTER TABLE leads ADD COLUMN ticket_problem_type TEXT',
    'ALTER TABLE leads ADD COLUMN mailbox_id INTEGER',
    'ALTER TABLE leads ADD COLUMN mailbox_name TEXT',
    'ALTER TABLE leads ADD COLUMN business_then_name TEXT',
    'ALTER TABLE leads ADD COLUMN has_attachments INTEGER DEFAULT 0',
    'ALTER TABLE leads ADD COLUMN message_read INTEGER DEFAULT 0',
    'ALTER TABLE leads ADD COLUMN user_id TEXT',
    'ALTER TABLE leads ADD COLUMN location_id TEXT',
  ];
  for (const alt of alterLeads) {
    try { db.exec(alt); } catch (e) { /* column may already exist */ }
  }

  // Migrate tickets table: attachment denormalization for fast list rendering.
  const alterTickets = [
    'ALTER TABLE tickets ADD COLUMN attachments_count INTEGER DEFAULT 0',
    'ALTER TABLE tickets ADD COLUMN attachments_synced_at TEXT',
  ];
  for (const alt of alterTickets) {
    try { db.exec(alt); } catch (e) { /* column may already exist */ }
  }

  // Migrate purchase_orders table: QBO attachment sync (matches a Syncro PO to
  // its QuickBooks counterpart by number, then pulls file attachments from QBO).
  const alterPurchaseOrders = [
    'ALTER TABLE purchase_orders ADD COLUMN qbo_id TEXT',
    'ALTER TABLE purchase_orders ADD COLUMN attachments_count INTEGER DEFAULT 0',
    'ALTER TABLE purchase_orders ADD COLUMN attachments_synced_at TEXT',
  ];
  for (const alt of alterPurchaseOrders) {
    try { db.exec(alt); } catch (e) { /* column may already exist */ }
  }

  // Migrate invoices table: surface the Syncro invoice "name" (a short label
  // on the invoice JSON) as a real column so the list can filter/sort on it.
  try {
    db.exec('ALTER TABLE invoices ADD COLUMN name TEXT');
    // Backfill from raw_json for rows synced before the column existed.
    db.exec(`UPDATE invoices SET name = json_extract(raw_json, '$.name')
             WHERE (name IS NULL OR name = '') AND raw_json IS NOT NULL AND json_valid(raw_json)`);
  } catch (e) { /* column may already exist */ }

  // Former staff entered by hand. Sync only replaces ids Syncro still returns,
  // so a manual row for a missing id survives. A later live sync of that id
  // inserts without this column and the default clears the flag.
  try {
    db.exec('ALTER TABLE syncro_users ADD COLUMN manual INTEGER NOT NULL DEFAULT 0');
  } catch (e) { /* column may already exist, or table not created yet */ }

  // Reconcile stale sync_state rows on startup. A backend restart wipes the
  // in-memory AbortController for any running sync but leaves sync_state
  // with phase = 'running'/'detail' etc. Without this, the frontend's resume
  // useEffect sees the stale phase and greys out the start button forever.
  //
  // We only touch rows whose updated_at is older than 60 seconds (so we
  // don't clobber a run that just started milliseconds before boot). The
  // detail_cursor / detail_total / detail_synced checkpoints are preserved
  // so a subsequent run can resume where the orphaned one left off.
  try {
    const cutoff = new Date(Date.now() - 60_000).toISOString().replace('T', ' ').replace('Z', '');
    const result = db.prepare(`
      UPDATE sync_state
      SET phase = 'idle',
          updated_at = datetime('now')
      WHERE phase NOT IN ('idle', 'error')
        AND (updated_at IS NULL OR updated_at < ?)
    `).run(cutoff);
    if (result.changes > 0) {
      // eslint-disable-next-line no-console
      console.log(`[initDb] Reconciled ${result.changes} stale sync_state row(s) on startup`);
    }
  } catch (_) { /* sync_state may not exist yet on first-ever boot */ }

  return db;
}

export function closeDb() {
  if (db) {
    db.close();
    db = null;
  }
}
