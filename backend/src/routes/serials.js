import { Router } from 'express';
import { getDb } from '../db/database.js';
import { loadSerialGraph } from '../lib/serialArchive.js';

const router = Router();

// GET /api/serials/:serial — serial record + every linked entity already in the
// local database. Purchase orders, invoices, tickets, estimates, assets, and
// customers come from the serial-history archive (history_json / po_id) plus
// the invoice line item stored on the serial. This handler never calls Syncro.
//
// poReason: 'ok' | 'missing' | 'no_po' | 'not_synced'
router.get('/:serial', (req, res) => {
  const graph = loadSerialGraph(getDb(), req.params.serial);
  if (!graph) return res.status(404).json({ error: 'Serial not found' });
  res.json(graph);
});

export default router;
