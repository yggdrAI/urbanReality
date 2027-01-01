import { aqiAtHorizon, AQI_CATEGORY_COLORS, parseApiTimestamp } from '../../adapters/aqiForecastAdapter.js';

export function summarize(surface, horizon, now = Date.now()) {
  const bins = AQI_CATEGORY_COLORS.map(row => ({ ...row, count: 0 }));
  const rows = [];
  for (const station of surface?.stations || []) {
    const value = aqiAtHorizon(station, horizon);
    if (value == null || value < 0 || value > 500) continue;
    const forecast = horizon !== 'current';
    const date = parseApiTimestamp(forecast ? station.forecasts?.['h' + horizon]?.timestamp : station.timestamp);
    const source = station.current_source || 'Unknown source';
    const age = date ? now - date.getTime() : Infinity;
    const kind = forecast ? (age > 0 ? 'Past forecast' : 'Forecast')
      : age > 3 * 3600000 || station.current_status !== 'fresh' ? 'Stale / historical'
      : /cams|meteo|model/i.test(source) ? 'Estimate'
      : /cpcb/i.test(source) && !/not live/i.test(source) ? 'Observation' : 'Unverified';
    const bin = bins.find(x => value <= x.max);
    bin.count++;
    rows.push({ station, value, date, kind, source, category: bin.name });
  }
  rows.sort((a,b) => b.value - a.value);
  return { bins, rows, mean: rows.length ? rows.reduce((sum,r) => sum + r.value, 0) / rows.length : null };
}

export function parseCoordinates(input) {
  const match = input.trim().match(/^(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const [a,b] = match.slice(1).map(Number);
  if (Math.abs(a) <= 90 && Math.abs(b) <= 180) return { lat:a, lng:b };
  if (Math.abs(b) <= 90 && Math.abs(a) <= 180) return { lat:b, lng:a };
  return null;
}
