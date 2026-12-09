import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync as Database } from 'node:sqlite';
import { parseSerialHistory } from './serialHistory.js';
import { prepareProductSerialUpsert, saveSerialHistory, saveSerialHistorySkip } from './productSerials.js';
import { upsertPurchaseOrder } from './archiveEntities.js';
import { loadSerialGraph } from './serialArchive.js';

const HISTORY_HTML = `
<div class="serial-history">
  <a href="/purchase_orders/1639717">SWC(S)-20240305-2</a>
  <a href="/purchase_orders/1639717">duplicate</a>
  <a href="/invoices/1646582283">Invoice 21964</a>
  <a href="https://elliotts.syncromsp.com/tickets/88001">Ticket 88001</a>
  <a href="/estimates/23251402">2261</a>
  <a href="/customer_assets/99">Arista z4</a>
  <a href="/customers/13453219">Nina's Jewellery</a>
  <p>Referenced again as /invoices/42 without an anchor.</p>
</div>
`;

function memoryDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE product_serials (
      id INTEGER PRIMARY KEY,
      product_id INTEGER,
      serial_number TEXT,
      account_id TEXT,
      status TEXT,
      line_item_id INTEGER,
      po_id INTEGER,
      po_synced_at TEXT,
      history_json TEXT,
      history_synced_at TEXT,
      created_at TEXT,
      updated_at TEXT,
      raw_json TEXT
    );
    CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT, raw_json TEXT);
    CREATE TABLE invoices (
      id INTEGER PRIMARY KEY, number TEXT, total TEXT, is_paid INTEGER,
      created_at TEXT, ticket_id TEXT, raw_json TEXT
    );
    CREATE TABLE tickets (
      id INTEGER PRIMARY KEY, number TEXT, subject TEXT, status TEXT, priority TEXT,
      customer_business_then_name TEXT, created_at TEXT, raw_json TEXT
    );
    CREATE TABLE estimates (
      id INTEGER PRIMARY KEY, number TEXT, status TEXT, total TEXT, created_at TEXT,
      invoice_id TEXT, ticket_id TEXT, raw_json TEXT
    );
    CREATE TABLE assets (
      id INTEGER PRIMARY KEY, name TEXT, asset_type TEXT, asset_serial TEXT,
      customer_id INTEGER, created_at TEXT, updated_at TEXT, raw_json TEXT
    );
    CREATE TABLE purchase_orders (
      id INTEGER PRIMARY KEY, number TEXT, status TEXT, total TEXT, created_at TEXT,
      vendor TEXT, location TEXT, line_items TEXT, raw_json TEXT,
      qbo_id TEXT, attachments_count INTEGER DEFAULT 0, attachments_synced_at TEXT,
      account_subdomain TEXT, updated_at TEXT, expected_date TEXT, other TEXT,
      shipping TEXT, shipping_notes TEXT, user_id TEXT, vendor_id INTEGER,
      location_id TEXT, due_date TEXT, paid_date TEXT, delivery_tracking TEXT, synced INTEGER
    );
    CREATE TABLE customers (
      id INTEGER PRIMARY KEY, business_name TEXT, fullname TEXT,
      business_then_name TEXT, email TEXT
    );
  `);
  return db;
}

test('parseSerialHistory keeps every related record and the anchor label', () => {
  const history = parseSerialHistory(HISTORY_HTML);
  assert.deepEqual(history.purchase_orders, [{ id: 1639717, label: 'SWC(S)-20240305-2' }]);
  assert.deepEqual(history.invoices.map(row => row.id), [1646582283, 42]);
  assert.equal(history.invoices[0].label, 'Invoice 21964');
  assert.deepEqual(history.tickets, [{ id: 88001, label: 'Ticket 88001' }]);
  assert.deepEqual(history.estimates, [{ id: 23251402, label: '2261' }]);
  assert.deepEqual(history.assets, [{ id: 99, label: 'Arista z4' }]);
  assert.equal(history.customers[0].id, 13453219);
});

test('product serial upsert keeps the archived history and line item', () => {
  const db = memoryDb();
  const upsert = prepareProductSerialUpsert(db);
  upsert({
    id: 1,
    product_id: 10,
    serial_number: 'ABC',
    account_id: '',
    status: 'Sold',
    line_item_id: 103386605,
    created_at: '2024-01-01',
    updated_at: '2024-02-01',
    raw_json: '{}',
  });
  const history = parseSerialHistory(HISTORY_HTML);
  const poId = saveSerialHistory(db, 1, history, HISTORY_HTML);
  assert.equal(poId, 1639717);

  upsert({
    id: 1,
    product_id: 10,
    serial_number: 'ABC',
    account_id: '',
    status: 'In Stock',
    line_item_id: null,
    created_at: '2024-01-01',
    updated_at: '2025-07-16',
    raw_json: '{"status":"in_stock"}',
  });

  const row = db.prepare('SELECT status, line_item_id, po_id, history_json, history_synced_at FROM product_serials WHERE id = 1').get();
  assert.equal(row.status, 'In Stock');
  assert.equal(row.line_item_id, 103386605);
  assert.equal(row.po_id, 1639717);
  assert.ok(row.history_synced_at);
  assert.match(row.history_json, /1639717/);
});

test('purchase order upsert keeps cookie attachment columns', () => {
  const db = memoryDb();
  upsertPurchaseOrder(db, { id: 1639717, number: 'SWC-1', status: 'Finished', total: '10', vendor: { name: 'SWC' }, line_items: [] });
  db.prepare(`UPDATE purchase_orders SET attachments_count = 2, attachments_synced_at = '2026-01-01', qbo_id = 'qbo-9' WHERE id = 1639717`).run();
  upsertPurchaseOrder(db, { id: 1639717, number: 'SWC-1', status: 'Open', total: '12', vendor: { name: 'SWC' }, line_items: [{ product_id: 5 }] });
  const row = db.prepare('SELECT status, total, attachments_count, attachments_synced_at, qbo_id FROM purchase_orders WHERE id = 1639717').get();
  assert.equal(row.status, 'Open');
  assert.equal(row.total, '12');
  assert.equal(row.attachments_count, 2);
  assert.equal(row.attachments_synced_at, '2026-01-01');
  assert.equal(row.qbo_id, 'qbo-9');
});

test('serial page graph is assembled from the database only', () => {
  const db = memoryDb();
  const upsert = prepareProductSerialUpsert(db);
  upsert({
    id: 143430043,
    product_id: 11928258,
    serial_number: '0123DPA00010001',
    account_id: '',
    status: 'In Stock',
    line_item_id: 45541688,
    created_at: '2024-03-05',
    updated_at: '2025-07-16',
    raw_json: '{}',
  });
  saveSerialHistory(db, 143430043, parseSerialHistory(HISTORY_HTML), HISTORY_HTML);

  db.prepare(`INSERT INTO products (id, name) VALUES (11928258, 'Arista z4')`).run();
  db.prepare(`INSERT INTO purchase_orders (id, number, status, total, vendor, line_items) VALUES (1639717, 'SWC(S)-20240305-2', 'Finished', '220', ?, '[]')`)
    .run(JSON.stringify({ name: 'SWC WA PTY LTD (Supplier)' }));
  db.prepare(`INSERT INTO invoices (id, number, total, is_paid, created_at, ticket_id, raw_json) VALUES (21675383, '6324', '4851.0', 1, '2020-11-02', '88001', ? )`)
    .run(JSON.stringify({ line_items: [{ id: 45541688 }] }));
  db.prepare(`INSERT INTO invoices (id, number, total, is_paid, created_at, ticket_id, raw_json) VALUES (1646582283, '21964', '-2272.0', 1, '2025-07-16', '', '{}')`).run();
  db.prepare(`INSERT INTO tickets (id, number, subject, status) VALUES (88001, '31307', 'Arista install', 'Resolved')`).run();
  db.prepare(`INSERT INTO estimates (id, number, status, total, invoice_id, ticket_id) VALUES (23251402, '2261', 'Fresh', '1577.0', '', '')`).run();
  db.prepare(`INSERT INTO estimates (id, number, status, total, invoice_id, ticket_id) VALUES (77, '100', 'Approved', '10', '21675383', '')`).run();
  db.prepare(`INSERT INTO assets (id, name, asset_serial) VALUES (99, 'Arista z4', 'OTHER')`).run();
  db.prepare(`INSERT INTO assets (id, name, asset_serial) VALUES (100, 'Same serial asset', '0123DPA00010001')`).run();
  db.prepare(`INSERT INTO customers (id, business_name, business_then_name) VALUES (13453219, 'Nina', 'Nina''s Jewellery')`).run();

  const graph = loadSerialGraph(db, '0123dpa00010001');
  assert.equal(graph.poReason, 'ok');
  assert.equal(graph.po.number, 'SWC(S)-20240305-2');
  assert.equal(graph.po.vendor.name, 'SWC WA PTY LTD (Supplier)');
  assert.equal(graph.poError, null);
  assert.deepEqual(graph.invoices.map(row => row.id), [21675383, 1646582283, 42]);
  assert.deepEqual(graph.invoices.slice(0, 2).map(row => row.number), ['6324', '21964']);
  assert.equal(graph.invoices[2].id, 42);
  assert.equal(graph.invoices[2].missing, true);
  assert.equal(graph.ticket.number, '31307');
  assert.deepEqual(graph.estimates.map(row => row.id), [23251402, 77]);
  assert.deepEqual(graph.assets.map(row => row.id), [99, 100]);
  assert.equal(graph.customers[0].business_then_name, "Nina's Jewellery");
  assert.equal(graph.product.name, 'Arista z4');
  assert.equal(graph.serial.history_json, undefined);
});

test('a serial with no archived history does not invent a live lookup', () => {
  const db = memoryDb();
  prepareProductSerialUpsert(db)({
    id: 2,
    product_id: 1,
    serial_number: 'NONE',
    status: 'In Stock',
    line_item_id: null,
    raw_json: '{}',
  });
  const graph = loadSerialGraph(db, 'NONE');
  assert.equal(graph.po, null);
  assert.equal(graph.poReason, 'not_synced');
  assert.equal(graph.invoice, null);
  assert.equal(graph.ticket, null);
});

test('a redirect to the product edit page is a recorded skip, not an unarchived row', () => {
  const db = memoryDb();
  prepareProductSerialUpsert(db)({
    id: 4, product_id: 9, serial_number: 'N/A - Camari', status: 'In Stock', raw_json: '{}',
  });
  const reason = 'Syncro redirected serial history to the product edit page (/products/9/edit)';
  assert.equal(saveSerialHistorySkip(db, 4, reason), 0);

  const pending = db.prepare(`
    SELECT COUNT(*) AS n FROM product_serials
    WHERE id = 4 AND (po_id IS NULL OR history_synced_at IS NULL)
  `).get();
  assert.equal(pending.n, 0);

  const graph = loadSerialGraph(db, 'N/A - Camari');
  assert.equal(graph.po, null);
  assert.equal(graph.poReason, 'error');
  assert.equal(graph.poError, reason);
  const stored = JSON.parse(db.prepare('SELECT history_json FROM product_serials WHERE id = 4').get().history_json);
  assert.equal(stored.skipped, true);
  assert.equal(stored.skip_reason, reason);
});

test('archived history with no purchase order stays no_po', () => {
  const db = memoryDb();
  prepareProductSerialUpsert(db)({
    id: 3, product_id: 1, serial_number: 'NOPO', status: 'In Stock', raw_json: '{}',
  });
  saveSerialHistory(db, 3, parseSerialHistory('<div>no links</div>'), '<div>no links</div>');
  const graph = loadSerialGraph(db, 'NOPO');
  assert.equal(graph.poReason, 'no_po');
  assert.equal(graph.serial.po_id, 0);
});
