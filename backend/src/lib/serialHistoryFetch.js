/**
 * Serial-history HTTP fetch. No database and no settings import, so the
 * redirect behaviour can be tested without opening SQLite.
 *
 * Syncro's history modal is
 *   GET /products/{productId}/product_serials/history?sn={serial}
 * The fully encoded URL is tried first (that is the request that already
 * archives the serials without a slash). encodeURIComponent turns "/" into
 * "%2F", and the serials still missing a history are almost all ones that
 * contain a slash. If that request is redirected to the product edit page,
 * one follow-up uses a literal query slash. At most two requests. Redirects
 * are not followed — the product edit page lists every serial on the product,
 * and scraping it would attach the wrong purchase order.
 */

import { parseSerialHistory } from './serialHistory.js';

export class SyncroSessionExpired extends Error {
  constructor(message) { super(message); this.name = 'SyncroSessionExpired'; }
}

/**
 * Syncro answered the history URL with a redirect to the product edit page.
 * Terminal for this serial: not an expired cookie, and not a transient error.
 */
export class SerialHistoryRedirect extends Error {
  constructor(location) {
    const where = location || 'the product edit page';
    super(`Syncro redirected serial history to the product edit page (${where})`);
    this.name = 'SerialHistoryRedirect';
    this.location = location || '';
  }
}

const HISTORY_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * @param {string} base origin, no trailing slash
 * @param {string|number} productId
 * @param {string} serial
 * @returns {string[]}
 */
export function serialHistoryUrls(base, productId, serial) {
  const encodedSn = encodeURIComponent(serial);
  const encoded = `${base}/products/${productId}/product_serials/history?sn=${encodedSn}`;
  const rawSlash = `${base}/products/${productId}/product_serials/history?sn=${encodedSn.replace(/%2F/g, '/')}`;
  if (rawSlash === encoded) return [encoded];
  return [encoded, rawSlash];
}

/** True when Location is a Syncro product edit page, not the login page. */
export function isProductEditLocation(location) {
  if (!location) return false;
  try {
    const url = new URL(location, 'https://syncro.invalid');
    return /^\/products\/\d+\/edit$/.test(url.pathname.replace(/\/+$/, ''));
  } catch {
    return /^\/products\/\d+\/edit\/?(?:\?|$)/.test(String(location));
  }
}

/**
 * The history endpoint returns a fragment. A full document is the product
 * editor (or a login/challenge page), and it can mention purchase orders
 * that belong to other serials. Never parse those links.
 * @param {string} html
 */
export function isHistoryFragment(html) {
  const head = String(html || '').slice(0, 800);
  if (!head.trim()) return false;
  if (/<!DOCTYPE|<html[\s>]/i.test(head)) return false;
  return true;
}

/**
 * @param {number} status
 * @param {string} location
 * @returns {'login'|'product_edit'|'ok'|'error'}
 */
export function classifyHistoryResponse(status, location) {
  const loc = location || '';
  if (/\/users\/sign_in/.test(loc) || status === 401 || status === 403) return 'login';
  if (status >= 300 && status < 400 && isProductEditLocation(loc)) return 'product_edit';
  if (status === 200) return 'ok';
  return 'error';
}

/**
 * @param {{subdomain:string,productId:string|number,serial:string,cookie:string}} args
 * @returns {Promise<{poId:string|null,history:object,html:string,rawHtmlSnippet:string}>}
 * @throws {SyncroSessionExpired}
 * @throws {SerialHistoryRedirect}
 */
export async function findSerialPoId({ subdomain, productId, serial, cookie }) {
  const base = `https://${subdomain}.syncromsp.com`;
  const referer = `${base}/products/${productId}/edit?sn=${encodeURIComponent(serial)}`;
  const urls = serialHistoryUrls(base, productId, serial);
  let lastStatus = 0;
  let lastLocation = '';

  for (let i = 0; i < urls.length; i++) {
    const res = await fetch(urls[i], {
      headers: {
        'Cookie': cookie,
        'Referer': referer,
        'User-Agent': HISTORY_UA,
        'Accept': 'text/html,*/*',
      },
      redirect: 'manual',
    });

    const loc = res.headers.get('location') || '';
    const kind = classifyHistoryResponse(res.status, loc);
    const more = i < urls.length - 1;

    if (kind === 'login') {
      throw new SyncroSessionExpired('Session cookie expired or unauthorized while reading serial history');
    }
    if (kind === 'product_edit') {
      if (more) continue;
      throw new SerialHistoryRedirect(loc);
    }
    if (kind !== 'ok') {
      lastStatus = res.status;
      lastLocation = loc;
      if (more) continue;
      const where = lastLocation ? ` to ${lastLocation}` : '';
      throw new Error(`Serial history HTTP ${lastStatus}${where}`);
    }

    const html = await res.text().catch(() => '');
    if (!html || /\/users\/sign_in/.test(html)) {
      throw new SyncroSessionExpired('Serial-history endpoint redirected to login');
    }
    if (/Just a moment|cf-challenge|cdn-cgi\/challenge-platform/i.test(html)) {
      throw new SyncroSessionExpired('Cloudflare challenged the serial-history request — re-export the cookie from a logged-in browser');
    }
    if (!isHistoryFragment(html)) {
      if (more) continue;
      throw new SerialHistoryRedirect(loc || `/products/${productId}/edit`);
    }

    const history = parseSerialHistory(html);
    const firstPo = history.purchase_orders[0]?.id;
    return {
      poId: firstPo ? String(firstPo) : null,
      history,
      html,
      rawHtmlSnippet: html.slice(0, 200),
    };
  }

  throw new Error(`Serial history HTTP ${lastStatus || 0}`);
}
