import { Router } from 'express';

const router = Router();
const cache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 8000;

function toNum(v, fallback = NaN) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiry) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

function cacheSet(key, value, ttlMs = CACHE_TTL_MS) {
  cache.set(key, { value, expiry: Date.now() + ttlMs });
  return value;
}

function dateToYYYYMMDD(d) {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

function buildWindVectors(hourly, limit = 48) {
  const ws = hourly?.WS10M || {};
  const wd = hourly?.WD10M || {};
  const keys = Object.keys(ws).slice(-limit);
  return keys.map((k) => {
    const speed = Number(ws[k]);
    const direction = Number(wd[k]);
    const rad = (direction * Math.PI) / 180;
    const u = -(speed * Math.sin(rad));
    const v = -(speed * Math.cos(rad));
    return {
      timestamp: k,
      speed,
      direction,
      u: Number.isFinite(u) ? Number(u.toFixed(3)) : 0,
      v: Number.isFinite(v) ? Number(v.toFixed(3)) : 0,
    };
  }).filter((r) => Number.isFinite(r.speed) && Number.isFinite(r.direction));
}

function buildAqiFallbackPayload(lat, lng, source, openAqJson) {
  const results = openAqJson?.results || openAqJson?.data || [];
  const stations = Array.isArray(results) ? results : [];
  const station = stations[0] || null;
  const sensors = station?.sensors || [];

  const find = (name) => {
    const sensor = sensors.find((item) => String(item?.parameter?.name || '').toLowerCase() === name);
    return Number(sensor?.latest?.value ?? NaN);
  };

  const pm25 = find('pm25');
  const pm10 = find('pm10');
  const no2 = find('no2');
  const o3 = find('o3');
  const so2 = find('so2');
  const aqi = Number.isFinite(pm25) ? Math.max(0, Math.min(500, pm25 * 2.1 + (Number.isFinite(pm10) ? pm10 * 0.4 : 0))) : null;
  const co2 = Number.isFinite(pm25) ? 385 + pm25 * 2.2 + (Number.isFinite(no2) ? no2 * 0.8 : 0) : null;
  const o2 = Number.isFinite(pm25) || Number.isFinite(no2)
    ? Math.max(18, Math.min(22, 21.1 - (Number.isFinite(pm25) ? pm25 : 0) * 0.008 - (Number.isFinite(no2) ? no2 : 0) * 0.0015))
    : null;

  return {
    provider: source,
    lat,
    lng,
    timestamp: Date.now(),
    city: station?.city || station?.locality || null,
    aqi,
    pm25: Number.isFinite(pm25) ? pm25 : null,
    pm10: Number.isFinite(pm10) ? pm10 : null,
    no2: Number.isFinite(no2) ? no2 : null,
    so2: Number.isFinite(so2) ? so2 : null,
    o3: Number.isFinite(o3) ? o3 : null,
    co2: Number.isFinite(co2) ? co2 : null,
    o2: Number.isFinite(o2) ? o2 : null,
    fallbackFrom: 'waqi',
    raw: openAqJson || null,
  };
}

function buildSyntheticFallbackPayload(lat, lng, reason = 'synthetic-fallback') {
  const seed = Math.abs(Math.round(lat * 1000) * 31 + Math.round(lng * 1000) * 17);
  const aqi = 45 + (seed % 120);
  const pm25 = Math.round((aqi * 0.42 + (seed % 11)) * 10) / 10;
  const pm10 = Math.round((aqi * 0.58 + (seed % 13)) * 10) / 10;
  const no2 = Math.round((10 + (seed % 35)) * 10) / 10;
  const so2 = Math.round((2 + (seed % 12) * 0.3) * 10) / 10;
  const o3 = Math.round((18 + (seed % 28)) * 10) / 10;
  const co2 = Math.round((395 + aqi * 2.2 + (seed % 40)) * 10) / 10;
  const o2 = Math.max(18, Math.min(22, Math.round((21.1 - aqi * 0.006) * 10) / 10));

  return {
    provider: reason,
    lat,
    lng,
    timestamp: Date.now(),
    city: null,
    aqi,
    pm25,
    pm10,
    no2,
    so2,
    o3,
    co2,
    o2,
    raw: null,
  };
}

function buildOverpassQuery(lat, lng, radius = 5000) {
  return `[out:json][timeout:25];(node(around:${radius},${lat},${lng})["amenity"~"hospital|police|fire_station|school"];way(around:${radius},${lat},${lng})["amenity"~"hospital|police|fire_station|school"];relation(around:${radius},${lat},${lng})["amenity"~"hospital|police|fire_station|school"];);out center;`;
}

async function fetchOverpassOnce(lat, lng, radius = 5000) {
  const query = buildOverpassQuery(lat, lng, radius);
  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass.openstreetmap.ru/api/interpreter',
  ];

  for (const endpoint of endpoints) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        body: query,
        signal: controller.signal,
        headers: {
          'Content-Type': 'text/plain',
          'User-Agent': 'UrbanRealityOS/2.0',
          Accept: 'application/json',
        },
      });

      if (!response.ok) continue;
      const json = await response.json();
      if (json?.elements) return json;
    } catch {
      // try next endpoint
    } finally {
      clearTimeout(timeoutId);
    }
  }

  return { elements: [] };
}

async function fetchOpenAQFallback(lat, lng) {
  const openAqKey = process.env.OPENAQ_API_KEY || '';
  const url = `https://api.openaq.org/v3/locations?coordinates=${lat},${lng}&radius=50000&limit=1`;
  const headers = {
    Accept: 'application/json',
    'User-Agent': 'UrbanRealityOS/2.0',
  };
  if (openAqKey) headers['X-API-Key'] = openAqKey;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    if (!response.ok) return null;
    const json = await response.json();
    return buildAqiFallbackPayload(lat, lng, 'openaq-fallback', json);
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

router.get('/overpass', async (req, res) => {
  try {
    const lat = toNum(req.query.lat);
    const lng = toNum(req.query.lng);
    const radius = Math.min(10000, Math.max(1000, toNum(req.query.radius, 5000)));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return res.status(400).json({ error: 'lat and lng are required' });
    }

    const key = `overpass:${lat.toFixed(3)}:${lng.toFixed(3)}:${radius}`;
    const cached = cacheGet(key);
    if (cached) return res.json({ ...cached, cached: true });

    const data = await fetchOverpassOnce(lat, lng, radius);
    return res.json(cacheSet(key, data, 10 * 60 * 1000));
  } catch (err) {
    return res.json({ elements: [], error: err?.message || 'overpass proxy failed' });
  }
});

router.get('/waqi', async (req, res) => {
  try {
    const lat = toNum(req.query.lat);
    const lng = toNum(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return res.status(400).json({ error: 'lat and lng are required' });
    }

    const token = process.env.WAQI_TOKEN || process.env.WAQI_API_TOKEN || '';
    const key = `waqi:${lat.toFixed(3)}:${lng.toFixed(3)}`;
    const cached = cacheGet(key);
    if (cached) return res.json({ ...cached, cached: true });

    if (token) {
      const url = `https://api.waqi.info/feed/geo:${lat};${lng}/?token=${token}`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

      try {
        const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: controller.signal });
        if (response.ok) {
          const json = await response.json();
          if (json?.status === 'ok' && json?.data) {
            const iaqi = json.data.iaqi || {};
            const payload = {
              provider: 'waqi',
              lat,
              lng,
              timestamp: Date.now(),
              city: json.data.city?.name || null,
              aqi: toNum(json.data.aqi, null),
              pm25: toNum(iaqi.pm25?.v, null),
              pm10: toNum(iaqi.pm10?.v, null),
              no2: toNum(iaqi.no2?.v, null),
              so2: toNum(iaqi.so2?.v, null),
              o3: toNum(iaqi.o3?.v, null),
              co2: toNum(iaqi.co?.v, null) != null ? toNum(iaqi.co?.v, null) * 18 : null,
              raw: json.data,
            };

            return res.json(cacheSet(key, payload));
          }
        }
      } catch (err) {
        console.warn('WAQI upstream fetch failed:', err?.message || err);
      } finally {
        clearTimeout(timeoutId);
      }
    }

    const fallback = await fetchOpenAQFallback(lat, lng);
    if (fallback) {
      return res.json(cacheSet(key, fallback, 2 * 60 * 1000));
    }

    return res.json(cacheSet(key, buildSyntheticFallbackPayload(lat, lng), 60 * 1000));
  } catch (err) {
    const lat = toNum(req.query.lat);
    const lng = toNum(req.query.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      return res.json(buildSyntheticFallbackPayload(lat, lng, 'waqi-error-fallback'));
    }
    return res.status(500).json({ error: err.message || 'WAQI proxy failed' });
  }
});

router.get('/history', async (req, res) => {
  try {
    const lat = toNum(req.query.lat);
    const lng = toNum(req.query.lng);
    const hours = Math.min(240, Math.max(24, toNum(req.query.hours, 72)));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return res.status(400).json({ error: 'lat and lng are required' });
    }

    const key = `hist:${lat.toFixed(3)}:${lng.toFixed(3)}:${hours}`;
    const cached = cacheGet(key);
    if (cached) return res.json({ ...cached, cached: true });

    const pastDays = Math.ceil(hours / 24);
    const params = new URLSearchParams({
      latitude: String(lat),
      longitude: String(lng),
      timezone: 'UTC',
      past_days: String(Math.min(10, Math.max(1, pastDays))),
      hourly: 'us_aqi,pm2_5,pm10,nitrogen_dioxide,sulphur_dioxide,ozone,carbon_monoxide',
    });

    const url = `https://air-quality-api.open-meteo.com/v1/air-quality?${params.toString()}`;
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!response.ok) return res.status(response.status).json({ error: 'history upstream error' });

    const json = await response.json();
    const hourly = json?.hourly || {};
    const time = hourly.time || [];
    const start = Math.max(0, time.length - hours);

    const series = [];
    for (let i = start; i < time.length; i++) {
      series.push({
        timestamp: time[i],
        aqi: toNum(hourly.us_aqi?.[i], null),
        pm25: toNum(hourly.pm2_5?.[i], null),
        pm10: toNum(hourly.pm10?.[i], null),
        no2: toNum(hourly.nitrogen_dioxide?.[i], null),
        so2: toNum(hourly.sulphur_dioxide?.[i], null),
        o3: toNum(hourly.ozone?.[i], null),
        co2: toNum(hourly.carbon_monoxide?.[i], null),
      });
    }

    const payload = {
      provider: 'open-meteo',
      lat,
      lng,
      hours,
      generatedAt: Date.now(),
      series,
    };

    return res.json(cacheSet(key, payload, 10 * 60 * 1000));
  } catch (err) {
    return res.status(500).json({ error: err.message || 'history proxy failed' });
  }
});

router.get('/nasa/wind', async (req, res) => {
  try {
    const lat = toNum(req.query.lat);
    const lng = toNum(req.query.lng);
    const hours = Math.min(120, Math.max(12, toNum(req.query.hours, 48)));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return res.status(400).json({ error: 'lat and lng are required' });
    }

    const key = `wind:${lat.toFixed(3)}:${lng.toFixed(3)}:${hours}`;
    const cached = cacheGet(key);
    if (cached) return res.json({ ...cached, cached: true });

    const end = new Date();
    const start = new Date(end.getTime() - 3 * 24 * 60 * 60 * 1000);
    const startStr = dateToYYYYMMDD(start);
    const endStr = dateToYYYYMMDD(end);

    const params = new URLSearchParams({
      parameters: 'WS10M,WD10M',
      community: 'RE',
      longitude: String(lng),
      latitude: String(lat),
      start: startStr,
      end: endStr,
      format: 'JSON',
    });

    const url = `https://power.larc.nasa.gov/api/temporal/hourly/point?${params.toString()}`;
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!response.ok) return res.status(response.status).json({ error: 'NASA wind upstream error' });

    const json = await response.json();
    const parameter = json?.properties?.parameter || {};
    const vectors = buildWindVectors(parameter, hours);

    const payload = {
      provider: 'nasa-power',
      lat,
      lng,
      hours,
      generatedAt: Date.now(),
      vectors,
    };

    return res.json(cacheSet(key, payload, 10 * 60 * 1000));
  } catch (err) {
    return res.status(500).json({ error: err.message || 'nasa wind proxy failed' });
  }
});

export default router;
