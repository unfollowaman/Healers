import test from 'node:test';
import assert from 'node:assert';
import { PassThrough } from 'node:stream';
import handler from '../api/cover.js';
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

test('cover handler - returns 404 when Telegram getFile fails or returns no file_path', async (t) => {
  const originalToken = process.env.TELEGRAM_BOT_TOKEN;
  const originalFetch = globalThis.fetch;

  try {
    process.env.TELEGRAM_BOT_TOKEN = 'test_token';

    // Mock Telegram API failure
    globalThis.fetch = async () => ({
      ok: false,
      status: 400,
      json: async () => ({ ok: false, description: 'Bad Request: file is not found' })
    });

    const res = createMockRes();
    await handler({ method: 'GET', query: { file_id: 'valid_file_id_12345' } }, res);
    assert.strictEqual(res.statusCode, 404);
    assert.match(res.body.error, /Bad Request: file is not found/);
  } finally {
    process.env.TELEGRAM_BOT_TOKEN = originalToken;
    globalThis.fetch = originalFetch;
  }
});

test('cover handler - handles HEAD requests and sets immutable cache header', async (t) => {
  const originalToken = process.env.TELEGRAM_BOT_TOKEN;
  const originalFetch = globalThis.fetch;

  try {
    process.env.TELEGRAM_BOT_TOKEN = 'test_token';

    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        result: {
          file_id: 'valid_file_id_12345',
          file_path: 'thumbnails/cover.jpg'
        }
      })
    });

    const res = createMockRes();
    await handler({ method: 'HEAD', query: { file_id: 'valid_file_id_12345' } }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.headers['cache-control'], 'public, max-age=604800, immutable');
    assert.strictEqual(res.ended, true);
  } finally {
    clearTelegramFileCache();
    process.env.TELEGRAM_BOT_TOKEN = originalToken;
    globalThis.fetch = originalFetch;
  }
});

test('cover handler - caches file_path across HEAD/GET and refreshes on stale 404', async (t) => {
  const originalToken = process.env.TELEGRAM_BOT_TOKEN;
  const originalFetch = globalThis.fetch;
  let getFileCalls = 0;

  t.after(() => {
    clearTelegramFileCache();
    process.env.TELEGRAM_BOT_TOKEN = originalToken;
    globalThis.fetch = originalFetch;
  });

  process.env.TELEGRAM_BOT_TOKEN = 'cover_cache_token';
  globalThis.fetch = async () => {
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
  };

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
  const originalToken = process.env.TELEGRAM_BOT_TOKEN;
  const originalFetch = globalThis.fetch;
  let capturedAgent = null;

  t.after(() => {
    clearTelegramFileCache();
    process.env.TELEGRAM_BOT_TOKEN = originalToken;
    globalThis.fetch = originalFetch;
  });

  process.env.TELEGRAM_BOT_TOKEN = 'cover_upstream_token';
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      ok: true,
      result: {
        file_id: 'cover_err_123456',
        file_path: 'thumbnails/err.jpg'
      }
    })
  });

  const mockHttpsRequest = createMockHttpsRequest((_url, options) => {
    capturedAgent = options.agent;
    return { statusCode: 500, headers: {}, body: 'error' };
  });

  const res = createMockRes();
  await handler({ method: 'GET', query: { file_id: 'cover_err_123456' } }, res, { httpsRequest: mockHttpsRequest });
  assert.strictEqual(capturedAgent, telegramHttpsAgent);
  assert.strictEqual(capturedAgent.keepAlive, true);
  assert.strictEqual(res.statusCode, 502);
  assert.match(res.body.error, /status 500/);
});
