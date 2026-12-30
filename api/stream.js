import https from 'node:https';
import { requireEnv, validateFileId } from './_lib/utils.js';
import { getCachedTelegramFile, streamTelegramWithRetry } from './_lib/telegram.js';

export { validateFileId };

const TELEGRAM_API_BASE = 'https://api.telegram.org/bot';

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

export async function getTelegramFile(token, fileId) {
  const url = new URL(`${TELEGRAM_API_BASE}${token}/getFile`);
  url.searchParams.set('file_id', fileId);

  const response = await fetch(url, {
    headers: {
      Accept: 'application/json'
    }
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

function buildAudioHeaders(upstreamHeaders, filePath) {
  const headers = { ...upstreamHeaders };
  headers['cache-control'] = 'private, max-age=3600';
  headers['accept-ranges'] = headers['accept-ranges'] || 'bytes';
  if (!headers['content-type'] || headers['content-type'] === 'application/octet-stream') {
    headers['content-type'] = inferAudioContentType(filePath);
  }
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
    const fetcher = () => getTelegramFile(token, fileId);
    const { file, fromCache } = await getCachedTelegramFile(token, fileId, fetcher);

    if (req.method === 'HEAD') {
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', inferAudioContentType(file.file_path));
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
      range: req.headers?.range,
      httpsRequest,
      buildHeaders: buildAudioHeaders
    }, res);
  } catch (error) {
    if (!res.headersSent) {
      const statusCode = error.statusCode || 500;
      return res.status(statusCode).json({
        error: error.message || 'Unable to stream audio from Telegram.'
      });
    }

    res.destroy(error);
  }
}
