import { requireEnv, validateFileId } from './_lib/utils.js';
import { isFileIdInCatalog } from './_lib/catalogStore.js';
import {
  pickAllowedHeaders,
  telegramRequest,
  getCachedTelegramFile,
  streamTelegramWithRetry,
  telegramHttpsAgent,
  validateTelegramFilePath,
  DEFAULT_UPSTREAM_TIMEOUT_MS
} from './_lib/telegram.js';

const COVER_ALLOWED_HEADERS = [
  'content-length',
  'etag',
  'last-modified'
];

function inferCoverContentType(filePath = '') {
  const lowerPath = String(filePath).toLowerCase();
  if (lowerPath.endsWith('.png')) {
    return 'image/png';
  }
  if (lowerPath.endsWith('.webp')) {
    return 'image/webp';
  }
  return 'image/jpeg';
}

async function getTelegramFileMeta(token, fileId) {
  try {
    const result = await telegramRequest(token, 'getFile', { file_id: fileId });
    if (!result?.file_path) {
      throw new Error('Telegram did not return a downloadable file path.');
    }
    return {
      ...result,
      file_path: validateTelegramFilePath(result.file_path)
    };
  } catch (error) {
    // Override 502/etc from telegramRequest to 404 for cover images
    error.statusCode = 404;
    throw error;
  }
}

export function buildCoverHeaders(upstreamHeaders, statusCode, filePath) {
  const headers = pickAllowedHeaders(upstreamHeaders, COVER_ALLOWED_HEADERS);
  const isOk = statusCode >= 200 && statusCode < 300;
  headers['cache-control'] = isOk ? 'public, max-age=604800, immutable' : 'no-store';
  headers['content-type'] = isOk ? inferCoverContentType(filePath) : (upstreamHeaders?.['content-type'] || 'application/octet-stream');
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

    const allowed = await isFileIdInCatalog(fileId, 'cover');
    if (!allowed) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(404).json({ error: 'Cover not found in catalog.' });
    }

    const httpsRequest = deps.httpsRequest;
    const agent = deps.agent !== undefined ? deps.agent : telegramHttpsAgent;
    const timeoutMs = Number.isFinite(deps.timeoutMs) && deps.timeoutMs > 0 ? deps.timeoutMs : DEFAULT_UPSTREAM_TIMEOUT_MS;
    const fetcher = () => getTelegramFileMeta(token, fileId);
    const { file, fromCache } = await getCachedTelegramFile(token, fileId, fetcher);
    const safePath = validateTelegramFilePath(file.file_path);

    if (req.method === 'HEAD') {
      res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
      res.setHeader('Content-Type', inferCoverContentType(safePath));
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
      req,
      httpsRequest,
      agent,
      timeoutMs,
      buildHeaders: (upstreamHeaders, filePath, statusCode = 200) => buildCoverHeaders(upstreamHeaders, statusCode, filePath)
    }, res);
  } catch (error) {
    if (!res.headersSent) {
      res.setHeader('Cache-Control', 'no-store');
      const statusCode = error.statusCode || 500;
      return res.status(statusCode).json({
        error: error.message || 'Unable to stream cover image from Telegram.'
      });
    }

    res.destroy(error);
  }
}
