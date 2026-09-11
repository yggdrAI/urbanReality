import CacheEngine from '../core/CacheEngine';
import { fetchRealtimeAQI } from '../utils/aqi';
import { MAJOR_INDIAN_CITIES, OPENWEATHER_KEY } from '../constants/mapConstants';

const TTL_MS = 7 * 60 * 1000;
const MAX_POINTS = 900;

const EMPTY_COLLECTION = { type: 'FeatureCollection', features: [] };
const BACKEND_BASE = (import.meta.env.VITE_BACKEND_URL || '').replace(/\/$/, '');

const METRIC_KEYS = ['aqi', 'pm25', 'pm10', 'no2', 'so2', 'o3', 'co2', 'o2', 'temperature', 'humidity'];

function round3(v) {
  return Math.round(v * 1000) / 1000;
}

function isFiniteNumber(v) {
  return Number.isFinite(Number(v));
}

function buildBackendUrl(path, params = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === undefined || v === '') continue;
    qs.set(k, String(v));
  }
  const basePath = `${BACKEND_BASE}${path}`;
  const query = qs.toString();
  return query ? `${basePath}?${query}` : basePath;
}

function normalizeOpenWeather(payload, city) {
  if (!payload) return null;
  const pm25 = isFiniteNumber(payload.pm25) ? Number(payload.pm25) : null;
  const pm10 = isFiniteNumber(payload.pm10) ? Number(payload.pm10) : null;
  const no2 = isFiniteNumber(payload.no2) ? Number(payload.no2) : null;
  const o3 = isFiniteNumber(payload.o3) ? Number(payload.o3) : null;
  const so2 = null;
  const aqi = isFiniteNumber(payload.aqi) ? Number(payload.aqi) : null;

  // CO2 proxy estimate in ppm using pollutant signature.
  const co2 = (pm25 != null || no2 != null || o3 != null)
    ? Math.max(370, Math.min(900, 385 + (pm25 ?? 0) * 1.8 + (no2 ?? 0) * 0.9 + (o3 ?? 0) * 0.25))
    : null;
  const o2 = pm25 != null || no2 != null
    ? Math.max(18, Math.min(22, 21.1 - (pm25 ?? 0) * 0.008 - (no2 ?? 0) * 0.0015))
    : null;
  const temperature = 22 + (pm25 ?? 0) * 0.03 + (o3 ?? 0) * 0.015;
  const humidity = Math.max(20, Math.min(95, 68 + (pm10 ?? 0) * 0.05 - (no2 ?? 0) * 0.1));

  return {
    lat: city.lat,
    lng: city.lng,
    city: city.name,
    source: 'openweather',
    timestamp: Date.now(),
    aqi,
    pm25,
    pm10,
    no2,
    so2,
    o3,
    co2,
    o2,
    temperature,
    humidity,
  };
}

function buildGridReduced(points, zoom = 10) {
  if (!points.length) return points;
  if (zoom >= 8) return points.slice(0, MAX_POINTS);

  const gridDeg = zoom <= 5 ? 1.2 : zoom <= 7 ? 0.65 : 0.35;
  const buckets = new Map();

  for (const p of points) {
    const gx = Math.round(p.lng / gridDeg);
    const gy = Math.round(p.lat / gridDeg);
    const key = `${gx}:${gy}:${p.type}`;
    if (!buckets.has(key)) {
      buckets.set(key, { ...p, _count: 1 });
      continue;
    }
    const curr = buckets.get(key);
    curr.value = (curr.value * curr._count + p.value) / (curr._count + 1);
    curr.lat = (curr.lat * curr._count + p.lat) / (curr._count + 1);
    curr.lng = (curr.lng * curr._count + p.lng) / (curr._count + 1);
    curr._count += 1;
  }

  return Array.from(buckets.values()).map((p) => ({
    ...p,
    lat: round3(p.lat),
    lng: round3(p.lng),
    value: Math.round(p.value * 10) / 10,
    _count: undefined,
  }));
}

function applyDailyVariation(value, metric, year) {
  if (!isFiniteNumber(value)) return null;
  const normalizedHour = ((Number(year) || 2026) * 3) % 24;
  let peak = 1;
  if (metric === 'aqi' || metric === 'pm25' || metric === 'pm10' || metric === 'co2') {
    peak = 0.86 + 0.28 * Math.sin((normalizedHour / 24) * Math.PI * 2 - Math.PI / 2);
  }
  if (metric === 'o3') {
    peak = 0.82 + 0.36 * Math.sin((normalizedHour / 24) * Math.PI * 2);
  }
  return Math.max(0, value * peak);
}

class EnvironmentalLayerEngine {
  constructor() {
    this._records = [];
    this._history = new Map();
    this._lastByMetric = new Map();
    this._inflight = null;
    this._historicalSeriesCache = new Map();
    this._windCache = new Map();
    this._providers = {
      openweather: true,
      openaq: true,
      waqi: true,
      nasa: true,
    };
  }

  setProviderEnabled(provider, enabled) {
    if (provider in this._providers) this._providers[provider] = Boolean(enabled);
  }

  async _fetchOpenWeatherBatch() {
    if (!OPENWEATHER_KEY) return [];

    const chunkSize = 8;
    const out = [];

    for (let i = 0; i < MAJOR_INDIAN_CITIES.length; i += chunkSize) {
      const chunk = MAJOR_INDIAN_CITIES.slice(i, i + chunkSize);
      const settled = await Promise.allSettled(
        chunk.map(async (city) => {
          const payload = await fetchRealtimeAQI(city.lat, city.lng, OPENWEATHER_KEY);
          return normalizeOpenWeather(payload, city);
        })
      );

      for (const result of settled) {
        if (result.status === 'fulfilled' && result.value) {
          out.push(result.value);
        }
      }
    }

    return out;
  }

  async _fetchFreshRecords(force = false) {
    const key = 'environment:normalized:v1';
    if (this._inflight && !force) return this._inflight;

    const request = CacheEngine.fetch(
      key,
      async () => {
        const batches = [];
        if (this._providers.openweather) batches.push(this._fetchOpenWeatherBatch());
        if (this._providers.openaq) batches.push(this._fetchOpenAQBatch());
        if (this._providers.waqi) batches.push(this._fetchBackendWaqiBatch());

        const settled = await Promise.allSettled(batches);
        const merged = [];
        for (const result of settled) {
          if (result.status === 'fulfilled' && Array.isArray(result.value)) {
            merged.push(...result.value);
          }
        }

        const records = this._mergeByCoordinate(merged);
        this._records = records;
        this._pushHistory(records);
        this._writeIndexedCache(records).catch(() => {});
        return records;
      },
      TTL_MS
    ).catch(() => {
      return this._readIndexedCache().catch(() => this._records || []);
    }).finally(() => {
      this._inflight = null;
    });

    this._inflight = request;
    return request;
  }

  async _fetchBackendWaqiBatch() {
    const chunkSize = 10;
    const merged = [];

    for (let i = 0; i < MAJOR_INDIAN_CITIES.length; i += chunkSize) {
      const chunk = MAJOR_INDIAN_CITIES.slice(i, i + chunkSize);
      const settled = await Promise.allSettled(
        chunk.map(async (city) => {
          const url = buildBackendUrl('/api/openaq/locations', {
            lat: city.lat,
            lng: city.lng,
            radius: 50000,
            limit: 1,
          });
          const response = await fetch(url, { headers: { Accept: 'application/json' } });
          if (!response.ok) return null;
          const json = await response.json();
          const firstResult = Array.isArray(json?.results) ? json.results[0] : null;
          const coords = firstResult?.coordinates || firstResult?.location?.coordinates || {};
          const latValue = Number.isFinite(Number(json?.lat)) ? Number(json.lat) : Number(coords.latitude);
          const lngValue = Number.isFinite(Number(json?.lng)) ? Number(json.lng) : Number(coords.longitude);
          if (!Number.isFinite(latValue) || !Number.isFinite(lngValue)) return null;

          const sensors = firstResult?.sensors || [];
          const find = (name) => {
            const s = sensors.find((x) => String(x?.parameter?.name || '').toLowerCase() === name);
            return Number(s?.latest?.value ?? NaN);
          };
          const pm25 = find('pm25');
          const pm10 = find('pm10');
          const no2 = find('no2');
          const o3 = find('o3');
          const so2 = find('so2');
          const aqi = Number.isFinite(pm25) ? Math.max(0, Math.min(500, pm25 * 2.1 + (Number.isFinite(pm10) ? pm10 * 0.4 : 0))) : null;
          const co2 = Number.isFinite(pm25) ? 385 + pm25 * 2.2 + (Number.isFinite(no2) ? no2 * 0.8 : 0) : null;

          return {
            lat: latValue,
            lng: lngValue,
            city: json.city || firstResult?.city || firstResult?.locality || city.name,
            source: 'openaq-proxy',
            timestamp: Number(json.timestamp) || Date.now(),
            aqi: isFiniteNumber(json.aqi) ? Number(json.aqi) : aqi,
            pm25: isFiniteNumber(json.pm25) ? Number(json.pm25) : (Number.isFinite(pm25) ? pm25 : null),
            pm10: isFiniteNumber(json.pm10) ? Number(json.pm10) : (Number.isFinite(pm10) ? pm10 : null),
            no2: isFiniteNumber(json.no2) ? Number(json.no2) : (Number.isFinite(no2) ? no2 : null),
            so2: isFiniteNumber(json.so2) ? Number(json.so2) : (Number.isFinite(so2) ? so2 : null),
            o3: isFiniteNumber(json.o3) ? Number(json.o3) : (Number.isFinite(o3) ? o3 : null),
            co2: isFiniteNumber(json.co2) ? Number(json.co2) : (Number.isFinite(co2) ? co2 : null),
          };
        })
      );

      for (const result of settled) {
        if (result.status === 'fulfilled' && result.value) merged.push(result.value);
      }
    }

    return merged;
  }

  async _fetchOpenAQBatch() {
    const apiKey = import.meta.env.VITE_OPENAQ_API_KEY || '';

    try {
      const url = buildBackendUrl('/api/openaq/locations', {
        lat: 22.7,
        lng: 79.0,
        radius: 1600000,
        limit: 60,
      });
      const headers = {};
      if (apiKey) headers['X-API-Key'] = apiKey;
      const res = await fetch(url, { headers });
      if (!res.ok) return [];
      const json = await res.json();
      const results = json?.results || [];

      return results.slice(0, 60).map((row) => {
        const coords = row?.coordinates || {};
        const sensors = row?.sensors || [];
        const find = (name) => {
          const s = sensors.find((x) => String(x?.parameter?.name || '').toLowerCase() === name);
          return Number(s?.latest?.value ?? NaN);
        };
        const pm25 = find('pm25');
        const pm10 = find('pm10');
        const no2 = find('no2');
        const o3 = find('o3');
        const so2 = find('so2');
        const aqi = Number.isFinite(pm25) ? Math.max(0, Math.min(500, pm25 * 2.1 + (Number.isFinite(pm10) ? pm10 * 0.4 : 0))) : null;
        const co2 = Number.isFinite(pm25) ? 385 + pm25 * 2.2 + (Number.isFinite(no2) ? no2 * 0.8 : 0) : null;

        return {
          lat: Number(coords.latitude),
          lng: Number(coords.longitude),
          city: row?.city || row?.locality || 'OpenAQ Station',
          source: 'openaq',
          timestamp: Date.now(),
          aqi,
          pm25: Number.isFinite(pm25) ? pm25 : null,
          pm10: Number.isFinite(pm10) ? pm10 : null,
          no2: Number.isFinite(no2) ? no2 : null,
          so2: Number.isFinite(so2) ? so2 : null,
          o3: Number.isFinite(o3) ? o3 : null,
          co2: Number.isFinite(co2) ? co2 : null,
          o2: Number.isFinite(pm25) || Number.isFinite(no2)
            ? Math.max(18, Math.min(22, 21.1 - (Number.isFinite(pm25) ? pm25 : 0) * 0.008 - (Number.isFinite(no2) ? no2 : 0) * 0.0015))
            : null,
          temperature: Number.isFinite(pm25) || Number.isFinite(o3)
            ? 22 + (Number.isFinite(pm25) ? pm25 : 0) * 0.03 + (Number.isFinite(o3) ? o3 : 0) * 0.015
            : null,
          humidity: Number.isFinite(pm10) || Number.isFinite(no2)
            ? Math.max(20, Math.min(95, 68 + (Number.isFinite(pm10) ? pm10 : 0) * 0.05 - (Number.isFinite(no2) ? no2 : 0) * 0.1))
            : null,
        };
      }).filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng));
    } catch {
      return [];
    }
  }

  _mergeByCoordinate(records) {
    const map = new Map();
    for (const r of records) {
      const key = `${round3(r.lat)}:${round3(r.lng)}`;
      if (!map.has(key)) {
        map.set(key, { ...r });
        continue;
      }
      const curr = map.get(key);
      for (const metric of METRIC_KEYS) {
        if (!isFiniteNumber(curr[metric]) && isFiniteNumber(r[metric])) {
          curr[metric] = r[metric];
        }
      }
      curr.source = `${curr.source}+${r.source}`;
      curr.timestamp = Math.max(curr.timestamp || 0, r.timestamp || 0);
    }
    return Array.from(map.values());
  }

  async _readIndexedCache() {
    if (typeof indexedDB === 'undefined') return this._records || [];
    return new Promise((resolve) => {
      const req = indexedDB.open('UrbanRealityEnvCache', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('records')) db.createObjectStore('records', { keyPath: 'key' });
      };
      req.onerror = () => resolve(this._records || []);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('records', 'readonly');
        const store = tx.objectStore('records');
        const getReq = store.get('latest');
        getReq.onerror = () => resolve(this._records || []);
        getReq.onsuccess = () => {
          const value = getReq.result?.value;
          resolve(Array.isArray(value) ? value : this._records || []);
        };
      };
    });
  }

  async _writeIndexedCache(records) {
    if (typeof indexedDB === 'undefined') return;
    return new Promise((resolve) => {
      const req = indexedDB.open('UrbanRealityEnvCache', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('records')) db.createObjectStore('records', { keyPath: 'key' });
      };
      req.onerror = () => resolve();
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('records', 'readwrite');
        tx.objectStore('records').put({ key: 'latest', value: records, ts: Date.now() });
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      };
    });
  }

  _pushHistory(records) {
    const now = Date.now();
    for (const rec of records) {
      for (const metric of METRIC_KEYS) {
        if (!isFiniteNumber(rec[metric])) continue;
        const key = `${metric}:${rec.city}`;
        const arr = this._history.get(key) || [];
        arr.push({ t: now, value: Number(rec[metric]) });
        if (arr.length > 48) arr.shift();
        this._history.set(key, arr);
      }
    }
  }

  _normalizePoints(records, metric, year) {
    const points = [];
    for (const rec of records) {
      const rawValue = rec[metric];
      const value = applyDailyVariation(rawValue, metric, year);
      if (!isFiniteNumber(value)) continue;
      points.push({
        lat: rec.lat,
        lng: rec.lng,
        value: Math.round(Number(value) * 10) / 10,
        type: metric.toUpperCase(),
        timestamp: rec.timestamp || Date.now(),
        city: rec.city,
        source: rec.source,
        pollutants: {
          aqi: rec.aqi,
          pm25: rec.pm25,
          pm10: rec.pm10,
          no2: rec.no2,
          so2: rec.so2,
          o3: rec.o3,
          co2: rec.co2,
          o2: rec.o2,
          temperature: rec.temperature,
          humidity: rec.humidity,
        },
      });
    }
    return points;
  }

  _interpolateIfSparse(points) {
    if (points.length >= 12) return points;
    const fallback = this._lastByMetric.get(points[0]?.type || 'AQI') || [];
    if (!fallback.length) return points;

    const merged = points.length ? [...points] : [];
    for (const p of fallback) {
      const hasNear = merged.some((x) => Math.abs(x.lat - p.lat) < 0.2 && Math.abs(x.lng - p.lng) < 0.2);
      if (!hasNear) merged.push({ ...p, source: `${p.source || 'cache'}-fallback` });
    }
    return merged;
  }

  async getGeoJson(metric = 'aqi', options = {}) {
    const safeMetric = METRIC_KEYS.includes(metric) ? metric : 'aqi';
    const records = await this._fetchFreshRecords(Boolean(options.force));
    const normalized = this._normalizePoints(records, safeMetric, options.year);
    const withFallback = this._interpolateIfSparse(normalized);
    const reduced = buildGridReduced(withFallback, options.zoom);

    this._lastByMetric.set(safeMetric.toUpperCase(), reduced.slice(0, 500));

    return {
      type: 'FeatureCollection',
      features: reduced.map((p) => ({
        type: 'Feature',
        properties: {
          value: p.value,
          type: p.type,
          city: p.city,
          timestamp: p.timestamp,
          source: p.source,
          pollutants: p.pollutants,
          healthImpact: this._healthImpact(p.type.toLowerCase(), p.value),
        },
        geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
      })),
    };
  }

  _healthImpact(metric, value) {
    if (!isFiniteNumber(value)) return 'Unknown';
    if (metric === 'co2') {
      if (value < 450) return 'Low concern';
      if (value < 650) return 'Elevated indoor exposure';
      return 'High concentration risk';
    }
    if (metric === 'o2') {
      if (value >= 20.5) return 'Healthy oxygen range';
      if (value >= 19.5) return 'Slightly reduced oxygen';
      return 'Low oxygen warning';
    }
    if (metric === 'temperature') {
      if (value < 20) return 'Cool';
      if (value < 30) return 'Comfortable';
      if (value < 36) return 'Heat stress risk';
      return 'Extreme heat risk';
    }
    if (metric === 'humidity') {
      if (value < 35) return 'Dry air';
      if (value <= 70) return 'Balanced humidity';
      return 'High humidity stress';
    }
    if (value <= 50) return 'Good';
    if (value <= 100) return 'Moderate';
    if (value <= 150) return 'Unhealthy for sensitive groups';
    if (value <= 200) return 'Unhealthy';
    return 'Very unhealthy';
  }

  getTrend(metric = 'aqi', city) {
    if (!city) return [];
    const key = `${metric}:${city}`;
    return (this._history.get(key) || []).slice(-24);
  }

  async getHistoricalSeries(lat, lng, metric = 'aqi', hours = 72) {
    const safeMetric = METRIC_KEYS.includes(metric) ? metric : 'aqi';
    if (!isFiniteNumber(lat) || !isFiniteNumber(lng)) return [];

    const key = `${safeMetric}:${Number(lat).toFixed(3)}:${Number(lng).toFixed(3)}:${hours}`;
    const hit = this._historicalSeriesCache.get(key);
    if (hit && Date.now() - hit.timestamp < TTL_MS) return hit.series;

    try {
      const url = buildBackendUrl('/api/environment/history', {
        lat,
        lng,
        hours,
      });
      const response = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error(`history HTTP ${response.status}`);
      const json = await response.json();
      const series = (json?.series || [])
        .map((row) => ({ t: new Date(row.timestamp).getTime(), value: Number(row?.[safeMetric]) }))
        .filter((row) => Number.isFinite(row.t) && Number.isFinite(row.value));

      this._historicalSeriesCache.set(key, { timestamp: Date.now(), series });
      return series;
    } catch {
      return [];
    }
  }

  async fetchWindVectors(lat, lng, hours = 48, force = false) {
    if (!isFiniteNumber(lat) || !isFiniteNumber(lng)) return [];
    const key = `${Number(lat).toFixed(3)}:${Number(lng).toFixed(3)}:${hours}`;
    const hit = this._windCache.get(key);
    if (!force && hit && Date.now() - hit.timestamp < TTL_10_MIN) return hit.vectors;

    try {
      const url = buildBackendUrl('/api/environment/nasa/wind', { lat, lng, hours });
      const response = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error(`wind HTTP ${response.status}`);
      const json = await response.json();
      const vectors = (json?.vectors || []).filter((v) =>
        Number.isFinite(Number(v?.u)) && Number.isFinite(Number(v?.v))
      );
      this._windCache.set(key, { timestamp: Date.now(), vectors });
      return vectors;
    } catch {
      return [];
    }
  }

  async getWindAdvectionGeoJson(options = {}) {
    const lat = Number(options.lat);
    const lng = Number(options.lng);
    if (!isFiniteNumber(lat) || !isFiniteNumber(lng)) return EMPTY_COLLECTION;

    const vectors = await this.fetchWindVectors(lat, lng, options.hours || 48, Boolean(options.force));
    if (!vectors.length) return EMPTY_COLLECTION;

    const zoom = Number(options.zoom) || 10;
    const timeSec = Number(options.timeSec) || 0;
    const sample = Math.max(1, Math.min(16, Math.floor(zoom + 2)));
    const sourceVector = vectors[vectors.length - 1];
    const u = Number(sourceVector.u) || 0;
    const v = Number(sourceVector.v) || 0;
    const driftScale = zoom < 7 ? 0.12 : zoom < 10 ? 0.08 : 0.045;
    const driftLng = (u * timeSec * driftScale) / 100;
    const driftLat = (v * timeSec * driftScale) / 100;

    const features = [];
    for (let i = 0; i < sample; i++) {
      const ring = 0.02 + (i % 5) * 0.01;
      const angle = (i / sample) * Math.PI * 2;
      const x = lng + Math.cos(angle) * ring + driftLng;
      const y = lat + Math.sin(angle) * ring + driftLat;
      features.push({
        type: 'Feature',
        properties: {
          speed: Number(sourceVector.speed) || 0,
          direction: Number(sourceVector.direction) || 0,
        },
        geometry: {
          type: 'LineString',
          coordinates: [
            [x, y],
            [x + (u * 0.0025), y + (v * 0.0025)],
          ],
        },
      });
    }

    return { type: 'FeatureCollection', features };
  }

  getNearestFeature(geojson, lng, lat) {
    if (!geojson?.features?.length || !isFiniteNumber(lng) || !isFiniteNumber(lat)) return null;
    let best = null;
    let bestD = Infinity;

    for (const feature of geojson.features) {
      const [x, y] = feature.geometry?.coordinates || [];
      if (!isFiniteNumber(x) || !isFiniteNumber(y)) continue;
      const d = (x - lng) * (x - lng) + (y - lat) * (y - lat);
      if (d < bestD) {
        bestD = d;
        best = feature;
      }
    }
    return best;
  }

  getEmptyCollection() {
    return EMPTY_COLLECTION;
  }
}

export default new EnvironmentalLayerEngine();
