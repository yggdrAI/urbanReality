"""Thin client for Urban Reality UI → AQI Forecasting API.

Set VITE_AQI_FORECAST_URL (e.g. http://127.0.0.1:8000) in the server env.
Does not redesign the map UI — call from panels / DataEngine as needed.
"""

const DEFAULT_BASE = (import.meta.env.VITE_AQI_FORECAST_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');

/**
 * @param {string} stationId e.g. DEL_AV
 * @param {{ baseUrl?: string, signal?: AbortSignal }} [opts]
 * @returns {Promise<{
 *   station: string,
 *   location: string|null,
 *   current_aqi: number|null,
 *   aqi_category: string|null,
 *   forecasts: Record<string, { predicted_aqi: number, lower_bound?: number, upper_bound?: number, aqi_category?: string }>,
 *   horizon_hours: number,
 *   forecast_generated_at: string|null,
 * }>}
 */
export async function fetchStationForecastCard(stationId, opts = {}) {
  const base = (opts.baseUrl || DEFAULT_BASE).replace(/\/$/, '');
  const url = `${base}/api/v1/station-card?station=${encodeURIComponent(stationId)}`;
  const res = await fetch(url, { signal: opts.signal, headers: { Accept: 'application/json' } });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`AQI forecast API ${res.status}: ${detail || res.statusText}`);
  }
  return res.json();
}

/**
 * Health probe for UI status chips.
 * @param {{ baseUrl?: string, signal?: AbortSignal }} [opts]
 */
export async function fetchAqiForecastHealth(opts = {}) {
  const base = (opts.baseUrl || DEFAULT_BASE).replace(/\/$/, '');
  const res = await fetch(`${base}/api/v1/health`, { signal: opts.signal });
  if (!res.ok) throw new Error(`AQI forecast health ${res.status}`);
  return res.json();
}

export const AQI_FORECAST_KEY_HORIZONS = [1, 6, 12, 24];
