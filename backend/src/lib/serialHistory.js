/**
 * Parse Syncro's internal serial-history HTML into the related records SyncNo
 * shows. The public API never returns the purchase order for a serial, and the
 * sale-side ids on the serial row are only the invoice line item. The history
 * modal is the one payload that lists purchase orders, invoices, tickets,
 * estimates, assets, and customers together.
 *
 * The parser is tolerant on purpose: the modal markup is not a documented API.
 * Anchors win (so we keep the link text), then any bare path is collected too.
 */

const ROUTES = [
  ['purchase_orders', /\/purchase_orders\/(\d+)/],
  ['invoices', /\/invoices\/(\d+)/],
  ['tickets', /\/tickets\/(\d+)/],
  ['estimates', /\/estimates\/(\d+)/],
  ['assets', /\/(?:customer_assets|assets)\/(\d+)/],
  ['customers', /\/customers\/(\d+)/],
];

const ANCHOR_RE = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;

function decodeHtml(s) {
  return String(s)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'");
}

function stripTags(s) {
  return decodeHtml(String(s).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

export function emptySerialHistory() {
  return {
    purchase_orders: [],
    invoices: [],
    tickets: [],
    estimates: [],
    assets: [],
    customers: [],
  };
}

function addLink(bucket, seen, id, label) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0 || seen.has(n)) return;
  seen.add(n);
  bucket.push({ id: n, label: label || null });
}

/**
 * @param {string} html
 * @returns {ReturnType<typeof emptySerialHistory>}
 */
export function parseSerialHistory(html) {
  const result = emptySerialHistory();
  const seen = Object.fromEntries(Object.keys(result).map(k => [k, new Set()]));
  const text = String(html || '');

  for (const match of text.matchAll(ANCHOR_RE)) {
    const href = decodeHtml(match[1]);
    const label = stripTags(match[2]);
    for (const [key, re] of ROUTES) {
      const idMatch = href.match(re);
      if (!idMatch) continue;
      addLink(result[key], seen[key], idMatch[1], label);
      break;
    }
  }

  for (const [key, re] of ROUTES) {
    const global = new RegExp(re.source, 'g');
    for (const match of text.matchAll(global)) {
      addLink(result[key], seen[key], match[1], null);
    }
  }

  return result;
}

/** Positive integer ids from a stored history list, in first-seen order. */
export function idsFrom(list) {
  const out = [];
  const seen = new Set();
  if (!Array.isArray(list)) return out;
  for (const item of list) {
    const id = Number(item && typeof item === 'object' ? item.id : item);
    if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}
