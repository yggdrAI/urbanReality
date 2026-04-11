import Redis from 'ioredis';
import { createLogger } from './logger.js';

const log = createLogger('cache');

/** @type {Redis | null | false | undefined} */
let redis = undefined;

function getRedis() {
  if (redis === false) return null;
  if (redis) return redis;

  const url = process.env.REDIS_URL;
  if (!url) {
    redis = false;
    return null;
  }

  try {
    redis = new Redis(url, {
      maxRetriesPerRequest: 2,
      lazyConnect: true,
      enableOfflineQueue: false,
    });
    redis.on('error', (e) => log.warn('Redis error:', e.message));
    return redis;
  } catch (e) {
    log.warn('Redis init failed:', e.message);
    redis = false;
    return null;
  }
}

/**
 * @param {string} key
 * @returns {Promise<object|null>}
 */
export async function cacheGet(key) {
  const r = getRedis();
  if (!r) return null;
  try {
    if (r.status === 'wait') await r.connect().catch(() => {});
    const raw = await r.get(key);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * @param {string} key
 * @param {object} value
 * @param {number} ttlSec
 */
export async function cacheSet(key, value, ttlSec = 600) {
  const r = getRedis();
  if (!r) return;
  try {
    if (r.status === 'wait') await r.connect().catch(() => {});
    await r.setex(key, ttlSec, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

export function cacheKeyCity(lat, lng, precision = 2) {
  return `city:${Number(lat).toFixed(precision)}:${Number(lng).toFixed(precision)}`;
}
