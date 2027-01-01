import test from 'node:test';
import assert from 'node:assert';
import { EventEmitter } from 'node:events';
import streamHandler, { validateFileId, getTelegramFile, buildStreamHeaders } from '../api/stream.js';
import { resetCatalogCacheForTest } from '../api/_lib/catalogStore.js';
import { validateTelegramFilePath, proxyTelegramFile } from '../api/_lib/telegram.js';

test('validateFileId - valid file IDs', (t) => {
  // Valid alphanumeric and hyphenated strings between 10 and 512 characters
  assert.doesNotThrow(() => validateFileId('1234567890'));
  assert.doesNotThrow(() => validateFileId('A_valid_telegram_file_id-1234567890'));
  assert.doesNotThrow(() => validateFileId('a'.repeat(10)));
  assert.doesNotThrow(() => validateFileId('a'.repeat(512)));
});

test('validateFileId - missing or non-string file IDs', (t) => {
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

test('validateFileId - invalid string formats or lengths', (t) => {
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

  const makeRes = () => ({
    statusCode: 200,
    headers: {},
    body: null,
    ended: false,
    headersSent: false,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    json(d) { this.body = d; return this; },
    end() { this.ended = true; return this; }
  });

  try {
    resetCatalogCacheForTest();
    process.env.TELEGRAM_BOT_TOKEN = 'test_token';
    process.env.UPSTASH_REDIS_REST_URL = 'https://mock-upstash.io';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-redis-token';

    globalThis.fetch = async (url, options = {}) => {
      if (String(url).includes('mock-upstash.io')) {
        const body = JSON.parse(options.body || '[]');
        if (body[1] === 'murex:catalog') {
          return {
            ok: true,
            status: 200,
            json: async () => ({ result: JSON.stringify([{ file_id: 'allowed_audio_12345' }]) })
          };
        }
        return { ok: true, status: 200, json: async () => ({ result: '0' }) };
      }
      telegramCalled = true;
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, result: { file_path: 'music/song.mp3', file_size: 987654 } })
      };
    };

    const res404 = makeRes();
    await streamHandler({ method: 'GET', query: { file_id: 'blocked_audio_12345' }, headers: {} }, res404);
    assert.strictEqual(res404.statusCode, 404);
    assert.strictEqual(res404.headers['cache-control'], 'no-store');
    assert.strictEqual(telegramCalled, false);

    const resHead = makeRes();
    await streamHandler({ method: 'HEAD', query: { file_id: 'allowed_audio_12345' }, headers: {} }, resHead);
    assert.strictEqual(resHead.statusCode, 200);
    assert.strictEqual(resHead.headers['accept-ranges'], 'bytes');
    assert.strictEqual(resHead.headers['content-type'], 'audio/mpeg');
    assert.strictEqual(resHead.headers['content-length'], '987654');
    assert.strictEqual(resHead.headers['x-content-type-options'], 'nosniff');
    assert.strictEqual(resHead.ended, true);
  } finally {
    process.env = originalEnv;
    globalThis.fetch = originalFetch;
    resetCatalogCacheForTest();
  }
});

test('buildStreamHeaders allowlists headers and validateTelegramFilePath rejects traversal', () => {
  const headers = buildStreamHeaders({
    'content-length': '2048',
    'content-range': 'bytes 0-100/2048',
    'set-cookie': 'secret=1',
    'content-security-policy': "default-src 'none'",
    'transfer-encoding': 'chunked'
  }, 206);
  assert.strictEqual(headers['content-length'], '2048');
  assert.strictEqual(headers['content-range'], 'bytes 0-100/2048');
  assert.strictEqual(headers['cache-control'], 'private, max-age=3600');
  assert.strictEqual(headers['x-content-type-options'], 'nosniff');
  assert.strictEqual(headers['set-cookie'], undefined);
  assert.strictEqual(headers['content-security-policy'], undefined);
  assert.strictEqual(headers['transfer-encoding'], undefined);

  const errHeaders = buildStreamHeaders({}, 404);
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
    requestFn: (url, opts, cb) => {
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
      requestFn: (url, opts, cb) => {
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
