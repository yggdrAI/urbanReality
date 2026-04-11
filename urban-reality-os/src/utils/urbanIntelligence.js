export function safeNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function clamp100(value) {
  return Math.max(0, Math.min(100, Math.round(safeNumber(value, 0))));
}

export function normalizeValue(value, min, max) {
  const v = safeNumber(value, 0);
  const lo = safeNumber(min, 0);
  const hi = safeNumber(max, 100);
  if (hi <= lo) return 0;
  const pct = ((v - lo) / (hi - lo)) * 100;
  return clamp100(pct);
}

export function parseRiskNumeric01(risk, fallback = 0.3) {
  if (risk === null || risk === undefined) return safeNumber(fallback, 0.3);

  if (typeof risk === 'number') {
    if (!Number.isFinite(risk)) return safeNumber(fallback, 0.3);
    return risk > 1 ? Math.max(0, Math.min(1, risk / 100)) : Math.max(0, Math.min(1, risk));
  }

  if (typeof risk === 'string') {
    const normalized = risk.toLowerCase();
    if (normalized.includes('severe')) return 0.78;
    if (normalized.includes('moderate')) return 0.56;
    if (normalized.includes('low')) return 0.22;
    const numeric = Number(normalized.replace('%', '').trim());
    if (Number.isFinite(numeric)) {
      return numeric > 1 ? Math.max(0, Math.min(1, numeric / 100)) : Math.max(0, Math.min(1, numeric));
    }
  }

  return safeNumber(fallback, 0.3);
}

export function isLikelyIndia(lat, lng) {
  const la = safeNumber(lat, NaN);
  const ln = safeNumber(lng, NaN);
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return false;
  return la >= 6 && la <= 38.5 && ln >= 68 && ln <= 98.5;
}

export function estimateRegionalMetrics(lat, lng) {
  const la = safeNumber(lat, 0);
  const ln = safeNumber(lng, 0);

  const nearMumbai = Math.abs(la - 19.076) < 3 && Math.abs(ln - 72.8777) < 3;
  const nearCoastBand = (ln < 74.5 || ln > 87.5) && la < 23.5;
  const himalayan = la > 31.5 && ln > 74.5 && ln < 81.5;
  const biharRuralBand = la > 24.5 && la < 27 && ln > 83.5 && ln < 87.5;

  return {
    coastalFlood01: nearMumbai ? 0.48 : nearCoastBand ? 0.34 : 0.18,
    ruralSparse01: biharRuralBand ? 0.58 : la > 24 && la < 27 ? 0.42 : 0.28,
    elevationPriorM: himalayan ? 3500 : 120,
    nightLights01: nearMumbai ? 0.86 : biharRuralBand ? 0.34 : 0.62,
  };
}

export function deriveDataConfidence({ hadGeocode, hadAqi, hadRain, hadTraffic } = {}) {
  const score = [hadGeocode, hadAqi, hadRain, hadTraffic].filter(Boolean).length;
  if (score >= 4) return 'high';
  if (score >= 2) return 'medium';
  return 'estimated';
}

export class SpatialCache {
  constructor(precision = 3, ttlMs = 60_000) {
    this.precision = precision;
    this.ttlMs = ttlMs;
    this.cache = new Map();
    this.jitterToleranceDeg = Math.max(0.00011, Math.pow(10, -(precision - 1)) * 1.25);
  }

  key(lat, lng) {
    return `${safeNumber(lat, 0).toFixed(this.precision)}:${safeNumber(lng, 0).toFixed(this.precision)}`;
  }

  set(lat, lng, value) {
    this.cache.set(this.key(lat, lng), { value, ts: Date.now() });
  }

  get(lat, lng) {
    const key = this.key(lat, lng);
    const hit = this.cache.get(key);
    if (hit) {
      if (Date.now() - hit.ts > this.ttlMs) {
        this.cache.delete(key);
      } else {
        return hit.value;
      }
    }

    const qLat = safeNumber(lat, NaN);
    const qLng = safeNumber(lng, NaN);
    if (!Number.isFinite(qLat) || !Number.isFinite(qLng)) return null;

    const now = Date.now();
    let nearest = null;
    let nearestDist = Infinity;

    for (const [k, entry] of this.cache.entries()) {
      if (!entry) continue;
      if (now - entry.ts > this.ttlMs) {
        this.cache.delete(k);
        continue;
      }

      const [latStr, lngStr] = k.split(':');
      const cLat = Number(latStr);
      const cLng = Number(lngStr);
      if (!Number.isFinite(cLat) || !Number.isFinite(cLng)) continue;

      const dLat = Math.abs(cLat - qLat);
      const dLng = Math.abs(cLng - qLng);
      if (dLat > this.jitterToleranceDeg || dLng > this.jitterToleranceDeg) continue;

      const dist = dLat + dLng;
      if (dist < nearestDist) {
        nearestDist = dist;
        nearest = entry.value;
      }
    }

    return nearest;
  }

  clear() {
    this.cache.clear();
  }
}

export const cityDataCache = new SpatialCache(3, 5 * 60_000);