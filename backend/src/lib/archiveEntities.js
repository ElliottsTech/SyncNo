/**
 * Insert related Syncro records discovered while archiving a serial history.
 *
 * Only missing rows are written. Rows already synced by the bulk jobs are left
 * alone. Purchase orders are the exception: the bulk PO sync used INSERT OR
 * REPLACE and wiped cookie-only columns (attachments_synced_at, qbo_id), so
 * that path now upserts and preserves those columns.
 */

export function upsertPurchaseOrder(db, detail) {
  db.prepare(`
    INSERT INTO purchase_orders (
      id, account_subdomain, created_at, updated_at, expected_date, number, other, shipping,
      shipping_notes, status, total, user_id, vendor_id, location_id, due_date, paid_date,
      delivery_tracking, vendor, location, line_items, raw_json, synced
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    ON CONFLICT(id) DO UPDATE SET
      account_subdomain = excluded.account_subdomain,
      created_at = excluded.created_at,
      updated_at = excluded.updated_at,
      expected_date = excluded.expected_date,
      number = excluded.number,
      other = excluded.other,
      shipping = excluded.shipping,
      shipping_notes = excluded.shipping_notes,
      status = excluded.status,
      total = excluded.total,
      user_id = excluded.user_id,
      vendor_id = excluded.vendor_id,
      location_id = excluded.location_id,
      due_date = excluded.due_date,
      paid_date = excluded.paid_date,
      delivery_tracking = excluded.delivery_tracking,
      vendor = excluded.vendor,
      location = excluded.location,
      line_items = excluded.line_items,
      raw_json = excluded.raw_json,
      synced = 1
  `).run(
    detail.id,
    detail.account_subdomain || '',
    detail.created_at || '',
    detail.updated_at || '',
    detail.expected_date || '',
    detail.number || '',
    detail.other || '',
    detail.shipping || '',
    detail.shipping_notes || '',
    detail.status || '',
    detail.total ?? '',
    detail.user_id || '',
    detail.vendor_id || null,
    detail.location_id || '',
    detail.due_date || '',
    detail.paid_date || '',
    detail.delivery_tracking || '',
    JSON.stringify(detail.vendor || {}),
    JSON.stringify(detail.location || {}),
    JSON.stringify(detail.line_items || []),
    JSON.stringify(detail),
  );
  return true;
}

function exists(db, table, id) {
  return !!db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id);
}

export function insertInvoiceIfMissing(db, detail) {
  if (!detail?.id || exists(db, 'invoices', detail.id)) return false;
  db.prepare(`
    INSERT INTO invoices (
      id, customer_id, customer_business_then_name, number, name, created_at, updated_at,
      date, due_date, subtotal, total, tax, verified_paid, tech_marked_paid, ticket_id,
      pdf_url, is_paid, location_id, po_number, contact_id, note, hardwarecost, user_id,
      raw_json, synced
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `).run(
    detail.id,
    detail.customer_id || detail.customer?.id || null,
    detail.customer_business_then_name || detail.customer?.business_name || detail.customer?.fullname || '',
    String(detail.number || ''),
    detail.name || '',
    detail.created_at || '',
    detail.updated_at || '',
    detail.date || '',
    detail.due_date || '',
    detail.subtotal || '',
    detail.total || '',
    detail.tax || '',
    detail.verified_paid ? 1 : 0,
    detail.tech_marked_paid ? 1 : 0,
    detail.ticket_id ? String(Number(detail.ticket_id)) : '',
    detail.pdf_url || '',
    detail.is_paid ? 1 : 0,
    detail.location_id || '',
    detail.po_number || '',
    detail.contact_id || '',
    detail.note || '',
    detail.hardwarecost || '',
    detail.user_id || '',
    JSON.stringify(detail),
  );
  return true;
}

export function insertEstimateIfMissing(db, detail) {
  if (!detail?.id || exists(db, 'estimates', detail.id)) return false;
  db.prepare(`
    INSERT INTO estimates (
      id, customer_business_then_name, number, status, created_at, updated_at, customer_id,
      date, subtotal, total, tax, ticket_id, pdf_url, location_id, invoice_id, employee,
      raw_json, synced
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `).run(
    detail.id,
    detail.customer_business_then_name || detail.customer?.business_name || detail.customer?.fullname || '',
    String(detail.number || ''),
    detail.status || '',
    detail.created_at || '',
    detail.updated_at || '',
    detail.customer_id || detail.customer?.id || null,
    detail.date || '',
    detail.subtotal || '',
    detail.total || '',
    detail.tax || '',
    detail.ticket_id ? String(Number(detail.ticket_id)) : '',
    detail.pdf_url || '',
    detail.location_id || '',
    detail.invoice_id ? String(Number(detail.invoice_id)) : '',
    detail.employee || '',
    JSON.stringify(detail),
  );
  return true;
}

export function insertAssetIfMissing(db, detail) {
  if (!detail?.id || exists(db, 'assets', detail.id)) return false;
  db.prepare(`
    INSERT INTO assets (
      id, name, customer_id, contact_id, created_at, updated_at, properties, asset_type,
      asset_serial, external_rmm_link, rmm_links, has_live_chat, snmp_enabled, device_info,
      rmm_store, address, customer, raw_json, synced
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `).run(
    detail.id,
    detail.name || '',
    detail.customer_id || null,
    detail.contact_id || null,
    detail.created_at || '',
    detail.updated_at || '',
    JSON.stringify(detail.properties || {}),
    detail.asset_type || '',
    detail.asset_serial || '',
    detail.external_rmm_link || '',
    JSON.stringify(detail.rmm_links || []),
    detail.has_live_chat ? 1 : 0,
    detail.snmp_enabled ? 1 : 0,
    JSON.stringify(detail.device_info || {}),
    JSON.stringify(detail.rmm_store || {}),
    JSON.stringify(detail.address || {}),
    JSON.stringify(detail.customer || {}),
    JSON.stringify(detail),
  );
  return true;
}

export function insertTicketIfMissing(db, detail) {
  if (!detail?.id || exists(db, 'tickets', detail.id)) return false;
  db.prepare(`
    INSERT INTO tickets (
      id, number, subject, status, created_at, updated_at, customer_id, customer_business_then_name,
      due_date, resolved_at, start_at, end_at, location_id, problem_type, ticket_type_id, user_id,
      pdf_url, priority, comments, user, raw_json, synced, has_detail, synced_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, datetime('now'))
  `).run(
    detail.id,
    String(detail.number || ''),
    detail.subject || '',
    detail.status || '',
    detail.created_at || '',
    detail.updated_at || '',
    detail.customer_id || null,
    detail.customer_business_then_name || '',
    detail.due_date || '',
    detail.resolved_at || '',
    detail.start_at || '',
    detail.end_at || '',
    detail.location_id || '',
    detail.problem_type || '',
    detail.ticket_type_id || '',
    detail.user_id || '',
    detail.pdf_url || '',
    detail.priority || '',
    JSON.stringify(detail.comments || []),
    detail.user ? JSON.stringify(detail.user) : '',
    JSON.stringify(detail),
  );

  for (const c of detail.comments || []) {
    db.prepare(`
      INSERT OR REPLACE INTO ticket_comments (id, ticket_id, body, tech, user_id, created_at, updated_at, raw_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      c.id, detail.id, c.body || '', c.tech || c.user || c.author || '', c.user_id || '',
      c.created_at || '', c.updated_at || '', JSON.stringify(c),
    );
  }
  for (const te of detail.ticket_timers || []) {
    db.prepare(`
      INSERT OR REPLACE INTO ticket_time_entries (
        id, ticket_id, user_id, start_time, end_time, recorded, billable, notes,
        active_duration, product_id, created_at, updated_at, raw_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      te.id, detail.id, te.user_id || '', te.start_time || '', te.end_time || '',
      te.recorded ? 1 : 0, te.billable ? 1 : 0, te.notes || '', te.active_duration || 0,
      te.product_id || '', te.created_at || '', te.updated_at || '', JSON.stringify(te),
    );
  }
  for (const li of detail.line_items || []) {
    db.prepare(`
      INSERT OR REPLACE INTO ticket_line_items (
        id, ticket_id, product_id, quantity, price, description, created_at, updated_at, raw_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      li.id, detail.id, li.product_id || '', parseFloat(li.quantity) || 0,
      parseFloat(li.retail_cents) / 100 || parseFloat(li.price) || 0,
      li.description || li.name || '', li.created_at || '', li.updated_at || '', JSON.stringify(li),
    );
  }
  return true;
}

const RELATION_JOBS = [
  {
    key: 'purchase_orders',
    table: 'purchase_orders',
    path: (id) => `/purchase_orders/${id}`,
    unwrap: (data) => data.purchase_order || data,
    insert: upsertPurchaseOrder,
  },
  {
    key: 'invoices',
    table: 'invoices',
    path: (id) => `/invoices/${id}`,
    unwrap: (data) => data.invoice || data,
    insert: insertInvoiceIfMissing,
  },
  {
    key: 'tickets',
    table: 'tickets',
    path: (id) => `/tickets/${id}`,
    unwrap: (data) => data.ticket || data,
    insert: insertTicketIfMissing,
  },
  {
    key: 'estimates',
    table: 'estimates',
    path: (id) => `/estimates/${id}`,
    unwrap: (data) => data.estimate || data,
    insert: insertEstimateIfMissing,
  },
  {
    key: 'assets',
    table: 'assets',
    path: (id) => `/customer_assets/${id}`,
    unwrap: (data) => data.asset || data,
    insert: insertAssetIfMissing,
  },
];

/**
 * Fetch and store related records the history names that are not already local.
 * Failures are returned; the caller still keeps the history payload.
 *
 * @param {import('better-sqlite3').Database} db
 * @param {(url: string, bucket: string) => Promise<object>} fetchJson
 * @param {string} baseUrl API origin including /api/v1
 * @param {object} history parseSerialHistory() result
 */
export async function archiveMissingRelations(db, fetchJson, baseUrl, history) {
  const inserted = { purchase_orders: 0, invoices: 0, tickets: 0, estimates: 0, assets: 0 };
  const errors = [];
  for (const job of RELATION_JOBS) {
    for (const item of history?.[job.key] || []) {
      const id = Number(item?.id);
      if (!Number.isInteger(id) || id <= 0) continue;
      if (exists(db, job.table, id)) continue;
      try {
        const data = await fetchJson(`${baseUrl}${job.path(id)}`, 'serial_history');
        if (job.insert(db, job.unwrap(data || {}))) inserted[job.key]++;
      } catch (e) {
        errors.push(`${job.key}/${id}: ${e.message}`);
      }
    }
  }
  return { inserted, errors };
}
