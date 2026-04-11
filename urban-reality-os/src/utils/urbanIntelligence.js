// ================================================
// Urban intelligence — safe math, normalization, spatial cache, India estimates
// ================================================

/** @returns {number} */
export function safeNumber(value, fallback = 0) {
  if (value === null || value === undefined) return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function clamp01(v) {
  return Math.max(0, Math.min(1, safeNumber(v, 0)));
}

export function clamp100(v) {
  return Math.max(0, Math.min(100, Math.round(safeNumber(v, 0))));
}

/**
 * Linear map to 0–100, then clamped.
 * @param {number} value
 * @param {number} min
 * @param {number} max
 */
export function normalizeValue(value, min, max) {
  const v = safeNumber(value, min);
  const lo = safeNumber(min, 0);
  const hi = safeNumber(max, 1);
  if (hi === lo) return 50;
  return clamp100(((v - lo) / (hi - lo)) * 100);
}

/** Deterministic 0–1 from coordinates (stable “pseudo” priors). */
export function geoJitter01(lat, lng, salt = 0) {
  const x = Math.sin(lat * 12.9898 + lng * 78.233 + salt) * 43758.5453;
  return x - Math.floor(x);
}

const INDIA_BOUNDS = { latMin: 6.5, latMax: 37.5, lngMin: 68.0, lngMax: 97.5 };

export function isLikelyIndia(lat, lng) {
  return (
    lat >= INDIA_BOUNDS.latMin &&
    lat <= INDIA_BOUNDS.latMax &&
    lng >= INDIA_BOUNDS.lngMin &&
    lng <= INDIA_BOUNDS.lngMax
  );
}

/**
 * Fallback metrics when APIs fail — deterministic, India-aware heuristics.
 * @returns {{ populationPrior: number, nightLights01: number, ndvi01: number, coastalFlood01: number, ruralSparse01: number }}
 */
export function estimateRegionalMetrics(lat, lng) {
  const j0 = geoJitter01(lat, lng, 1);
  const j1 = geoJitter01(lat, lng, 2);
  const j2 = geoJitter01(lat, lng, 3);

  let coastalFlood01 = 0;
  if (isLikelyIndia(lat, lng)) {
    const westCoast = lng < 74.5 && lat > 8 && lat < 22;
    const eastCoast = lng > 80 && lat > 15 && lat < 22;
    const gulfCoast = lng > 72 && lng < 74 && lat > 18 && lat < 24;
    if (westCoast || eastCoast || gulfCoast) coastalFlood01 = 0.45 + j0 * 0.35;
  }

  const ruralSparse01 =
    isLikelyIndia(lat, lng) && lat > 22 && lat < 28 && lng > 83 && lng < 89
      ? 0.55 + j1 * 0.25
      : j1 * 0.35;

  const populationPrior = Math.round(
    50_000 + j0 * 4_500_000 * (isLikelyIndia(lat, lng) ? 1 : 0.4)
  );

  return {
    populationPrior,
    nightLights01: 0.15 + j0 * 0.75,
    ndvi01: 0.12 + j1 * 0.55,
    coastalFlood01,
    ruralSparse01,
    elevationPriorM: 50 + j2 * 900,
  };
}

export function riskLabelFromScore01(risk01) {
  const r = clamp01(risk01);
  if (r >= 0.65) return 'Severe';
  if (r >= 0.45) return 'Moderate';
  return 'Low';
}

/**
 * Parse legacy string risk ("Low 🟡") or numeric 0–1.
 * @param {unknown} risk
 * @param {number} fallback01
 * @returns {number} 0–1
 */
export function parseRiskNumeric01(risk, fallback01 = 0.32) {
  if (typeof risk === 'number' && Number.isFinite(risk)) {
    if (risk > 1 && risk <= 100) return clamp01(risk / 100);
    return clamp01(risk);
  }
  if (typeof risk === 'string') {
    const m = risk.match(/-?\d+(\.\d+)?/);
    if (m) return clamp01(parseFloat(m[0]));
    const lower = risk.toLowerCase();
    if (lower.includes('severe')) return 0.75;
    if (lower.includes('moderate')) return 0.52;
    if (lower.includes('low')) return 0.22;
  }
  return clamp01(fallback01);
}

/** @typedef {'high'|'medium'|'estimated'} DataConfidence */

/**
 * @param {{ hadGeocode?: boolean, hadAqi?: boolean, hadRain?: boolean, hadTraffic?: boolean }} flags
 * @returns {DataConfidence}
 */
export function deriveDataConfidence(flags = {}) {
  const n =
    (flags.hadGeocode ? 1 : 0) +
    (flags.hadAqi ? 1 : 0) +
    (flags.hadRain ? 1 : 0) +
    (flags.hadTraffic ? 1 : 0);
  if (n >= 3) return 'high';
  if (n >= 1) return 'medium';
  return 'estimated';
}

export class SpatialCache {
  /**
   * @param {number} [maxSize=50]
   * @param {number} [ttlMs=600000]
   */
  constructor(maxSize = 50, ttlMs = 600000) {
    this.maxSize = maxSize;
    this.ttlMs = ttlMs;
    /** @type {Map<string, { t: number, data: unknown }>} */
    this._map = new Map();
  }

  static key(lat, lng, precision = 2) {
    return `${Number(lat).toFixed(precision)}_${Number(lng).toFixed(precision)}`;
  }

  get(lat, lng) {
    const k = SpatialCache.key(lat, lng);
    const row = this._map.get(k);
    if (!row) return null;
    if (Date.now() - row.t > this.ttlMs) {
      this._map.delete(k);
      return null;
    }
    return row.data;
  }

  /**
   * @param {number} lat
   * @param {number} lng
   * @param {unknown} data
   */
  set(lat, lng, data) {
    const k = SpatialCache.key(lat, lng);
    if (this._map.size >= this.maxSize && !this._map.has(k)) {
      const first = this._map.keys().next().value;
      if (first) this._map.delete(first);
    }
    this._map.set(k, { t: Date.now(), data });
  }
}

export const cityDataCache = new SpatialCache(50, 10 * 60 * 1000);
