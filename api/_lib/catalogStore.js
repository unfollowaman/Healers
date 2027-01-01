const MAX_CATALOG_BYTES = 5 * 1024 * 1024;
const CATALOG_CACHE_TTL_MS = 60000;
const CATALOG_MISS_REFRESH_COOLDOWN_MS = 5000;

let catalogCache = {
  audioIds: null,
  coverIds: null,
  loadedAt: 0,
  lastMissRefreshAt: 0
};

function getUpstashConfig() {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    const err = new Error('Upstash Redis credentials are not configured.');
    err.statusCode = 503;
    throw err;
  }
  return { url, token };
}

function buildUpstashSubUrl(baseUrl, subPath) {
  const normalized = String(baseUrl).replace(/\/+$/, '');
  return `${normalized}/${subPath}`;
}

function populateCatalogCache(catalog) {
  const audioIds = new Set();
  const coverIds = new Set();
  if (Array.isArray(catalog)) {
    for (const song of catalog) {
      if (song?.file_id && typeof song.file_id === 'string') {
        audioIds.add(song.file_id);
      }
      if (song?.coverFileId && typeof song.coverFileId === 'string') {
        coverIds.add(song.coverFileId);
      }
    }
  }
  const now = Date.now();
  catalogCache = {
    audioIds,
    coverIds,
    loadedAt: now,
    lastMissRefreshAt: catalogCache.lastMissRefreshAt
  };
}

export function resetCatalogCacheForTest() {
  catalogCache = {
    audioIds: null,
    coverIds: null,
    loadedAt: 0,
    lastMissRefreshAt: 0
  };
}

export async function getCatalogFromStore() {
  const { url, token } = getUpstashConfig();

  try {
    // Perform both Upstash GET requests in parallel to avoid sequential network round-trips
    const [catalogResponse, offsetResponse] = await Promise.all([
      fetch(url, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(["GET", "murex:catalog"])
      }),
      fetch(url, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(["GET", "murex:offset"])
      })
    ]);

    if (!catalogResponse.ok) {
      const err = new Error(`Upstash request failed: status ${catalogResponse.status}`);
      err.statusCode = 503;
      throw err;
    }
    if (!offsetResponse.ok) {
      const err = new Error(`Upstash request failed: status ${offsetResponse.status}`);
      err.statusCode = 503;
      throw err;
    }

    const [catalogData, offsetData] = await Promise.all([
      catalogResponse.json(),
      offsetResponse.json()
    ]);

    if (catalogData.error) {
      const err = new Error(`murex:catalog read failed: ${catalogData.error}`);
      err.statusCode = 503;
      throw err;
    }
    if (offsetData.error) {
      const err = new Error(`murex:offset read failed: ${offsetData.error}`);
      err.statusCode = 503;
      throw err;
    }

    let catalog = [];
    if (catalogData.result) {
      try {
        const parsed = JSON.parse(catalogData.result);
        if (!Array.isArray(parsed)) {
          throw new Error('Catalog payload is not an array');
        }
        catalog = parsed;
      } catch (parseErr) {
        const err = new Error(`murex:catalog corrupt JSON: ${parseErr.message}`);
        err.statusCode = 503;
        throw err;
      }
    }

    const parsedOffset = offsetData.result ? parseInt(offsetData.result, 10) : 0;
    const offset = Number.isFinite(parsedOffset) && parsedOffset >= 0 ? parsedOffset : 0;

    populateCatalogCache(catalog);

    return { catalog, offset };
  } catch (error) {
    if (error.statusCode) {
      throw error;
    }
    const err = new Error(`Upstash request failed: ${error.message}`);
    err.statusCode = 503;
    throw err;
  }
}

export async function isFileIdInCatalog(fileId, kind = 'audio') {
  if (!fileId || typeof fileId !== 'string') return false;
  const now = Date.now();
  const hasFreshCache =
    catalogCache.audioIds !== null &&
    catalogCache.coverIds !== null &&
    (now - catalogCache.loadedAt) < CATALOG_CACHE_TTL_MS;

  if (!hasFreshCache) {
    await getCatalogFromStore();
  }

  const targetSet = kind === 'cover' ? catalogCache.coverIds : catalogCache.audioIds;
  if (targetSet?.has(fileId)) {
    return true;
  }

  // On miss, allow at most one forced reload per cooldown window so newly synced tracks resolve
  // without letting arbitrary unknown file_ids hammer Upstash.
  if (hasFreshCache && (now - catalogCache.lastMissRefreshAt) >= CATALOG_MISS_REFRESH_COOLDOWN_MS) {
    catalogCache.lastMissRefreshAt = now;
    await getCatalogFromStore();
    const refreshedSet = kind === 'cover' ? catalogCache.coverIds : catalogCache.audioIds;
    return Boolean(refreshedSet?.has(fileId));
  }

  return false;
}

export async function acquireRefreshLock(lockToken, ttlMs) {
  const { url, token } = getUpstashConfig();
  const safeTtl = Math.max(1000, Math.floor(Number(ttlMs) || 30000));

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(["SET", "murex:refresh:lastrun", String(lockToken), "NX", "PX", String(safeTtl)])
    });

    if (!response.ok) {
      const err = new Error(`Upstash refresh lock failed: status ${response.status}`);
      err.statusCode = 503;
      throw err;
    }

    const data = await response.json();
    if (data?.error) {
      const err = new Error(`murex:refresh:lastrun lock failed: ${data.error}`);
      err.statusCode = 503;
      throw err;
    }

    return data?.result === 'OK';
  } catch (error) {
    if (error.statusCode) {
      throw error;
    }
    const err = new Error(`Upstash request failed: ${error.message}`);
    err.statusCode = 503;
    throw err;
  }
}

export async function releaseRefreshLock(lockToken) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token || !lockToken) return false;

  const luaScript = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end";

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(["EVAL", luaScript, "1", "murex:refresh:lastrun", String(lockToken)])
    });

    if (!response.ok) return false;
    const data = await response.json().catch(() => null);
    if (!data || data.error) return false;
    return data.result === 1;
  } catch {
    // Lock release is best-effort; TTL guarantees eventual release
    return false;
  }
}

export async function getLastRefreshTime() {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!url || !token) return 0;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(["GET", "murex:refresh:lastrun"])
    });

    if (!response.ok) return 0;

    const data = await response.json().catch(() => null);
    if (!data || data.error) return 0;

    return data.result ? parseInt(data.result, 10) : 0;
  } catch {
    return 0;
  }
}

export async function setLastRefreshTime(timestamp) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!url || !token) return;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(["SET", "murex:refresh:lastrun", String(timestamp)])
    });

    if (!response.ok) return;

    await response.json().catch(() => null);
  } catch {
    // Cooldown timestamp write is best-effort
  }
}

export async function saveCatalogToStore(catalog, offset) {
  const { url, token } = getUpstashConfig();
  const serializedCatalog = JSON.stringify(catalog);

  if (Buffer.byteLength(serializedCatalog, 'utf8') > MAX_CATALOG_BYTES) {
    const err = new Error('Catalog exceeds maximum single-key Redis size limit.');
    err.statusCode = 503;
    throw err;
  }

  try {
    // Atomically commit catalog and offset together via Upstash Redis MULTI/EXEC transaction
    const multiExecUrl = buildUpstashSubUrl(url, 'multi-exec');
    const response = await fetch(multiExecUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify([
        ["SET", "murex:catalog", serializedCatalog],
        ["SET", "murex:offset", String(offset)]
      ])
    });

    if (!response.ok) {
      const err = new Error(`Upstash transaction failed: status ${response.status}`);
      err.statusCode = 503;
      throw err;
    }

    const results = await response.json();
    if (!Array.isArray(results) || results.length !== 2) {
      const err = new Error(results?.error ? `murex:catalog write failed: ${results.error}` : 'Invalid Upstash multi-exec response.');
      err.statusCode = 503;
      throw err;
    }

    if (results[0]?.error) {
      const err = new Error(`murex:catalog write failed: ${results[0].error}`);
      err.statusCode = 503;
      throw err;
    }
    if (results[1]?.error) {
      const err = new Error(`murex:offset write failed: ${results[1].error}`);
      err.statusCode = 503;
      throw err;
    }

    populateCatalogCache(catalog);
  } catch (error) {
    if (error.statusCode) {
      throw error;
    }
    const err = new Error(`Upstash request failed: ${error.message}`);
    err.statusCode = 503;
    throw err;
  }
}
