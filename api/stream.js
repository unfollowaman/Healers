import https from 'node:https';
import { requireEnv, validateFileId } from './_lib/utils.js';

export { validateFileId };

const TELEGRAM_API_BASE = 'https://api.telegram.org/bot';
const TELEGRAM_FILE_BASE = 'https://api.telegram.org/file/bot';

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

const STREAM_TIMEOUT_MS = 15000;

function streamTelegramFile({ token, filePath, range, method = 'GET' }, res) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const isHead = method === 'HEAD';
    const fileUrl = new URL(`${TELEGRAM_FILE_BASE}${token}/${filePath}`);

    const request = https.request(fileUrl, {
      method,
      headers: range ? { Range: range } : undefined
    }, (telegramResponse) => {
      const statusCode = telegramResponse.statusCode || 200;
      const headers = { ...telegramResponse.headers };

      delete headers['set-cookie'];
      delete headers['content-security-policy'];

      if (statusCode < 400) {
        headers['cache-control'] = 'private, max-age=3600';
        headers['accept-ranges'] = headers['accept-ranges'] || 'bytes';
        headers['content-type'] = headers['content-type'] || 'audio/mpeg';
      } else {
        delete headers['cache-control'];
      }

      res.writeHead(statusCode, headers);

      if (isHead) {
        telegramResponse.resume?.();
        res.end();
        finish(resolve);
        return;
      }

      telegramResponse.on('error', (err) => finish(reject, err));
      telegramResponse.on('end', () => finish(resolve));
      telegramResponse.pipe(res);
    });

    const onClientClose = () => {
      if (!res.writableEnded) {
        request.destroy();
        finish(resolve);
      }
    };

    const finish = (cb, value) => {
      if (settled) return;
      settled = true;
      res.removeListener?.('close', onClientClose);
      cb(value);
    };

    res.on?.('close', onClientClose);

    request.setTimeout?.(STREAM_TIMEOUT_MS, () => {
      const timeoutError = new Error('Upstream Telegram stream timed out.');
      timeoutError.statusCode = 504;
      request.destroy(timeoutError);
    });

    request.on('error', (err) => finish(reject, err));
    request.end();
  });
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

    const file = await getTelegramFile(token, fileId);

    await streamTelegramFile({
      token,
      filePath: file.file_path,
      range: req.headers.range,
      method: req.method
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
