import { Router } from 'express';

const router = Router();
const cache = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000;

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

router.get('/waqi', async (req, res) => {
  try {
    const lat = toNum(req.query.lat);
    const lng = toNum(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return res.status(400).json({ error: 'lat and lng are required' });
    }

    const token = process.env.WAQI_TOKEN || process.env.WAQI_API_TOKEN || '';
    if (!token) {
      return res.status(503).json({ error: 'WAQI token missing on server' });
    }

    const key = `waqi:${lat.toFixed(3)}:${lng.toFixed(3)}`;
    const cached = cacheGet(key);
    if (cached) return res.json({ ...cached, cached: true });

    const url = `https://api.waqi.info/feed/geo:${lat};${lng}/?token=${token}`;
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!response.ok) {
      return res.status(response.status).json({ error: 'WAQI upstream error' });
    }

    const json = await response.json();
    if (json?.status !== 'ok' || !json?.data) {
      return res.status(502).json({ error: 'WAQI returned invalid payload', payload: json });
    }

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
  } catch (err) {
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
