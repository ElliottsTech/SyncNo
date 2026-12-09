/**
 * Leads upsert used by the Syncro sync job.
 *
 * The column list must match schema.sql `leads` exactly. `synced` is the
 * literal 1; `raw_json` is appended by the caller after mapLeadRow().
 * An extra placeholder here is the "31 values for 30 columns" failure that
 * inserted nothing while the job still walked every lead.
 */

export const LEAD_INSERT_SQL = `INSERT OR REPLACE INTO leads
  (id, name, first_name, last_name, email, phone, mobile, address, city, state, zip,
   status, customer_id, contact_id, description,
   ticket_id, ticket_subject, ticket_description, ticket_problem_type,
   mailbox_id, mailbox_name, business_then_name, has_attachments, message_read,
   user_id, location_id, created_at, updated_at, raw_json, synced)
  VALUES (${Array(29).fill('?').join(', ')}, 1)`;

export function mapLeadRow(r) {
  const name = [r.first_name, r.last_name].filter(Boolean).join(' ').trim() || r.name || r.business_then_name || '';
  return [
    r.id, name,
    r.first_name || '', r.last_name || '',
    r.email || '', r.phone || '', r.mobile || '',
    r.address || '', r.city || '', r.state || '', r.zip || '',
    r.status || '',
    r.customer_id || null, r.contact_id || null, r.description || '',
    r.ticket_id || null, r.ticket_subject || '', r.ticket_description || '', r.ticket_problem_type || '',
    r.mailbox_id || null, r.mailbox_name || '', r.business_then_name || '',
    r.has_attachments ? 1 : 0, r.message_read ? 1 : 0,
    r.user_id != null ? String(r.user_id) : null, r.location_id != null ? String(r.location_id) : null,
    r.created_at || '', r.updated_at || '',
  ];
}
