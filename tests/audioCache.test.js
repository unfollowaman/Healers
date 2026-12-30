import test from 'node:test';
import assert from 'node:assert';
import { createAudioCache, getSongCacheKey } from '../js/audio-cache.js';

function createMockMemoryCaches() {
  const stores = new Map();
  return {
    stores,
    async open(name) {
      if (!stores.has(name)) {
        stores.set(name, new Map());
      }
      const map = stores.get(name);
      return {
        async match(req) {
          return map.get(String(req)) || undefined;
        },
        async put(req, response) {
          map.set(String(req), response);
        },
        async delete(req) {
          return map.delete(String(req));
        }
      };
    },
    async delete(name) {
      return stores.delete(name);
    }
  };
}

function createMockStorage() {
  const data = new Map();
  return {
    getItem(k) { return data.has(k) ? data.get(k) : null; },
    setItem(k, v) { data.set(k, String(v)); },
    removeItem(k) { data.delete(k); }
  };
}

function createMockUrlApi() {
  let seq = 0;
  const activeUrls = new Set();
  const revokedUrls = [];
  return {
    activeUrls,
    revokedUrls,
    createObjectURL(blob) {
      const url = `blob:healers-test/${++seq}/${blob.size}`;
      activeUrls.add(url);
      return url;
    },
    revokeObjectURL(url) {
      activeUrls.delete(url);
      revokedUrls.push(url);
    }
  };
}

function makeFakeBlob(bytes, type = 'audio/mpeg') {
  return { size: bytes, type };
}

test('getSongCacheKey prefers file_unique_id and falls back to file_id', () => {
  assert.strictEqual(getSongCacheKey({ file_id: 'f1', file_unique_id: 'u1' }), 'u1');
  assert.strictEqual(getSongCacheKey({ file_id: 'f1' }), 'f1');
  assert.strictEqual(getSongCacheKey(null), '');
});

test('audioCache L1 Blob URL LRU evicts oldest entries, revokes URLs safely, and defers revoking active URL', async () => {
  const cachesMock = createMockMemoryCaches();
  const storageMock = createMockStorage();
  const urlApi = createMockUrlApi();

  let fetchCalls = 0;
  const cache = createAudioCache({
    maxBlobEntries: 2,
    maxBlobBytes: 1000,
    maxPersistentEntries: 10,
    maxPersistentBytes: 10000,
    caches: cachesMock,
    localStorage: storageMock,
    URL: urlApi,
    fetch: async () => {
      fetchCalls++;
      return {
        ok: true,
        headers: { get: () => 'audio/mpeg' },
        blob: async () => makeFakeBlob(300)
      };
    }
  });

  const s1 = { file_id: 'f1', file_unique_id: 'u1' };
  const s2 = { file_id: 'f2', file_unique_id: 'u2' };
  const s3 = { file_id: 'f3', file_unique_id: 'u3' };

  await cache.cacheSong(s1, { promoteToMemory: true });
  const url1 = cache.getMemoryPlaybackUrl(s1);
  assert.ok(url1.startsWith('blob:healers-test/'));
  cache.setActivePlaybackUrl(url1); // Currently playing u1

  await cache.cacheSong(s2, { promoteToMemory: true });
  const url2 = cache.getMemoryPlaybackUrl(s2);
  assert.ok(url2);

  // Touch s1 so s2 is LRU, then insert s3 -> s2 should be evicted & revoked immediately
  assert.strictEqual(cache.getMemoryPlaybackUrl(s1), url1);
  await cache.cacheSong(s3, { promoteToMemory: true });
  assert.strictEqual(cache.getMemoryPlaybackUrl(s2), null);
  assert.deepStrictEqual(urlApi.revokedUrls, [url2]);

  // Now s1 becomes LRU and gets evicted when s2 is promoted back from Cache API;
  // because s1 is activePlaybackUrl, revoke must be deferred until playback switches away.
  const promoted2 = await cache.resolvePlaybackUrl(s2);
  assert.strictEqual(promoted2.source, 'cache');
  assert.strictEqual(fetchCalls, 3, 's2 must be served from Cache API without extra fetch');
  assert.strictEqual(urlApi.revokedUrls.includes(url1), false, 'Must not revoke active playing Blob URL');

  cache.setActivePlaybackUrl(promoted2.url);
  assert.strictEqual(urlApi.revokedUrls.includes(url1), true, 'Deferred revoke must execute once active URL changes');
});

test('audioCache L2 Cache API keys by file_unique_id across file_id rotations and enforces byte/count limits without evicting pinned tracks', async () => {
  const cachesMock = createMockMemoryCaches();
  const storageMock = createMockStorage();
  const urlApi = createMockUrlApi();

  let fakeNow = 1000;
  const cache = createAudioCache({
    maxBlobEntries: 2,
    maxBlobBytes: 10000,
    maxPersistentEntries: 2,
    maxPersistentBytes: 1000,
    caches: cachesMock,
    localStorage: storageMock,
    URL: urlApi,
    now: () => ++fakeNow,
    fetch: async () => ({
      ok: true,
      headers: { get: () => 'audio/mp4' },
      blob: async () => makeFakeBlob(300, 'audio/mp4')
    })
  });

  // Pin u1 for offline playlist
  await cache.syncPinnedSongs([{ file_id: 'f_pin', file_unique_id: 'u_pin' }], { download: true });

  // Cache 3 unpinned tracks (maxPersistentEntries = 2, maxPersistentBytes = 1000 -> total 4x300 = 1200 > 1000)
  await cache.cacheSong({ file_id: 'f_a', file_unique_id: 'u_a' }, { promoteToMemory: false });
  await cache.cacheSong({ file_id: 'f_b', file_unique_id: 'u_b' }, { promoteToMemory: false });
  await cache.cacheSong({ file_id: 'f_c', file_unique_id: 'u_c' }, { promoteToMemory: false });

  const store = cachesMock.stores.get('healers-audio-v1');
  assert.ok(store.has('/__audio_cache__/u_pin'), 'Pinned offline track must be retained');
  assert.strictEqual(store.has('/__audio_cache__/u_a'), false, 'Oldest unpinned track u_a must be evicted');
  assert.ok(store.has('/__audio_cache__/u_b'));
  assert.ok(store.has('/__audio_cache__/u_c'));

  // File_id rotation for u_pin still hits persistent cache via stable file_unique_id
  const resolved = await cache.resolvePlaybackUrl({ file_id: 'f_pin_rotated', file_unique_id: 'u_pin' });
  assert.strictEqual(resolved.source, 'cache');
  assert.ok(resolved.url.startsWith('blob:healers-test/'));
});

test('audioCache respects saveData, rejects non-audio responses, deduplicates in-flight fetches, and aborts background downloads', async () => {
  const cachesMock = createMockMemoryCaches();
  const storageMock = createMockStorage();
  const urlApi = createMockUrlApi();

  let saveData = true;
  let fetchCalls = 0;
  let abortedSignals = 0;

  const cache = createAudioCache({
    caches: cachesMock,
    localStorage: storageMock,
    URL: urlApi,
    navigator: {
      get connection() {
        return { saveData };
      }
    },
    fetch: async (_url, opts) => {
      fetchCalls++;
      if (opts?.signal) {
        opts.signal.addEventListener('abort', () => { abortedSignals++; });
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
      if (opts?.signal?.aborted) {
        const err = new Error('Aborted');
        err.name = 'AbortError';
        throw err;
      }
      return {
        ok: true,
        headers: { get: () => 'audio/mpeg' },
        blob: async () => makeFakeBlob(250)
      };
    }
  });

  // 1. Blocked when saveData is true (unless force: true)
  const blocked = await cache.cacheSong({ file_id: 'f1', file_unique_id: 'u1' });
  assert.strictEqual(blocked, false);
  assert.strictEqual(fetchCalls, 0);

  // 2. Allowed when saveData is false + single-flight deduplication
  saveData = false;
  const [r1, r2] = await Promise.all([
    cache.cacheSong({ file_id: 'f1', file_unique_id: 'u1' }),
    cache.cacheSong({ file_id: 'f1', file_unique_id: 'u1' })
  ]);
  assert.strictEqual(r1, true);
  assert.strictEqual(r2, true);
  assert.strictEqual(fetchCalls, 1);

  // 3. abortBackgroundCaching cancels unpinned in-flight downloads both before fetch and mid-fetch
  const preFetchAbortPromise = cache.cacheSong({ file_id: 'f2', file_unique_id: 'u2' });
  cache.abortBackgroundCaching();
  assert.strictEqual(await preFetchAbortPromise, false);
  assert.strictEqual(fetchCalls, 1, 'Immediate abort must prevent starting fetch');

  const midFetchPromise = cache.cacheSong({ file_id: 'f3', file_unique_id: 'u3' });
  await new Promise((resolve) => setTimeout(resolve, 5));
  cache.abortBackgroundCaching();
  const bgResult = await midFetchPromise;
  assert.strictEqual(bgResult, false);
  assert.strictEqual(abortedSignals, 1);

  // 4. Rejects non-audio JSON error payloads
  const jsonCache = createAudioCache({
    caches: cachesMock,
    localStorage: storageMock,
    URL: urlApi,
    fetch: async () => ({
      ok: true,
      headers: { get: () => 'application/json' },
      blob: async () => makeFakeBlob(120, 'application/json')
    })
  });
  const jsonOk = await jsonCache.cacheSong({ file_id: 'f_bad', file_unique_id: 'u_bad' });
  assert.strictEqual(jsonOk, false);
});
