import https from 'node:https';

const TELEGRAM_API_BASE = 'https://api.telegram.org/bot';
const TELEGRAM_FILE_BASE = 'https://api.telegram.org/file/bot';
const TELEGRAM_FILE_ORIGIN = 'https://api.telegram.org';
const DEFAULT_UPSTREAM_TIMEOUT_MS = 15000;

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

export function proxyTelegramFile({
  token,
  filePath,
  range,
  res,
  timeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS,
  buildHeaders,
  requestFn = https.request
}) {
  const safePath = validateTelegramFilePath(filePath);
  const fileUrl = new URL(`${TELEGRAM_FILE_BASE}${token}/${safePath}`);
  if (fileUrl.origin !== TELEGRAM_FILE_ORIGIN) {
    const err = new Error('Invalid Telegram file URL.');
    err.statusCode = 502;
    throw err;
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let request = null;
    let upstreamResponse = null;

    const cleanup = () => {
      if (typeof res.off === 'function') {
        res.off('close', onClientClose);
        res.off('error', onClientError);
      } else if (typeof res.removeListener === 'function') {
        res.removeListener('close', onClientClose);
        res.removeListener('error', onClientError);
      }
    };

    const settleResolve = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const settleReject = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const abortUpstream = () => {
      if (upstreamResponse && !upstreamResponse.destroyed) {
        upstreamResponse.destroy();
      }
      if (request && !request.destroyed) {
        request.destroy();
      }
    };

    const onClientClose = () => {
      if (!res.writableEnded) {
        abortUpstream();
        settleResolve();
      }
    };

    const onClientError = (err) => {
      abortUpstream();
      settleReject(err);
    };

    if (typeof res.on === 'function') {
      res.on('close', onClientClose);
      res.on('error', onClientError);
    }

    request = requestFn(fileUrl, {
      method: 'GET',
      headers: range ? { Range: range } : undefined
    }, (telegramResponse) => {
      upstreamResponse = telegramResponse;
      const statusCode = telegramResponse.statusCode || 200;

      if (res.destroyed || (res.writableEnded)) {
        abortUpstream();
        settleResolve();
        return;
      }

      const headers = typeof buildHeaders === 'function'
        ? buildHeaders(telegramResponse.headers || {}, statusCode)
        : {};

      res.writeHead(statusCode, headers);

      telegramResponse.on('error', (streamErr) => {
        if (!res.writableEnded && typeof res.destroy === 'function') {
          res.destroy(streamErr);
        }
        settleReject(streamErr);
      });

      telegramResponse.on('end', settleResolve);
      telegramResponse.pipe(res);
    });

    if (typeof request.setTimeout === 'function') {
      request.setTimeout(timeoutMs, () => {
        const timeoutErr = new Error('Upstream Telegram file request timed out.');
        timeoutErr.statusCode = 504;
        request.destroy(timeoutErr);
      });
    }

    request.on('error', (reqErr) => {
      if (res.destroyed || res.writableEnded) {
        settleResolve();
        return;
      }
      settleReject(reqErr);
    });

    request.end();
  });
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
    },
    ...(typeof AbortSignal?.timeout === 'function' ? { signal: AbortSignal.timeout(10000) } : {})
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
