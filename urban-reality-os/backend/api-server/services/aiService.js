import axios from 'axios';
import { safeNumber } from '../utils/safe.js';
import { createLogger } from './logger.js';

const log = createLogger('ai');

const PYTHON_AI_URL = (process.env.PYTHON_AI_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');

/**
 * @param {object} rawData
 * @param {object} geo
 */
export function computeFeaturesLocal(rawData, geo) {
  const pop = safeNumber(rawData.populationEstimate, 100_000);
  const osm = rawData.osm || [];
  let h = 0;
  let schools = 0;
  let police = 0;
  let fire = 0;
  for (const el of osm) {
    const tags = el.tags || {};
    const am = tags.amenity;
    if (am === 'hospital') h += 1;
    else if (am === 'school') schools += 1;
    else if (am === 'police') police += 1;
    else if (am === 'fire_station') fire += 1;
  }

  const aqi =
    rawData.aqi != null
      ? safeNumber(rawData.aqi, 90)
      : safeNumber(rawData.weather?.tempC != null ? 60 + rawData.weather.tempC : 90, 90);

  const rain = safeNumber(rawData.weather?.rainMm, 0);
  const tempC =
    rawData.weather?.tempC != null
      ? safeNumber(rawData.weather.tempC, 28)
      : rawData.climo?.tAvgC != null
        ? safeNumber(rawData.climo.tAvgC, 28)
        : null;

  const hospitalDensity = pop > 0 ? (h / pop) * 100_000 : 0;
  const infraPoints = police * 2 + fire * 2.5 + schools;

  return {
    populationDensity: Math.round(pop / 25),
    hospitalDensity: Number(hospitalDensity.toFixed(3)),
    roadDensityProxy: Number(Math.min(1, infraPoints / Math.max(8, pop / 120_000)).toFixed(3)),
    greenCoverProxy: 22,
    airQualityIndex: Math.round(aqi),
    nightLightProxy: 0.45,
    avgTemperature: tempC != null ? Number(tempC.toFixed(1)) : null,
    rainfall: Number(rain.toFixed(2)),
    elevationProxy: 120,
    waterProximityProxy: 0.35,
    osmHospitalCount: h,
    osmSchoolCount: schools,
    city: geo?.city || null,
    state: geo?.state || null,
  };
}

export function computeScoresLocal(features) {
  const norm = (v, lo, hi) => {
    if (hi === lo) return 50;
    return Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));
  };

  const healthcare = norm(features.hospitalDensity, 0, 2.8);
  const environment = 100 - norm(features.airQualityIndex, 20, 280);
  const livability = Math.round(0.45 * healthcare + 0.35 * environment + 0.2 * 55);
  const flood01 = Math.min(1, features.rainfall / 85 + 0.15);
  const heat = features.avgTemperature != null ? norm(features.avgTemperature - 25, 0, 18) : norm(features.airQualityIndex, 30, 200);
  const risk = Math.round(flood01 * 42 + heat * 0.35 + (100 - healthcare) * 0.23);

  return {
    livability: Math.max(0, Math.min(100, livability)),
    risk: Math.max(0, Math.min(100, risk)),
    healthcare,
    environment,
  };
}

export function predictFutureLocal(features, scores) {
  const pop0 = features.populationDensity * 25;
  const g = 0.016;
  const years = [2030, 2035, 2040];
  const y0 = new Date().getFullYear();
  return years
    .filter((y) => y > y0)
    .map((year) => {
      const t = year - y0;
      const futurePop = Math.round(pop0 * Math.pow(1 + g, t));
      return {
        year,
        population: futurePop,
        livability: Math.max(0, Math.min(100, Math.round(scores.livability - t * 0.4))),
        risk: Math.round(scores.risk + t * 0.35),
      };
    });
}

/**
 * @param {object} payload — { geo, rawData }
 */
export async function analyzeWithPython(payload, signal) {
  try {
    const { data } = await axios.post(`${PYTHON_AI_URL}/analyze`, payload, {
      timeout: 25_000,
      signal,
      headers: { 'Content-Type': 'application/json' },
    });
    return data;
  } catch (e) {
    log.warn('Python AI unreachable, using Node fallback:', e.message);
    return null;
  }
}

/**
 * Full pipeline: try Python; merge or fallback to Node.
 * @param {object} geo
 * @param {object} rawData
 * @param {AbortSignal} [signal]
 */
export async function runIntelligence(geo, rawData, signal) {
  const featuresLocal = computeFeaturesLocal(rawData, geo);
  const scoresLocal = computeScoresLocal(featuresLocal);
  const predictionsLocal = predictFutureLocal(featuresLocal, scoresLocal);

  const py = await analyzeWithPython({ geo, rawData, featuresSeed: featuresLocal }, signal);

  if (py?.features && py?.scores) {
    return {
      source: 'python',
      features: { ...featuresLocal, ...py.features },
      scores: { ...scoresLocal, ...py.scores },
      predictions: py.predictions || predictionsLocal,
      insights: py.insights || null,
    };
  }

  return {
    source: 'node-fallback',
    features: featuresLocal,
    scores: scoresLocal,
    predictions: predictionsLocal,
    insights: null,
  };
}
