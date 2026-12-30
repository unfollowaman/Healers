import https from 'node:https';
import { createHash } from 'node:crypto';

const TELEGRAM_API_BASE = 'https://api.telegram.org/bot';
const TELEGRAM_FILE_BASE = 'https://api.telegram.org/file/bot';
const DEFAULT_FILE_CACHE_TTL_MS = 45 * 60 * 1000; // 45 min (< Telegram's ~1h file_path lifetime)
const MAX_FILE_CACHE_ENTRIES = 500;

const filePathCache = new Map();
const inFlightResolutions = new Map();

function makeCacheKey(token, fileId) {
  const tokenScope = createHash('sha256').update(String(token || '')).digest('hex').slice(0, 12);
  return `${tokenScope}:${fileId}`;
}

export function clearTelegramFileCache() {
  filePathCache.clear();
  inFlightResolutions.clear();
}

export function evictTelegramFile(token, fileId) {
  filePathCache.delete(makeCacheKey(token, fileId));
}

/**
 * Resolves Telegram file metadata using an L1 TTL+LRU cache and single-flight
 * deduplication so concurrent range/probe requests share one getFile call.
 */
export async function getCachedTelegramFile(token, fileId, fetcher, options = {}) {
  const ttlMs = Number.isFinite(options.ttlMs) && options.ttlMs > 0 ? options.ttlMs : DEFAULT_FILE_CACHE_TTL_MS;
  const maxEntries = Number.isFinite(options.maxEntries) && options.maxEntries > 0 ? options.maxEntries : MAX_FILE_CACHE_ENTRIES;
  const forceRefresh = Boolean(options.forceRefresh);
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const key = makeCacheKey(token, fileId);

  if (!forceRefresh) {
    const cached = filePathCache.get(key);
    if (cached) {
      if (cached.expiresAt > now()) {
        filePathCache.delete(key);
        filePathCache.set(key, cached);
        return { file: cached.file, fromCache: true };
      }
      filePathCache.delete(key);
    }

    const pending = inFlightResolutions.get(key);
    if (pending) {
      const file = await pending;
      return { file, fromCache: false };
    }
  }

  const promise = Promise.resolve()
    .then(() => fetcher())
    .then((file) => {
      const expiresAt = now() + ttlMs;
      if (filePathCache.has(key)) {
        filePathCache.delete(key);
      } else if (filePathCache.size >= maxEntries) {
        const oldestKey = filePathCache.keys().next().value;
        if (oldestKey !== undefined) {
          filePathCache.delete(oldestKey);
        }
      }
      filePathCache.set(key, { file, expiresAt });
      return file;
    })
    .finally(() => {
      if (inFlightResolutions.get(key) === promise) {
        inFlightResolutions.delete(key);
      }
    });

  inFlightResolutions.set(key, promise);
  const file = await promise;
  return { file, fromCache: false };
}

function proxyTelegramFile({
  token,
  filePath,
  range,
  allowStaleRetry = false,
  httpsRequest = https.request,
  buildHeaders
}, res) {
  return new Promise((resolve, reject) => {
    const fileUrl = new URL(`${TELEGRAM_FILE_BASE}${token}/${filePath}`);
    const request = httpsRequest(fileUrl, {
      method: 'GET',
      headers: range ? { Range: range } : undefined
    }, (telegramResponse) => {
      const statusCode = telegramResponse.statusCode || 200;
      if (allowStaleRetry && (statusCode === 403 || statusCode === 404)) {
        if (typeof telegramResponse.resume === 'function') {
          telegramResponse.resume();
        }
        resolve({ stale: true });
        return;
      }

      const headers = buildHeaders(telegramResponse.headers || {}, filePath);
      delete headers['set-cookie'];
      delete headers['content-security-policy'];

      res.writeHead(statusCode, headers);
      telegramResponse.on('error', reject);
      telegramResponse.pipe(res);
      telegramResponse.on('end', () => resolve({ stale: false }));
    });

    request.on('error', reject);
    request.end();
  });
}

/**
 * Streams a Telegram file to the client response, automatically evicting and
 * refreshing once if a cached file_path returns 403/404 from Telegram CDN.
 */
export async function streamTelegramWithRetry({
  token,
  fileId,
  initialFile,
  fromCache,
  fetcher,
  range,
  httpsRequest = https.request,
  buildHeaders
}, res) {
  const result = await proxyTelegramFile({
    token,
    filePath: initialFile.file_path,
    range,
    allowStaleRetry: fromCache,
    httpsRequest,
    buildHeaders
  }, res);

  if (result?.stale) {
    evictTelegramFile(token, fileId);
    const { file: refreshedFile } = await getCachedTelegramFile(token, fileId, fetcher, { forceRefresh: true });
    await proxyTelegramFile({
      token,
      filePath: refreshedFile.file_path,
      range,
      allowStaleRetry: false,
      httpsRequest,
      buildHeaders
    }, res);
  }
}

export async function telegramRequest(token, method, params = {}) {
  const url = new URL(`${TELEGRAM_API_BASE}${token}/${method}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, value);
    }
  }

  const response = await fetch(url, {
    headers: {
      Accept: 'application/json'
    }
  });

  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.ok) {
    const description = body?.description || `Telegram API request failed with status ${response.status}.`;
    const error = new Error(description);
    error.statusCode = response.status || 502;
    throw error;
  }

  return body.result;
}
