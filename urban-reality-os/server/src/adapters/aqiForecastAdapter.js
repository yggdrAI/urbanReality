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
