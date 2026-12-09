/**
 * Product-serial writes that keep the cookie archive.
 *
 * SQLite INSERT OR REPLACE deletes the row and inserts a new one, so any
 * column left out of the statement (po_id, history_json, …) is reset to NULL.
 * The nightly product_serials sync used to do that, which dropped every
 * serial→PO link the web-session job had saved. Upsert the API fields only.
 */

import { emptySerialHistory } from './serialHistory.js';

const HISTORY_HTML_CAP = 500_000;

export function prepareProductSerialUpsert(db) {
  const stmt = db.prepare(`
    INSERT INTO product_serials (
      id, product_id, serial_number, account_id, status, line_item_id, created_at, updated_at, raw_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      product_id = excluded.product_id,
      serial_number = excluded.serial_number,
      account_id = excluded.account_id,
      status = excluded.status,
      line_item_id = COALESCE(excluded.line_item_id, product_serials.line_item_id),
      created_at = excluded.created_at,
      updated_at = excluded.updated_at,
      raw_json = excluded.raw_json
  `);
  return (row) => stmt.run(
    row.id,
    row.product_id,
    row.serial_number || '',
    row.account_id ?? '',
    row.status || '',
    row.line_item_id || null,
    row.created_at || '',
    row.updated_at || '',
    row.raw_json || '',
  );
}

/**
 * Persist one scraped serial-history payload.
 * po_id: first purchase order, or 0 when the history was read and had none.
 * @returns {number} the po_id written
 */
export function saveSerialHistory(db, serialId, history, html) {
  const source = String(html || '');
  const stored = {
    purchase_orders: history?.purchase_orders || [],
    invoices: history?.invoices || [],
    tickets: history?.tickets || [],
    estimates: history?.estimates || [],
    assets: history?.assets || [],
    customers: history?.customers || [],
    html: source.length > HISTORY_HTML_CAP ? source.slice(0, HISTORY_HTML_CAP) : source,
    html_truncated: source.length > HISTORY_HTML_CAP,
  };
  const firstPo = stored.purchase_orders[0]?.id;
  const poId = Number.isInteger(firstPo) && firstPo > 0 ? firstPo : 0;
  db.prepare(`
    UPDATE product_serials
    SET po_id = ?, po_synced_at = datetime('now'), history_json = ?, history_synced_at = datetime('now')
    WHERE id = ?
  `).run(poId, JSON.stringify(stored), serialId);
  return poId;
}

/**
 * Record a terminal skip. po_id 0 keeps the row out of the "not yet looked up"
 * queue; history_json.skip_reason is how the serial page tells this apart
 * from a history that was read and simply had no purchase order.
 * @returns {number} the po_id written (always 0)
 */
export function saveSerialHistorySkip(db, serialId, reason) {
  const stored = {
    ...emptySerialHistory(),
    skipped: true,
    skip_reason: reason || 'Serial history was skipped',
    html: '',
  };
  db.prepare(`
    UPDATE product_serials
    SET po_id = 0, po_synced_at = datetime('now'), history_json = ?, history_synced_at = datetime('now')
    WHERE id = ?
  `).run(JSON.stringify(stored), serialId);
  return 0;
}
