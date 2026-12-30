const CACHE_NAME = 'healers-audio-v1';
const CACHE_URL_PREFIX = '/__audio_cache__/';
const LRU_STORAGE_KEY = 'murex:audio_cache:lru';

export const DEFAULT_MAX_BLOB_ENTRIES = 4;
export const DEFAULT_MAX_BLOB_BYTES = 64 * 1024 * 1024; // 64 MiB in-memory Blob URLs
export const DEFAULT_MAX_PERSISTENT_ENTRIES = 25;
export const DEFAULT_MAX_PERSISTENT_BYTES = 150 * 1024 * 1024; // 150 MiB Cache API budget
const MIN_QUOTA_HEADROOM_BYTES = 50 * 1024 * 1024; // Keep at least 50 MiB free

export function getSongCacheKey(song) {
    if (!song || typeof song !== 'object') return '';
    return String(song.file_unique_id || song.file_id || '').trim();
}

function getStreamUrl(fileId) {
    return `/api/stream?file_id=${encodeURIComponent(fileId)}`;
}

function buildCacheRequestPath(key) {
    return `${CACHE_URL_PREFIX}${encodeURIComponent(key)}`;
}

function isAudioContentType(contentType = '') {
    const normalized = String(contentType).toLowerCase().split(';')[0].trim();
    if (!normalized) return true;
    if (normalized.startsWith('audio/')) return true;
    if (normalized === 'application/ogg' || normalized === 'application/octet-stream') return true;
    return false;
}

function isSaveDataActive(navigatorObj) {
    const conn = navigatorObj
        ? (navigatorObj.connection || navigatorObj.mozConnection || navigatorObj.webkitConnection)
        : null;
    return Boolean(conn && (conn.saveData || conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g'));
}

/**
 * Creates a bounded two-tier client audio cache:
 * - L1: synchronous in-memory Blob URL LRU (for instant replay/skip with zero network)
 * - L2: persistent Cache API store bounded by entry count, byte budget, and storage quota
 */
export function createAudioCache(options = {}) {
    const maxBlobEntries = Number.isFinite(options.maxBlobEntries) && options.maxBlobEntries > 0
        ? options.maxBlobEntries
        : DEFAULT_MAX_BLOB_ENTRIES;
    const maxBlobBytes = Number.isFinite(options.maxBlobBytes) && options.maxBlobBytes > 0
        ? options.maxBlobBytes
        : DEFAULT_MAX_BLOB_BYTES;
    const maxPersistentEntries = Number.isFinite(options.maxPersistentEntries) && options.maxPersistentEntries > 0
        ? options.maxPersistentEntries
        : DEFAULT_MAX_PERSISTENT_ENTRIES;
    const maxPersistentBytes = Number.isFinite(options.maxPersistentBytes) && options.maxPersistentBytes > 0
        ? options.maxPersistentBytes
        : DEFAULT_MAX_PERSISTENT_BYTES;

    const getCaches = () => (options.caches !== undefined
        ? options.caches
        : (typeof globalThis !== 'undefined' && globalThis.caches ? globalThis.caches : null));
    const getFetch = () => (options.fetch !== undefined
        ? options.fetch
        : (typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function' ? globalThis.fetch : null));
    const getUrlApi = () => (options.URL !== undefined
        ? options.URL
        : (typeof globalThis !== 'undefined' && globalThis.URL ? globalThis.URL : null));
    const getStorage = () => (options.localStorage !== undefined
        ? options.localStorage
        : (typeof localStorage !== 'undefined' ? localStorage : null));
    const getNavigator = () => (options.navigator !== undefined
        ? options.navigator
        : (typeof navigator !== 'undefined' ? navigator : null));
    const now = typeof options.now === 'function' ? options.now : Date.now;

    // L1: key -> { key, blobUrl, size, contentType }
    const memoryLru = new Map();
    let memoryBytes = 0;
    let activePlaybackUrl = null;
    const pendingRevokeUrls = new Set();

    // Active background downloads: key -> { controller, promise, pinned }
    const inFlight = new Map();
    const pinnedKeys = new Set();

    function revokeUrlSafely(url) {
        if (!url) return;
        if (url === activePlaybackUrl) {
            pendingRevokeUrls.add(url);
            return;
        }
        const urlApi = getUrlApi();
        if (urlApi && typeof urlApi.revokeObjectURL === 'function') {
            try {
                urlApi.revokeObjectURL(url);
            } catch {}
        }
    }

    function setActivePlaybackUrl(url) {
        const previous = activePlaybackUrl;
        activePlaybackUrl = url || null;
        if (previous && previous !== activePlaybackUrl && pendingRevokeUrls.has(previous)) {
            pendingRevokeUrls.delete(previous);
            revokeUrlSafely(previous);
        }
    }

    function readPersistentIndex() {
        const storage = getStorage();
        if (!storage) return [];
        try {
            const raw = storage.getItem(LRU_STORAGE_KEY);
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) return [];
            return parsed.filter((item) => item && typeof item.key === 'string');
        } catch {
            return [];
        }
    }

    function writePersistentIndex(entries) {
        const storage = getStorage();
        if (!storage) return;
        try {
            storage.setItem(LRU_STORAGE_KEY, JSON.stringify(entries));
        } catch {}
    }

    function touchPersistentMeta(key, size, isPinned = pinnedKeys.has(key)) {
        const entries = readPersistentIndex().filter((item) => item.key !== key);
        entries.push({
            key,
            size: Number.isFinite(size) && size > 0 ? size : 0,
            lastUsedAt: now(),
            pinned: Boolean(isPinned)
        });
        writePersistentIndex(entries);
        return entries;
    }

    function removePersistentMeta(key) {
        const entries = readPersistentIndex().filter((item) => item.key !== key);
        writePersistentIndex(entries);
        return entries;
    }

    function evictMemoryIfNeeded(incomingSize = 0) {
        while (
            memoryLru.size > 0 &&
            (memoryLru.size >= maxBlobEntries || (memoryBytes + incomingSize > maxBlobBytes && memoryLru.size > 0))
        ) {
            const oldestKey = memoryLru.keys().next().value;
            if (oldestKey === undefined) break;
            const oldest = memoryLru.get(oldestKey);
            memoryLru.delete(oldestKey);
            memoryBytes = Math.max(0, memoryBytes - (oldest?.size || 0));
            revokeUrlSafely(oldest?.blobUrl);
        }
    }

    function putMemoryEntry(key, blob, contentType) {
        const urlApi = getUrlApi();
        if (!blob || !urlApi || typeof urlApi.createObjectURL !== 'function') {
            return null;
        }
        const size = Number.isFinite(blob.size) ? blob.size : 0;
        if (size > maxBlobBytes) {
            return null;
        }

        const existing = memoryLru.get(key);
        if (existing) {
            memoryLru.delete(key);
            memoryBytes = Math.max(0, memoryBytes - (existing.size || 0));
            revokeUrlSafely(existing.blobUrl);
        }

        evictMemoryIfNeeded(size);

        const blobUrl = urlApi.createObjectURL(blob);
        memoryLru.set(key, {
            key,
            blobUrl,
            size,
            contentType: contentType || blob.type || 'audio/mpeg'
        });
        memoryBytes += size;
        return blobUrl;
    }

    function getMemoryPlaybackUrl(song) {
        const key = getSongCacheKey(song);
        if (!key) return null;
        const entry = memoryLru.get(key);
        if (!entry) return null;
        // Touch LRU order
        memoryLru.delete(key);
        memoryLru.set(key, entry);
        return entry.blobUrl;
    }

    async function openCacheStore() {
        const cachesApi = getCaches();
        if (!cachesApi || typeof cachesApi.open !== 'function') return null;
        try {
            return await cachesApi.open(CACHE_NAME);
        } catch {
            return null;
        }
    }

    async function getEffectivePersistentByteLimit() {
        const nav = getNavigator();
        if (!nav?.storage || typeof nav.storage.estimate !== 'function') {
            return maxPersistentBytes;
        }
        try {
            const estimate = await nav.storage.estimate();
            const quota = Number(estimate?.quota);
            const usage = Number(estimate?.usage || 0);
            if (!Number.isFinite(quota) || quota <= 0) {
                return maxPersistentBytes;
            }
            const remaining = Math.max(0, quota - usage);
            if (remaining <= MIN_QUOTA_HEADROOM_BYTES) {
                return 0;
            }
            return Math.min(maxPersistentBytes, Math.floor((remaining - MIN_QUOTA_HEADROOM_BYTES) * 0.5));
        } catch {
            return maxPersistentBytes;
        }
    }

    async function enforcePersistentLimits(cache, allowPinnedEviction = false) {
        if (!cache) return;
        let entries = readPersistentIndex();
        const effectiveByteLimit = await getEffectivePersistentByteLimit();

        const countUnpinned = () => entries.filter((e) => !e.pinned && !pinnedKeys.has(e.key)).length;
        const totalBytes = () => entries.reduce((sum, e) => sum + (e.size || 0), 0);

        while (entries.length > 0 && (countUnpinned() > maxPersistentEntries || totalBytes() > effectiveByteLimit)) {
            let victimIdx = entries.findIndex((e) => !e.pinned && !pinnedKeys.has(e.key));
            if (victimIdx === -1) {
                if (!allowPinnedEviction || totalBytes() <= effectiveByteLimit) {
                    break;
                }
                victimIdx = 0;
            }
            const [victim] = entries.splice(victimIdx, 1);
            if (victim) {
                try {
                    await cache.delete(buildCacheRequestPath(victim.key));
                } catch {}
            }
        }

        writePersistentIndex(entries);
    }

    async function resolvePlaybackUrl(song) {
        const memUrl = getMemoryPlaybackUrl(song);
        if (memUrl) {
            return { url: memUrl, source: 'memory' };
        }

        const key = getSongCacheKey(song);
        if (key) {
            const cache = await openCacheStore();
            if (cache && typeof cache.match === 'function') {
                try {
                    const matched = await cache.match(buildCacheRequestPath(key));
                    if (matched && typeof matched.blob === 'function') {
                        const blob = await matched.blob();
                        if (blob && blob.size > 0) {
                            const contentType = matched.headers?.get?.('content-type') || blob.type || 'audio/mpeg';
                            touchPersistentMeta(key, blob.size, pinnedKeys.has(key));
                            const blobUrl = putMemoryEntry(key, blob, contentType);
                            if (blobUrl) {
                                return { url: blobUrl, source: 'cache' };
                            }
                        }
                    }
                } catch {}
            }
        }

        if (!song?.file_id) {
            return { url: '', source: 'none' };
        }
        return { url: getStreamUrl(song.file_id), source: 'network' };
    }

    async function promotePersistentToMemory(song) {
        const existingMem = getMemoryPlaybackUrl(song);
        if (existingMem) return existingMem;

        const key = getSongCacheKey(song);
        if (!key) return null;
        const cache = await openCacheStore();
        if (!cache || typeof cache.match !== 'function') return null;

        try {
            const matched = await cache.match(buildCacheRequestPath(key));
            if (!matched || typeof matched.blob !== 'function') return null;
            const blob = await matched.blob();
            if (!blob || blob.size <= 0) return null;
            const contentType = matched.headers?.get?.('content-type') || blob.type || 'audio/mpeg';
            return putMemoryEntry(key, blob, contentType);
        } catch {
            return null;
        }
    }

    function cacheSong(song, opts = {}) {
        const key = getSongCacheKey(song);
        if (!key || !song?.file_id) return Promise.resolve(false);

        const force = Boolean(opts.force);
        const pinned = Boolean(opts.pinned || pinnedKeys.has(key));
        if (pinned) {
            pinnedKeys.add(key);
        }

        if (!force && !pinned && isSaveDataActive(getNavigator())) {
            return Promise.resolve(false);
        }

        // Fast-path: already in L1 memory
        if (getMemoryPlaybackUrl(song)) {
            if (pinned) {
                const mem = memoryLru.get(key);
                if (mem) touchPersistentMeta(key, mem.size, true);
            }
            return Promise.resolve(true);
        }

        // Single-flight deduplication (registered synchronously before any await)
        const existingFlight = inFlight.get(key);
        if (existingFlight) {
            if (pinned) existingFlight.pinned = true;
            return existingFlight.promise;
        }

        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const flight = { controller, pinned, aborted: false, promise: null };

        flight.promise = (async () => {
            try {
                const cache = await openCacheStore();
                if (flight.aborted || controller?.signal?.aborted) return false;

                if (cache && typeof cache.match === 'function') {
                    try {
                        const existing = await cache.match(buildCacheRequestPath(key));
                        if (flight.aborted || controller?.signal?.aborted) return false;
                        if (existing) {
                            if (opts.promoteToMemory) {
                                const blob = await existing.blob();
                                if (blob && blob.size > 0) {
                                    const contentType = existing.headers?.get?.('content-type') || blob.type || 'audio/mpeg';
                                    touchPersistentMeta(key, blob.size, flight.pinned);
                                    putMemoryEntry(key, blob, contentType);
                                }
                            }
                            return true;
                        }
                    } catch {}
                }

                const fetchFn = getFetch();
                if (!fetchFn || flight.aborted || controller?.signal?.aborted) return false;

                const fetchOptions = {
                    headers: { Accept: 'audio/*,*/*;q=0.8' }
                };
                if (controller) {
                    fetchOptions.signal = controller.signal;
                }

                const response = await fetchFn(getStreamUrl(song.file_id), fetchOptions);
                if (!response || !response.ok || flight.aborted || controller?.signal?.aborted) return false;

                const contentType = response.headers?.get?.('content-type') || 'audio/mpeg';
                if (!isAudioContentType(contentType)) return false;

                const blob = typeof response.blob === 'function' ? await response.blob() : null;
                if (!blob || !Number.isFinite(blob.size) || blob.size <= 0) return false;
                if (flight.aborted || controller?.signal?.aborted) return false;

                if (opts.promoteToMemory !== false) {
                    putMemoryEntry(key, blob, contentType);
                }

                if (cache && typeof cache.put === 'function' && typeof Response !== 'undefined') {
                    const effectiveLimit = await getEffectivePersistentByteLimit();
                    if (effectiveLimit > 0 && blob.size <= effectiveLimit) {
                        const cachedResponse = new Response(blob, {
                            status: 200,
                            headers: {
                                'Content-Type': contentType,
                                'Content-Length': String(blob.size)
                            }
                        });
                        await cache.put(buildCacheRequestPath(key), cachedResponse);
                        touchPersistentMeta(key, blob.size, flight.pinned);
                        await enforcePersistentLimits(cache, false);
                    }
                }
                return true;
            } catch {
                return false;
            } finally {
                if (inFlight.get(key) === flight) {
                    inFlight.delete(key);
                }
            }
        })();

        inFlight.set(key, flight);
        return flight.promise;
    }

    function abortBackgroundCaching() {
        for (const [key, flight] of inFlight.entries()) {
            if (!flight.pinned) {
                flight.aborted = true;
                if (flight.controller && typeof flight.controller.abort === 'function') {
                    flight.controller.abort();
                }
                inFlight.delete(key);
            }
        }
    }

    async function syncPinnedSongs(songs = [], { download = false } = {}) {
        const nextPinned = new Set();
        for (const song of songs) {
            const key = getSongCacheKey(song);
            if (key) nextPinned.add(key);
        }

        const previouslyPinned = Array.from(pinnedKeys);
        pinnedKeys.clear();
        for (const key of nextPinned) {
            pinnedKeys.add(key);
        }

        // Update persisted pinned flags for entries no longer pinned
        const entries = readPersistentIndex();
        let mutated = false;
        for (const entry of entries) {
            const shouldBePinned = nextPinned.has(entry.key);
            if (Boolean(entry.pinned) !== shouldBePinned) {
                entry.pinned = shouldBePinned;
                mutated = true;
            }
        }
        if (mutated) {
            writePersistentIndex(entries);
        }

        const cache = await openCacheStore();
        if (cache && previouslyPinned.some((k) => !nextPinned.has(k))) {
            await enforcePersistentLimits(cache, false);
        }

        if (!download) {
            return { cached: 0, total: songs.length };
        }

        let cachedCount = 0;
        for (const song of songs) {
            const ok = await cacheSong(song, { pinned: true, force: true, promoteToMemory: false });
            if (ok) cachedCount++;
        }
        return { cached: cachedCount, total: songs.length };
    }

    async function deleteCachedSong(song) {
        const key = getSongCacheKey(song);
        if (!key) return;
        pinnedKeys.delete(key);

        const mem = memoryLru.get(key);
        if (mem) {
            memoryLru.delete(key);
            memoryBytes = Math.max(0, memoryBytes - (mem.size || 0));
            revokeUrlSafely(mem.blobUrl);
        }

        removePersistentMeta(key);
        const cache = await openCacheStore();
        if (cache && typeof cache.delete === 'function') {
            try {
                await cache.delete(buildCacheRequestPath(key));
            } catch {}
        }
    }

    async function clearAll() {
        abortBackgroundCaching();
        pinnedKeys.clear();
        for (const entry of memoryLru.values()) {
            revokeUrlSafely(entry.blobUrl);
        }
        memoryLru.clear();
        memoryBytes = 0;
        writePersistentIndex([]);

        const cachesApi = getCaches();
        if (cachesApi && typeof cachesApi.delete === 'function') {
            try {
                await cachesApi.delete(CACHE_NAME);
            } catch {}
        }
    }

    function getStats() {
        const persistentEntries = readPersistentIndex();
        return {
            memoryCount: memoryLru.size,
            memoryBytes,
            persistentCount: persistentEntries.length,
            persistentBytes: persistentEntries.reduce((sum, e) => sum + (e.size || 0), 0),
            pinnedCount: pinnedKeys.size,
            inFlightCount: inFlight.size
        };
    }

    function isPersistentSupported() {
        const cachesApi = getCaches();
        return Boolean(cachesApi && typeof cachesApi.open === 'function');
    }

    return {
        isPersistentSupported,
        getMemoryPlaybackUrl,
        resolvePlaybackUrl,
        promotePersistentToMemory,
        cacheSong,
        abortBackgroundCaching,
        syncPinnedSongs,
        deleteCachedSong,
        setActivePlaybackUrl,
        clearAll,
        getStats
    };
}
