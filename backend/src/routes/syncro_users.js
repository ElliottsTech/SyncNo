import { Router } from 'express';
import { getDb } from '../db/database.js';
import { addDateRange } from '../lib/dateRangeFilter.js';

const router = Router();

function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  next();
}

function parsePositiveInt(value) {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

function cleanName(value) {
  if (typeof value !== 'string') return '';
  return value.trim();
}

// null means the caller sent a non-string. Empty string is a cleared email.
function cleanEmail(value) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string') return null;
  return value.trim();
}

function readUser(db, id) {
  return db.prepare('SELECT *, raw_json, synced FROM syncro_users WHERE id = ?').get(id);
}

router.get('/', (req, res) => {
  const db = getDb();
  const {
    page = 1,
    limit = 50,
    sortCol = 'email',
    sortDir = 'asc',
    filter_email,
    filter_name,
    filter_disabled,
    filter_id,
    filter_manual,
  } = req.query;
  const offset = (page - 1) * limit;

  const conditions = [];
  const params = [];
  if (filter_email) {
    conditions.push('email LIKE ?');
    params.push(`%${filter_email}%`);
  }
  if (filter_name) {
    conditions.push('name LIKE ?');
    params.push(`%${filter_name}%`);
  }
  if (filter_id) {
    conditions.push('CAST(id AS TEXT) LIKE ?');
    params.push(`%${filter_id}%`);
  }
  if (filter_disabled !== undefined && filter_disabled !== '') {
    conditions.push('disabled = ?');
    params.push(Number(filter_disabled) ? 1 : 0);
  }
  if (filter_manual !== undefined && filter_manual !== '') {
    const v = String(filter_manual).trim().toLowerCase();
    if (['1', 'manual', 'true', 'yes'].includes(v)) {
      conditions.push('manual = 1');
    } else if (['0', 'synced', 'false', 'no'].includes(v)) {
      conditions.push('manual = 0');
    } else {
      conditions.push('CAST(manual AS TEXT) LIKE ?');
      params.push(`%${v}%`);
    }
  }
  addDateRange(conditions, params, req.query, 'created_at');

  const whereStr = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';

  const validSorts = ['id', 'email', 'name', 'disabled', 'type', 'created_at', 'updated_at', 'manual'];
  const safeSort = validSorts.includes(sortCol) ? sortCol : 'email';
  const safeDir = sortDir === 'desc' ? 'DESC' : 'ASC';

  const countRow = db.prepare(`SELECT COUNT(*) as total FROM syncro_users ${whereStr}`).get(...params);
  const rows = db.prepare(`
    SELECT id, email, name, first_name, last_name, disabled, type, created_at, updated_at, synced, manual
    FROM syncro_users ${whereStr}
    ORDER BY ${safeSort} ${safeDir}
    LIMIT ? OFFSET ?
  `).all(...params, Number(limit), Number(offset));

  res.json({
    data: rows,
    pagination: { page: Number(page), limit: Number(limit), total: countRow.total },
  });
});

router.post('/', requireAdmin, (req, res) => {
  const id = parsePositiveInt(req.body?.id);
  const name = cleanName(req.body?.name);
  const email = cleanEmail(req.body?.email);
  if (!id) return res.status(400).json({ error: 'id must be a positive integer' });
  if (!name) return res.status(400).json({ error: 'name is required' });
  if (email == null) return res.status(400).json({ error: 'email must be a string' });

  const db = getDb();
  const existing = db.prepare('SELECT id FROM syncro_users WHERE id = ?').get(id);
  if (existing) return res.status(409).json({ error: 'A Syncro user with this id already exists' });

  db.prepare(`
    INSERT INTO syncro_users (id, email, name, manual, synced, created_at, updated_at)
    VALUES (?, ?, ?, 1, 0, datetime('now'), datetime('now'))
  `).run(id, email, name);

  res.status(201).json(readUser(db, id));
});

router.get('/:id', (req, res) => {
  const db = getDb();
  const user = readUser(db, req.params.id);
  if (!user) return res.status(404).json({ error: 'Not found' });
  res.json(user);
});

router.put('/:id', requireAdmin, (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ error: 'id must be a positive integer' });
  const name = cleanName(req.body?.name);
  const email = cleanEmail(req.body?.email);
  if (!name) return res.status(400).json({ error: 'name is required' });
  if (email == null) return res.status(400).json({ error: 'email must be a string' });

  const db = getDb();
  const existing = db.prepare('SELECT id, manual FROM syncro_users WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  if (!existing.manual) return res.status(403).json({ error: 'Only manual users can be edited' });

  db.prepare(`
    UPDATE syncro_users SET name = ?, email = ?, updated_at = datetime('now') WHERE id = ?
  `).run(name, email, id);

  res.json(readUser(db, id));
});

router.delete('/:id', requireAdmin, (req, res) => {
  const id = parsePositiveInt(req.params.id);
  if (!id) return res.status(400).json({ error: 'id must be a positive integer' });

  const db = getDb();
  const existing = db.prepare('SELECT id, manual FROM syncro_users WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  if (!existing.manual) return res.status(403).json({ error: 'Only manual users can be deleted' });

  db.prepare('DELETE FROM syncro_users WHERE id = ?').run(id);
  res.json({ ok: true });
});

export default router;
