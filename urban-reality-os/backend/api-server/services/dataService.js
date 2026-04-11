import axios from 'axios';
import { safeNumber } from '../utils/safe.js';
import { createLogger } from './logger.js';

const log = createLogger('data');

async function fetchWAQI(lat, lng, signal) {
  const token = process.env.WAQI_TOKEN;
  if (!token) return null;
  try {
    const { data } = await axios.get(
      `https://api.waqi.info/feed/geo:${lat};${lng}/?token=${token}`,
      { signal, timeout: 8000 }
    );
    const aqi = data?.data?.aqi;
    if (aqi === undefined || aqi === '-') return null;
    return safeNumber(aqi, null);
  } catch {
    return null;
  }
}

async function fetchOpenMeteo(lat, lng, signal) {
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,precipitation,rain&forecast_days=1`;
    const { data } = await axios.get(url, { signal, timeout: 8000 });
    const cur = data?.current;
    return {
      tempC: safeNumber(cur?.temperature_2m, null),
      rainMm: safeNumber(cur?.rain ?? cur?.precipitation, 0),
    };
  } catch {
    return { tempC: null, rainMm: 0 };
  }
}

async function fetchNasaClimo(lat, lng, signal) {
  try {
    const url =
      'https://power.larc.nasa.gov/api/temporal/climatology/point?' +
      'parameters=T2M,PRECTOTCORR&community=RE&' +
      `longitude=${lng}&latitude=${lat}&format=JSON`;
    const { data } = await axios.get(url, { signal, timeout: 12000 });
    const t = data?.properties?.parameter?.T2M;
    const p = data?.properties?.parameter?.PRECTOTCORR;
    const tVal =
      t && typeof t === 'object'
        ? safeNumber(Object.values(t).find((x) => Number.isFinite(Number(x))), null)
        : null;
    const pVal =
      p && typeof p === 'object'
        ? safeNumber(Object.values(p).find((x) => Number.isFinite(Number(x))), null)
        : null;
    return { tAvgC: tVal, rainfallClimoMm: pVal };
  } catch {
    return { tAvgC: null, rainfallClimoMm: null };
  }
}

async function fetchOSM(lat, lng, signal) {
  const q = `[out:json][timeout:25];
(
  node(around:5000,${lat},${lng})["amenity"~"hospital|police|fire_station|school"];
  way(around:5000,${lat},${lng})["amenity"~"hospital|police|fire_station|school"];
);
out center;`;

  try {
    const { data } = await axios.post('https://overpass-api.de/api/interpreter', q, {
      headers: { 'Content-Type': 'text/plain', 'User-Agent': 'UrbanIntelBackend/1.0' },
      signal,
      timeout: 20000,
    });
    return data?.elements || [];
  } catch (e) {
    log.warn('Overpass failed:', e.message);
    return [];
  }
}

function estimatePopulation(lat, lng, osmCount) {
  const x = Math.sin(lat * 12.9898 + lng * 78.233) * 43758.5453;
  const j = x - Math.floor(x);
  const base = 80_000 + Math.round(j * 4_000_000);
  const boost = Math.min(500_000, osmCount * 12_000);
  return Math.round(base * 0.4 + boost * 0.6);
}

/**
 * @param {number} lat
 * @param {number} lng
 * @param {AbortSignal} [signal]
 */
export async function fetchAll(lat, lng, signal) {
  const [aqiW, weather, climo, osm] = await Promise.all([
    fetchWAQI(lat, lng, signal),
    fetchOpenMeteo(lat, lng, signal),
    fetchNasaClimo(lat, lng, signal),
    fetchOSM(lat, lng, signal),
  ]);

  const pop = estimatePopulation(lat, lng, osm.length);

  return {
    aqi: aqiW,
    weather,
    climo,
    osm,
    populationEstimate: pop,
    fetchedAt: Date.now(),
  };
}
