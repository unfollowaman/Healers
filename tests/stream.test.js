import test from 'node:test';
import assert from 'node:assert';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import handler, { validateFileId, getTelegramFile, buildStreamHeaders } from '../api/stream.js';
import { resetCatalogCacheForTest } from '../api/_lib/catalogStore.js';
import {
  clearTelegramFileCache,
  getCachedTelegramFile,
  telegramHttpsAgent,
  validateTelegramFilePath,
  proxyTelegramFile
} from '../api/_lib/telegram.js';

function createMockStreamRes() {
  const res = new PassThrough();
  const chunks = [];
  res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
  res.statusCode = 200;
  res.headers = {};
  res.headersSent = false;
  res.body = null;
  res.ended = false;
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

function setupCatalogFetch(audioIds, telegramImpl) {
  return async (url, options = {}) => {
    if (String(url).includes('mock-upstash.io')) {
      const body = JSON.parse(options.body || '[]');
      if (body[1] === 'murex:catalog') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            result: JSON.stringify(audioIds.map((id) => ({ file_id: id })))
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

test('validateFileId - valid file IDs', () => {
  // Valid alphanumeric and hyphenated strings between 10 and 512 characters
  assert.doesNotThrow(() => validateFileId('1234567890'));
  assert.doesNotThrow(() => validateFileId('A_valid_telegram_file_id-1234567890'));
  assert.doesNotThrow(() => validateFileId('a'.repeat(10)));
  assert.doesNotThrow(() => validateFileId('a'.repeat(512)));
});

test('validateFileId - missing or non-string file IDs', () => {
  const invalidInputs = [
    null,
    undefined,
    '',
    1234567890,
    {},
    [],
    true,
    false
  ];

  for (const input of invalidInputs) {
    assert.throws(
      () => validateFileId(input),
      (err) => {
        assert.strictEqual(err.message, 'Missing required file_id query parameter.');
        assert.strictEqual(err.statusCode, 400);
        return true;
      }
    );
  }
});

test('getTelegramFile - successful resolution', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = async (url, options) => {
    assert.strictEqual(options.headers.Accept, 'application/json');
    assert.ok(url.toString().includes('getFile'));
    assert.ok(url.toString().includes('file_id=valid_file_id'));

    return {
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        result: {
          file_id: 'valid_file_id',
          file_path: 'music/track.mp3'
        }
      })
    };
  };

  const result = await getTelegramFile('fake-token', 'valid_file_id');
  assert.deepStrictEqual(result, {
    file_id: 'valid_file_id',
    file_path: 'music/track.mp3'
  });
});

test('getTelegramFile - HTTP error response', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = async () => ({
    ok: false,
    status: 500,
    json: async () => ({
      ok: false,
      description: 'Internal Server Error'
    })
  });

  await assert.rejects(
    async () => getTelegramFile('fake-token', 'valid_file_id'),
    (err) => {
      assert.strictEqual(err.message, 'Internal Server Error');
      assert.strictEqual(err.statusCode, 500);
      return true;
    }
  );
});

test('getTelegramFile - Telegram API error (ok: false)', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = async () => ({
    ok: false,
    status: 400,
    json: async () => ({
      ok: false,
      description: 'Bad Request: file_id invalid'
    })
  });

  await assert.rejects(
    async () => getTelegramFile('fake-token', 'invalid_id'),
    (err) => {
      assert.strictEqual(err.message, 'Bad Request: file_id invalid');
      assert.strictEqual(err.statusCode, 400);
      return true;
    }
  );
});

test('getTelegramFile - invalid JSON or empty error response', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = async () => ({
    ok: false,
    status: 502,
    json: async () => {
      throw new Error('Invalid JSON');
    }
  });

  await assert.rejects(
    async () => getTelegramFile('fake-token', 'valid_file_id'),
    (err) => {
      assert.strictEqual(err.message, 'Unable to resolve Telegram file.');
      assert.strictEqual(err.statusCode, 502);
      return true;
    }
  );
});

test('getTelegramFile - missing file_path in result', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      ok: true,
      result: {}
    })
  });

  await assert.rejects(
    async () => getTelegramFile('fake-token', 'valid_file_id'),
    (err) => {
      assert.strictEqual(err.message, 'Telegram did not return a downloadable file path.');
      assert.strictEqual(err.statusCode, 502);
      return true;
    }
  );
});

test('validateFileId - invalid string formats or lengths', () => {
  const invalidStrings = [
    'short',               // Less than 10 chars (length 5)
    '123456789',           // 9 chars
    'a'.repeat(513),       // More than 512 chars
    'invalid file id!',    // Contains spaces and exclamation mark
    'file_id_with_$pecial',// Contains disallowed symbol $
    'file_id/with/slash',  // Contains slashes
    'file_id_with.dot'     // Contains dots
  ];

  for (const str of invalidStrings) {
    assert.throws(
      () => validateFileId(str),
      (err) => {
        assert.strictEqual(err.message, 'Invalid file_id query parameter.');
        assert.strictEqual(err.statusCode, 400);
        return true;
      }
    );
  }
});

test('stream handler - rejects file_id not in catalog and populates HEAD metadata headers', async (t) => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  let telegramCalled = false;

  t.after(() => {
    clearTelegramFileCache();
    resetCatalogCacheForTest();
    process.env = originalEnv;
    globalThis.fetch = originalFetch;
  });

  clearTelegramFileCache();
  resetCatalogCacheForTest();
  process.env.TELEGRAM_BOT_TOKEN = 'test_token';
  process.env.UPSTASH_REDIS_REST_URL = 'https://mock-upstash.io';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-redis-token';

  globalThis.fetch = setupCatalogFetch(['allowed_audio_12345'], async () => {
    telegramCalled = true;
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, result: { file_path: 'music/song.mp3', file_size: 987654 } })
    };
  });

  const res404 = createMockStreamRes();
  await handler({ method: 'GET', query: { file_id: 'blocked_audio_12345' }, headers: {} }, res404);
  assert.strictEqual(res404.statusCode, 404);
  assert.strictEqual(res404.headers['cache-control'], 'no-store');
  assert.strictEqual(telegramCalled, false);

  const resHead = createMockStreamRes();
  await handler({ method: 'HEAD', query: { file_id: 'allowed_audio_12345' }, headers: {} }, resHead);
  assert.strictEqual(resHead.statusCode, 200);
  assert.strictEqual(resHead.headers['accept-ranges'], 'bytes');
  assert.strictEqual(resHead.headers['content-type'], 'audio/mpeg');
  assert.strictEqual(resHead.headers['content-length'], '987654');
  assert.strictEqual(resHead.headers['x-content-type-options'], 'nosniff');
  assert.strictEqual(resHead.ended, true);
});

test('buildStreamHeaders allowlists headers and validateTelegramFilePath rejects traversal', () => {
  const headers = buildStreamHeaders({
    'content-length': '2048',
    'content-range': 'bytes 0-100/2048',
    'set-cookie': 'secret=1',
    'content-security-policy': "default-src 'none'",
    'transfer-encoding': 'chunked'
  }, 206, 'music/track_1.mp3');
  assert.strictEqual(headers['content-length'], '2048');
  assert.strictEqual(headers['content-range'], 'bytes 0-100/2048');
  assert.strictEqual(headers['content-type'], 'audio/mpeg');
  assert.strictEqual(headers['cache-control'], 'private, max-age=3600');
  assert.strictEqual(headers['x-content-type-options'], 'nosniff');
  assert.strictEqual(headers['set-cookie'], undefined);
  assert.strictEqual(headers['content-security-policy'], undefined);
  assert.strictEqual(headers['transfer-encoding'], undefined);

  const errHeaders = buildStreamHeaders({}, 404, 'music/track_1.mp3');
  assert.strictEqual(errHeaders['cache-control'], 'no-store');

  assert.strictEqual(validateTelegramFilePath('music/track_1.mp3'), 'music/track_1.mp3');
  for (const bad of ['', '../secret', '/etc/passwd', 'music\\track.mp3', 'music/a?x=1', 'music//a.mp3']) {
    assert.throws(() => validateTelegramFilePath(bad), (err) => err.statusCode === 502);
  }
});

test('proxyTelegramFile aborts upstream request on client disconnect and rejects on stream error', async () => {
  // 1. Client disconnect destroys upstream request and resolves cleanly
  let reqDestroyed = false;
  let upstreamDestroyed = false;
  const clientRes = new EventEmitter();
  clientRes.writableEnded = false;
  clientRes.destroyed = false;
  clientRes.writeHead = () => {};

  const mockReq = new EventEmitter();
  mockReq.destroyed = false;
  mockReq.end = () => {};
  mockReq.setTimeout = () => {};
  mockReq.destroy = () => { reqDestroyed = true; mockReq.destroyed = true; };

  const disconnectPromise = proxyTelegramFile({
    token: 'tok',
    filePath: 'music/song.mp3',
    res: clientRes,
    requestFn: (_url, _opts, cb) => {
      const upstream = new EventEmitter();
      upstream.statusCode = 200;
      upstream.headers = {};
      upstream.destroyed = false;
      upstream.pipe = () => {};
      upstream.destroy = () => { upstreamDestroyed = true; upstream.destroyed = true; };
      queueMicrotask(() => {
        cb(upstream);
        clientRes.emit('close');
      });
      return mockReq;
    }
  });
  await disconnectPromise;
  assert.strictEqual(reqDestroyed, true);
  assert.strictEqual(upstreamDestroyed, true);

  // 2. Upstream response error rejects cleanly and destroys response
  let resDestroyedErr = null;
  const clientRes2 = new EventEmitter();
  clientRes2.writableEnded = false;
  clientRes2.destroyed = false;
  clientRes2.writeHead = () => {};
  clientRes2.destroy = (err) => { resDestroyedErr = err; };

  const mockReq2 = new EventEmitter();
  mockReq2.destroyed = false;
  mockReq2.end = () => {};
  mockReq2.setTimeout = () => {};
  mockReq2.destroy = () => { mockReq2.destroyed = true; };

  await assert.rejects(
    proxyTelegramFile({
      token: 'tok',
      filePath: 'music/song.mp3',
      res: clientRes2,
      requestFn: (_url, _opts, cb) => {
        const upstream = new EventEmitter();
        upstream.statusCode = 200;
        upstream.headers = {};
        upstream.destroyed = false;
        upstream.pipe = () => {};
        upstream.destroy = () => { upstream.destroyed = true; };
        queueMicrotask(() => {
          cb(upstream);
          upstream.emit('error', new Error('upstream reset'));
        });
        return mockReq2;
      }
    }),
    /upstream reset/
  );
  assert.match(resDestroyedErr?.message || '', /upstream reset/);
});

test('stream handler - caches Telegram file_path across HEAD, GET, and Range requests', async (t) => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  let getFileCalls = 0;
  const streamedRequests = [];

  t.after(() => {
    clearTelegramFileCache();
    resetCatalogCacheForTest();
    globalThis.fetch = originalFetch;
    process.env = originalEnv;
  });

  clearTelegramFileCache();
  resetCatalogCacheForTest();
  process.env.TELEGRAM_BOT_TOKEN = 'stream_cache_token';
  process.env.UPSTASH_REDIS_REST_URL = 'https://mock-upstash.io';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-redis-token';

  globalThis.fetch = setupCatalogFetch(['cache_track_12345'], async () => {
    getFileCalls++;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        result: {
          file_id: 'cache_track_12345',
          file_path: 'music/song.m4a',
          file_size: 4096
        }
      })
    };
  });

  const mockHttpsRequest = createMockHttpsRequest((url, options) => {
    streamedRequests.push({ pathname: url.pathname, range: options.headers?.Range });
    return {
      statusCode: options.headers?.Range ? 206 : 200,
      headers: { 'content-type': 'application/octet-stream' },
      body: 'audio-chunk'
    };
  });

  // 1. HEAD populates cache and returns rich metadata
  const headRes = createMockStreamRes();
  await handler({ method: 'HEAD', query: { file_id: 'cache_track_12345' } }, headRes, { httpsRequest: mockHttpsRequest });
  assert.strictEqual(headRes.statusCode, 200);
  assert.strictEqual(headRes.headers['accept-ranges'], 'bytes');
  assert.strictEqual(headRes.headers['content-type'], 'audio/mp4');
  assert.strictEqual(headRes.headers['content-length'], '4096');
  assert.strictEqual(headRes.headers['x-content-type-options'], 'nosniff');
  assert.strictEqual(getFileCalls, 1);

  // 2. Initial GET reuses cached file_path (no extra getFile call)
  const getRes = createMockStreamRes();
  await handler(
    { method: 'GET', query: { file_id: 'cache_track_12345' }, headers: {} },
    getRes,
    { httpsRequest: mockHttpsRequest }
  );
  assert.strictEqual(getRes.statusCode, 200);
  assert.strictEqual(getRes.headers['content-type'], 'audio/mp4');
  assert.strictEqual(getRes.getBufferedBody(), 'audio-chunk');
  assert.strictEqual(getFileCalls, 1);

  // 3. Subsequent seek Range GET also reuses cached file_path
  const seekRes = createMockStreamRes();
  await handler(
    { method: 'GET', query: { file_id: 'cache_track_12345' }, headers: { range: 'bytes=1024-2047' } },
    seekRes,
    { httpsRequest: mockHttpsRequest }
  );
  assert.strictEqual(seekRes.statusCode, 206);
  assert.strictEqual(getFileCalls, 1);
  assert.deepStrictEqual(streamedRequests, [
    { pathname: '/file/botstream_cache_token/music/song.m4a', range: undefined },
    { pathname: '/file/botstream_cache_token/music/song.m4a', range: 'bytes=1024-2047' }
  ]);
});

test('stream handler - deduplicates concurrent getFile calls (single-flight)', async (t) => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  let getFileCalls = 0;

  t.after(() => {
    clearTelegramFileCache();
    resetCatalogCacheForTest();
    globalThis.fetch = originalFetch;
    process.env = originalEnv;
  });

  clearTelegramFileCache();
  resetCatalogCacheForTest();
  process.env.TELEGRAM_BOT_TOKEN = 'single_flight_token';
  process.env.UPSTASH_REDIS_REST_URL = 'https://mock-upstash.io';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-redis-token';

  globalThis.fetch = setupCatalogFetch(['concurrent_track_123'], async () => {
    getFileCalls++;
    await new Promise((r) => setTimeout(r, 20));
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        result: {
          file_id: 'concurrent_track_123',
          file_path: 'music/concurrent.mp3',
          file_size: 2048
        }
      })
    };
  });

  const mockHttpsRequest = createMockHttpsRequest(() => ({
    statusCode: 200,
    headers: { 'content-type': 'audio/mpeg' },
    body: 'ok'
  }));

  const responses = [createMockStreamRes(), createMockStreamRes(), createMockStreamRes()];
  await Promise.all([
    handler({ method: 'GET', query: { file_id: 'concurrent_track_123' }, headers: { range: 'bytes=0-1' } }, responses[0], { httpsRequest: mockHttpsRequest }),
    handler({ method: 'GET', query: { file_id: 'concurrent_track_123' }, headers: {} }, responses[1], { httpsRequest: mockHttpsRequest }),
    handler({ method: 'HEAD', query: { file_id: 'concurrent_track_123' } }, responses[2], { httpsRequest: mockHttpsRequest })
  ]);

  assert.strictEqual(getFileCalls, 1, 'Concurrent requests for the same file_id must share one getFile call');
  assert.strictEqual(responses[0].getBufferedBody(), 'ok');
  assert.strictEqual(responses[1].getBufferedBody(), 'ok');
  assert.strictEqual(responses[2].statusCode, 200);
});

test('stream handler - evicts stale cached file_path on 404 and retries getFile once', async (t) => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  let getFileCalls = 0;

  t.after(() => {
    clearTelegramFileCache();
    resetCatalogCacheForTest();
    globalThis.fetch = originalFetch;
    process.env = originalEnv;
  });

  clearTelegramFileCache();
  resetCatalogCacheForTest();
  process.env.TELEGRAM_BOT_TOKEN = 'stale_retry_token';
  process.env.UPSTASH_REDIS_REST_URL = 'https://mock-upstash.io';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-redis-token';

  globalThis.fetch = setupCatalogFetch(['stale_track_12345'], async () => {
    getFileCalls++;
    const filePath = getFileCalls === 1 ? 'music/expired.mp3' : 'music/fresh.mp3';
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        result: {
          file_id: 'stale_track_12345',
          file_path: filePath,
          file_size: 1024
        }
      })
    };
  });

  const mockHttpsRequest = createMockHttpsRequest((url) => {
    if (url.pathname.endsWith('music/expired.mp3')) {
      return { statusCode: 404, headers: {}, body: 'Not Found' };
    }
    return { statusCode: 200, headers: { 'content-type': 'audio/mpeg' }, body: 'fresh-audio' };
  });

  // Prime cache via HEAD (caches music/expired.mp3)
  const headRes = createMockStreamRes();
  await handler({ method: 'HEAD', query: { file_id: 'stale_track_12345' } }, headRes, { httpsRequest: mockHttpsRequest });
  assert.strictEqual(getFileCalls, 1);

  // GET hits expired.mp3 -> 404 -> evicts & retries -> streams fresh.mp3 with 200
  const getRes = createMockStreamRes();
  await handler({ method: 'GET', query: { file_id: 'stale_track_12345' }, headers: {} }, getRes, { httpsRequest: mockHttpsRequest });
  assert.strictEqual(getFileCalls, 2);
  assert.strictEqual(getRes.statusCode, 200);
  assert.strictEqual(getRes.getBufferedBody(), 'fresh-audio');
});

test('getCachedTelegramFile - enforces TTL expiration and LRU maxEntries eviction', async (t) => {
  t.after(() => clearTelegramFileCache());

  let fakeNow = 1000;
  let fetches = 0;
  const fetcher = (id) => async () => ({ file_path: `music/${id}.mp3`, fetchNum: ++fetches });

  // Populate A then B with maxEntries=2
  const firstA = await getCachedTelegramFile('t', 'file_a_12345', fetcher('a'), { ttlMs: 500, maxEntries: 2, now: () => fakeNow });
  assert.strictEqual(firstA.fromCache, false);
  await getCachedTelegramFile('t', 'file_b_12345', fetcher('b'), { ttlMs: 500, maxEntries: 2, now: () => fakeNow });

  // Touch A so B becomes least recently used
  const hitA = await getCachedTelegramFile('t', 'file_a_12345', fetcher('a'), { ttlMs: 500, maxEntries: 2, now: () => fakeNow });
  assert.strictEqual(hitA.fromCache, true);

  // Insert C -> evicts B, keeps A
  await getCachedTelegramFile('t', 'file_c_12345', fetcher('c'), { ttlMs: 500, maxEntries: 2, now: () => fakeNow });
  const stillHitA = await getCachedTelegramFile('t', 'file_a_12345', fetcher('a'), { ttlMs: 500, maxEntries: 2, now: () => fakeNow });
  assert.strictEqual(stillHitA.fromCache, true);
  const missB = await getCachedTelegramFile('t', 'file_b_12345', fetcher('b'), { ttlMs: 500, maxEntries: 2, now: () => fakeNow });
  assert.strictEqual(missB.fromCache, false);

  // Advance clock past TTL -> expires
  fakeNow += 600;
  const expiredB = await getCachedTelegramFile('t', 'file_b_12345', fetcher('b'), { ttlMs: 500, maxEntries: 2, now: () => fakeNow });
  assert.strictEqual(expiredB.fromCache, false);
});

test('stream handler - uses persistent keepAlive https.Agent and rejects upstream >=400 errors before writing audio headers', async (t) => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  let capturedOptions = null;

  t.after(() => {
    clearTelegramFileCache();
    resetCatalogCacheForTest();
    globalThis.fetch = originalFetch;
    process.env = originalEnv;
  });

  clearTelegramFileCache();
  resetCatalogCacheForTest();
  process.env.TELEGRAM_BOT_TOKEN = 'upstream_status_token';
  process.env.UPSTASH_REDIS_REST_URL = 'https://mock-upstash.io';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-redis-token';

  globalThis.fetch = setupCatalogFetch(['upstream_err_12345'], async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      ok: true,
      result: {
        file_id: 'upstream_err_12345',
        file_path: 'music/broken.mp3',
        file_size: 1024
      }
    })
  }));

  const mockHttpsRequest = createMockHttpsRequest((_url, options) => {
    capturedOptions = options;
    return { statusCode: 503, headers: { 'content-type': 'text/html' }, body: '<html>Unavailable</html>' };
  });

  const res = createMockStreamRes();
  await handler({ method: 'GET', query: { file_id: 'upstream_err_12345' }, headers: {} }, res, { httpsRequest: mockHttpsRequest });

  assert.strictEqual(capturedOptions.agent, telegramHttpsAgent);
  assert.strictEqual(capturedOptions.agent.keepAlive, true);
  assert.strictEqual(res.statusCode, 502);
  assert.strictEqual(res.headers['cache-control'], 'no-store');
  assert.strictEqual(res.headers['content-type'], undefined);
  assert.match(res.body.error, /status 503/);
});

test('stream handler - aborts upstream request and response on premature client disconnect', async (t) => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  t.after(() => {
    clearTelegramFileCache();
    resetCatalogCacheForTest();
    globalThis.fetch = originalFetch;
    process.env = originalEnv;
  });

  clearTelegramFileCache();
  resetCatalogCacheForTest();
  process.env.TELEGRAM_BOT_TOKEN = 'disconnect_token';
  process.env.UPSTASH_REDIS_REST_URL = 'https://mock-upstash.io';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-redis-token';

  globalThis.fetch = setupCatalogFetch(['disconnect_track_123'], async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      ok: true,
      result: {
        file_id: 'disconnect_track_123',
        file_path: 'music/long.mp3'
      }
    })
  }));

  let upstreamReqDestroyed = false;
  let upstreamResDestroyed = false;

  const hangingHttpsRequest = (_url, _options, cb) => {
    const req = new PassThrough();
    req.destroy = () => { upstreamReqDestroyed = true; };
    req.end = () => {
      const upstream = new PassThrough();
      upstream.statusCode = 200;
      upstream.headers = { 'content-type': 'audio/mpeg' };
      const origDestroy = upstream.destroy.bind(upstream);
      upstream.destroy = () => {
        upstreamResDestroyed = true;
        return origDestroy();
      };
      queueMicrotask(() => {
        cb(upstream);
        upstream.write('first-chunk');
      });
    };
    return req;
  };

  const res = createMockStreamRes();
  const handlerPromise = handler(
    { method: 'GET', query: { file_id: 'disconnect_track_123' }, headers: {} },
    res,
    { httpsRequest: hangingHttpsRequest }
  );

  await new Promise((r) => setTimeout(r, 15));
  res.emit('close');
  await handlerPromise;

  assert.strictEqual(upstreamReqDestroyed, true, 'Upstream request must be destroyed on client disconnect');
  assert.strictEqual(upstreamResDestroyed, true, 'Upstream response must be destroyed on client disconnect');
});

test('stream handler - returns 504 on upstream stream timeout and getTelegramFile timeout', async (t) => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  t.after(() => {
    clearTelegramFileCache();
    resetCatalogCacheForTest();
    globalThis.fetch = originalFetch;
    process.env = originalEnv;
  });

  // 1. getFile AbortSignal timeout -> 504
  globalThis.fetch = async () => {
    const err = new Error('The operation was aborted due to timeout');
    err.name = 'TimeoutError';
    throw err;
  };
  await assert.rejects(
    async () => getTelegramFile('fake-token', 'timeout_file_123', { timeoutMs: 10 }),
    (err) => {
      assert.strictEqual(err.statusCode, 504);
      assert.match(err.message, /timed out/i);
      return true;
    }
  );

  // 2. Upstream CDN stream timeout -> 504
  clearTelegramFileCache();
  resetCatalogCacheForTest();
  process.env.TELEGRAM_BOT_TOKEN = 'stream_timeout_token';
  process.env.UPSTASH_REDIS_REST_URL = 'https://mock-upstash.io';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-redis-token';

  globalThis.fetch = setupCatalogFetch(['stream_timeout_123'], async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      ok: true,
      result: {
        file_id: 'stream_timeout_123',
        file_path: 'music/stalled.mp3'
      }
    })
  }));

  let destroyedOnTimeout = false;
  const stalledHttpsRequest = (_url, _options, _cb) => {
    const req = new PassThrough();
    req.setTimeout = (ms) => {
      setTimeout(() => req.emit('timeout'), ms);
    };
    req.destroy = () => { destroyedOnTimeout = true; };
    req.end = () => {};
    return req;
  };

  const res = createMockStreamRes();
  await handler(
    { method: 'GET', query: { file_id: 'stream_timeout_123' }, headers: {} },
    res,
    { httpsRequest: stalledHttpsRequest, timeoutMs: 15 }
  );

  assert.strictEqual(destroyedOnTimeout, true);
  assert.strictEqual(res.statusCode, 504);
  assert.match(res.body.error, /timed out/i);
});
