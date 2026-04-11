/**
 * Redis Cache Configuration
 * High-performance caching layer for API responses and computations
 */

import redis from 'redis';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '../../.env') });

const client = redis.createClient({
  host: process.env.REDIS_HOST || 'localhost',
  port: process.env.REDIS_PORT || 6379,
  password: process.env.REDIS_PASSWORD || undefined,
  db: process.env.REDIS_DB || 0,
  retryStrategy: (options) => {
    if (options.total_retry_time > 1000 * 60 * 60) {
      // End reconnecting after a specific timeout and flush all commands
      // with an individual error
      return new Error('Retry time exhausted');
    }
    if (options.attempt > 10) {
      // End reconnecting with built in error
      return undefined;
    }
    // reconnect after
    return Math.min(options.attempt * 100, 3000);
  }
});

client.on('error', (err) => {
  console.error('Redis Client Error', err);
});

client.on('connect', () => {
  console.log('✅ Connected to Redis');
});

client.on('reconnecting', () => {
  console.log('🔄 Reconnecting to Redis...');
});

/**
 * Cache key prefixes for organization
 */
const CACHE_PREFIXES = {
  CITY_DATA: 'city:data:',
  FEATURES: 'features:',
  SCORES: 'scores:',
  PREDICTIONS: 'predictions:',
  INSIGHTS: 'insights:',
  GEOLOCATION: 'geo:',
  API_RESPONSE: 'api:response:'
};

/**
 * TTL (Time-To-Live) defaults in seconds
 */
const CACHE_TTL = {
  SHORT: 60,           // 1 minute
  MEDIUM: 300,         // 5 minutes
  STANDARD: 600,       // 10 minutes
  LONG: 3600,          // 1 hour
  VERY_LONG: 86400     // 24 hours
};

/**
 * Set cache value
 */
export const set = async (key, value, ttl = CACHE_TTL.STANDARD) => {
  try {
    await client.setEx(key, ttl, JSON.stringify(value));
    return true;
  } catch (err) {
    console.warn('Redis SET error:', err.message);
    return false;
  }
};

/**
 * Get cache value
 */
export const get = async (key) => {
  try {
    const data = await client.get(key);
    if (!data) return null;
    return JSON.parse(data);
  } catch (err) {
    console.warn('Redis GET error:', err.message);
    return null;
  }
};

/**
 * Delete cache key
 */
export const del = async (key) => {
  try {
    await client.del(key);
    return true;
  } catch (err) {
    console.warn('Redis DEL error:', err.message);
    return false;
  }
};

/**
 * Delete keys matching pattern
 */
export const delPattern = async (pattern) => {
  try {
    const keys = await client.keys(pattern);
    if (keys.length > 0) {
      await client.del(keys);
    }
    return keys.length;
  } catch (err) {
    console.warn('Redis DEL PATTERN error:', err.message);
    return 0;
  }
};

/**
 * Clear all cache
 */
export const clear = async () => {
  try {
    await client.flushDb();
    console.log('✅ Cache cleared');
    return true;
  } catch (err) {
    console.warn('Redis FLUSH error:', err.message);
    return false;
  }
};

/**
 * Cache city data
 */
export const cacheCityData = async (lat, lng, data, ttl = CACHE_TTL.LONG) => {
  const key = `${CACHE_PREFIXES.CITY_DATA}${Math.round(lat * 1000)}_${Math.round(lng * 1000)}`;
  return set(key, data, ttl);
};

/**
 * Get cached city data
 */
export const getCachedCityData = async (lat, lng) => {
  const key = `${CACHE_PREFIXES.CITY_DATA}${Math.round(lat * 1000)}_${Math.round(lng * 1000)}`;
  return get(key);
};

/**
 * Cache features
 */
export const cacheFeatures = async (hash, features, ttl = CACHE_TTL.LONG) => {
  const key = `${CACHE_PREFIXES.FEATURES}${hash}`;
  return set(key, features, ttl);
};

/**
 * Cache scores
 */
export const cacheScores = async (hash, scores, ttl = CACHE_TTL.LONG) => {
  const key = `${CACHE_PREFIXES.SCORES}${hash}`;
  return set(key, scores, ttl);
};

/**
 * Cache predictions
 */
export const cachePredictions = async (locationId, years, predictions, ttl = CACHE_TTL.VERY_LONG) => {
  const key = `${CACHE_PREFIXES.PREDICTIONS}${locationId}_${years}`;
  return set(key, predictions, ttl);
};

/**
 * Get cached predictions
 */
export const getCachedPredictions = async (locationId, years) => {
  const key = `${CACHE_PREFIXES.PREDICTIONS}${locationId}_${years}`;
  return get(key);
};

/**
 * Cache insights
 */
export const cacheInsights = async (hash, insights, ttl = CACHE_TTL.VERY_LONG) => {
  const key = `${CACHE_PREFIXES.INSIGHTS}${hash}`;
  return set(key, insights, ttl);
};

/**
 * Get cache statistics
 */
export const getStats = async () => {
  try {
    const info = await client.info('memory');
    const keys = await client.keys('*');
    
    return {
      memory_used: info.used_memory_human,
      total_keys: keys.length,
      key_breakdown: {
        city_data: (await client.keys(`${CACHE_PREFIXES.CITY_DATA}*`)).length,
        features: (await client.keys(`${CACHE_PREFIXES.FEATURES}*`)).length,
        scores: (await client.keys(`${CACHE_PREFIXES.SCORES}*`)).length,
        predictions: (await client.keys(`${CACHE_PREFIXES.PREDICTIONS}*`)).length,
        insights: (await client.keys(`${CACHE_PREFIXES.INSIGHTS}*`)).length
      }
    };
  } catch (err) {
    console.warn('Redis STATS error:', err.message);
    return null;
  }
};

/**
 * Middleware for caching API responses
 */
export const cacheMiddleware = (ttl = CACHE_TTL.STANDARD) => {
  return async (req, res, next) => {
    const { lat, lng } = req.query;
    
    // Only cache GET requests with lat/lng
    if (req.method === 'GET' && lat && lng) {
      const cacheKey = `${CACHE_PREFIXES.API_RESPONSE}${req.path}_${lat}_${lng}`;
      
      // Try to get from cache
      const cached = await get(cacheKey);
      if (cached) {
        return res.json({ ...cached, x_cache: 'HIT' });
      }
      
      // Capture original res.json
      const originalJson = res.json;
      res.json = function (data) {
        // Cache the response
        set(cacheKey, data, ttl);
        res.json = originalJson;
        res.set('X-Cache', 'MISS');
        return originalJson.call(this, data);
      };
    }
    
    next();
  };
};

/**
 * Connect to Redis
 */
export const connect = async () => {
  try {
    await client.connect();
    console.log('✅ Redis Connected');
    return client;
  } catch (err) {
    console.error('❌ Redis Connection Failed:', err.message);
    throw err;
  }
};

/**
 * Disconnect from Redis
 */
export const disconnect = async () => {
  try {
    await client.quit();
    console.log('✅ Redis Disconnected');
  } catch (err) {
    console.error('Redis Disconnect Error:', err);
  }
};

export default {
  set,
  get,
  del,
  delPattern,
  clear,
  cacheCityData,
  getCachedCityData,
  cacheFeatures,
  cacheScores,
  cachePredictions,
  getCachedPredictions,
  cacheInsights,
  getStats,
  cacheMiddleware,
  connect,
  disconnect,
  CACHE_PREFIXES,
  CACHE_TTL,
  client
};
