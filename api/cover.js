import https from 'node:https';
import { requireEnv, validateFileId } from './_lib/utils.js';
import {
  telegramRequest,
  getCachedTelegramFile,
  streamTelegramWithRetry,
  telegramHttpsAgent,
  DEFAULT_UPSTREAM_TIMEOUT_MS
} from './_lib/telegram.js';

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
    return result;
  } catch (error) {
    // Override 502/etc from telegramRequest to 404 for cover images
    error.statusCode = 404;
    throw error;
  }
}

function buildCoverHeaders(upstreamHeaders, filePath) {
  const headers = { ...upstreamHeaders };
  headers['cache-control'] = 'public, max-age=604800, immutable';
  headers['content-type'] = inferCoverContentType(filePath);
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

    const httpsRequest = deps.httpsRequest || https.request;
    const agent = deps.agent !== undefined ? deps.agent : telegramHttpsAgent;
    const timeoutMs = Number.isFinite(deps.timeoutMs) && deps.timeoutMs > 0 ? deps.timeoutMs : DEFAULT_UPSTREAM_TIMEOUT_MS;
    const fetcher = () => getTelegramFileMeta(token, fileId);
    const { file, fromCache } = await getCachedTelegramFile(token, fileId, fetcher);

    if (req.method === 'HEAD') {
      res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
      res.setHeader('Content-Type', inferCoverContentType(file.file_path));
      if (Number.isFinite(file.file_size) && file.file_size > 0) {
        res.setHeader('Content-Length', String(file.file_size));
      }
      return res.status(200).end();
    }

    await streamTelegramWithRetry({
      token,
      fileId,
      initialFile: file,
      fromCache,
      fetcher,
      req,
      httpsRequest,
      agent,
      timeoutMs,
      buildHeaders: buildCoverHeaders
    }, res);
  } catch (error) {
    if (!res.headersSent) {
      const statusCode = error.statusCode || 500;
      return res.status(statusCode).json({
        error: error.message || 'Unable to stream cover image from Telegram.'
      });
    }

    res.destroy(error);
  }
}
