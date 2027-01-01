import test from 'node:test';
import assert from 'node:assert';
import handler, { buildCoverHeaders } from '../api/cover.js';
import { resetCatalogCacheForTest } from '../api/_lib/catalogStore.js';

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    ended: false,
    headersSent: false,
    setHeader(key, val) {
      res.headers[key.toLowerCase()] = val;
    },
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(data) {
      res.body = data;
      return res;
    },
    end() {
      res.ended = true;
      return res;
    }
  };
  return res;
}

function setupCatalogFetch(covers, telegramImpl) {
  return async (url, options = {}) => {
    const urlStr = String(url);
    if (urlStr.includes('mock-upstash.io')) {
      const body = JSON.parse(options.body || '[]');
      if (body[1] === 'murex:catalog') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            result: JSON.stringify(covers.map((c, idx) => ({ file_id: `audio_${idx}_12345`, coverFileId: c })))
          })
        };
      }
      return { ok: true, status: 200, json: async () => ({ result: '0' }) };
    }
    return telegramImpl(url, options);
  };
}

test('cover handler - rejects unsupported HTTP methods', async (t) => {
  const invalidMethods = ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'];
  for (const method of invalidMethods) {
    const res = createMockRes();
    await handler({ method }, res);
    assert.strictEqual(res.statusCode, 405);
    assert.strictEqual(res.headers.allow, 'GET, HEAD');
    assert.deepStrictEqual(res.body, { error: 'Method not allowed.' });
  }
});

test('cover handler - returns 500 when TELEGRAM_BOT_TOKEN is missing', async (t) => {
  const originalToken = process.env.TELEGRAM_BOT_TOKEN;
  try {
    delete process.env.TELEGRAM_BOT_TOKEN;
    const res = createMockRes();
    await handler({ method: 'GET', query: { file_id: 'valid_file_id_12345' } }, res);
    assert.strictEqual(res.statusCode, 500);
    assert.match(res.body.error, /TELEGRAM_BOT_TOKEN is not configured/);
  } finally {
    process.env.TELEGRAM_BOT_TOKEN = originalToken;
  }
});

test('cover handler - validates file_id parameter and rejects invalid inputs', async (t) => {
  const originalToken = process.env.TELEGRAM_BOT_TOKEN;
  try {
    process.env.TELEGRAM_BOT_TOKEN = 'test_token';

    // Missing file_id
    const resMissing = createMockRes();
    await handler({ method: 'GET', query: {} }, resMissing);
    assert.strictEqual(resMissing.statusCode, 400);
    assert.match(resMissing.body.error, /Missing required file_id/);

    // Invalid format / length (< 10 chars)
    const resShort = createMockRes();
    await handler({ method: 'GET', query: { file_id: 'too_short' } }, resShort);
    assert.strictEqual(resShort.statusCode, 400);
    assert.match(resShort.body.error, /Invalid file_id/);
  } finally {
    process.env.TELEGRAM_BOT_TOKEN = originalToken;
  }
});

test('cover handler - rejects file_id not present in catalog without calling Telegram', async (t) => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  let telegramCalled = false;

  try {
    resetCatalogCacheForTest();
    process.env.TELEGRAM_BOT_TOKEN = 'test_token';
    process.env.UPSTASH_REDIS_REST_URL = 'https://mock-upstash.io';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-redis-token';

    globalThis.fetch = setupCatalogFetch(['other_cover_12345'], async () => {
      telegramCalled = true;
      return { ok: true, status: 200, json: async () => ({ ok: true, result: { file_path: 'thumbnails/x.jpg' } }) };
    });

    const res = createMockRes();
    await handler({ method: 'GET', query: { file_id: 'valid_file_id_12345' } }, res);
    assert.strictEqual(res.statusCode, 404);
    assert.strictEqual(res.headers['cache-control'], 'no-store');
    assert.strictEqual(telegramCalled, false);
    assert.match(res.body.error, /not found in catalog/i);
  } finally {
    process.env = originalEnv;
    globalThis.fetch = originalFetch;
    resetCatalogCacheForTest();
  }
});

test('cover handler - returns 404 when Telegram getFile fails or returns no file_path', async (t) => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  try {
    resetCatalogCacheForTest();
    process.env.TELEGRAM_BOT_TOKEN = 'test_token';
    process.env.UPSTASH_REDIS_REST_URL = 'https://mock-upstash.io';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-redis-token';

    globalThis.fetch = setupCatalogFetch(['valid_file_id_12345'], async () => ({
      ok: false,
      status: 400,
      json: async () => ({ ok: false, description: 'Bad Request: file is not found' })
    }));

    const res = createMockRes();
    await handler({ method: 'GET', query: { file_id: 'valid_file_id_12345' } }, res);
    assert.strictEqual(res.statusCode, 404);
    assert.strictEqual(res.headers['cache-control'], 'no-store');
    assert.match(res.body.error, /Bad Request: file is not found/);
  } finally {
    process.env = originalEnv;
    globalThis.fetch = originalFetch;
    resetCatalogCacheForTest();
  }
});

test('cover handler - handles HEAD requests and sets content metadata and immutable cache header', async (t) => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  try {
    resetCatalogCacheForTest();
    process.env.TELEGRAM_BOT_TOKEN = 'test_token';
    process.env.UPSTASH_REDIS_REST_URL = 'https://mock-upstash.io';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-redis-token';

    globalThis.fetch = setupCatalogFetch(['valid_file_id_12345'], async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        result: {
          file_id: 'valid_file_id_12345',
          file_path: 'thumbnails/cover.jpg',
          file_size: 4567
        }
      })
    }));

    const res = createMockRes();
    await handler({ method: 'HEAD', query: { file_id: 'valid_file_id_12345' } }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.headers['cache-control'], 'public, max-age=604800, immutable');
    assert.strictEqual(res.headers['content-type'], 'image/jpeg');
    assert.strictEqual(res.headers['content-length'], '4567');
    assert.strictEqual(res.headers['x-content-type-options'], 'nosniff');
    assert.strictEqual(res.ended, true);
  } finally {
    process.env = originalEnv;
    globalThis.fetch = originalFetch;
    resetCatalogCacheForTest();
  }
});

test('buildCoverHeaders - only caches 2xx responses and strips unallowlisted headers', () => {
  const okHeaders = buildCoverHeaders({
    'content-length': '1024',
    'set-cookie': 'a=b',
    'transfer-encoding': 'chunked'
  }, 200, 'thumbnails/art.webp');
  assert.strictEqual(okHeaders['cache-control'], 'public, max-age=604800, immutable');
  assert.strictEqual(okHeaders['content-type'], 'image/webp');
  assert.strictEqual(okHeaders['content-length'], '1024');
  assert.strictEqual(okHeaders['x-content-type-options'], 'nosniff');
  assert.strictEqual(okHeaders['set-cookie'], undefined);
  assert.strictEqual(okHeaders['transfer-encoding'], undefined);

  const errHeaders = buildCoverHeaders({ 'content-type': 'text/plain' }, 404, 'thumbnails/art.webp');
  assert.strictEqual(errHeaders['cache-control'], 'no-store');
});
