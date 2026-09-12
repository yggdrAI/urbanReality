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
export const DEFAULT_AQI_STATION_ID = 'DEL_AV';
/** Hours after which "Live" is dishonest; show "Latest AQI" instead. */
export const LIVE_AQI_MAX_AGE_HOURS = 6;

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
  const controller = opts.signal ? null : new AbortController();
  const signal = opts.signal || controller.signal;
  const timeoutMs = opts.timeoutMs ?? 12000;
  const timer = controller
    ? setTimeout(() => controller.abort(), timeoutMs)
    : null;
  try {
    const res = await fetch(url, {
      signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      const err = new Error(friendlyHttpError(res.status, detail));
      err.status = res.status;
      throw err;
    }
    return res.json();
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error('AQI forecast request timed out.');
    }
    if (err?.message?.includes('Failed to fetch') || err?.message?.includes('NetworkError')) {
      throw new Error('AQI forecast API unavailable. Is the forecast server running?');
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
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
  const match =
    list.find((row) => row && String(row.station) === String(stationId)) || list[0] || null;
  if (!match || !Array.isArray(match.forecasts)) {
    throw new Error('Malformed 72-hour forecast response.');
  }
  return match;
}

/**
 * @param {{ location?: string, baseUrl?: string, signal?: AbortSignal, timeoutMs?: number }} [opts]
 * @returns {Promise<Array<{ id: string, name: string, latitude: number, longitude: number }>>}
 */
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
  return fetchJson(url, { ...opts, timeoutMs: opts.timeoutMs ?? 5000 });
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
  let statusLabel = 'Delayed';
  if (status === 'unavailable' || card.current_aqi == null) {
    statusLabel = 'Unavailable';
  } else if (live) {
    // Do not imply CPCB when the tip is CAMS / OpenWeather-modeled.
    if (sourceLower.includes('open-meteo air-quality') || sourceLower.includes('cams')) {
      statusLabel = 'Live CAMS AQI estimate';
    } else if (sourceLower.includes('openweather')) {
      statusLabel = 'Live modeled AQI';
    } else if (sourceLower.includes('cpcb') || sourceLower.includes('data.gov')) {
      statusLabel = 'Live CPCB';
    } else {
      statusLabel = 'Live';
    }
  } else {
    statusLabel = 'Delayed';
  }

  return {
    station: card.station,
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
  };
}

/**
 * Load card + 72h series and normalize. Single entry point for the panel.
 * @param {string} stationId
 * @param {{ baseUrl?: string, signal?: AbortSignal, timeoutMs?: number }} [opts]
 */
export async function fetchStationForecastView(stationId, opts = {}) {
  // Sequential on purpose: station-card warms the live LightGBM cache; series reuses it.
  // Parallel card+series caused duplicate inference / OOM fallback to January CSV.
  const card = await fetchStationForecastCard(stationId, opts);
  const seriesPayload = await fetchStationForecastSeries(stationId, opts);
  if (card?.station && String(card.station) !== String(stationId)) {
    throw new Error(`Station mismatch: requested ${stationId}, got ${card.station}`);
  }
  if (seriesPayload?.station && String(seriesPayload.station) !== String(stationId)) {
    throw new Error(`Forecast station mismatch: requested ${stationId}, got ${seriesPayload.station}`);
  }
  return buildStationForecastView(card, seriesPayload);
}
