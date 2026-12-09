import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync as Database } from 'node:sqlite';
import { LEAD_INSERT_SQL, mapLeadRow } from './leadsSync.js';

const schemaPath = join(dirname(fileURLToPath(import.meta.url)), '../db/schema.sql');

function leadsDb() {
  const db = new Database(':memory:');
  db.exec(readFileSync(schemaPath, 'utf8'));
  return db;
}

function insertColumns(sql) {
  const match = sql.match(/\(([^)]+)\)\s*VALUES/i);
  assert.ok(match, 'INSERT column list not found');
  return match[1].split(',').map(part => part.trim()).filter(Boolean);
}

test('leads INSERT columns match schema.sql and the bound values', () => {
  const db = leadsDb();
  const tableCols = db.prepare('PRAGMA table_info(leads)').all().map(col => col.name);
  const insertCols = insertColumns(LEAD_INSERT_SQL);
  assert.deepEqual(insertCols, tableCols);

  const placeholders = LEAD_INSERT_SQL.match(/\?/g) || [];
  // synced is the literal 1; raw_json is the extra value the caller appends.
  assert.equal(placeholders.length, tableCols.length - 1);
  assert.equal(placeholders.length, mapLeadRow({ id: 1 }).length + 1);

  const lead = {
    id: 23626763,
    first_name: 'Ada',
    last_name: 'Lovelace',
    email: 'ada@example.com',
    phone: '111',
    mobile: '222',
    address: '1 Analytical St',
    city: 'Perth',
    state: 'WA',
    zip: '6000',
    status: 'New',
    customer_id: 9,
    contact_id: 8,
    description: 'website form',
    ticket_id: 7,
    ticket_subject: 'subject',
    ticket_description: 'ticket body',
    ticket_problem_type: 'Other',
    mailbox_id: 3,
    mailbox_name: 'support',
    business_then_name: 'Analytical Engines',
    has_attachments: true,
    message_read: false,
    user_id: 42,
    location_id: 11,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-02T00:00:00Z',
  };
  db.prepare(LEAD_INSERT_SQL).run(...mapLeadRow(lead), JSON.stringify(lead));

  const row = db.prepare('SELECT * FROM leads WHERE id = ?').get(lead.id);
  assert.equal(row.name, 'Ada Lovelace');
  assert.equal(row.email, 'ada@example.com');
  assert.equal(row.city, 'Perth');
  assert.equal(row.zip, '6000');
  assert.equal(row.status, 'New');
  assert.equal(row.customer_id, 9);
  assert.equal(row.contact_id, 8);
  assert.equal(row.description, 'website form');
  assert.equal(row.ticket_id, 7);
  assert.equal(row.ticket_subject, 'subject');
  assert.equal(row.ticket_description, 'ticket body');
  assert.equal(row.ticket_problem_type, 'Other');
  assert.equal(row.mailbox_id, 3);
  assert.equal(row.mailbox_name, 'support');
  assert.equal(row.business_then_name, 'Analytical Engines');
  assert.equal(row.has_attachments, 1);
  assert.equal(row.message_read, 0);
  assert.equal(row.user_id, '42');
  assert.equal(row.location_id, '11');
  assert.equal(row.created_at, lead.created_at);
  assert.equal(row.updated_at, lead.updated_at);
  assert.equal(row.synced, 1);
  assert.equal(JSON.parse(row.raw_json).first_name, 'Ada');
});
