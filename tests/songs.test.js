import test from 'node:test';
import assert from 'node:assert';
import handler, { normalizeChannelId, isExpectedChannel, trimExtension } from '../api/songs.js';

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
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
    }
  };
  return res;
}

test('normalizeChannelId', (t) => {
  assert.strictEqual(normalizeChannelId(''), '');
  assert.strictEqual(normalizeChannelId('  '), '');
  assert.strictEqual(normalizeChannelId(null), '');
  assert.strictEqual(normalizeChannelId(undefined), '');
  assert.strictEqual(normalizeChannelId(123), '123');
  assert.strictEqual(normalizeChannelId(' 123 '), '123');
  assert.strictEqual(normalizeChannelId('-1001234567890'), '-1001234567890');
  assert.strictEqual(normalizeChannelId(' -1001234567890  '), '-1001234567890');
  assert.strictEqual(normalizeChannelId('@my_channel'), '@my_channel');
  assert.strictEqual(normalizeChannelId('  @my_channel '), '@my_channel');
});

test('isExpectedChannel', (t) => {
  // Returns true when expectedChannelId is not set / empty / whitespace
  assert.strictEqual(isExpectedChannel({ id: -100123 }, ''), true);
  assert.strictEqual(isExpectedChannel({ id: -100123 }, null), true);
  assert.strictEqual(isExpectedChannel({ id: -100123 }, undefined), true);
  assert.strictEqual(isExpectedChannel(null, ''), true);

  // Match by numeric chat id
  assert.strictEqual(isExpectedChannel({ id: -1001234567890 }, '-1001234567890'), true);
  assert.strictEqual(isExpectedChannel({ id: -1001234567890 }, ' -1001234567890 '), true);
  assert.strictEqual(isExpectedChannel({ id: '-1001234567890' }, '-1001234567890'), true);

  // Match by @username (case-insensitive)
  assert.strictEqual(isExpectedChannel({ username: 'my_channel' }, '@my_channel'), true);
  assert.strictEqual(isExpectedChannel({ username: 'MY_CHANNEL' }, '@my_channel'), true);
  assert.strictEqual(isExpectedChannel({ username: 'my_channel' }, '@MY_CHANNEL'), true);
  assert.strictEqual(isExpectedChannel({ username: 'my_channel' }, '  @my_channel  '), true);

  // Mismatches
  assert.strictEqual(isExpectedChannel({ id: -100123, username: 'other_channel' }, '-100999'), false);
  assert.strictEqual(isExpectedChannel({ id: -100123, username: 'other_channel' }, '@my_channel'), false);

  // Handles nullish or missing chat objects gracefully when expectedChannelId is present
  assert.strictEqual(isExpectedChannel(null, '-100123'), false);
  assert.strictEqual(isExpectedChannel(undefined, '-100123'), false);
  assert.strictEqual(isExpectedChannel({}, '-100123'), false);
});

test('trimExtension', (t) => {
  // Removes extension and replaces underscores/hyphens with spaces
  assert.strictEqual(trimExtension('song.mp3'), 'song');
  assert.strictEqual(trimExtension('track_title_01.flac'), 'track title 01');
  assert.strictEqual(trimExtension('artist-name---song.wav'), 'artist name song');
  assert.strictEqual(trimExtension('my_cool-track_name.ogg'), 'my cool track name');

  // Handles multiple dots in filename
  assert.strictEqual(trimExtension('track.v1.0.mp3'), 'track.v1.0');

  // Handles filenames without extension
  assert.strictEqual(trimExtension('no_extension'), 'no extension');
  assert.strictEqual(trimExtension('simple-file'), 'simple file');

  // Handles edge cases: empty strings, nullish defaults, whitespace
  assert.strictEqual(trimExtension(''), '');
  assert.strictEqual(trimExtension(), '');
  assert.strictEqual(trimExtension('   spaced_file.mp3   '), 'spaced file');
  assert.strictEqual(trimExtension('---___'), '');
});

test('handler - HTTP method validation', async (t) => {
  const req = { method: 'POST' };
  const res = createMockRes();

  await handler(req, res);

  assert.strictEqual(res.statusCode, 405);
  assert.strictEqual(res.headers['allow'], 'GET');
  assert.deepStrictEqual(res.body, { error: 'Method not allowed.' });
});

test('handler - refresh uses atomic NX PX lock, returns JSON object contract, respects cooldown, and supports optional REFRESH_SECRET', async (t) => {
  const originalFetch = globalThis.fetch;
  const originalBotToken = process.env.TELEGRAM_BOT_TOKEN;
  const originalChannelId = process.env.TELEGRAM_CHANNEL_ID;
  const originalRedisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const originalRedisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  const originalRefreshSecret = process.env.REFRESH_SECRET;

  process.env.TELEGRAM_BOT_TOKEN = 'mock-bot-token';
  process.env.TELEGRAM_CHANNEL_ID = 'mock-channel';
  process.env.UPSTASH_REDIS_REST_URL = 'https://mock.upstash.io';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-redis-token';
  delete process.env.REFRESH_SECRET;

  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalBotToken) process.env.TELEGRAM_BOT_TOKEN = originalBotToken; else delete process.env.TELEGRAM_BOT_TOKEN;
    if (originalChannelId) process.env.TELEGRAM_CHANNEL_ID = originalChannelId; else delete process.env.TELEGRAM_CHANNEL_ID;
    if (originalRedisUrl) process.env.UPSTASH_REDIS_REST_URL = originalRedisUrl; else delete process.env.UPSTASH_REDIS_REST_URL;
    if (originalRedisToken) process.env.UPSTASH_REDIS_REST_TOKEN = originalRedisToken; else delete process.env.UPSTASH_REDIS_REST_TOKEN;
    if (originalRefreshSecret) process.env.REFRESH_SECRET = originalRefreshSecret; else delete process.env.REFRESH_SECRET;
  });

  let mockLockValue = null;
  let mockCatalog = [{ file_id: 's1', title: 'Song 1', performer: 'Artist 1', duration: 100 }];
  let telegramCalled = false;
  let telegramShouldFail = false;
  let evalReleased = false;
  let multiExecCalled = false;

  globalThis.fetch = async (url, options = {}) => {
    const urlString = String(url);

    // Mock Upstash calls
    if (urlString.includes('mock.upstash.io')) {
      const body = JSON.parse(options.body || '[]');

      if (urlString.endsWith('/multi-exec')) {
        multiExecCalled = true;
        for (const cmd of body) {
          if (cmd[1] === 'murex:catalog') mockCatalog = JSON.parse(cmd[2]);
        }
        return { ok: true, json: async () => body.map(() => ({ result: 'OK' })) };
      }

      const command = body[0];
      const key = body[1];

      if (command === 'GET') {
        if (key === 'murex:catalog') {
          return { ok: true, json: async () => ({ result: JSON.stringify(mockCatalog) }) };
        }
        if (key === 'murex:offset') {
          return { ok: true, json: async () => ({ result: '0' }) };
        }
      }
      if (command === 'SET' && key === 'murex:refresh:lastrun') {
        if (body[3] === 'NX' && mockLockValue !== null) {
          return { ok: true, json: async () => ({ result: null }) };
        }
        mockLockValue = body[2];
        return { ok: true, json: async () => ({ result: 'OK' }) };
      }
      if (command === 'EVAL' && body[3] === 'murex:refresh:lastrun') {
        if (mockLockValue === body[4]) {
          mockLockValue = null;
          evalReleased = true;
          return { ok: true, json: async () => ({ result: 1 }) };
        }
        return { ok: true, json: async () => ({ result: 0 }) };
      }
    }

    // Mock Telegram getUpdates calls
    if (urlString.includes('api.telegram.org')) {
      telegramCalled = true;
      if (telegramShouldFail) {
        return { ok: false, status: 502, json: async () => ({ ok: false, description: 'Bad Gateway' }) };
      }
      return {
        ok: true,
        json: async () => ({ ok: true, result: [] })
      };
    }

    return { ok: false, status: 404, json: async () => ({}) };
  };

  // 1. Initial refresh call with no REFRESH_SECRET -> acquires lock, runs sync, returns object { songs, throttled: false, truncated: false }
  {
    telegramCalled = false;
    const req = { method: 'GET', query: { refresh: '1' }, headers: {} };
    const res = createMockRes();

    await handler(req, res);

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(telegramCalled, true);
    assert.strictEqual(res.headers['cache-control'], 'no-store');
    assert.strictEqual(res.headers['x-throttled'], 'false');
    assert.strictEqual(Array.isArray(res.body.songs), true);
    assert.strictEqual(res.body.throttled, false);
    assert.strictEqual(res.body.truncated, false);
    const roundTripped = JSON.parse(JSON.stringify(res.body));
    assert.strictEqual(roundTripped.throttled, false);
    assert.ok(mockLockValue);
  }

  // 2. Second refresh call immediately after -> throttled: true, no Telegram call made
  {
    telegramCalled = false;
    const req = { method: 'GET', query: { refresh: '1' }, headers: {} };
    const res = createMockRes();

    await handler(req, res);

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(telegramCalled, false);
    assert.strictEqual(res.headers['x-throttled'], 'true');
    assert.strictEqual(res.body.throttled, true);
    assert.strictEqual(Array.isArray(res.body.songs), true);
  }

  // 3. Failed sync releases lock immediately so caller is not locked out for 30s
  {
    mockLockValue = null;
    evalReleased = false;
    telegramShouldFail = true;
    const req = { method: 'GET', query: { refresh: '1' }, headers: {} };
    const res = createMockRes();

    await handler(req, res);

    assert.strictEqual(res.statusCode, 502);
    assert.strictEqual(res.headers['cache-control'], 'no-store');
    assert.strictEqual(evalReleased, true, 'Failed sync must release refresh lock via compare-and-delete');
    assert.strictEqual(mockLockValue, null);
    telegramShouldFail = false;
  }

  // 4. Optional REFRESH_SECRET enforces Bearer auth when configured
  {
    process.env.REFRESH_SECRET = 'super-secret-token';
    const resNoAuth = createMockRes();
    await handler({ method: 'GET', query: { refresh: '1' }, headers: {} }, resNoAuth);
    assert.strictEqual(resNoAuth.statusCode, 401);
    assert.strictEqual(resNoAuth.headers['cache-control'], 'no-store');

    const resWrongAuth = createMockRes();
    await handler({ method: 'GET', query: { refresh: '1' }, headers: { authorization: 'Bearer wrong' } }, resWrongAuth);
    assert.strictEqual(resWrongAuth.statusCode, 401);

    const resOkAuth = createMockRes();
    await handler({ method: 'GET', query: { refresh: '1' }, headers: { authorization: 'Bearer super-secret-token' } }, resOkAuth);
    assert.strictEqual(resOkAuth.statusCode, 200);
    assert.strictEqual(resOkAuth.body.throttled, false);
    delete process.env.REFRESH_SECRET;
  }

  // 5. Normal GET /api/songs -> returns array with shorter cache headers and stable file_unique_id
  {
    telegramCalled = false;
    const req = { method: 'GET', query: {}, headers: {} };
    const res = createMockRes();

    await handler(req, res);

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(telegramCalled, false);
    assert.strictEqual(Array.isArray(res.body), true);
    assert.strictEqual(res.headers['cache-control'], 'public, s-maxage=60, stale-while-revalidate=120');
    assert.strictEqual(res.body[0].file_unique_id, 's1');
  }

  // 6. Bounded pagination caps getUpdates at 10 pages and flags truncated: true
  {
    mockLockValue = null;
    multiExecCalled = false;
    let pageCalls = 0;
    const baseFetch = globalThis.fetch;
    globalThis.fetch = async (url, options = {}) => {
      if (String(url).includes('api.telegram.org')) {
        pageCalls++;
        const updates = Array.from({ length: 100 }, (_, i) => ({
          update_id: (pageCalls - 1) * 100 + i + 1,
          channel_post: {
            chat: { id: 'mock-channel' },
            message_id: i + 1,
            date: 1700000000 + i,
            audio: {
              file_id: `file_${pageCalls}_${i}_12345`,
              file_unique_id: `uniq_${pageCalls}_${i}`,
              title: `Song ${pageCalls}-${i}`,
              performer: 'Artist',
              duration: 120
            }
          }
        }));
        return { ok: true, json: async () => ({ ok: true, result: updates }) };
      }
      return baseFetch(url, options);
    };

    const res = createMockRes();
    await handler({ method: 'GET', query: { refresh: '1' }, headers: {} }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(pageCalls, 10, 'getUpdates loop must stop at MAX_UPDATE_PAGES (10)');
    assert.strictEqual(res.body.truncated, true);
    assert.strictEqual(multiExecCalled, true, 'sync batches must commit via /multi-exec');
  }
});
