import test from 'node:test';
import assert from 'node:assert';
import { PassThrough } from 'node:stream';
import handler, { buildCoverHeaders } from '../api/cover.js';
import { resetCatalogCacheForTest } from '../api/_lib/catalogStore.js';
import { clearTelegramFileCache, telegramHttpsAgent } from '../api/_lib/telegram.js';

function createMockRes() {
  const res = new PassThrough();
  const chunks = [];
  res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
  res.statusCode = 200;
  res.headers = {};
  res.body = null;
  res.ended = false;
  res.headersSent = false;
  res.setHeader = (key, val) => {
    res.headers[key.toLowerCase()] = val;
  };
  res.writeHead = (code, headers = {}) => {
    res.statusCode = code;
    res.headersSent = true;
    for (const [k, v] of Object.entries(headers)) {
      res.headers[k.toLowerCase()] = v;
    }
  };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (data) => {
    res.body = data;
    res.headersSent = true;
    return res;
  };
  const origEnd = res.end.bind(res);
  res.end = (...args) => {
    res.ended = true;
    return origEnd(...args);
  };
  res.getBufferedBody = () => Buffer.concat(chunks).toString('utf8');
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

function createMockHttpsRequest(responder) {
  return (url, options, cb) => {
    const req = new PassThrough();
    req.end = () => {
      const upstream = new PassThrough();
      const result = responder(url, options);
      upstream.statusCode = result.statusCode || 200;
      upstream.headers = result.headers || {};
      queueMicrotask(() => {
        cb(upstream);
        if (result.body !== undefined) {
          upstream.end(result.body);
        } else {
          upstream.end();
        }
      });
    };
    return req;
  };
}

test('cover handler - rejects unsupported HTTP methods', async () => {
  const invalidMethods = ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'];
  for (const method of invalidMethods) {
    const res = createMockRes();
    await handler({ method }, res);
    assert.strictEqual(res.statusCode, 405);
    assert.strictEqual(res.headers.allow, 'GET, HEAD');
    assert.deepStrictEqual(res.body, { error: 'Method not allowed.' });
  }
});

test('cover handler - returns 500 when TELEGRAM_BOT_TOKEN is missing', async () => {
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

test('cover handler - validates file_id parameter and rejects invalid inputs', async () => {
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

test('cover handler - rejects file_id not present in catalog without calling Telegram', async () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  let telegramCalled = false;

  try {
    clearTelegramFileCache();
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
    clearTelegramFileCache();
    process.env = originalEnv;
    globalThis.fetch = originalFetch;
    resetCatalogCacheForTest();
  }
});

test('cover handler - returns 404 when Telegram getFile fails or returns no file_path', async () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  try {
    clearTelegramFileCache();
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
    clearTelegramFileCache();
    process.env = originalEnv;
    globalThis.fetch = originalFetch;
    resetCatalogCacheForTest();
  }
});

test('cover handler - handles HEAD requests and sets content metadata and immutable cache header', async () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  try {
    clearTelegramFileCache();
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
    clearTelegramFileCache();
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

test('cover handler - caches file_path across HEAD/GET and refreshes on stale 404', async (t) => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  let getFileCalls = 0;

  t.after(() => {
    clearTelegramFileCache();
    resetCatalogCacheForTest();
    process.env = originalEnv;
    globalThis.fetch = originalFetch;
  });

  clearTelegramFileCache();
  resetCatalogCacheForTest();
  process.env.TELEGRAM_BOT_TOKEN = 'cover_cache_token';
  process.env.UPSTASH_REDIS_REST_URL = 'https://mock-upstash.io';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-redis-token';

  globalThis.fetch = setupCatalogFetch(['cover_cached_12345'], async () => {
    getFileCalls++;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        result: {
          file_id: 'cover_cached_12345',
          file_path: getFileCalls === 1 ? 'thumbnails/old.webp' : 'thumbnails/new.png',
          file_size: 512
        }
      })
    };
  });

  let failOldPath = false;
  const mockHttpsRequest = createMockHttpsRequest((url) => {
    if (failOldPath && url.pathname.endsWith('thumbnails/old.webp')) {
      return { statusCode: 404, headers: {}, body: 'gone' };
    }
    return { statusCode: 200, headers: {}, body: 'img-bytes' };
  });

  // 1. HEAD caches path and sets Content-Type + Content-Length
  const headRes = createMockRes();
  await handler({ method: 'HEAD', query: { file_id: 'cover_cached_12345' } }, headRes, { httpsRequest: mockHttpsRequest });
  assert.strictEqual(headRes.statusCode, 200);
  assert.strictEqual(headRes.headers['content-type'], 'image/webp');
  assert.strictEqual(headRes.headers['content-length'], '512');
  assert.strictEqual(headRes.headers['x-content-type-options'], 'nosniff');
  assert.strictEqual(getFileCalls, 1);

  // 2. GET reuses cached path
  const getRes = createMockRes();
  await handler({ method: 'GET', query: { file_id: 'cover_cached_12345' } }, getRes, { httpsRequest: mockHttpsRequest });
  assert.strictEqual(getRes.statusCode, 200);
  assert.strictEqual(getRes.getBufferedBody(), 'img-bytes');
  assert.strictEqual(getFileCalls, 1);

  // 3. Stale cached path returns 404 from CDN -> evicts & retries with new.png
  failOldPath = true;
  const retryRes = createMockRes();
  await handler({ method: 'GET', query: { file_id: 'cover_cached_12345' } }, retryRes, { httpsRequest: mockHttpsRequest });
  assert.strictEqual(getFileCalls, 2);
  assert.strictEqual(retryRes.statusCode, 200);
  assert.strictEqual(retryRes.headers['content-type'], 'image/png');
  assert.strictEqual(retryRes.getBufferedBody(), 'img-bytes');
});

test('cover handler - uses keepAlive agent and maps upstream >=500 error to 502', async (t) => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  let capturedAgent = null;

  t.after(() => {
    clearTelegramFileCache();
    resetCatalogCacheForTest();
    process.env = originalEnv;
    globalThis.fetch = originalFetch;
  });

  clearTelegramFileCache();
  resetCatalogCacheForTest();
  process.env.TELEGRAM_BOT_TOKEN = 'cover_upstream_token';
  process.env.UPSTASH_REDIS_REST_URL = 'https://mock-upstash.io';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-redis-token';

  globalThis.fetch = setupCatalogFetch(['cover_err_123456'], async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      ok: true,
      result: {
        file_id: 'cover_err_123456',
        file_path: 'thumbnails/err.jpg'
      }
    })
  }));

  const mockHttpsRequest = createMockHttpsRequest((_url, options) => {
    capturedAgent = options.agent;
    return { statusCode: 500, headers: {}, body: 'error' };
  });

  const res = createMockRes();
  await handler({ method: 'GET', query: { file_id: 'cover_err_123456' } }, res, { httpsRequest: mockHttpsRequest });
  assert.strictEqual(capturedAgent, telegramHttpsAgent);
  assert.strictEqual(capturedAgent.keepAlive, true);
  assert.strictEqual(res.statusCode, 502);
  assert.strictEqual(res.headers['cache-control'], 'no-store');
  assert.match(res.body.error, /status 500/);
});
