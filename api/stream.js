import { requireEnv, validateFileId } from './_lib/utils.js';
import { isFileIdInCatalog } from './_lib/catalogStore.js';
import {
  pickAllowedHeaders,
  getCachedTelegramFile,
  streamTelegramWithRetry,
  telegramHttpsAgent,
  validateTelegramFilePath,
  DEFAULT_API_TIMEOUT_MS,
  DEFAULT_UPSTREAM_TIMEOUT_MS,
  createTimeoutSignal,
  isTimeoutError
} from './_lib/telegram.js';

export { validateFileId };

const TELEGRAM_API_BASE = 'https://api.telegram.org/bot';
const STREAM_ALLOWED_HEADERS = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'etag',
  'last-modified'
];

const AUDIO_CONTENT_TYPES = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/opus',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.webm': 'audio/webm'
};

export function inferAudioContentType(filePath = '') {
  const lower = String(filePath).toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  if (dotIdx !== -1) {
    const ext = lower.slice(dotIdx);
    if (AUDIO_CONTENT_TYPES[ext]) {
      return AUDIO_CONTENT_TYPES[ext];
    }
  }
  return 'audio/mpeg';
}

export async function getTelegramFile(token, fileId, options = {}) {
  const url = new URL(`${TELEGRAM_API_BASE}${token}/getFile`);
  url.searchParams.set('file_id', fileId);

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
      const timeoutError = new Error('Telegram getFile request timed out.');
      timeoutError.statusCode = 504;
      throw timeoutError;
    }
    throw error;
  }
  const body = await response.json().catch(() => null);

  if (!response.ok || !body?.ok) {
    const error = new Error(body?.description || 'Unable to resolve Telegram file.');
    error.statusCode = response.status || 502;
    throw error;
  }

  if (!body.result?.file_path) {
    const error = new Error('Telegram did not return a downloadable file path.');
    error.statusCode = 502;
    throw error;
  }

  return body.result;
}

export function buildStreamHeaders(upstreamHeaders, statusCode = 200, filePath = '') {
  const headers = pickAllowedHeaders(upstreamHeaders, STREAM_ALLOWED_HEADERS);
  const isOk = statusCode >= 200 && statusCode < 300;
  headers['cache-control'] = isOk ? 'private, max-age=3600' : 'no-store';
  headers['accept-ranges'] = headers['accept-ranges'] || 'bytes';
  if (isOk) {
    if (!headers['content-type'] || headers['content-type'] === 'application/octet-stream') {
      headers['content-type'] = inferAudioContentType(filePath);
    }
  } else {
    headers['content-type'] = headers['content-type'] || 'application/octet-stream';
  }
  headers['x-content-type-options'] = 'nosniff';
  return headers;
}

export default async function handler(req, res, deps = {}) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  try {
    const token = requireEnv('TELEGRAM_BOT_TOKEN');
    const fileId = req.query?.file_id;
    validateFileId(fileId);

    const allowed = await isFileIdInCatalog(fileId, 'audio');
    if (!allowed) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(404).json({ error: 'File not found in catalog.' });
    }

    const httpsRequest = deps.httpsRequest;
    const agent = deps.agent !== undefined ? deps.agent : telegramHttpsAgent;
    const timeoutMs = Number.isFinite(deps.timeoutMs) && deps.timeoutMs > 0 ? deps.timeoutMs : DEFAULT_UPSTREAM_TIMEOUT_MS;
    const fetcher = () => getTelegramFile(token, fileId, { timeoutMs: deps.apiTimeoutMs });
    const { file, fromCache } = await getCachedTelegramFile(token, fileId, fetcher);
    const safePath = validateTelegramFilePath(file.file_path);

    if (req.method === 'HEAD') {
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', inferAudioContentType(safePath));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (Number.isFinite(file.file_size) && file.file_size > 0) {
        res.setHeader('Content-Length', String(file.file_size));
      }
      return res.status(200).end();
    }

    await streamTelegramWithRetry({
      token,
      fileId,
      initialFile: { ...file, file_path: safePath },
      fromCache,
      fetcher,
      range: req.headers?.range,
      req,
      httpsRequest,
      agent,
      timeoutMs,
      buildHeaders: (upstreamHeaders, filePath, statusCode = 200) => buildStreamHeaders(upstreamHeaders, statusCode, filePath)
    }, res);
  } catch (error) {
    if (!res.headersSent) {
      res.setHeader('Cache-Control', 'no-store');
      const statusCode = error.statusCode || 500;
      return res.status(statusCode).json({
        error: error.message || 'Unable to stream audio from Telegram.'
      });
    }

    res.destroy(error);
  }
}
