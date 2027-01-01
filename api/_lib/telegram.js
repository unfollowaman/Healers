import https from 'node:https';
import { createHash } from 'node:crypto';

const TELEGRAM_API_BASE = 'https://api.telegram.org/bot';
const TELEGRAM_FILE_BASE = 'https://api.telegram.org/file/bot';
const TELEGRAM_FILE_ORIGIN = 'https://api.telegram.org';
const DEFAULT_FILE_CACHE_TTL_MS = 45 * 60 * 1000; // 45 min (< Telegram's ~1h file_path lifetime)
const MAX_FILE_CACHE_ENTRIES = 500;
export const DEFAULT_API_TIMEOUT_MS = 8000;
export const DEFAULT_UPSTREAM_TIMEOUT_MS = 15000;

// Node 18 globalAgent defaults keepAlive to false; reuse TCP/TLS connections on warm instances.
export const telegramHttpsAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 30000,
  maxSockets: 32,
  maxFreeSockets: 8
});

export function validateTelegramFilePath(filePath) {
  if (typeof filePath !== 'string' || filePath.length === 0) {
    const err = new Error('Telegram did not return a downloadable file path.');
    err.statusCode = 502;
    throw err;
  }

  if (
    filePath.startsWith('/') ||
    filePath.includes('\\') ||
    filePath.split('/').some((segment) => segment === '' || segment === '.' || segment === '..') ||
    !/^[A-Za-z0-9._/-]+$/.test(filePath)
  ) {
    const err = new Error('Invalid Telegram file path.');
    err.statusCode = 502;
    throw err;
  }

  return filePath;
}

export function pickAllowedHeaders(sourceHeaders, allowlist) {
  const result = {};
  if (!sourceHeaders || typeof sourceHeaders !== 'object') return result;

  for (const name of allowlist) {
    const val = sourceHeaders[name];
    if (val !== undefined && val !== null && val !== '') {
      result[name] = val;
    }
  }
  return result;
}

export function createTimeoutSignal(timeoutMs) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' && Number.isFinite(timeoutMs) && timeoutMs > 0) {
    return AbortSignal.timeout(timeoutMs);
  }
  return undefined;
}

export function isTimeoutError(error) {
  return Boolean(error && (error.name === 'TimeoutError' || error.name === 'AbortError'));
}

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

export function proxyTelegramFile({
  token,
  filePath,
  range,
  req = null,
  res: optRes = null,
  allowStaleRetry = false,
  httpsRequest,
  requestFn,
  agent = telegramHttpsAgent,
  timeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS,
  buildHeaders
}, resArg) {
  const res = resArg || optRes;
  const requester = requestFn || httpsRequest || https.request;
  const safePath = validateTelegramFilePath(filePath);
  const fileUrl = new URL(`${TELEGRAM_FILE_BASE}${token}/${safePath}`);
  if (fileUrl.origin !== TELEGRAM_FILE_ORIGIN) {
    const err = new Error('Invalid Telegram file URL.');
    err.statusCode = 502;
    throw err;
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let upstreamResponse = null;
    let request = null;

    const cleanupListeners = () => {
      if (res) {
        if (typeof res.off === 'function') {
          res.off('close', onClientDisconnect);
          res.off('error', onClientError);
        } else if (typeof res.removeListener === 'function') {
          res.removeListener('close', onClientDisconnect);
          res.removeListener('error', onClientError);
        }
      }
      if (req && typeof req.removeListener === 'function') {
        req.removeListener('aborted', onClientDisconnect);
      }
      if (request && typeof request.setTimeout === 'function') {
        request.setTimeout(0);
      }
      if (request && typeof request.removeListener === 'function') {
        request.removeListener('timeout', onTimeout);
      }
    };

    const abortUpstream = () => {
      if (upstreamResponse && !upstreamResponse.destroyed && typeof upstreamResponse.destroy === 'function') {
        upstreamResponse.destroy();
      }
      if (request && !request.destroyed && typeof request.destroy === 'function') {
        request.destroy();
      }
    };

    const finishResolve = (value) => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      resolve(value);
    };

    const finishReject = (err) => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      reject(err);
    };

    const onTimeout = () => {
      if (settled) return;
      const error = new Error('Upstream Telegram file request timed out.');
      error.statusCode = 504;
      settled = true;
      cleanupListeners();
      abortUpstream();
      reject(error);
    };

    const onClientDisconnect = () => {
      if (settled || res?.writableEnded || res?.ended) return;
      settled = true;
      cleanupListeners();
      abortUpstream();
      resolve({ stale: false, aborted: true });
    };

    const onClientError = (err) => {
      if (settled) return;
      abortUpstream();
      finishReject(err);
    };

    if (res && typeof res.on === 'function') {
      res.on('close', onClientDisconnect);
      res.on('error', onClientError);
    }
    if (req && typeof req.on === 'function') {
      req.on('aborted', onClientDisconnect);
    }

    request = requester(fileUrl, {
      method: 'GET',
      agent,
      timeout: timeoutMs,
      headers: range ? { Range: range } : undefined
    }, (telegramResponse) => {
      if (settled || res?.destroyed || res?.writableEnded) {
        if (typeof telegramResponse.destroy === 'function') {
          telegramResponse.destroy();
        }
        finishResolve({ stale: false, aborted: true });
        return;
      }

      upstreamResponse = telegramResponse;
      const statusCode = telegramResponse.statusCode || 200;

      if (allowStaleRetry && (statusCode === 403 || statusCode === 404)) {
        if (typeof telegramResponse.resume === 'function') {
          telegramResponse.resume();
        }
        finishResolve({ stale: true });
        return;
      }

      if (statusCode >= 400) {
        if (typeof telegramResponse.resume === 'function') {
          telegramResponse.resume();
        }
        const error = new Error(`Upstream Telegram file request failed with status ${statusCode}.`);
        error.statusCode = statusCode >= 500 ? 502 : statusCode;
        finishReject(error);
        return;
      }

      const headers = typeof buildHeaders === 'function'
        ? buildHeaders(telegramResponse.headers || {}, safePath, statusCode)
        : {};
      delete headers['set-cookie'];
      delete headers['content-security-policy'];

      res.writeHead(statusCode, headers);
      telegramResponse.on('error', (err) => {
        if (!res?.writableEnded && typeof res?.destroy === 'function') {
          res.destroy(err);
        }
        if (!settled) finishReject(err);
      });
      telegramResponse.pipe(res);
      telegramResponse.on('end', () => finishResolve({ stale: false }));
    });

    if (request && typeof request.setTimeout === 'function' && Number.isFinite(timeoutMs) && timeoutMs > 0) {
      request.setTimeout(timeoutMs, onTimeout);
    }
    if (request && typeof request.on === 'function') {
      request.once('timeout', onTimeout);
      request.on('error', (err) => {
        if (res?.destroyed || res?.writableEnded) {
          finishResolve({ stale: false, aborted: true });
          return;
        }
        if (!settled) finishReject(err);
      });
    }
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
  req = null,
  httpsRequest,
  agent = telegramHttpsAgent,
  timeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS,
  buildHeaders
}, res) {
  const result = await proxyTelegramFile({
    token,
    filePath: initialFile.file_path,
    range,
    req,
    allowStaleRetry: fromCache,
    httpsRequest,
    agent,
    timeoutMs,
    buildHeaders
  }, res);

  if (result?.aborted) {
    return;
  }

  if (result?.stale) {
    evictTelegramFile(token, fileId);
    const { file: refreshedFile } = await getCachedTelegramFile(token, fileId, fetcher, { forceRefresh: true });
    await proxyTelegramFile({
      token,
      filePath: refreshedFile.file_path,
      range,
      req,
      allowStaleRetry: false,
      httpsRequest,
      agent,
      timeoutMs,
      buildHeaders
    }, res);
  }
}

export async function telegramRequest(token, method, params = {}, options = {}) {
  const url = new URL(`${TELEGRAM_API_BASE}${token}/${method}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, value);
    }
  }

  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_API_TIMEOUT_MS;
  const signal = createTimeoutSignal(timeoutMs);

  let response;
  try {
    response = await fetch(url, {
      headers: {
        Accept: 'application/json'
      },
      ...(signal ? { signal } : {})
    });
  } catch (error) {
    if (isTimeoutError(error)) {
      const timeoutError = new Error('Telegram API request timed out.');
      timeoutError.statusCode = 504;
      throw timeoutError;
    }
    throw error;
  }

  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.ok) {
    const description = body?.description || `Telegram API request failed with status ${response.status}.`;
    const error = new Error(description);
    error.statusCode = response.status || 502;
    throw error;
  }

  return body.result;
}
