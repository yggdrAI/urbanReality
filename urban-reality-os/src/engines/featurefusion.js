// ================================================
// Raw signals → normalized feature vector for AI + scoring
// ================================================

import { safeNumber, estimateRegionalMetrics } from '../utils/urbanIntelligence';

const clamp01 = (value) => Math.max(0, Math.min(1, Number(value) || 0));

const AREA_KM2_EST = 25;

/**
 * @param {object} ctx
 * @param {number} ctx.lat
 * @param {number} ctx.lng
 * @param {number} ctx.population
 * @param {number} ctx.aqi
 * @param {number} ctx.rainfallMm
 * @param {number|null} ctx.tempC
 * @param {number} ctx.floodRisk01
 * @param {object} ctx.facilities — { hospitals, policeStations, fireStations, schools }
 * @param {object|null} ctx.geo — { city, district, state }
 * @param {object} ctx.satellite — from earthEngineAdapter + estimates
 * @param {object|null} ctx.climo — { tAvgC, rainfallClimoMm }
 */
export function buildUrbanFeatures(ctx) {
  const pop = safeNumber(ctx.population, 100_000);
  const aqi = safeNumber(ctx.aqi, 75);
  const rainfallMm = safeNumber(ctx.rainfallMm, 0);
  const tempC =
    ctx.tempC != null && Number.isFinite(Number(ctx.tempC))
      ? safeNumber(ctx.tempC, 28)
      : ctx.climo?.tAvgC != null
        ? safeNumber(ctx.climo.tAvgC, 28)
        : null;

  const est = estimateRegionalMetrics(ctx.lat, ctx.lng);
  const ndvi01 =
    ctx.satellite?.ndvi01 != null
      ? clamp01(ctx.satellite.ndvi01)
      : clamp01(est.ndvi01);
  const night01 =
    ctx.satellite?.nightLights01 != null
      ? clamp01(ctx.satellite.nightLights01)
      : clamp01(est.nightLights01);
  const waterProx =
    ctx.satellite?.waterProximity01 != null
      ? clamp01(ctx.satellite.waterProximity01)
      : clamp01(est.coastalFlood01 * 0.9 + 0.05);

  const h = safeNumber(ctx.facilities?.hospitals, 0);
  const schools = safeNumber(ctx.facilities?.schools, 0);
  const police = safeNumber(ctx.facilities?.policeStations, 0);
  const fire = safeNumber(ctx.facilities?.fireStations, 0);

  const density = pop / AREA_KM2_EST;
  const hospitalDensity = pop > 0 ? (h / pop) * 100_000 : 0;
  const roadDensity = clamp01((police + fire + schools) / Math.max(8, pop / 120_000));
  const greenCoverPct = clamp01(ndvi01) * 100;
  const elevationM = safeNumber(ctx.satellite?.elevationM, est.elevationPriorM);

  return {
    populationDensity: Math.round(density),
    hospitalDensity: Number(hospitalDensity.toFixed(3)),
    roadDensity: Number(roadDensity.toFixed(3)),
    greenCover: Math.round(greenCoverPct),
    airQualityIndex: Math.round(aqi),
    nightLightIntensity: Number(night01.toFixed(3)),
    avgTemperature: tempC != null ? Number(tempC.toFixed(1)) : null,
    rainfall: Number(rainfallMm.toFixed(2)),
    rainfallClimoMm:
      ctx.climo?.rainfallClimoMm != null
        ? Number(safeNumber(ctx.climo.rainfallClimoMm, 0).toFixed(1))
        : null,
    elevation: Math.round(elevationM),
    waterProximity: Number(waterProx.toFixed(3)),
    floodRisk01: clamp01(ctx.floodRisk01),
    city: ctx.geo?.city || null,
    district: ctx.geo?.district || null,
    state: ctx.geo?.state || null,
    satelliteSource: ctx.satellite?.source || 'estimated',
  };
}