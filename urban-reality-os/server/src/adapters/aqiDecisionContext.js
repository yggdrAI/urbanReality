/**
 * Compact decision context for Gemini — assembled from existing adapters only.
 * Never invents AQI / forecast numbers.
 */
import {
  buildAlertFeed,
  buildDataHealth,
  buildEnrichedHotspots,
  buildPopulationExposureEstimate,
  buildPriorityZones,
  buildSituationRecommendations,
  buildWhyHereNarrative,
} from './aqiIntelligence.js';
import { CONFORMAL_COVERAGE, safeAqiNumber } from './aqiForecastAdapter.js';

/**
 * @param {object} opts
 * @param {object} opts.view — station forecast view from aqiForecastAdapter
 * @param {object|null} opts.surface — ncr map surface
 * @param {object|null} opts.hotspot
 * @param {object|null} opts.facilityData
 * @param {string|number} opts.horizon
 */
export function buildAqiDecisionContext({
  view = null,
  surface = null,
  hotspot = null,
  facilityData = null,
  horizon = 'current',
} = {}) {
  const why = buildWhyHereNarrative(view?.localExplain, view?.forecastDrivers, {
    aqi: hotspot?.aqi ?? view?.currentAqi,
    trendPct: view?.decision?.trendPct ?? hotspot?.trendPct,
  });

  const hotspots = buildEnrichedHotspots(surface, horizon, 5);
  const exposure = buildPopulationExposureEstimate(surface, horizon);
  const priority = buildPriorityZones(
    (view?.relatedHotspots?.length ? view.relatedHotspots : null) || (hotspot ? [hotspot] : hotspots),
    facilityData,
    { topN: 5 },
  );
  const reco = buildSituationRecommendations({
    hotspot,
    peak: view?.decision?.peak || hotspot?.peak,
    currentAqi: view?.currentAqi,
    category: view?.aqiCategory,
    trendPct: view?.decision?.trendPct ?? hotspot?.trendPct,
  });
  const dataHealth = buildDataHealth(surface, view?.dataFreshness || null);
  const alerts = buildAlertFeed(surface, {
    stationDecision: view?.decision?.alert || null,
    stationName: view?.stationName || view?.name,
  });

  const keyH = view?.keyForecasts || {};
  const h12 = keyH.h12 || keyH['12'] || null;
  const peak = view?.decision?.peak || hotspot?.peak || null;

  return {
    schema_version: 1,
    generated_for: 'gemini_decision_support',
    station: {
      id: view?.stationId || view?.station_id || hotspot?.id || null,
      name: view?.stationName || view?.name || hotspot?.name || null,
      latitude: view?.latitude ?? hotspot?.latitude ?? null,
      longitude: view?.longitude ?? hotspot?.longitude ?? null,
    },
    current: {
      aqi: safeAqiNumber(view?.currentAqi ?? hotspot?.aqi),
      category: view?.aqiCategory || hotspot?.category || null,
      source: view?.currentSource || view?.provenance?.currentSource || null,
      pollutants: view?.pollutants || view?.currentPollutants || null,
    },
    trend: {
      pct: view?.decision?.trendPct ?? hotspot?.trendPct ?? null,
      direction: hotspot?.trendDirection
        || (view?.decision?.trendPct == null ? null : view.decision.trendPct > 3 ? 'up' : view.decision.trendPct < -3 ? 'down' : 'flat'),
    },
    forecast: {
      horizon,
      predicted_aqi: safeAqiNumber(h12?.predicted_aqi ?? h12?.aqi),
      peak: peak
        ? {
          hour: peak.hour,
          aqi: safeAqiNumber(peak.aqi),
          category: peak.category || null,
        }
        : null,
      interval: (h12?.lower_bound != null || peak?.lower != null)
        ? {
          lower: safeAqiNumber(h12?.lower_bound ?? peak?.lower),
          upper: safeAqiNumber(h12?.upper_bound ?? peak?.upper),
          coverage: CONFORMAL_COVERAGE,
          note: 'Conformal residual interval from ML engine — not a calibrated confidence percentage.',
        }
        : null,
      series_length: view?.seriesLength ?? null,
    },
    explainability: {
      available: why.available,
      method: why.method || null,
      rows: (why.rows || []).slice(0, 8),
      summary: why.summary || null,
      disclaimer: why.disclaimer || null,
    },
    why,
    hotspots: hotspots.slice(0, 5).map((h) => ({
      id: h.id,
      name: h.name,
      aqi: h.aqi,
      category: h.category,
      severity: h.severity,
      trendPct: h.trendPct,
    })),
    priority,
    exposure: {
      available: exposure.available,
      estimated: true,
      note: exposure.note || 'Population figures are ESTIMATED (equal-share of Delhi NCR population).',
      bands: exposure.bands || exposure.byBand || null,
      total: exposure.total || null,
    },
    recommendations: {
      available: reco.available,
      headline: reco.headline,
      items: (reco.items || []).slice(0, 5).map((it) => ({
        title: it.action || it.title,
        detail: [it.reason, it.targetArea, it.recommendedTime].filter(Boolean).join(' · '),
        urgency: it.urgency || 'routine',
        action: it.action,
        reason: it.reason,
      })),
      note: reco.note,
    },
    dataHealth: {
      label: dataHealth.overall || null,
      summary: dataHealth.note || `Coverage ${dataHealth.coveragePct ?? '—'}% · missing ${dataHealth.missingPct ?? '—'}%`,
      reasons: (dataHealth.sources || []).map((s) => `${s.name}: ${s.status}${s.detail ? ` (${s.detail})` : ''}`),
      coveragePct: dataHealth.coveragePct ?? null,
      missingPct: dataHealth.missingPct ?? null,
      stationsOnline: dataHealth.stationsOnline ?? null,
      stationsTotal: dataHealth.stationsTotal ?? null,
    },
    alerts: (alerts || []).slice(0, 5).map((a) => ({
      id: a.id,
      severity: a.severity,
      title: a.title,
      message: a.message,
    })),
    conformal_coverage: CONFORMAL_COVERAGE,
    disclaimers: [
      'Gemini interprets system analytics; it does not replace LightGBM forecasts.',
      'Population exposure is ESTIMATED unless a spatial census grid is available.',
      'Conformal bands are residual intervals, not calibrated confidence percentages.',
    ],
  };
}
