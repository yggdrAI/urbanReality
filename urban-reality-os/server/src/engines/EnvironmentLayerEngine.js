import EnvironmentalLayerEngine from './EnvironmentalLayerEngine';

const TTL_MS = 7 * 60 * 1000;
const THROTTLE_MS = 1200;

const EMPTY_COLLECTION = { type: 'FeatureCollection', features: [] };

function clamp01(v) {
  if (!Number.isFinite(v)) return 0;
  if (v < 0) return 0;
  if (v > 1) return 1;
  return v;
}

function normalizeBounds(bounds) {
  if (!bounds) return null;

  const north = Number(bounds.north ?? bounds._ne?.lat ?? bounds.getNorth?.());
  const south = Number(bounds.south ?? bounds._sw?.lat ?? bounds.getSouth?.());
  const east = Number(bounds.east ?? bounds._ne?.lng ?? bounds.getEast?.());
  const west = Number(bounds.west ?? bounds._sw?.lng ?? bounds.getWest?.());

  if (![north, south, east, west].every(Number.isFinite)) return null;

  return {
    north,
    south,
    east,
    west,
    centerLat: (north + south) / 2,
    centerLng: (east + west) / 2,
  };
}

function inBounds(lat, lng, bounds) {
  if (!bounds) return true;
  return lat <= bounds.north && lat >= bounds.south && lng <= bounds.east && lng >= bounds.west;
}

function recordToFeature(record) {
  return {
    type: 'Feature',
    properties: {
      value: record.value,
      type: String(record.type || '').toUpperCase(),
      timestamp: record.timestamp,
    },
    geometry: {
      type: 'Point',
      coordinates: [record.lng, record.lat],
    },
  };
}

function toKey(bounds, type, zoom, year) {
  if (!bounds) return `${type}:global:z${Math.round(Number(zoom) || 0)}:y${Number(year) || 0}`;
  return [
    type,
    `n${bounds.north.toFixed(2)}`,
    `s${bounds.south.toFixed(2)}`,
    `e${bounds.east.toFixed(2)}`,
    `w${bounds.west.toFixed(2)}`,
    `z${Math.round(Number(zoom) || 0)}`,
    `y${Number(year) || 0}`,
  ].join(':');
}

class EnvironmentLayerEngine {
  constructor() {
    this._cache = new Map();
    this._inflight = new Map();
    this._lastFetchAt = new Map();
  }

  getEmptyCollection() {
    return EMPTY_COLLECTION;
  }

  async fetchEnvironmentData(bounds, options = {}) {
    const normalizedBounds = normalizeBounds(bounds);
    const types = Array.isArray(options.types) && options.types.length
      ? options.types
      : ['wind', 'co2', 'o2'];

    const settled = await Promise.allSettled(
      types.map((type) => this._fetchType(type, normalizedBounds, options))
    );

    const merged = [];
    for (const result of settled) {
      if (result.status === 'fulfilled' && Array.isArray(result.value)) {
        merged.push(...result.value);
      }
    }
    return merged;
  }

  async getGeoJsonForType(type, bounds, options = {}) {
    const normalizedBounds = normalizeBounds(bounds);
    if (type === 'wind') {
      return this._pullWindGeoJson(normalizedBounds, options);
    }

    const records = await this._fetchType(type, normalizedBounds, options);
    return {
      type: 'FeatureCollection',
      features: records.map(recordToFeature),
    };
  }

  async _fetchType(type, bounds, options = {}) {
    const safeType = type === 'wind' || type === 'co2' || type === 'o2' ? type : 'co2';
    const zoom = Number(options.zoom) || 10;
    const year = Number(options.year) || 2026;
    const key = toKey(bounds, safeType, zoom, year);
    const now = Date.now();
    const force = Boolean(options.force);

    const cached = this._cache.get(key);
    if (!force && cached && now - cached.timestamp < TTL_MS) {
      return cached.records;
    }

    const lastFetchAt = this._lastFetchAt.get(key) || 0;
    if (!force && cached && now - lastFetchAt < THROTTLE_MS) {
      return cached.records;
    }

    const inflight = this._inflight.get(key);
    if (inflight && !force) return inflight;

    const request = this._pullTypeData(safeType, bounds, options)
      .then((records) => {
        this._cache.set(key, { timestamp: Date.now(), records });
        this._lastFetchAt.set(key, Date.now());
        return records;
      })
      .catch(() => {
        return cached?.records || [];
      })
      .finally(() => {
        this._inflight.delete(key);
      });

    this._inflight.set(key, request);
    return request;
  }

  async _pullTypeData(type, bounds, options) {
    if (type === 'wind') {
      return this._pullWind(bounds, options);
    }
    if (type === 'co2') {
      return this._pullHeatType('co2', bounds, options);
    }
    return this._pullOxygen(bounds, options);
  }

  async _pullHeatType(metric, bounds, options) {
    const geojson = await EnvironmentalLayerEngine.getGeoJson(metric, {
      force: Boolean(options.force),
      zoom: Number(options.zoom) || 10,
      year: Number(options.year) || 2026,
    });
    const features = Array.isArray(geojson?.features) ? geojson.features : [];
    const out = [];

    for (const feature of features) {
      const [lng, lat] = feature?.geometry?.coordinates || [];
      const value = Number(feature?.properties?.value);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(value)) continue;
      if (!inBounds(lat, lng, bounds)) continue;
      out.push({
        lat,
        lng,
        value,
        type: metric,
        timestamp: Number(feature?.properties?.timestamp) || Date.now(),
      });
    }

    return out;
  }

  async _pullOxygen(bounds, options) {
    const geojson = await EnvironmentalLayerEngine.getGeoJson('aqi', {
      force: Boolean(options.force),
      zoom: Number(options.zoom) || 10,
      year: Number(options.year) || 2026,
    });
    const features = Array.isArray(geojson?.features) ? geojson.features : [];
    const out = [];

    for (const feature of features) {
      const [lng, lat] = feature?.geometry?.coordinates || [];
      const aqi = Number(feature?.properties?.value);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(aqi)) continue;
      if (!inBounds(lat, lng, bounds)) continue;

      const pollutants = feature?.properties?.pollutants || {};
      const ndvi = Number(pollutants.ndvi);
      const ndviBoost = Number.isFinite(ndvi) ? (Math.max(-1, Math.min(1, ndvi)) + 1) * 5 : 0;
      const normalizedAqi = clamp01(aqi / 500);
      const o2Index = Math.max(0, Math.min(100, (1 - normalizedAqi) * 100 + ndviBoost));

      out.push({
        lat,
        lng,
        value: Number(o2Index.toFixed(1)),
        type: 'o2',
        timestamp: Number(feature?.properties?.timestamp) || Date.now(),
      });
    }

    return out;
  }

  async _pullWind(bounds, options) {
    const lat = Number(bounds?.centerLat ?? options.lat ?? 22.9734);
    const lng = Number(bounds?.centerLng ?? options.lng ?? 78.6569);
    const windGeo = await EnvironmentalLayerEngine.getWindAdvectionGeoJson({
      lat,
      lng,
      zoom: Number(options.zoom) || 10,
      timeSec: Number(options.timeSec) || Math.floor(Date.now() / 1000),
      force: Boolean(options.force),
      hours: Number(options.hours) || 48,
    });

    const features = Array.isArray(windGeo?.features) ? windGeo.features : [];
    const out = [];

    for (const feature of features) {
      const coords = feature?.geometry?.coordinates;
      const start = Array.isArray(coords) ? coords[0] : null;
      if (!Array.isArray(start) || start.length < 2) continue;
      const lng0 = Number(start[0]);
      const lat0 = Number(start[1]);
      if (!Number.isFinite(lat0) || !Number.isFinite(lng0)) continue;
      if (!inBounds(lat0, lng0, bounds)) continue;
      const value = Number(feature?.properties?.speed);
      if (!Number.isFinite(value)) continue;

      out.push({
        lat: lat0,
        lng: lng0,
        value: Number(value.toFixed(2)),
        type: 'wind',
        timestamp: Date.now(),
      });
    }

    return out;
  }

  async _pullWindGeoJson(bounds, options) {
    const lat = Number(bounds?.centerLat ?? options.lat ?? 22.9734);
    const lng = Number(bounds?.centerLng ?? options.lng ?? 78.6569);
    const windGeo = await EnvironmentalLayerEngine.getWindAdvectionGeoJson({
      lat,
      lng,
      zoom: Number(options.zoom) || 10,
      timeSec: Number(options.timeSec) || Math.floor(Date.now() / 1000),
      force: Boolean(options.force),
      hours: Number(options.hours) || 48,
    });

    const features = Array.isArray(windGeo?.features) ? windGeo.features : [];
    if (!bounds) return { type: 'FeatureCollection', features };

    const filtered = features.filter((feature) => {
      const coords = feature?.geometry?.coordinates;
      const start = Array.isArray(coords) ? coords[0] : null;
      if (!Array.isArray(start) || start.length < 2) return false;
      const lng0 = Number(start[0]);
      const lat0 = Number(start[1]);
      if (!Number.isFinite(lat0) || !Number.isFinite(lng0)) return false;
      return inBounds(lat0, lng0, bounds);
    });

    return { type: 'FeatureCollection', features: filtered };
  }
}

export default new EnvironmentLayerEngine();