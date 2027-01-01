/**
 * Thin client for Urban Reality UI → AQI Forecasting API.
 *
 * Prefer same-origin Vite proxy (`/aqi-api`) so the browser never hits CORS.
 * Override with VITE_AQI_FORECAST_URL when needed (e.g. http://127.0.0.1:8000).
 */
const DEFAULT_BASE = (
  (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_AQI_FORECAST_URL) ||
  '/aqi-api'
).replace(/\/$/, '');

export const AQI_FORECAST_KEY_HORIZONS = [1, 6, 12, 24];
/** Extended display horizons (pulled from 72h series when present). */
export const AQI_FORECAST_DISPLAY_HORIZONS = [1, 3, 6, 12, 24, 48, 72];
export const DEFAULT_AQI_STATION_ID = 'DEL_AV';
/** Hours after which "Live" is dishonest; show "Latest AQI" instead. */
export const LIVE_AQI_MAX_AGE_HOURS = 6;
/** Configured conformal coverage from AQI_Forecasting/config (not a fabricated accuracy %). */
export const CONFORMAL_COVERAGE = 0.9;

/** India NAQI category colors (CPCB) — use on value/category text only. */
export const AQI_CATEGORY_COLORS = [
  { max: 50, name: 'Good', color: '#22c55e' },
  { max: 100, name: 'Satisfactory', color: '#eab308' },
  { max: 200, name: 'Moderately Polluted', color: '#f97316' },
  { max: 300, name: 'Poor', color: '#ef4444' },
  { max: 400, name: 'Very Poor', color: '#a855f7' },
  { max: 500, name: 'Severe', color: '#7f1d1d' },
];

export function categoryColorFromAqi(aqi) {
  const n = safeAqiNumber(aqi);
  if (n == null) return '#94a3b8';
  for (const row of AQI_CATEGORY_COLORS) {
    if (n <= row.max) return row.color;
  }
  return '#7f1d1d';
}

export function categoryNameFromAqi(aqi) {
  const n = safeAqiNumber(aqi);
  if (n == null) return null;
  for (const row of AQI_CATEGORY_COLORS) {
    if (n <= row.max) return row.name;
  }
  return 'Severe';
}

function baseUrl(opts = {}) {
  return (opts.baseUrl || DEFAULT_BASE).replace(/\/$/, '');
}

function friendlyHttpError(status, detail) {
  if (status === 404) return 'No forecast found for this station.';
  if (status === 503) return 'AQI forecast service is warming up. Try again in a moment.';
  if (status >= 500) return 'AQI forecast service error. Please retry.';
  return detail || `AQI forecast request failed (${status}).`;
}

async function fetchJson(url, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 12000;
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (opts.signal) {
    if (opts.signal.aborted) {
      const err = new Error('AQI forecast request aborted.');
      err.name = 'AbortError';
      throw err;
    }
    opts.signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      const err = new Error(friendlyHttpError(res.status, detail));
      err.status = res.status;
      throw err;
    }
    return await res.json();
  } catch (err) {
    if (err?.name === 'AbortError') {
      if (opts.signal?.aborted) {
        const aborted = new Error('AQI forecast request aborted.');
        aborted.name = 'AbortError';
        throw aborted;
      }
      throw new Error('AQI forecast request timed out.');
    }
    if (err?.message?.includes('Failed to fetch') || err?.message?.includes('NetworkError')) {
      throw new Error('AQI forecast API unavailable. Is the forecast server running?');
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (opts.signal) opts.signal.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * @param {string} stationId e.g. DEL_AV
 * @param {{ baseUrl?: string, signal?: AbortSignal, timeoutMs?: number }} [opts]
 */
export async function fetchStationForecastCard(stationId, opts = {}) {
  if (!stationId) throw new Error('Select a monitoring station.');
  const url = `${baseUrl(opts)}/api/v1/station-card?station=${encodeURIComponent(stationId)}`;
  const data = await fetchJson(url, opts);
  if (!data || typeof data !== 'object') {
    throw new Error('Malformed forecast response.');
  }
  return data;
}

/**
 * Full production 72-hour forecast series for one station.
 * API returns a list of ForecastResponse; unwrap the matching station.
 * @param {string} stationId
 * @param {{ baseUrl?: string, signal?: AbortSignal, timeoutMs?: number }} [opts]
 */
export async function fetchStationForecastSeries(stationId, opts = {}) {
  if (!stationId) throw new Error('Select a monitoring station.');
  const url = `${baseUrl(opts)}/api/v1/forecast?station=${encodeURIComponent(stationId)}`;
  const data = await fetchJson(url, opts);
  const list = Array.isArray(data) ? data : data ? [data] : [];
  const match = list.find((row) => row && String(row.station) === String(stationId)) || null;
  if (!match || !Array.isArray(match.forecasts)) {
    throw new Error(
      `No 72-hour forecast for station ${stationId}` +
        (list.length
          ? ` (API returned station(s): ${list.map((r) => r?.station).filter(Boolean).join(', ') || 'unknown'})`
          : ''),
    );
  }
  return match;
}

/**
 * @param {{ location?: string, baseUrl?: string, signal?: AbortSignal, timeoutMs?: number }} [opts]
 * @returns {Promise<Array<{ id: string, name: string, latitude: number, longitude: number }>>}
 */
export async function fetchStationHistory(station, opts = {}) {
  const result = await fetchJson(`${baseUrl(opts)}/api/v1/station-history?station=${encodeURIComponent(station)}`, opts);
  if (result?.station !== station || !Array.isArray(result.samples)) throw Error('Station archive mismatch');
  return {...result, samples:result.samples.filter(r=>Number.isFinite(r.aqi) && r.aqi>=0 && r.aqi<=500 && parseApiTimestamp(r.timestamp))};
}

export async function fetchAqiStations(opts = {}) {
  const q = opts.location ? `?location=${encodeURIComponent(opts.location)}` : '';
  const url = `${baseUrl(opts)}/api/v1/stations${q}`;
  const data = await fetchJson(url, opts);
  if (!Array.isArray(data)) throw new Error('Malformed stations response.');
  return data.filter((s) => s && s.id && Number.isFinite(Number(s.latitude)) && Number.isFinite(Number(s.longitude)));
}

/**
 * Health probe for UI status chips.
 * @param {{ baseUrl?: string, signal?: AbortSignal, timeoutMs?: number }} [opts]
 */
export async function fetchAqiForecastHealth(opts = {}) {
  const url = `${baseUrl(opts)}/api/v1/health`;
  return fetchJson(url, { ...opts, timeoutMs: opts.timeoutMs ?? 15000 });
}

/**
 * Bulk NCR map surface: currents + progressive LightGBM horizons.
 */
export async function fetchNcrMapSurface(opts = {}) {
  const location = opts.location || 'delhi';
  const includeForecasts = opts.includeForecasts !== false;
  const warmBatch = Number.isFinite(Number(opts.warmBatch)) ? Number(opts.warmBatch) : 4;
  const qs = new URLSearchParams({
    location,
    include_forecasts: includeForecasts ? 'true' : 'false',
    warm_batch: String(warmBatch),
  });
  const url = `${baseUrl(opts)}/api/v1/ncr-map-surface?${qs.toString()}`;
  const data = await fetchJson(url, { ...opts, timeoutMs: opts.timeoutMs ?? 180000 });
  if (!data || typeof data !== 'object' || !Array.isArray(data.stations)) {
    throw new Error('Malformed NCR map surface response.');
  }
  return data;
}

/**
 * Live NASA FIRMS detections for the NASA FIRE map layer (GeoJSON).
 * Server-side only — never sends NASA_FIRMS_MAP_KEY to the browser.
 */
export async function fetchNasaFires(opts = {}) {
  const dayRange = Number.isFinite(Number(opts.dayRange)) ? Number(opts.dayRange) : 3;
  const qs = new URLSearchParams({ day_range: String(dayRange) });
  const url = `${baseUrl(opts)}/api/v1/nasa-fires?${qs.toString()}`;
  const data = await fetchJson(url, { ...opts, timeoutMs: opts.timeoutMs ?? 60000 });
  if (!data || typeof data !== 'object') {
    throw new Error('Malformed NASA fires response.');
  }
  return data;
}

/**
 * Station-specific fire influence + why-AQI panel + transport corridors.
 */
export async function fetchNasaFireImpact(opts = {}) {
  const qs = new URLSearchParams();
  if (opts.station) qs.set('station', String(opts.station));
  if (opts.dayRange != null) qs.set('day_range', String(opts.dayRange));
  if (opts.includeAerosol === false) qs.set('include_aerosol', 'false');
  const url = `${baseUrl(opts)}/api/v1/nasa-fire-impact?${qs.toString()}`;
  const data = await fetchJson(url, { ...opts, timeoutMs: opts.timeoutMs ?? 120000 });
  if (!data || typeof data !== 'object') {
    throw new Error('Malformed NASA fire-impact response.');
  }
  return data;
}

export async function fetchNasaAerosol(opts = {}) {
  const qs = new URLSearchParams();
  if (opts.station) qs.set('station', String(opts.station));
  if (opts.latitude != null) qs.set('latitude', String(opts.latitude));
  if (opts.longitude != null) qs.set('longitude', String(opts.longitude));
  const url = `${baseUrl(opts)}/api/v1/nasa-aerosol?${qs.toString()}`;
  return fetchJson(url, { ...opts, timeoutMs: opts.timeoutMs ?? 30000 });
}

export function aqiAtHorizon(stationRow, horizon = 'current') {
  if (!stationRow) return null;
  if (horizon === 'current' || horizon == null || horizon === '') {
    return safeAqiNumber(stationRow.current_aqi);
  }
  const h = Number(horizon);
  if (!Number.isFinite(h)) return safeAqiNumber(stationRow.current_aqi);
  return safeAqiNumber(stationRow.forecasts?.[`h${h}`]?.predicted_aqi);
}

export function categoryAtHorizon(stationRow, horizon = 'current') {
  if (!stationRow) return null;
  if (horizon === 'current' || horizon == null || horizon === '') {
    return stationRow.aqi_category || categoryNameFromAqi(stationRow.current_aqi);
  }
  const h = Number(horizon);
  const row = stationRow.forecasts?.[`h${h}`];
  return row?.aqi_category || categoryNameFromAqi(row?.predicted_aqi);
}

export function buildCityOverview(surface, horizon = 'current') {
  const stations = Array.isArray(surface?.stations) ? surface.stations : [];
  const values = [];
  let maxAqi = null;
  let maxStation = null;
  const categoryCounts = {
    Good: 0, Satisfactory: 0, 'Moderately Polluted': 0, Moderate: 0,
    Poor: 0, 'Very Poor': 0, Severe: 0, Unknown: 0,
  };
  for (const s of stations) {
    const aqi = aqiAtHorizon(s, horizon);
    if (aqi == null) continue;
    values.push(aqi);
    if (maxAqi == null || aqi > maxAqi) {
      maxAqi = aqi;
      maxStation = { id: s.station_id, name: s.name, aqi };
    }
    const cat = categoryAtHorizon(s, horizon) || categoryNameFromAqi(aqi) || 'Unknown';
    if (Object.prototype.hasOwnProperty.call(categoryCounts, cat)) categoryCounts[cat] += 1;
    else categoryCounts.Unknown += 1;
  }
  const avgAqi = values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  return {
    stationCount: stations.length || surface?.stations_total || 0,
    withData: values.length,
    avgAqi,
    maxAqi,
    maxStation,
    categoryCounts,
    horizon,
    forecastComplete: !!surface?.forecast_complete,
    stationsWithForecast: surface?.stations_with_forecast ?? null,
    stationsWithCurrent: surface?.stations_with_current ?? null,
    cpcbStatus: surface?.cpcb_status ?? null,
    secondaryStatus: surface?.secondary_status ?? null,
    note: surface?.note ?? null,
  };
}

export function buildHotspots(surface, horizon = 'current', topN = 3) {
  const stations = Array.isArray(surface?.stations) ? surface.stations : [];
  const ranked = [];
  for (const s of stations) {
    const aqi = aqiAtHorizon(s, horizon);
    if (aqi == null) continue;
    ranked.push({
      id: s.station_id,
      name: s.name,
      aqi,
      category: categoryAtHorizon(s, horizon) || categoryNameFromAqi(aqi),
      latitude: s.latitude,
      longitude: s.longitude,
    });
  }
  ranked.sort((a, b) => b.aqi - a.aqi);
  return ranked.slice(0, Math.max(0, topN));
}

export function buildSurfaceAlert(surface) {
  const stations = Array.isArray(surface?.stations) ? surface.stations : [];
  let best = null;
  for (const s of stations) {
    const cur = safeAqiNumber(s.current_aqi);
    const forecasts = s.forecasts || {};
    for (const h of [3, 6, 12, 24, 48, 72]) {
      const pred = safeAqiNumber(forecasts[`h${h}`]?.predicted_aqi);
      if (pred == null || pred < 201) continue;
      if (cur != null && cur >= 201) continue;
      if (!best || h < best.hoursAhead) {
        best = {
          stationId: s.station_id,
          name: s.name,
          hoursAhead: h,
          predictedAqi: pred,
          category: forecasts[`h${h}`]?.aqi_category || categoryNameFromAqi(pred),
          currentAqi: cur,
        };
      }
      break;
    }
  }
  return best;
}

export function surfaceToGeoJSON(surface, horizon = 'current', selectedId = null) {
  const stations = Array.isArray(surface?.stations) ? surface.stations : [];
  const features = [];
  for (const s of stations) {
    const lat = Number(s.latitude);
    const lon = Number(s.longitude);
    if (s.latitude == null || s.longitude == null || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat)>90 || Math.abs(lon)>180) continue;
    const aqi = aqiAtHorizon(s, horizon);
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [lon, lat] },
      properties: {
        id: s.station_id,
        name: s.name,
        aqi: aqi == null ? -1 : aqi,
        hasAqi: aqi == null ? 0 : 1,
        category: categoryAtHorizon(s, horizon) || '',
        selected: selectedId && String(s.station_id) === String(selectedId) ? 1 : 0,
        value: aqi == null ? 0 : Math.min(500, Math.max(0, aqi)),
      },
    });
  }
  return { type: 'FeatureCollection', features };
}

/**
 * Nearest station by haversine (km). Returns null if none.
 * @param {number} lat
 * @param {number} lng
 * @param {Array<{ id: string, latitude: number, longitude: number }>} stations
 * @param {number} [maxKm=25]
 */
export function nearestAqiStation(lat, lng, stations, maxKm = 25) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !stations?.length) return null;
  const toRad = (d) => (d * Math.PI) / 180;
  let best = null;
  let bestKm = Infinity;
  for (const s of stations) {
    const slat = Number(s.latitude);
    const slon = Number(s.longitude);
    if (!Number.isFinite(slat) || !Number.isFinite(slon)) continue;
    const dLat = toRad(slat - lat);
    const dLon = toRad(slon - lng);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat)) * Math.cos(toRad(slat)) * Math.sin(dLon / 2) ** 2;
    const km = 2 * 6371 * Math.asin(Math.sqrt(a));
    if (km < bestKm) {
      bestKm = km;
      best = s;
    }
  }
  if (!best || bestKm > maxKm) return null;
  return { ...best, distanceKm: bestKm };
}

/** Safe numeric AQI for display; null if missing/non-finite. */
export function safeAqiNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return null;
  return n;
}

/** Parse API timestamps (space or T separator, optional tz). */
export function parseApiTimestamp(value) {
  if (value == null || value === '') return null;
  const raw = String(value).trim();
  const normalized = raw.includes('T') ? raw : raw.replace(' ', 'T');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

/**
 * Decide whether observation can honestly be called "Live" / fresh Current.
 * Historical CPCB extract / stale freshness → not live.
 */
export function isObservationLive(card, now = new Date()) {
  if (!card) return false;
  if (String(card.current_status || '').toLowerCase() === 'fresh') {
    const ageMin = Number(card.current_age_minutes);
    if (Number.isFinite(ageMin) && ageMin <= LIVE_AQI_MAX_AGE_HOURS * 60) return true;
  }
  if (String(card.current_status || '').toLowerCase() === 'stale') return false;
  if (String(card.current_status || '').toLowerCase() === 'unavailable') return false;
  const source = String(card.current_source || card.source || '').toLowerCase();
  const fresStatus = String(card.freshness?.status || '').toLowerCase();
  if (source.includes('not live') || source.includes('historical')) return false;
  if (fresStatus === 'historical' || fresStatus === 'stale') return false;
  const ts = parseApiTimestamp(card.current_timestamp);
  if (!ts) return false;
  const ageMs = now.getTime() - ts.getTime();
  if (!Number.isFinite(ageMs) || ageMs < 0) return false;
  return ageMs <= LIVE_AQI_MAX_AGE_HOURS * 3600 * 1000;
}

/** UI label for the observation block — never claim Live/Latest for stale archive rows. */
export function observationLabel(card) {
  const status = String(card?.current_status || '').toLowerCase();
  if (status === 'unavailable' || card?.current_aqi == null) return 'Current AQI unavailable';
  if (isObservationLive(card)) return 'Current AQI';
  if (status === 'stale' || !isObservationLive(card)) return 'Latest available AQI';
  return 'Latest available AQI';
}

/**
 * Build key-horizon map from the full series using forecast_hour (not array index).
 * @param {Array<{ forecast_hour?: number, predicted_aqi?: number, timestamp?: string, aqi_category?: string, lower_bound?: number, upper_bound?: number }>} series
 * @param {number[]} [horizons]
 */
export function keyHorizonsFromSeries(series, horizons = AQI_FORECAST_KEY_HORIZONS) {
  const byHour = new Map();
  for (const row of series || []) {
    const h = Number(row?.forecast_hour);
    if (!Number.isFinite(h)) continue;
    byHour.set(h, row);
  }
  const out = {};
  for (const h of horizons) {
    const row = byHour.get(h);
    if (!row) continue;
    out[`h${h}`] = {
      predicted_aqi: safeAqiNumber(row.predicted_aqi),
      lower_bound: safeAqiNumber(row.lower_bound),
      upper_bound: safeAqiNumber(row.upper_bound),
      aqi_category: row.aqi_category ?? null,
      timestamp: row.timestamp ?? null,
      forecast_hour: h,
    };
  }
  return out;
}

/**
 * Validate chronological 72h series: finite AQI, unique timestamps, forecast_hour 1..n.
 * @returns {{ ok: boolean, length: number, issues: string[] }}
 */
export function validateForecastSeries(series) {
  const issues = [];
  const rows = Array.isArray(series) ? series : [];
  if (!rows.length) issues.push('empty');
  const seenTs = new Set();
  let prevHour = 0;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const aqi = safeAqiNumber(row?.predicted_aqi);
    if (aqi == null) issues.push(`non_finite_aqi@${i}`);
    const ts = row?.timestamp;
    if (!ts) issues.push(`missing_ts@${i}`);
    else if (seenTs.has(String(ts))) issues.push(`dup_ts@${ts}`);
    else seenTs.add(String(ts));
    const h = Number(row?.forecast_hour);
    if (!Number.isFinite(h)) issues.push(`bad_hour@${i}`);
    else if (h <= prevHour) issues.push(`non_increasing_hour@${i}`);
    prevHour = Number.isFinite(h) ? h : prevHour;
  }
  return { ok: issues.length === 0, length: rows.length, issues };
}

/**
 * Hours between current observation and a forecast timestamp (API tz via ISO parse).
 */
export function hoursBetween(currentTs, forecastTs) {
  const a = parseApiTimestamp(currentTs);
  const b = parseApiTimestamp(forecastTs);
  if (!a || !b) return null;
  return (b.getTime() - a.getTime()) / 3600000;
}

/**
 * Normalize station-card + full forecast into one UI view model.
 * Current AQI ALWAYS comes from card.current_aqi (never forecast[0] / h1).
 */
export function buildStationForecastView(card, seriesPayload) {
  if (!card || typeof card !== 'object') {
    throw new Error('Malformed station-card payload.');
  }
  const series = Array.isArray(seriesPayload?.forecasts) ? seriesPayload.forecasts : [];
  const validation = validateForecastSeries(series);
  let keyForecasts = keyHorizonsFromSeries(series);
  // Prefer series-derived key horizons; fall back to station-card object if series missing a row.
  const cardForecasts = card.forecasts && typeof card.forecasts === 'object' && !Array.isArray(card.forecasts)
    ? card.forecasts
    : {};
  const cardOrigin = card.forecast_origin ?? card.forecast_origin_timestamp ?? null;
  const seriesOriginGuess = (() => {
    const h1 = keyForecasts.h1?.timestamp;
    if (!h1) return null;
    const t = parseApiTimestamp(h1);
    if (!t) return null;
    t.setHours(t.getHours() - 1);
    return t.toISOString();
  })();
  const originsMismatch =
    cardOrigin &&
    seriesOriginGuess &&
    Math.abs(new Date(cardOrigin).getTime() - new Date(seriesOriginGuess).getTime()) > 2 * 3600 * 1000;
  // If full series is a stale January artifact while station-card has a live origin, prefer card horizons.
  if (originsMismatch || String(card.forecast_status || '').toLowerCase() === 'lightgbm') {
    for (const h of AQI_FORECAST_KEY_HORIZONS) {
      const key = `h${h}`;
      if (cardForecasts[key]?.predicted_aqi != null) {
        keyForecasts[key] = {
          predicted_aqi: safeAqiNumber(cardForecasts[key].predicted_aqi),
          lower_bound: safeAqiNumber(cardForecasts[key].lower_bound),
          upper_bound: safeAqiNumber(cardForecasts[key].upper_bound),
          aqi_category: cardForecasts[key].aqi_category ?? null,
          timestamp: cardForecasts[key].timestamp ?? null,
          forecast_hour: h,
        };
      }
    }
  } else {
    for (const h of AQI_FORECAST_KEY_HORIZONS) {
      const key = `h${h}`;
      if (!keyForecasts[key] && cardForecasts[key]) {
        keyForecasts[key] = {
          predicted_aqi: safeAqiNumber(cardForecasts[key].predicted_aqi),
          lower_bound: safeAqiNumber(cardForecasts[key].lower_bound),
          upper_bound: safeAqiNumber(cardForecasts[key].upper_bound),
          aqi_category: cardForecasts[key].aqi_category ?? null,
          timestamp: cardForecasts[key].timestamp ?? null,
          forecast_hour: h,
        };
      }
    }
  }

  // If series origin is stale vs card live origin, keep series for chart only when aligned;
  // otherwise rebuild chart rows from nothing rather than mix January bars with live labels.
  let seriesOut = series.map((row) => ({
    forecast_hour: Number(row.forecast_hour),
    timestamp: row.timestamp,
    predicted_aqi: safeAqiNumber(row.predicted_aqi),
    lower_bound: safeAqiNumber(row.lower_bound),
    upper_bound: safeAqiNumber(row.upper_bound),
    aqi_category: row.aqi_category ?? null,
  }));
  if (originsMismatch && String(card.forecast_status || '').toLowerCase() === 'lightgbm') {
    // Chart will temporarily show card key points only if series is wrong-origin; prefer empty than fake.
    seriesOut = seriesOut.filter((row) => {
      const delta = hoursBetween(cardOrigin, row.timestamp);
      return delta != null && delta >= 0 && delta <= 72.5;
    });
  }

  const live = isObservationLive(card);
  const status = String(card.current_status || '').toLowerCase();
  const alignment = {};
  for (const h of AQI_FORECAST_KEY_HORIZONS) {
    const row = keyForecasts[`h${h}`];
    const delta = hoursBetween(card.current_timestamp, row?.timestamp);
    alignment[`h${h}`] = {
      expectedHours: h,
      actualHours: delta,
      ok: delta != null && Math.abs(delta - h) < 0.51,
      // When observation is wall-clock stale, horizon alignment vs obs is model-origin alignment only.
      relativeTo: live ? 'current_observation' : 'forecast_origin_or_stale_obs',
    };
  }

  const currentLabel = observationLabel(card);
  const sourceLower = String(card.current_source || '').toLowerCase();
  let statusLabel = 'Latest available AQI · Delayed';
  if (status === 'unavailable' || card.current_aqi == null) {
    statusLabel = 'Unavailable';
  } else if (live) {
    // Do not imply CPCB when the tip is CAMS / OpenWeather-modeled.
    if (sourceLower.includes('open-meteo') || sourceLower.includes('cams')) {
      statusLabel = 'Live CAMS AQI estimate · LightGBM';
    } else if (sourceLower.includes('openweather')) {
      statusLabel = 'Live modeled AQI · LightGBM';
    } else if (sourceLower === 'cpcb' || sourceLower.includes('cpcb') || sourceLower.includes('data.gov')) {
      statusLabel = 'CPCB · Live AQI';
    } else {
      statusLabel = 'Live · LightGBM';
    }
  } else {
    statusLabel = 'Latest available AQI · Delayed';
  }

  return {
    station: card.station,
    stationId: card.station,
    stationName: card.station_name || null,
    location: card.location || seriesPayload?.location || null,
    // Explicit: observation only
    currentAqi: safeAqiNumber(card.current_aqi),
    aqiCategory: card.aqi_category ?? null,
    currentTimestamp: card.current_timestamp ?? null,
    currentSource: card.current_source ?? null,
    currentNote: card.current_note ?? null,
    currentStatus: card.current_status ?? (live ? 'fresh' : 'stale'),
    currentAgeMinutes: safeAqiNumber(card.current_age_minutes),
    pollutants: card.pollutants && typeof card.pollutants === 'object' ? card.pollutants : {},
    weather: card.weather && typeof card.weather === 'object' ? card.weather : {},
    atmosphericDispersion:
      card.atmospheric_dispersion && typeof card.atmospheric_dispersion === 'object'
        ? card.atmospheric_dispersion
        : null,
    dominantPollutant: card.dominant_pollutant ?? null,
    isLive: live,
    currentLabel,
    statusLabel,
    dataDelayed: !live,
    keyForecasts,
    series: seriesOut,
    seriesLength: seriesOut.length,
    seriesValidation: validation,
    horizonAlignment: alignment,
    horizonHours: seriesPayload?.horizon_hours ?? card.horizon_hours ?? series.length,
    forecastGeneratedAt: seriesPayload?.forecast_generated_at ?? card.forecast_generated_at ?? null,
    forecastOriginTimestamp: card.forecast_origin ?? card.forecast_origin_timestamp ?? null,
    forecastStatus: card.forecast_status ?? null,
    forecastNote: card.forecast_note ?? null,
    productionModel: card.production_model || null,
    decision: buildDecisionSupport({
      currentAqi: safeAqiNumber(card.current_aqi),
      aqiCategory: card.aqi_category ?? null,
      keyForecasts,
      series: seriesOut,
      productionModel: card.production_model || 'lightgbm',
    }),
    diagnostics: {
      requestedStationId: card.station,
      returnedStationId: card.station,
      forecastStationId: seriesPayload?.station ?? card.station,
      forecastStart: seriesOut[0]?.timestamp ?? null,
      forecastEnd: seriesOut.length ? seriesOut[seriesOut.length - 1]?.timestamp : null,
    },
  };
}

/**
 * Derive demo-facing decision fields from forecast series (no invented metrics).
 */
export function buildDecisionSupport({
  currentAqi,
  aqiCategory,
  keyForecasts = {},
  series = [],
  productionModel = 'lightgbm',
}) {
  const current = safeAqiNumber(currentAqi);
  const h6 = safeAqiNumber(keyForecasts?.h6?.predicted_aqi);
  const h12 = safeAqiNumber(keyForecasts?.h12?.predicted_aqi);
  const h24 = safeAqiNumber(keyForecasts?.h24?.predicted_aqi);

  let peak = null;
  for (const row of series) {
    const aqi = safeAqiNumber(row.predicted_aqi);
    if (aqi == null) continue;
    if (!peak || aqi > peak.aqi) {
      peak = {
        aqi,
        hour: Number(row.forecast_hour),
        timestamp: row.timestamp ?? null,
        category: row.aqi_category || categoryNameFromAqi(aqi),
        lower: safeAqiNumber(row.lower_bound),
        upper: safeAqiNumber(row.upper_bound),
      };
    }
  }

  const trendTarget = h6 ?? h12 ?? h24;
  let trendPct = null;
  let trendDirection = 'flat';
  if (current != null && current > 0 && trendTarget != null) {
    trendPct = ((trendTarget - current) / current) * 100;
    if (trendPct > 3) trendDirection = 'up';
    else if (trendPct < -3) trendDirection = 'down';
  }

  // Crossing into Poor (201+) or worse relative to current category.
  let alert = null;
  const alertCandidates = [
    { h: 6, row: keyForecasts?.h6 },
    { h: 12, row: keyForecasts?.h12 },
    { h: 24, row: keyForecasts?.h24 },
  ];
  for (const { h, row } of alertCandidates) {
    const pred = safeAqiNumber(row?.predicted_aqi);
    if (pred == null) continue;
    const crossesPoor = pred >= 201 && (current == null || current < 201);
    const sharpRise = current != null && pred - current >= 40;
    if (crossesPoor || sharpRise) {
      const pct = current != null && current > 0 ? ((pred - current) / current) * 100 : null;
      alert = {
        level: pred >= 301 ? 'very_poor' : 'poor',
        title: pred >= 301 ? 'VERY POOR AIR QUALITY EXPECTED' : 'POOR AIR QUALITY EXPECTED',
        hoursAhead: h,
        predictedAqi: pred,
        category: row?.aqi_category || categoryNameFromAqi(pred),
        timestamp: row?.timestamp ?? null,
        pctChange: pct,
      };
      break;
    }
  }
  if (!alert && peak && current != null && peak.aqi - current >= 50) {
    alert = {
      level: peak.aqi >= 301 ? 'very_poor' : peak.aqi >= 201 ? 'poor' : 'rise',
      title: peak.aqi >= 201 ? 'AIR QUALITY DETERIORATION EXPECTED' : 'AQI RISE EXPECTED',
      hoursAhead: peak.hour,
      predictedAqi: peak.aqi,
      category: peak.category,
      timestamp: peak.timestamp,
      pctChange: current > 0 ? ((peak.aqi - current) / current) * 100 : null,
    };
  }

  // Conformal half-width from available bounds (honest uncertainty, not a fake %).
  const bandRows = series.filter(
    (r) => safeAqiNumber(r.lower_bound) != null && safeAqiNumber(r.upper_bound) != null,
  );
  let uncertainty = null;
  if (bandRows.length) {
    const widths = bandRows.map(
      (r) => (safeAqiNumber(r.upper_bound) - safeAqiNumber(r.lower_bound)) / 2,
    );
    const meanHalf = widths.reduce((a, b) => a + b, 0) / widths.length;
    uncertainty = {
      meanHalfWidth: meanHalf,
      coverage: CONFORMAL_COVERAGE,
      label: `±${Math.round(meanHalf)} AQI (${Math.round(CONFORMAL_COVERAGE * 100)}% conformal interval)`,
    };
  }

  const focusAqi = peak?.aqi ?? h12 ?? h6 ?? current;
  const recommendations = buildRecommendations(focusAqi, aqiCategory || categoryNameFromAqi(current));

  const timeline = [
    {
      label: 'NOW',
      aqi: current,
      category: aqiCategory || categoryNameFromAqi(current),
      warn: current != null && current >= 201,
    },
    ...AQI_FORECAST_DISPLAY_HORIZONS.map((h) => {
      const row =
        keyForecasts[`h${h}`] ||
        series.find((r) => Number(r.forecast_hour) === h) ||
        null;
      const aqi = safeAqiNumber(row?.predicted_aqi);
      return {
        label: `+${h}h`,
        hour: h,
        aqi,
        category: row?.aqi_category || categoryNameFromAqi(aqi),
        warn: aqi != null && aqi >= 201,
        timestamp: row?.timestamp ?? null,
        lower: safeAqiNumber(row?.lower_bound),
        upper: safeAqiNumber(row?.upper_bound),
      };
    }),
  ];

  // First crossing into Poor (201+) from a non-Poor current.
  let deterioration = null;
  if (current == null || current < 201) {
    for (const row of series) {
      const aqi = safeAqiNumber(row.predicted_aqi);
      if (aqi == null || aqi < 201) continue;
      deterioration = {
        hoursAhead: Number(row.forecast_hour),
        predictedAqi: aqi,
        category: row.aqi_category || categoryNameFromAqi(aqi),
        timestamp: row.timestamp ?? null,
        title: aqi >= 301 ? 'Expected deterioration to Very Poor' : 'Expected deterioration to Poor',
      };
      break;
    }
  }

  // Lowest predicted AQI in the 72h window ("best period").
  let bestPeriod = null;
  for (const row of series) {
    const aqi = safeAqiNumber(row.predicted_aqi);
    if (aqi == null) continue;
    if (!bestPeriod || aqi < bestPeriod.aqi) {
      bestPeriod = {
        aqi,
        hour: Number(row.forecast_hour),
        timestamp: row.timestamp ?? null,
        category: row.aqi_category || categoryNameFromAqi(aqi),
      };
    }
  }

  const insight = buildAiInsight({
    current,
    aqiCategory,
    trendPct,
    trendDirection,
    trendHorizonHours: h6 != null ? 6 : h12 != null ? 12 : 24,
    peak,
    deterioration,
    bestPeriod,
    h12,
    h6,
  });

  // Reliability indicator from conformal band width — NOT a calibrated probability.
  let reliability = null;
  if (uncertainty?.meanHalfWidth != null) {
    const half = uncertainty.meanHalfWidth;
    let level = 'Moderate';
    let score = 70;
    if (half <= 25) {
      level = 'Higher';
      score = 86;
    } else if (half <= 45) {
      level = 'Moderate';
      score = 72;
    } else {
      level = 'Lower';
      score = 55;
    }
    reliability = {
      score,
      level,
      label: `${level} indicator · ±${Math.round(half)} AQI mean band`,
      note: 'Derived from conformal interval width — not a calibrated probability of correctness.',
    };
  }

  return {
    trendPct,
    trendDirection,
    trendHorizonHours: h6 != null ? 6 : h12 != null ? 12 : 24,
    peak,
    alert,
    deterioration,
    bestPeriod,
    uncertainty,
    reliability,
    recommendations,
    timeline,
    insight,
    productionModel,
  };
}

/** Narrative insight from forecast series — no invented drivers. */
export function buildAiInsight({
  current,
  aqiCategory,
  trendPct,
  trendDirection,
  trendHorizonHours,
  peak,
  deterioration,
  bestPeriod,
  h12,
  h6,
}) {
  const target = h12 ?? h6 ?? peak?.aqi ?? null;
  const delta =
    current != null && target != null ? Math.round(target - current) : null;
  let headline = 'Forecast available';
  if (trendDirection === 'up') headline = 'AQI is expected to deteriorate';
  else if (trendDirection === 'down') headline = 'AQI is expected to improve';
  else headline = 'AQI is expected to remain relatively stable';

  const lines = [];
  if (current != null && target != null && delta != null) {
    lines.push(
      `Model predicts ${Math.round(current)} → ${Math.round(target)} over ~${trendHorizonHours}h (${delta >= 0 ? '+' : ''}${delta} AQI).`,
    );
  }
  if (deterioration) {
    lines.push(
      `${deterioration.title} in approximately ${deterioration.hoursAhead} hours (${Math.round(deterioration.predictedAqi)} AQI).`,
    );
  }
  if (peak) {
    lines.push(
      `Peak predicted AQI: ${Math.round(peak.aqi)} around +${peak.hour}h${peak.category ? ` (${peak.category})` : ''}.`,
    );
  }
  if (bestPeriod) {
    lines.push(
      `Lowest predicted AQI in the window: ${Math.round(bestPeriod.aqi)} around +${bestPeriod.hour}h.`,
    );
  }
  lines.push(
    'Key model signal families (training): pollution history, temporal patterns, meteorology/dispersion — associations, not causal claims.',
  );

  return {
    headline,
    body: lines.join(' '),
    categoryNow: aqiCategory || categoryNameFromAqi(current),
    expectedDelta: delta,
    trendPct: trendPct != null ? Math.round(trendPct) : null,
  };
}

/** Map raw feature names → readable contribution rows (associations only). */
export function humanizeLocalContributions(localExplain, { limit = 6 } = {}) {
  if (!localExplain || typeof localExplain !== 'object') return null;
  const pos = localExplain.top_positive_contributions || {};
  const neg = localExplain.top_negative_contributions || {};
  const rows = [];
  for (const [name, value] of Object.entries(pos)) {
    const n = Number(value);
    if (!Number.isFinite(n)) continue;
    rows.push({ name, value: n, direction: 'up', label: friendlyFeatureLabel(name) });
  }
  for (const [name, value] of Object.entries(neg)) {
    const n = Number(value);
    if (!Number.isFinite(n)) continue;
    rows.push({ name, value: n, direction: 'down', label: friendlyFeatureLabel(name) });
  }
  rows.sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  const top = rows.slice(0, limit);
  if (!top.length) return null;
  const expectedImpact = top.reduce((s, r) => s + r.value, 0);
  return {
    rows: top,
    expectedImpact,
    method: localExplain.method || null,
    horizon: localExplain.horizon ?? null,
    predictedAqi: safeAqiNumber(localExplain.predicted_aqi),
    note:
      localExplain.note ||
      'Model feature contributions for this prediction — predictive associations, not causal effects.',
  };
}

export function friendlyFeatureLabel(name) {
  const s = String(name || '').toLowerCase();
  if (s.includes('pm25') || s.includes('pm2_5') || s.includes('pm2.5')) return 'PM2.5';
  if (s.includes('pm10')) return 'PM10';
  if (s.includes('wind')) return 'Wind speed / dispersion';
  if (s.includes('humid')) return 'Humidity';
  if (s.includes('temp')) return 'Temperature';
  if (s.includes('fire') || s.includes('frp') || s.includes('stubble')) return 'Fire / stubble activity';
  if (s.includes('road') || s.includes('traffic')) return 'Traffic / road density';
  if (s.includes('o3') || s.includes('ozone')) return 'Ozone';
  if (s.includes('no2')) return 'NO₂';
  if (s.includes('aqi') && (s.includes('lag') || s.includes('roll'))) return 'Recent AQI trend';
  if (s.includes('lag') || s.includes('roll')) return 'Temporal / lag features';
  if (s.includes('precip') || s.includes('rain')) return 'Precipitation';
  if (s.includes('pressure')) return 'Pressure';
  if (s.includes('cloud')) return 'Cloud cover';
  return String(name).replace(/_/g, ' ');
}

/** Build provenance + system-health view from card/diagnostics (no invented connectivity). */
export function buildProvenance(card = {}, viewExtras = {}) {
  const source = String(card.current_source || '');
  const srcLower = source.toLowerCase();
  const cpcbLive = srcLower === 'cpcb' || (srcLower.includes('cpcb') && !srcLower.includes('not live'));
  const cams =
    srcLower.includes('open-meteo') || srcLower.includes('cams') || srcLower.includes('openweather');
  const archive = srcLower.includes('historical') || srcLower.includes('not live');
  const diag = card.forecast_diagnostics || {};
  const weatherOk =
    Boolean(diag.weather_forecast_applied) ||
    String(diag.weather_status || '').toLowerCase() === 'fresh' ||
    String(diag.weather_source || '').toLowerCase().includes('open-meteo');

  const currentBadge = cpcbLive
    ? { tone: 'ok', label: 'CPCB live' }
    : cams
      ? { tone: 'warn', label: 'CAMS / Open-Meteo fallback' }
      : archive
        ? { tone: 'warn', label: 'Historical archive' }
        : { tone: 'muted', label: source || 'Unavailable' };

  return {
    currentBadge,
    sources: [
      {
        id: 'cpcb',
        name: 'CPCB',
        role: cpcbLive ? 'Live station AQI' : 'Historical pollution training / archive',
        state: cpcbLive ? 'active' : 'unavailable_or_fallback',
      },
      {
        id: 'cams',
        name: 'CAMS / Open-Meteo',
        role: 'Live pollutant estimate → India NAQI',
        state: cams ? 'fallback_active' : 'standby',
      },
      {
        id: 'weather',
        name: 'Open-Meteo',
        role: 'Live / forecast meteorology',
        state: weatherOk ? 'connected' : 'unknown',
      },
      {
        id: 'fire',
        name: 'FIRMS / VIIRS',
        role: 'Fire activity features (training + model inputs)',
        state: 'configured',
      },
      {
        id: 'osm',
        name: 'OpenStreetMap',
        role: 'Road / spatial features',
        state: 'configured',
      },
    ],
    system: [
      { name: 'CPCB API', state: cpcbLive ? 'connected' : 'unavailable' },
      { name: 'CAMS / secondary AQI', state: cams ? 'connected' : archive ? 'idle' : 'unknown' },
      { name: 'Weather', state: weatherOk ? 'connected' : 'unknown' },
      {
        name: 'LightGBM',
        state: viewExtras.productionModel || card.production_model ? 'ready' : 'unknown',
      },
      {
        name: 'Forecast engine',
        state:
          card.forecast_status === 'lightgbm' || Number(viewExtras.seriesLength) === 72
            ? 'ready'
            : card.forecast_status
              ? 'degraded'
              : 'unknown',
      },
    ],
    lastUpdated: card.current_timestamp || null,
  };
}

export function buildRecommendations(aqi, categoryHint) {
  const n = safeAqiNumber(aqi);
  const cat = categoryHint || categoryNameFromAqi(n) || 'Unknown';
  const out = [];
  if (n == null) {
    return [{ audience: 'General', text: 'Forecast unavailable — check again when observations refresh.' }];
  }
  if (n <= 100) {
    out.push({ audience: 'General', text: 'Air quality is acceptable for most outdoor activities.' });
  } else if (n <= 200) {
    out.push({ audience: 'Sensitive groups', text: 'Limit prolonged outdoor exertion if you have respiratory conditions.' });
    out.push({ audience: 'General', text: 'Prefer shorter outdoor exposure during the predicted peak window.' });
  } else if (n <= 300) {
    out.push({ audience: 'Sensitive groups', text: 'Avoid prolonged outdoor activity during the predicted peak.' });
    out.push({ audience: 'Commuters', text: 'Consider reducing outdoor wait times around the forecast peak hour.' });
    out.push({ audience: 'Schools', text: 'Monitor outdoor activities if AQI remains above 200.' });
  } else {
    out.push({ audience: 'Everyone', text: 'Minimize outdoor exposure during the predicted severe/poor window.' });
    out.push({ audience: 'Sensitive groups', text: 'Stay indoors with reduced outdoor activity if possible.' });
    out.push({ audience: 'Institutions', text: 'Consider postponing outdoor events near the peak forecast hour.' });
  }
  out.push({
    audience: 'Note',
    text: `Guidance is category-based (${cat}) — not personalized medical advice.`,
  });
  return out;
}

/** Optional: held-out LightGBM metrics from API (never invent). */
export async function fetchAqiModelMetrics(opts = {}) {
  const url = `${baseUrl(opts)}/api/v1/metrics`;
  const rows = await fetchJson(url, { ...opts, timeoutMs: opts.timeoutMs ?? 8000 });
  if (!Array.isArray(rows)) return null;
  const testRows = rows.filter((r) => String(r.split || '') === 'test');
  const light = testRows.filter((r) => String(r.model || '').toLowerCase() === 'lightgbm');
  if (!light.length) return null;
  const byH = {};
  for (const r of light) {
    const h = Number(r.horizon);
    if (!Number.isFinite(h)) continue;
    byH[h] = {
      horizon: h,
      mae: safeAqiNumber(r.mae),
      rmse: safeAqiNumber(r.rmse),
      r2: safeAqiNumber(r.r2),
    };
  }

  // Model comparison at h=1 (same chronological test split).
  const h1Models = {};
  for (const r of testRows) {
    if (Number(r.horizon) !== 1) continue;
    const name = String(r.model || '').toLowerCase();
    if (!name) continue;
    h1Models[name] = {
      model: name,
      mae: safeAqiNumber(r.mae),
      rmse: safeAqiNumber(r.rmse),
      r2: safeAqiNumber(r.r2),
    };
  }
  const persistence = h1Models.persistence?.mae;
  const lightgbm = h1Models.lightgbm?.mae;
  let improvementPct = null;
  if (persistence != null && persistence > 0 && lightgbm != null) {
    improvementPct = ((persistence - lightgbm) / persistence) * 100;
  }

  return {
    byHorizon: byH,
    h1: byH[1] || null,
    horizons: [1, 3, 6, 12, 24, 48, 72]
      .map((h) => byH[h])
      .filter(Boolean),
    comparisonH1: Object.values(h1Models).sort(
      (a, b) => (a.mae ?? 999) - (b.mae ?? 999),
    ),
    improvementVsPersistencePct: improvementPct,
    note: 'Held-out chronological test split — not live accuracy.',
    selectionNote:
      'LightGBM selected for nonlinear temporal/meteorological/spatial feature interactions and feature-importance explainability.',
  };
}

/** Optional: local SHAP / contribution explain for one station+horizon. Soft-fail only. */
export async function fetchAqiLocalExplain(stationId, horizon = 12, opts = {}) {
  const url = `${baseUrl(opts)}/api/v1/explainability/local?station=${encodeURIComponent(stationId)}&horizon=${encodeURIComponent(horizon)}`;
  return fetchJson(url, { ...opts, timeoutMs: opts.timeoutMs ?? 20000 });
}

/** Optional: global group importance from training explainability artifact. */
export async function fetchAqiGroupImportance(opts = {}) {
  const url = `${baseUrl(opts)}/api/v1/explainability/groups`;
  const data = await fetchJson(url, { ...opts, timeoutMs: opts.timeoutMs ?? 8000 });
  const pct = data?.group_importance_pct;
  if (!pct || typeof pct !== 'object') return null;
  const rows = Object.entries(pct)
    .map(([name, value]) => ({ name, pct: Number(value) }))
    .filter((r) => Number.isFinite(r.pct) && r.pct > 0)
    .sort((a, b) => b.pct - a.pct);
  return {
    rows,
    languageRequired: data.language_required || null,
    note: 'Global feature-group importance from training — associations, not causal proof.',
  };
}

/**
 * Load card + 72h series and normalize. Single entry point for the panel.
 * @param {string} stationId
 * @param {{ baseUrl?: string, signal?: AbortSignal, timeoutMs?: number, onPartial?: (view: object) => void }} [opts]
 */
export async function fetchStationForecastView(stationId, opts = {}) {
  // Sequential on purpose: station-card warms the live LightGBM cache; series reuses it.
  // Parallel card+series caused duplicate inference / OOM fallback to January CSV.
  const card = await fetchStationForecastCard(stationId, opts);
  if (!card?.station || String(card.station) !== String(stationId)) {
    throw new Error(`Station mismatch: requested ${stationId}, got ${card?.station ?? 'null'}`);
  }

  // Paint current AQI + key horizons ASAP — full 72h series can take several more seconds.
  if (typeof opts.onPartial === 'function') {
    try {
      const partial = buildStationForecastView(card, {
        station: stationId,
        forecasts: [],
        horizon_hours: card.horizon_hours ?? 72,
        forecast_generated_at: card.forecast_generated_at ?? null,
      });
      partial.stationId = stationId;
      partial.provenance = buildProvenance(card, {
        productionModel: partial.productionModel,
        seriesLength: partial.seriesLength,
      });
      partial.seriesPending = true;
      opts.onPartial(partial);
    } catch {
      /* partial paint is best-effort */
    }
  }

  const seriesPayload = await fetchStationForecastSeries(stationId, opts);
  if (!seriesPayload?.station || String(seriesPayload.station) !== String(stationId)) {
    throw new Error(
      `Forecast station mismatch: requested ${stationId}, got ${seriesPayload?.station ?? 'null'}`,
    );
  }
  const view = buildStationForecastView(card, seriesPayload);
  view.stationId = stationId;
  view.station = stationId;
  view.seriesPending = false;
  view.diagnostics = {
    ...(view.diagnostics || {}),
    requestedStationId: stationId,
    returnedStationId: card.station_id || card.station || null,
    currentDataStationId: card.station_id || card.station || null,
    forecastStationId: seriesPayload.station || null,
    forecastStart: view.series?.[0]?.timestamp ?? null,
    forecastEnd: view.series?.length ? view.series[view.series.length - 1]?.timestamp : null,
  };
  view.provenance = buildProvenance(card, {
    productionModel: view.productionModel,
    seriesLength: view.seriesLength,
  });

  // Soft-fail enrichment AFTER series is ready — never block the 72h chart on metrics.
  const enrich = async () => {
    try {
      const explainHorizon =
        view.decision?.deterioration?.hoursAhead ||
        view.decision?.trendHorizonHours ||
        12;
      const wantLocal = String(card.forecast_status || '') !== 'lightgbm';
      const [metrics, drivers, localExplain] = await Promise.all([
        fetchAqiModelMetrics(opts).catch(() => null),
        fetchAqiGroupImportance(opts).catch(() => null),
        wantLocal
          ? fetchAqiLocalExplain(stationId, explainHorizon, opts).catch(() => null)
          : Promise.resolve(null),
      ]);
      return {
        modelMetrics: metrics,
        forecastDrivers: drivers,
        localExplain: humanizeLocalContributions(localExplain),
        localExplainRaw: localExplain,
      };
    } catch {
      return {
        modelMetrics: null,
        forecastDrivers: null,
        localExplain: null,
        localExplainRaw: null,
      };
    }
  };

  if (typeof opts.onPartial === 'function') {
    // Deliver full series immediately; attach explainability when ready.
    opts.onPartial({ ...view });
    const extras = await enrich();
    Object.assign(view, extras);
    if (!opts.signal?.aborted) opts.onPartial({ ...view });
    return view;
  }

  Object.assign(view, await enrich());
  return view;
}
