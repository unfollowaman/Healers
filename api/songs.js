import { randomUUID, timingSafeEqual } from 'node:crypto';
import { requireEnv } from './_lib/utils.js';
import {
  getCatalogFromStore,
  saveCatalogToStore,
  acquireRefreshLock,
  releaseRefreshLock
} from './_lib/catalogStore.js';
import { telegramRequest } from './_lib/telegram.js';

export { telegramRequest };

const UPDATE_PAGE_SIZE = 100;
const MAX_UPDATE_PAGES = 10;
const SYNC_DEADLINE_MS = 20000;
const REFRESH_COOLDOWN_MS = 30000;

const CACHE_S_MAXAGE = 60;
const CACHE_STALE_WHILE_REVALIDATE = 120;

export function isRefreshAuthorized(req) {
  const secret = process.env.REFRESH_SECRET;
  if (!secret) {
    return true;
  }

  const authHeader = req.headers?.authorization;
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return false;
  }

  const provided = Buffer.from(authHeader.slice(7), 'utf8');
  const expected = Buffer.from(secret, 'utf8');
  if (provided.length !== expected.length) {
    return false;
  }

  return timingSafeEqual(provided, expected);
}

export function normalizeChannelId(value) {
  return String(value || '').trim();
}

export function isExpectedChannel(chat, expectedChannelId) {
  if (!expectedChannelId) return true;

  const expected = normalizeChannelId(expectedChannelId);
  const numericChatId = chat?.id == null ? '' : String(chat.id);
  const username = chat?.username ? `@${chat.username}`.toLowerCase() : '';

  return numericChatId === expected || username === expected.toLowerCase();
}

export function trimExtension(fileName = '') {
  return fileName.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim();
}

function toSong(update) {
  const message = update.channel_post || update.message;
  const audio = message?.audio;
  if (!message || !audio) return null;

  return {
    file_id: audio.file_id,
    title: audio.title || trimExtension(audio.file_name) || 'Untitled track',
    performer: audio.performer || 'Unknown Artist',
    duration: Number(audio.duration || 0),
    message_id: message.message_id,
    date: message.date || 0,
    file_unique_id: audio.file_unique_id || audio.file_id,
    coverFileId: audio.thumbnail?.file_id || audio.thumb?.file_id || null
  };
}

function publicSong(song) {
  return {
    file_id: song.file_id,
    file_unique_id: song.file_unique_id || song.file_id,
    title: song.title,
    performer: song.performer,
    duration: song.duration,
    coverFileId: song.coverFileId
  };
}


function mergeSongs(existingSongs, incomingSongs) {
  const byUniqueId = new Map();

  for (const song of existingSongs) {
    byUniqueId.set(song.file_unique_id || song.file_id, song);
  }
  for (const song of incomingSongs) {
    const key = song.file_unique_id || song.file_id;
    const existing = byUniqueId.get(key);
    if (!existing) {
      byUniqueId.set(key, song);
    } else if (!existing.coverFileId && song.coverFileId) {
      byUniqueId.set(key, { ...existing, coverFileId: song.coverFileId });
    }
  }

  return [...byUniqueId.values()].sort((a, b) => {
    if (a.date !== b.date) return a.date - b.date;
    return a.message_id - b.message_id;
  });
}

async function discoverSongs() {
  const token = requireEnv('TELEGRAM_BOT_TOKEN');
  const channelId = normalizeChannelId(requireEnv('TELEGRAM_CHANNEL_ID'));

  const { catalog: existingCatalog, offset } = await getCatalogFromStore();

  let currentOffset = offset;
  let currentCatalog = existingCatalog;
  let pagesFetched = 0;
  let truncated = false;
  const startedAt = Date.now();

  while (pagesFetched < MAX_UPDATE_PAGES && (Date.now() - startedAt) < SYNC_DEADLINE_MS) {
    const updates = await telegramRequest(token, 'getUpdates', {
      offset: currentOffset,
      limit: UPDATE_PAGE_SIZE,
      timeout: 0,
      allowed_updates: JSON.stringify(['message', 'channel_post'])
    });

    pagesFetched++;

    if (!Array.isArray(updates) || updates.length === 0) {
      break;
    }

    const batchAudioMessages = [];
    let highestUpdateId = currentOffset - 1;

    for (const update of updates) {
      if (highestUpdateId < update.update_id) {
        highestUpdateId = update.update_id;
      }

      const message = update.channel_post || update.message;
      if (!isExpectedChannel(message?.chat, channelId)) continue;

      const song = toSong(update);
      if (song) batchAudioMessages.push(song);
    }

    const candidateNextOffset = highestUpdateId + 1;
    const mergedCatalog = mergeSongs(currentCatalog, batchAudioMessages);

    // Atomically commit catalog and offset before acknowledging via the next getUpdates call
    await saveCatalogToStore(mergedCatalog, candidateNextOffset);

    currentCatalog = mergedCatalog;
    currentOffset = candidateNextOffset;

    if (updates.length < UPDATE_PAGE_SIZE) {
      break;
    }

    if (pagesFetched >= MAX_UPDATE_PAGES || (Date.now() - startedAt) >= SYNC_DEADLINE_MS) {
      truncated = true;
    }
  }

  return { catalog: currentCatalog, truncated };
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  try {
    const refresh = req.query?.refresh === '1';

    let songs;
    let isThrottled = false;
    let truncated = false;

    if (refresh) {
      if (!isRefreshAuthorized(req)) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(401).json({ error: 'Unauthorized.' });
      }

      const lockToken = `${Date.now()}:${randomUUID()}`;
      const acquired = await acquireRefreshLock(lockToken, REFRESH_COOLDOWN_MS);

      if (!acquired) {
        isThrottled = true;
        const storeData = await getCatalogFromStore();
        songs = storeData.catalog;
      } else {
        try {
          const syncResult = await discoverSongs();
          songs = syncResult.catalog;
          truncated = syncResult.truncated;
        } catch (syncError) {
          // Release lock on failure so transient Telegram errors do not enforce a 30s lockout
          await releaseRefreshLock(lockToken);
          throw syncError;
        }
      }

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Throttled', String(isThrottled));
      return res.status(200).json({
        songs: songs.map(publicSong),
        throttled: isThrottled,
        truncated
      });
    }

    const storeData = await getCatalogFromStore();
    songs = storeData.catalog;

    res.setHeader('Cache-Control', `public, s-maxage=${CACHE_S_MAXAGE}, stale-while-revalidate=${CACHE_STALE_WHILE_REVALIDATE}`);
    return res.status(200).json(songs.map(publicSong));
  } catch (error) {
    console.error('Error handling /api/songs request:', error);
    res.setHeader('Cache-Control', 'no-store');
    if (error.statusCode === 503) {
      return res.status(503).json({
        error: 'Catalog store unavailable',
        detail: error.message
      });
    }
    const statusCode = error.statusCode || 500;
    return res.status(statusCode).json({
      error: error.message || 'Unable to load songs from Telegram.'
    });
  }
}
