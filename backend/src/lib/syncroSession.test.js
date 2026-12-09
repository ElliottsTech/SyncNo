import test from 'node:test';
import assert from 'node:assert/strict';
import {
  serialHistoryUrls,
  isProductEditLocation,
  classifyHistoryResponse,
  findSerialPoId,
  SerialHistoryRedirect,
  SyncroSessionExpired,
} from './serialHistoryFetch.js';

const BASE = 'https://elliotts.syncromsp.com';
const HTML = '<div class="serial-history"><a href="/purchase_orders/1782586">E-20241113-1</a></div>';

function jsonResponse(status, location, body = '') {
  return new Response(body, {
    status,
    headers: location ? { location } : undefined,
  });
}

async function withFetch(handler, fn) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), redirect: init?.redirect });
    return handler(String(url), calls.length);
  };
  try {
    await fn(calls);
  } finally {
    globalThis.fetch = original;
  }
}

test('slash serials keep the encoded URL first and add one raw-slash fallback', () => {
  const plain = serialHistoryUrls(BASE, 5201913, 'S7NXCV210250317');
  assert.deepEqual(plain, [`${BASE}/products/5201913/product_serials/history?sn=S7NXCV210250317`]);

  const slash = serialHistoryUrls(BASE, 4207302, 'N/A - Camari');
  assert.equal(slash.length, 2);
  const encoded = new URL(slash[0]);
  const raw = new URL(slash[1]);
  assert.equal(encoded.pathname, '/products/4207302/product_serials/history');
  assert.equal(raw.pathname, '/products/4207302/product_serials/history');
  assert.equal(encoded.searchParams.get('sn'), 'N/A - Camari');
  assert.equal(raw.searchParams.get('sn'), 'N/A - Camari');
  assert.match(slash[0], /sn=N%2FA%20-%20Camari$/);
  assert.match(slash[1], /sn=N\/A%20-%20Camari$/);
});

test('product edit locations are recognized and login redirects are not', () => {
  assert.equal(isProductEditLocation('/products/4207302/edit'), true);
  assert.equal(isProductEditLocation('/products/4207302/edit?sn=N%2FA'), true);
  assert.equal(isProductEditLocation('https://elliotts.syncromsp.com/products/9/edit'), true);
  assert.equal(isProductEditLocation('/users/sign_in'), false);
  assert.equal(isProductEditLocation('/products/9/product_serials/history'), false);
  assert.equal(classifyHistoryResponse(302, '/products/9/edit'), 'product_edit');
  assert.equal(classifyHistoryResponse(302, 'https://elliotts.syncromsp.com/users/sign_in'), 'login');
  assert.equal(classifyHistoryResponse(401, ''), 'login');
  assert.equal(classifyHistoryResponse(200, ''), 'ok');
  assert.equal(classifyHistoryResponse(302, '/dashboard'), 'error');
});

test('an encoded history response is parsed and the raw-slash form is not requested', async () => {
  await withFetch((url) => {
    assert.match(url, /sn=N%2FA%20-%20Camari$/);
    assert.equal(new URL(url).pathname, '/products/4207302/product_serials/history');
    return jsonResponse(200, '', HTML);
  }, async (calls) => {
    const found = await findSerialPoId({
      subdomain: 'elliotts',
      productId: 4207302,
      serial: 'N/A - Camari',
      cookie: 'session=test',
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].redirect, 'manual');
    assert.equal(found.poId, '1782586');
    assert.equal(found.history.purchase_orders[0].label, 'E-20241113-1');
  });
});

test('product-edit redirect falls through once to the raw-slash URL', async () => {
  await withFetch((url, n) => {
    if (n === 1) {
      assert.match(url, /sn=N%2FA%20/);
      return jsonResponse(302, '/products/4207302/edit');
    }
    assert.match(url, /sn=N\/A%20/);
    return jsonResponse(200, '', HTML);
  }, async (calls) => {
    const found = await findSerialPoId({
      subdomain: 'elliotts',
      productId: 4207302,
      serial: 'N/A - Camari',
      cookie: 'session=test',
    });
    assert.equal(calls.length, 2);
    assert.equal(found.poId, '1782586');
  });
});

test('two product-edit redirects are a skip, and a normal serial is not requested twice', async () => {
  await withFetch(() => jsonResponse(302, 'https://elliotts.syncromsp.com/products/4207302/edit'), async (calls) => {
    await assert.rejects(
      () => findSerialPoId({
        subdomain: 'elliotts',
        productId: 4207302,
        serial: 'N/A - Camari',
        cookie: 'session=test',
      }),
      (err) => {
        assert.ok(err instanceof SerialHistoryRedirect);
        assert.match(err.message, /product edit page/);
        assert.match(err.location, /\/products\/4207302\/edit$/);
        return true;
      },
    );
    assert.equal(calls.length, 2);
  });

  await withFetch(() => jsonResponse(302, '/products/5201913/edit'), async (calls) => {
    await assert.rejects(
      () => findSerialPoId({
        subdomain: 'elliotts',
        productId: 5201913,
        serial: 'S7NXCV210250317',
        cookie: 'session=test',
      }),
      (err) => err instanceof SerialHistoryRedirect,
    );
    assert.equal(calls.length, 1);
  });
});

test('a 200 product page is not parsed for purchase orders', async () => {
  const page = `<!DOCTYPE html><html><body><a href="/purchase_orders/999">other serial</a></body></html>`;
  await withFetch((url, n) => {
    if (n === 1) return jsonResponse(200, '', page);
    return jsonResponse(200, '', HTML);
  }, async (calls) => {
    const found = await findSerialPoId({
      subdomain: 'elliotts',
      productId: 4207302,
      serial: 'N/A - Camari',
      cookie: 'session=test',
    });
    assert.equal(calls.length, 2);
    assert.equal(found.poId, '1782586');
  });

  await withFetch(() => jsonResponse(200, '', page), async (calls) => {
    await assert.rejects(
      () => findSerialPoId({
        subdomain: 'elliotts',
        productId: 5201913,
        serial: 'S7NXCV210250317',
        cookie: 'session=test',
      }),
      (err) => err instanceof SerialHistoryRedirect && /product edit page/.test(err.message),
    );
    assert.equal(calls.length, 1);
  });
});

test('a login redirect stops immediately', async () => {
  await withFetch(() => jsonResponse(302, '/users/sign_in'), async (calls) => {
    await assert.rejects(
      () => findSerialPoId({
        subdomain: 'elliotts',
        productId: 4207302,
        serial: 'N/A - Camari',
        cookie: 'session=test',
      }),
      (err) => err instanceof SyncroSessionExpired,
    );
    assert.equal(calls.length, 1);
  });
});
