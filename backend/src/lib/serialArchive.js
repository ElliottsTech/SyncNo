/**
 * Serial detail assembled only from the local database.
 * No Syncro request, session cookie, or public API call.
 */

import { idsFrom } from './serialHistory.js';

function parseJson(value) {
  if (typeof value !== 'string' || !value) return value;
  try { return JSON.parse(value); } catch { return value; }
}

function hydratePo(row) {
  if (!row || row.missing) return row;
  return {
    ...row,
    vendor: parseJson(row.vendor),
    location: parseJson(row.location),
    line_items: parseJson(row.line_items),
  };
}

function storedHistory(raw) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function rowsByIds(db, sql, ids) {
  if (!ids.length) return [];
  const placeholders = ids.map(() => '?').join(',');
  const found = db.prepare(sql.replaceAll('__IN__', placeholders)).all(...ids);
  const byId = new Map(found.map(row => [Number(row.id), row]));
  return ids.map(id => byId.get(id) || { id, missing: true });
}

function mergeIds(...groups) {
  const out = [];
  const seen = new Set();
  for (const group of groups) {
    for (const id of group) {
      if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function invoiceForLineItem(db, lineItemId) {
  if (!lineItemId) return null;
  try {
    // Qualify invoices.* — json_each also exposes a column named id.
    return db.prepare(`
      SELECT invoices.id, invoices.number, invoices.total, invoices.is_paid,
             invoices.created_at, invoices.ticket_id, invoices.raw_json
      FROM invoices, json_each(invoices.raw_json, '$.line_items')
      WHERE json_extract(value, '$.id') = ?
      LIMIT 1
    `).get(lineItemId) || null;
  } catch {
    return null;
  }
}

function positiveId(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {string} serialNumber
 * @returns {object|null}
 */
export function loadSerialGraph(db, serialNumber) {
  const serial = db.prepare(`
    SELECT id, product_id, serial_number, account_id, status, line_item_id, po_id,
           created_at, updated_at, raw_json, history_json, history_synced_at
    FROM product_serials
    WHERE serial_number = ? COLLATE NOCASE
    LIMIT 1
  `).get(serialNumber);
  if (!serial) return null;

  const history = storedHistory(serial.history_json);
  delete serial.history_json;

  const product = db.prepare('SELECT id, name, raw_json FROM products WHERE id = ?').get(serial.product_id) || null;

  const invoiceIds = idsFrom(history?.invoices);
  const lineInvoice = invoiceForLineItem(db, serial.line_item_id);
  if (lineInvoice) invoiceIds.unshift(lineInvoice.id);
  const invoices = rowsByIds(
    db,
    `SELECT id, number, total, is_paid, created_at, ticket_id, raw_json FROM invoices WHERE id IN (__IN__)`,
    mergeIds(invoiceIds),
  );

  const ticketIds = mergeIds(
    idsFrom(history?.tickets),
    invoices.map(row => positiveId(row.ticket_id)).filter(Boolean),
  );
  const tickets = rowsByIds(
    db,
    `SELECT id, number, subject, status, priority, customer_business_then_name, created_at, raw_json
     FROM tickets WHERE id IN (__IN__)`,
    ticketIds,
  );

  const estimateIds = mergeIds(idsFrom(history?.estimates));
  const invoiceIdList = invoices.filter(row => !row.missing).map(row => row.id);
  const ticketIdList = tickets.filter(row => !row.missing).map(row => row.id);
  if (invoiceIdList.length || ticketIdList.length) {
    const conds = [];
    const params = [];
    if (invoiceIdList.length) {
      conds.push(`CAST(invoice_id AS INTEGER) IN (${invoiceIdList.map(() => '?').join(',')})`);
      params.push(...invoiceIdList);
    }
    if (ticketIdList.length) {
      conds.push(`CAST(ticket_id AS INTEGER) IN (${ticketIdList.map(() => '?').join(',')})`);
      params.push(...ticketIdList);
    }
    const extra = db.prepare(`
      SELECT id FROM estimates WHERE ${conds.join(' OR ')}
    `).all(...params);
    for (const row of extra) estimateIds.push(row.id);
  }
  const estimates = rowsByIds(
    db,
    `SELECT id, number, status, total, created_at, raw_json FROM estimates WHERE id IN (__IN__)`,
    mergeIds(estimateIds),
  );

  const assetIds = idsFrom(history?.assets);
  const bySerial = db.prepare(`
    SELECT id, name, asset_type, asset_serial, customer_id, created_at, updated_at, raw_json
    FROM assets WHERE asset_serial = ? COLLATE NOCASE
  `).all(serial.serial_number);
  const assets = rowsByIds(
    db,
    `SELECT id, name, asset_type, asset_serial, customer_id, created_at, updated_at, raw_json
     FROM assets WHERE id IN (__IN__)`,
    mergeIds(assetIds, bySerial.map(row => row.id)),
  );

  const poIds = mergeIds(
    serial.po_id > 0 ? [serial.po_id] : [],
    idsFrom(history?.purchase_orders),
  );
  const purchaseOrders = rowsByIds(
    db,
    `SELECT id, number, status, total, created_at, vendor, location, line_items, raw_json
     FROM purchase_orders WHERE id IN (__IN__)`,
    poIds,
  ).map(hydratePo);

  const customers = rowsByIds(
    db,
    `SELECT id, business_name, fullname, business_then_name, email FROM customers WHERE id IN (__IN__)`,
    idsFrom(history?.customers),
  );

  const realPos = purchaseOrders.filter(row => !row.missing);
  let poReason = 'not_synced';
  let poError = null;
  if (history?.skip_reason) {
    poReason = 'error';
    poError = String(history.skip_reason);
  } else if (realPos.length > 0) poReason = 'ok';
  else if (purchaseOrders.length > 0) poReason = 'missing';
  else if (serial.history_synced_at || serial.po_id === 0) poReason = 'no_po';

  const present = (rows) => rows.filter(row => !row.missing);

  return {
    serial,
    product,
    ticket: present(tickets)[0] || null,
    invoice: present(invoices)[0] || null,
    estimate: present(estimates)[0] || null,
    asset: present(assets)[0] || null,
    po: realPos[0] || null,
    tickets,
    invoices,
    estimates,
    assets,
    purchase_orders: purchaseOrders,
    customers,
    poReason,
    poError,
  };
}
