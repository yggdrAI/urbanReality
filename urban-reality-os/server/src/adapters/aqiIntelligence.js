/**
 * AQI intelligence helpers — hotspot ranking, alerts, exposure estimates,
 * priority zones, situation recommendations, data health.
 *
 * All numbers come from real station/forecast/facility/city-profile inputs.
 * Population figures are ESTIMATED unless a spatial census grid exists.
 */
import {
  aqiAtHorizon,
  categoryAtHorizon,
  categoryNameFromAqi,
  categoryColorFromAqi,
  safeAqiNumber,
  CONFORMAL_COVERAGE,
} from './aqiForecastAdapter.js';

/** Keep in sync with `utils/cityProfile.js` Delhi entry — used for ESTIMATED exposure only. */
const DELHI_NCR_POPULATION = 32900000;

const DEFAULT_BASE = (
  (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_AQI_FORECAST_URL) ||
  '/aqi-api'
).replace(/\/$/, '');

function baseUrl(opts = {}) {
  return (opts.baseUrl || DEFAULT_BASE).replace(/\/$/, '');
}

async function fetchJson(url, opts = {}) {
  const controller = opts.signal ? null : new AbortController();
  const signal = opts.signal || controller.signal;
  const timeoutMs = opts.timeoutMs ?? 10000;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Request failed (${res.status})`);
    return res.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchAqiDataFreshness(opts = {}) {
  const url = `${baseUrl(opts)}/api/v1/data-freshness`;
  return fetchJson(url, opts);
}

function severityFromAqi(aqi) {
  const n = safeAqiNumber(aqi);
  if (n == null) return { level: 'UNKNOWN', rank: 0 };
  if (n >= 401) return { level: 'CRITICAL', rank: 5 };
  if (n >= 301) return { level: 'CRITICAL', rank: 4 };
  if (n >= 201) return { level: 'HIGH', rank: 3 };
  if (n >= 101) return { level: 'MODERATE', rank: 2 };
  return { level: 'INFO', rank: 1 };
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

function peakFromStation(s) {
  const forecasts = s?.forecasts || {};
  let peak = null;
  for (const h of [1, 3, 6, 12, 24, 48, 72]) {
    const row = forecasts[`h${h}`];
    const aqi = safeAqiNumber(row?.predicted_aqi);
    if (aqi == null) continue;
    if (!peak || aqi > peak.aqi) {
      peak = {
        aqi,
        hour: h,
        timestamp: row?.timestamp ?? null,
        category: row?.aqi_category || categoryNameFromAqi(aqi),
        lower: safeAqiNumber(row?.lower_bound),
        upper: safeAqiNumber(row?.upper_bound),
      };
    }
  }
  return peak;
}

/**
 * Rank hotspots from map-surface stations (real AQI only).
 */
export function buildEnrichedHotspots(surface, horizon = 'current', topN = 5) {
  const stations = Array.isArray(surface?.stations) ? surface.stations : [];
  const ranked = [];
  for (const s of stations) {
    const aqi = aqiAtHorizon(s, horizon);
    if (aqi == null) continue;
    const current = safeAqiNumber(s.current_aqi);
    const h12 = safeAqiNumber(s.forecasts?.h12?.predicted_aqi);
    const trendBase = horizon === 'current' ? current : aqi;
    const trendTarget = h12 ?? safeAqiNumber(s.forecasts?.h6?.predicted_aqi);
    let trendPct = null;
    if (trendBase != null && trendBase > 0 && trendTarget != null) {
      trendPct = ((trendTarget - (horizon === 'current' ? current : aqi)) / (current || trendBase)) * 100;
      if (horizon !== 'current' && current != null && current > 0) {
        trendPct = ((aqi - current) / current) * 100;
      }
    }
    const peak = peakFromStation(s);
    const sev = severityFromAqi(aqi);
    ranked.push({
      id: s.station_id,
      name: s.name,
      aqi,
      currentAqi: current,
      category: categoryAtHorizon(s, horizon) || categoryNameFromAqi(aqi),
      color: categoryColorFromAqi(aqi),
      latitude: s.latitude,
      longitude: s.longitude,
      trendPct,
      trendDirection: trendPct == null ? 'flat' : trendPct > 3 ? 'up' : trendPct < -3 ? 'down' : 'flat',
      peak,
      severity: sev.level,
      severityRank: sev.rank,
      forecastStatus: s.forecast_status || null,
    });
  }
  ranked.sort((a, b) => {
    if (b.severityRank !== a.severityRank) return b.severityRank - a.severityRank;
    return b.aqi - a.aqi;
  });
  return ranked.slice(0, Math.max(0, topN));
}

/**
 * Dynamic alerts from NCR surface + optional station decision alert.
 * Severity: INFO | MODERATE | HIGH | CRITICAL
 */
export function buildAlertFeed(surface, { stationDecision = null, stationName = null } = {}) {
  const alerts = [];
  const stations = Array.isArray(surface?.stations) ? surface.stations : [];

  // City-wide: stations already severe now
  const severeNow = stations.filter((s) => safeAqiNumber(s.current_aqi) >= 301);
  if (severeNow.length) {
    const worst = severeNow
      .map((s) => ({ s, aqi: safeAqiNumber(s.current_aqi) }))
      .sort((a, b) => b.aqi - a.aqi)[0];
    alerts.push({
      id: 'severe-now',
      severity: 'CRITICAL',
      title: 'SEVERE AIR QUALITY OBSERVED',
      message: `${severeNow.length} station(s) currently ≥301 AQI.`,
      location: worst?.s?.name || 'Delhi NCR',
      stationId: worst?.s?.station_id || null,
      predictedAqi: worst?.aqi ?? null,
      hoursAhead: 0,
      peakTime: null,
    });
  }

  // Forecast crossings / rises
  let earliestCross = null;
  for (const s of stations) {
    const cur = safeAqiNumber(s.current_aqi);
    for (const h of [3, 6, 12, 24, 48, 72]) {
      const pred = safeAqiNumber(s.forecasts?.[`h${h}`]?.predicted_aqi);
      if (pred == null) continue;
      const crosses = pred >= 301 && (cur == null || cur < 301);
      const poorCross = pred >= 201 && (cur == null || cur < 201);
      const rapid = cur != null && pred - cur >= 40;
      if (!crosses && !poorCross && !rapid) continue;
      const candidate = {
        id: `fc-${s.station_id}-${h}`,
        severity: pred >= 301 ? 'CRITICAL' : pred >= 201 ? 'HIGH' : 'MODERATE',
        title: crosses
          ? 'AQI PREDICTED TO EXCEED 300'
          : poorCross
            ? 'AQI PREDICTED TO EXCEED 200'
            : 'RAPID AQI RISE FORECAST',
        message: `Forecast AQI ${Math.round(pred)} at +${h}h${cur != null ? ` (now ${Math.round(cur)})` : ''}.`,
        location: s.name,
        stationId: s.station_id,
        predictedAqi: pred,
        hoursAhead: h,
        peakTime: s.forecasts?.[`h${h}`]?.timestamp || null,
      };
      if (!earliestCross || h < earliestCross.hoursAhead) earliestCross = candidate;
      break;
    }
  }
  if (earliestCross) alerts.push(earliestCross);

  // Approaching peak (city max peak within 12h)
  let nearPeak = null;
  for (const s of stations) {
    const peak = peakFromStation(s);
    if (!peak || peak.hour == null || peak.hour > 12) continue;
    if (peak.aqi < 201) continue;
    if (!nearPeak || peak.hour < nearPeak.hoursAhead) {
      nearPeak = {
        id: `peak-${s.station_id}`,
        severity: peak.aqi >= 301 ? 'CRITICAL' : 'HIGH',
        title: 'APPROACHING FORECAST PEAK',
        message: `Peak ${Math.round(peak.aqi)} AQI expected around +${peak.hour}h.`,
        location: s.name,
        stationId: s.station_id,
        predictedAqi: peak.aqi,
        hoursAhead: peak.hour,
        peakTime: peak.timestamp,
      };
    }
  }
  if (nearPeak && !alerts.some((a) => a.id === nearPeak.id)) alerts.push(nearPeak);

  // Data / model issues
  const withCurrent = surface?.stations_with_current;
  const total = surface?.stations_total;
  if (Number.isFinite(withCurrent) && Number.isFinite(total) && total > 0 && withCurrent / total < 0.7) {
    alerts.push({
      id: 'coverage-low',
      severity: 'MODERATE',
      title: 'STATION COVERAGE WARNING',
      message: `Only ${withCurrent}/${total} stations reporting current AQI.`,
      location: 'Delhi NCR',
      stationId: null,
      predictedAqi: null,
      hoursAhead: null,
      peakTime: null,
    });
  }
  if (surface?.cpcb_status && surface.cpcb_status !== 'connected') {
    alerts.push({
      id: 'cpcb-down',
      severity: 'HIGH',
      title: 'PRIMARY OBSERVATION SOURCE DEGRADED',
      message: 'CPCB status is not connected — secondary/CAMS fallback may be in use.',
      location: 'Delhi NCR',
      stationId: null,
      predictedAqi: null,
      hoursAhead: null,
      peakTime: null,
    });
  }

  if (stationDecision?.alert) {
    const a = stationDecision.alert;
    alerts.push({
      id: 'station-decision',
      severity: a.predictedAqi >= 301 ? 'CRITICAL' : a.predictedAqi >= 201 ? 'HIGH' : 'MODERATE',
      title: a.title || 'STATION FORECAST ALERT',
      message: `Predicted ${Math.round(a.predictedAqi)} AQI in ~${a.hoursAhead}h.`,
      location: stationName || 'Selected station',
      stationId: null,
      predictedAqi: a.predictedAqi,
      hoursAhead: a.hoursAhead,
      peakTime: a.timestamp || null,
    });
  }

  // Deduplicate by severity+title, keep max 6
  const seen = new Set();
  const unique = [];
  for (const a of alerts) {
    const key = `${a.severity}|${a.title}|${a.stationId || a.location}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(a);
  }
  const order = { CRITICAL: 0, HIGH: 1, MODERATE: 2, INFO: 3 };
  unique.sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9));
  return unique.slice(0, 6);
}

/**
 * ESTIMATED population exposure using city profile × share of stations in AQI bands.
 * Not a census-accurate spatial join — clearly labeled.
 */
export function buildPopulationExposureEstimate(surface, horizon = 'current') {
  const totalPop = DELHI_NCR_POPULATION;
  const stations = Array.isArray(surface?.stations) ? surface.stations : [];
  const withAqi = stations.filter((s) => aqiAtHorizon(s, horizon) != null);
  if (!totalPop || !withAqi.length) {
    return {
      available: false,
      label: 'ESTIMATED',
      note: totalPop
        ? 'No station AQI values available for exposure estimate.'
        : 'City population profile unavailable — cannot estimate exposure.',
      totalPopulation: totalPop,
      bands: [],
    };
  }

  const bands = [
    { id: 'gt200', label: 'AQI > 200', min: 201, max: 500 },
    { id: 'gt300', label: 'AQI > 300', min: 301, max: 500 },
    { id: 'gt400', label: 'AQI > 400', min: 401, max: 500 },
  ];

  const n = withAqi.length;
  const sharePerStation = 1 / n;
  const out = bands.map((b) => {
    const count = withAqi.filter((s) => {
      const aqi = aqiAtHorizon(s, horizon);
      return aqi != null && aqi >= b.min && aqi <= b.max;
    }).length;
    const fraction = count * sharePerStation;
    const people = Math.round(totalPop * fraction);
    return {
      ...b,
      stationCount: count,
      stationSharePct: Math.round(fraction * 1000) / 10,
      people,
      peopleLabel: formatPeople(people),
    };
  });

  const highRisk = out.find((b) => b.id === 'gt300');
  return {
    available: true,
    label: 'ESTIMATED',
    note:
      'Equal-share estimate: city population × fraction of reporting stations in each AQI band. Not a ward-level census intersection.',
    method: 'station_share_x_city_population',
    totalPopulation: totalPop,
    stationsUsed: n,
    horizon,
    bands: out,
    highRiskPopulation: highRisk?.people ?? null,
    highRiskLabel: highRisk ? formatPeople(highRisk.people) : '—',
  };
}

function formatPeople(n) {
  if (n == null || !Number.isFinite(n)) return '—';
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
  return String(Math.round(n));
}

/**
 * Priority zones = hotspots × nearby facilities (real counts only).
 */
export function buildPriorityZones(hotspots, facilityData, { radiusKm = 5, topN = 5 } = {}) {
  if (!hotspots?.length) {
    return { available: false, zones: [], note: 'No hotspots available.' };
  }
  const hospitals = facilityData?.hospitals || [];
  const schools = facilityData?.schools || [];
  const hasFacilities = hospitals.length > 0 || schools.length > 0;

  const zones = hotspots.map((h, idx) => {
    const lat = Number(h.latitude);
    const lon = Number(h.longitude);
    let nearbySchools = null;
    let nearbyHospitals = null;
    if (hasFacilities && Number.isFinite(lat) && Number.isFinite(lon)) {
      nearbySchools = schools.filter((f) => {
        const flat = Number(f.lat ?? f.latitude);
        const flon = Number(f.lon ?? f.lng ?? f.longitude);
        if (!Number.isFinite(flat) || !Number.isFinite(flon)) return false;
        return haversineKm(lat, lon, flat, flon) <= radiusKm;
      }).length;
      nearbyHospitals = hospitals.filter((f) => {
        const flat = Number(f.lat ?? f.latitude);
        const flon = Number(f.lon ?? f.lng ?? f.longitude);
        if (!Number.isFinite(flat) || !Number.isFinite(flon)) return false;
        return haversineKm(lat, lon, flat, flon) <= radiusKm;
      }).length;
    }

    const sev = severityFromAqi(h.aqi);
    let score = (h.aqi || 0) / 100;
    if (nearbySchools != null) score += nearbySchools * 0.35;
    if (nearbyHospitals != null) score += nearbyHospitals * 0.5;
    if (h.trendDirection === 'up') score += 0.4;

    let priority = 'MODERATE';
    if (score >= 5 || sev.rank >= 4) priority = 'CRITICAL';
    else if (score >= 3.5 || sev.rank >= 3) priority = 'HIGH';

    const why = [];
    why.push(`Station AQI ${Math.round(h.aqi)} (${h.category || sev.level})`);
    if (nearbySchools != null) why.push(`${nearbySchools} school(s) within ${radiusKm} km`);
    if (nearbyHospitals != null) why.push(`${nearbyHospitals} hospital(s) within ${radiusKm} km`);
    if (h.trendDirection === 'up' && h.trendPct != null) {
      why.push(`Rising trend ${h.trendPct >= 0 ? '+' : ''}${h.trendPct.toFixed(0)}% toward +12h`);
    }
    if (!hasFacilities) {
      why.push('Facility proximity unavailable — priority based on AQI severity only');
    }

    return {
      id: h.id,
      rank: idx + 1,
      name: h.name,
      aqi: h.aqi,
      category: h.category,
      color: h.color,
      latitude: h.latitude,
      longitude: h.longitude,
      nearbySchools,
      nearbyHospitals,
      facilitiesAvailable: hasFacilities,
      priority,
      score: Math.round(score * 10) / 10,
      why,
      exposureHint: h.aqi >= 301 ? 'HIGH' : h.aqi >= 201 ? 'MEDIUM' : 'LOWER',
    };
  });

  zones.sort((a, b) => b.score - a.score);
  const sliced = zones.slice(0, topN).map((z, i) => ({ ...z, rank: i + 1 }));
  return {
    available: true,
    zones: sliced,
    facilitiesAvailable: hasFacilities,
    note: hasFacilities
      ? `Priority combines station AQI with OSM facility counts within ${radiusKm} km.`
      : 'Facility layer not loaded — ranking uses AQI severity only.',
  };
}

/**
 * Situation-based recommendations from forecast peak / hotspot context.
 * Does not invent intervention impact numbers.
 */
export function buildSituationRecommendations({
  hotspot = null,
  peak = null,
  currentAqi = null,
  category = null,
  trendPct = null,
} = {}) {
  const aqi = safeAqiNumber(hotspot?.aqi ?? peak?.aqi ?? currentAqi);
  const cat = category || hotspot?.category || categoryNameFromAqi(aqi) || 'Unknown';
  const peakHour = peak?.hour ?? hotspot?.peak?.hour ?? null;
  const area = hotspot?.name || 'affected corridor';
  const window =
    peakHour != null
      ? `around +${peakHour}h${peak?.timestamp ? ` (${String(peak.timestamp).slice(11, 16)} IST)` : ''}`
      : 'during the elevated forecast window';

  const out = [];
  if (aqi == null) {
    return {
      available: false,
      headline: 'Recommendations unavailable',
      items: [{ action: 'Wait for forecast refresh.', reason: 'No AQI value to ground actions.', confidence: 'low' }],
      note: 'No simulated impact claimed.',
    };
  }

  if (aqi >= 201) {
    out.push({
      action: `Increase road-dust suppression in ${area} ${window}.`,
      reason: `Forecast/observed AQI ${Math.round(aqi)} (${cat}) indicates elevated particulate risk.`,
      targetArea: area,
      recommendedTime: window,
      expectedEffect: 'May reduce resuspended dust contribution — not quantified here.',
      confidence: peak ? 'model-forecast' : 'observation',
      effectLabel: 'QUALITATIVE',
    });
    out.push({
      action: `Advise reduced heavy-vehicle dwell time through ${area} during the high-risk window.`,
      reason: 'High AQI periods coincide with traffic-related primary/secondary pollution pressure in NCR.',
      targetArea: area,
      recommendedTime: window,
      expectedEffect: 'Traffic-emission reduction is situation guidance — run Simulation for quantified what-ifs.',
      confidence: 'heuristic',
      effectLabel: 'NOT SIMULATED',
    });
  }
  if (aqi >= 301) {
    out.push({
      action: 'Restrict non-essential construction dust-generating activity during the peak window.',
      reason: `Severe-range AQI (${Math.round(aqi)}) warrants short-term source controls.`,
      targetArea: area,
      recommendedTime: window,
      expectedEffect: 'Source control — impact not auto-simulated.',
      confidence: 'heuristic',
      effectLabel: 'NOT SIMULATED',
    });
    out.push({
      action: 'Prioritize sensitive-group messaging near schools/hospitals in the hotspot catchment.',
      reason: 'Severe AQI elevates exposure risk for vulnerable populations.',
      targetArea: area,
      recommendedTime: 'immediate through peak',
      expectedEffect: 'Exposure reduction via behavior — not an AQI delta claim.',
      confidence: 'public-health-guidance',
      effectLabel: 'QUALITATIVE',
    });
  }
  if (trendPct != null && trendPct > 8) {
    out.push({
      action: 'Pre-position dust control and traffic advisories before the rise fully materializes.',
      reason: `Forecast trend +${trendPct.toFixed(0)}% indicates deteriorating conditions.`,
      targetArea: area,
      recommendedTime: 'before peak window',
      expectedEffect: 'Preparedness — not a modeled AQI reduction.',
      confidence: 'model-forecast',
      effectLabel: 'QUALITATIVE',
    });
  }
  if (!out.length) {
    out.push({
      action: 'Maintain routine monitoring; no emergency corridor controls indicated.',
      reason: `AQI ${Math.round(aqi)} (${cat}) is below poor/severe action thresholds used here.`,
      targetArea: area,
      recommendedTime: 'ongoing',
      expectedEffect: '—',
      confidence: 'observation',
      effectLabel: 'N/A',
    });
  }

  return {
    available: true,
    headline: aqi >= 301 ? 'HIGH AQI EVENT — ACTION WINDOW' : aqi >= 201 ? 'ELEVATED AQI — ADVISORY ACTIONS' : 'ROUTINE MONITORING',
    expectedPeak: peak
      ? { aqi: peak.aqi, hour: peak.hour, timestamp: peak.timestamp, category: peak.category }
      : hotspot?.peak || null,
    items: out.slice(0, 5),
    note: 'Recommendations are situation-derived. Do not treat expectedEffect as a calibrated AQI reduction unless Simulation is run.',
    conformalNote: `Where intervals exist, conformal coverage is ${Math.round(CONFORMAL_COVERAGE * 100)}% (not accuracy).`,
  };
}

/**
 * Human-readable why-here from local explain or group importance.
 */
export function buildWhyHereNarrative(localExplain, groupImportance, { aqi, trendPct } = {}) {
  const rows = localExplain?.rows?.length
    ? localExplain.rows.slice(0, 6).map((r) => ({
      label: r.label || r.name,
      value: r.value,
      pct: null,
      direction: r.value >= 0 ? 'up' : 'down',
      source: 'local_model',
    }))
    : (groupImportance?.rows || []).slice(0, 6).map((r) => ({
      label: String(r.name).replace(/_/g, ' '),
      value: null,
      pct: r.pct,
      direction: 'assoc',
      source: 'global_group',
    }));

  if (!rows.length) {
    return {
      available: false,
      aqi: safeAqiNumber(aqi),
      trendPct,
      rows: [],
      summary: null,
      disclaimer: 'Explainability data unavailable for this forecast origin.',
      method: null,
    };
  }

  const top = rows[0];
  let summary = null;
  if (localExplain?.rows?.length) {
    const pos = localExplain.rows.filter((r) => r.value > 0).slice(0, 2).map((r) => r.label);
    const neg = localExplain.rows.filter((r) => r.value < 0).slice(0, 1).map((r) => r.label);
    if (pos.length) {
      summary = `Model associations point to ${pos.join(' and ')} pushing AQI upward`
        + (neg.length ? `, while ${neg[0]} acts as a downward association.` : '.');
      summary += ' These are predictive associations, not proven causes.';
    }
  } else if (top?.pct != null) {
    summary = `Training-time feature groups show strongest weight on "${top.label}" (~${Math.round(top.pct)}%). `
      + 'This is global importance, not a station-specific causal diagnosis.';
  }

  return {
    available: true,
    aqi: safeAqiNumber(aqi),
    trendPct,
    rows,
    summary,
    disclaimer: localExplain?.note
      || groupImportance?.note
      || 'Model feature contributions — associations, not causal effects.',
    method: localExplain?.method || (groupImportance ? 'group_importance' : null),
    horizon: localExplain?.horizon ?? null,
  };
}

/**
 * Data health from map surface + optional /data-freshness payload.
 */
export function buildDataHealth(surface, freshnessPayload = null) {
  const total = surface?.stations_total ?? surface?.stations?.length ?? null;
  const withCurrent = surface?.stations_with_current ?? null;
  const withForecast = surface?.stations_with_forecast ?? null;
  const stations = Array.isArray(surface?.stations) ? surface.stations : [];
  const missingCurrent = stations.filter((s) => safeAqiNumber(s.current_aqi) == null).length;
  const missingPct = stations.length ? (missingCurrent / stations.length) * 100 : null;

  let overall = 'HEALTHY';
  if (surface?.cpcb_status !== 'connected' && surface?.secondary_status !== 'connected') {
    overall = 'DEGRADED';
  } else if (missingPct != null && missingPct > 25) {
    overall = 'WARNING';
  } else if (withCurrent != null && total != null && withCurrent / total < 0.75) {
    overall = 'WARNING';
  }
  if (!surface) overall = 'OFFLINE';

  const sources = [
    {
      id: 'cpcb',
      name: 'CPCB observations',
      status: surface?.cpcb_status === 'connected' ? 'HEALTHY' : surface ? 'WARNING' : 'OFFLINE',
      detail: surface?.cpcb_status || 'unknown',
      lastUpdate: surface?.generated_at || null,
      records: withCurrent,
    },
    {
      id: 'cams',
      name: 'CAMS / secondary',
      status: surface?.secondary_status === 'connected' ? 'HEALTHY' : 'WARNING',
      detail: surface?.secondary_status || 'unknown',
      lastUpdate: surface?.generated_at || null,
      records: null,
    },
    {
      id: 'lightgbm',
      name: 'LightGBM forecast',
      status: surface?.forecast_complete
        ? 'HEALTHY'
        : withForecast
          ? 'WARNING'
          : 'DEGRADED',
      detail: surface?.forecast_complete
        ? 'All warmed stations ready'
        : `${withForecast ?? 0} stations with forecast`,
      lastUpdate: surface?.generated_at || null,
      records: withForecast,
    },
  ];

  if (freshnessPayload?.sources) {
    for (const [key, meta] of Object.entries(freshnessPayload.sources)) {
      sources.push({
        id: key,
        name: key.replace(/_/g, ' '),
        status: String(meta?.status || '').toLowerCase() === 'stale'
          ? 'WARNING'
          : String(meta?.status || '').toLowerCase() === 'fresh'
            ? 'HEALTHY'
            : 'INFO',
        detail: meta?.note || meta?.status || 'See API',
        lastUpdate: meta?.retrieved_at || meta?.observation_time || freshnessPayload.generated_at || null,
        records: meta?.n_rows ?? null,
      });
    }
  }

  return {
    overall,
    generatedAt: surface?.generated_at || freshnessPayload?.generated_at || null,
    stationsOnline: withCurrent,
    stationsTotal: total,
    stationsWithForecast: withForecast,
    missingPct: missingPct != null ? Math.round(missingPct * 10) / 10 : null,
    coveragePct: withCurrent != null && total
      ? Math.round((withCurrent / total) * 1000) / 10
      : null,
    note: surface?.note || null,
    sources,
    freshnessAvailable: !!freshnessPayload,
  };
}

export function alertSeverityColor(severity) {
  switch (severity) {
    case 'CRITICAL': return '#ef4444';
    case 'HIGH': return '#f97316';
    case 'MODERATE': return '#eab308';
    default: return '#38bdf8';
  }
}
