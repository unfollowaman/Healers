import { requireEnv, validateFileId } from './_lib/utils.js';
import { isFileIdInCatalog } from './_lib/catalogStore.js';
import { pickAllowedHeaders, proxyTelegramFile, validateTelegramFilePath } from './_lib/telegram.js';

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

export async function getTelegramFile(token, fileId) {
  const url = new URL(`${TELEGRAM_API_BASE}${token}/getFile`);
  url.searchParams.set('file_id', fileId);

  const response = await fetch(url, {
    headers: {
      Accept: 'application/json'
    },
    ...(typeof AbortSignal?.timeout === 'function' ? { signal: AbortSignal.timeout(10000) } : {})
  });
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

export function buildStreamHeaders(upstreamHeaders, statusCode) {
  const headers = pickAllowedHeaders(upstreamHeaders, STREAM_ALLOWED_HEADERS);
  const isOk = statusCode >= 200 && statusCode < 300;
  headers['cache-control'] = isOk ? 'private, max-age=3600' : 'no-store';
  headers['accept-ranges'] = headers['accept-ranges'] || 'bytes';
  headers['content-type'] = headers['content-type'] || (isOk ? 'audio/mpeg' : 'application/octet-stream');
  headers['x-content-type-options'] = 'nosniff';
  return headers;
}

export default async function handler(req, res) {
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

    const file = await getTelegramFile(token, fileId);
    const safePath = validateTelegramFilePath(file.file_path);

    if (req.method === 'HEAD') {
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (Number.isFinite(file.file_size) && file.file_size > 0) {
        res.setHeader('Content-Length', String(file.file_size));
      }
      return res.status(200).end();
    }

    await proxyTelegramFile({
      token,
      filePath: safePath,
      range: req.headers?.range,
      res,
      buildHeaders: buildStreamHeaders
    });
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
