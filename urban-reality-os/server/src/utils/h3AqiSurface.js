/**
 * Client-side H3 aggregation for NCR AQI station surfaces.
 * Derives hex cells from existing station rows — no grid API required.
 */
import { cellToBoundary, cellToLatLng, latLngToCell } from 'h3-js';
import {
  aqiAtHorizon,
  categoryColorFromAqi,
  categoryNameFromAqi,
  safeAqiNumber,
} from '../adapters/aqiForecastAdapter.js';

/** ~1.2 km edge — good NCR default; change later from zoom if needed. */
export const DEFAULT_H3_RESOLUTION = 8;

/** Max extrusion height in meters (clamped). */
export const H3_MAX_EXTRUSION_M = 900;

/** AQI value treated as full extrusion height. */
export const H3_EXTRUSION_AQI_CAP = 500;

/**
 * Parse CSS hex (#rgb / #rrggbb) to deck.gl [r,g,b,a].
 * @param {string} css
 * @param {number} [alpha=168]
 * @returns {[number, number, number, number]}
 */
export function aqiCssToRgba(css, alpha = 168) {
  if (!css || typeof css !== 'string') return [148, 163, 184, alpha];
  const raw = css.trim().replace('#', '');
  const hex = raw.length === 3
    ? raw.split('').map((c) => c + c).join('')
    : raw;
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return [148, 163, 184, alpha];
  const n = Number.parseInt(hex, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, alpha];
}

/**
 * Optional PM2.5 from station payload — only when the API actually sends it.
 * @param {object} station
 * @returns {number|null}
 */
export function extractStationPm25(station) {
  if (!station || typeof station !== 'object') return null;
  const direct = safeAqiNumber(station.pm25 ?? station.pm2_5 ?? station['pm2.5']);
  if (direct != null) return direct;
  const pollutants = station.pollutants || station._tip_pollutants;
  if (pollutants && typeof pollutants === 'object') {
    return safeAqiNumber(pollutants.pm25 ?? pollutants.pm2_5 ?? pollutants['pm2.5']);
  }
  return null;
}

function mean(values) {
  if (!values.length) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/**
 * Aggregate station rows into H3 cells for a map horizon.
 *
 * @param {Array<object>|null|undefined} stations
 * @param {'current'|number|string} horizon
 * @param {{ resolution?: number }} [opts]
 * @returns {Array<{
 *   h3Index: string,
 *   latitude: number,
 *   longitude: number,
 *   aqi: number,
 *   pm25: number|null,
 *   stationCount: number,
 *   stationIds: string[],
 *   timestamp: string|null,
 *   category: string|null,
 *   polygon: number[][],
 *   color: [number, number, number, number],
 *   elevation: number,
 *   horizon: string|number,
 * }>}
 */
export function aggregateStationsToH3(stations, horizon = 'current', opts = {}) {
  const resolution = Number.isFinite(Number(opts.resolution))
    ? Math.max(0, Math.min(15, Math.round(Number(opts.resolution))))
    : DEFAULT_H3_RESOLUTION;

  const list = Array.isArray(stations) ? stations : [];
  /** @type {Map<string, { aqiValues: number[], pm25Values: number[], stationIds: string[], timestamps: string[] }>} */
  const buckets = new Map();

  for (const s of list) {
    try {
      const lat = Number(s?.latitude);
      const lng = Number(s?.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      if (lat < -90 || lat > 90 || lng < -180 || lng > 180) continue;

      const aqi = aqiAtHorizon(s, horizon);
      if (aqi == null || aqi < 0) continue;

      const h3Index = latLngToCell(lat, lng, resolution);
      if (!h3Index) continue;

      let bucket = buckets.get(h3Index);
      if (!bucket) {
        bucket = { aqiValues: [], pm25Values: [], stationIds: [], timestamps: [] };
        buckets.set(h3Index, bucket);
      }
      bucket.aqiValues.push(aqi);
      const pm25 = extractStationPm25(s);
      if (pm25 != null && pm25 >= 0) bucket.pm25Values.push(pm25);
      const sid = s.station_id != null ? String(s.station_id) : null;
      if (sid && !bucket.stationIds.includes(sid)) bucket.stationIds.push(sid);
      const ts = s.timestamp || s.current_timestamp || null;
      if (ts) bucket.timestamps.push(String(ts));
    } catch {
      /* skip malformed station — never break the layer */
    }
  }

  const cells = [];
  for (const [h3Index, bucket] of buckets) {
    try {
      const aqi = mean(bucket.aqiValues);
      if (aqi == null || !Number.isFinite(aqi)) continue;

      const [latitude, longitude] = cellToLatLng(h3Index);
      const boundary = cellToBoundary(h3Index, true); // [[lng, lat], ...] geojson order
      if (!boundary?.length) continue;

      // Close ring for PolygonLayer
      const first = boundary[0];
      const last = boundary[boundary.length - 1];
      const polygon =
        first && last && (first[0] !== last[0] || first[1] !== last[1])
          ? [...boundary, first]
          : boundary;

      const pm25 = mean(bucket.pm25Values);
      const elevation = Math.min(
        H3_MAX_EXTRUSION_M,
        Math.max(0, (Math.min(H3_EXTRUSION_AQI_CAP, aqi) / H3_EXTRUSION_AQI_CAP) * H3_MAX_EXTRUSION_M),
      );

      cells.push({
        h3Index,
        latitude,
        longitude,
        aqi,
        pm25: pm25 != null && Number.isFinite(pm25) ? pm25 : null,
        stationCount: bucket.stationIds.length || bucket.aqiValues.length,
        stationIds: bucket.stationIds,
        timestamp: bucket.timestamps[0] || null,
        category: categoryNameFromAqi(aqi),
        polygon,
        color: aqiCssToRgba(categoryColorFromAqi(aqi), 158),
        elevation,
        horizon,
      });
    } catch {
      /* skip bad cell */
    }
  }

  return cells;
}

/**
 * Build H3 cells directly from an NCR map-surface payload + horizon.
 * @param {object|null|undefined} surface
 * @param {'current'|number|string} horizon
 * @param {{ resolution?: number }} [opts]
 */
export function surfaceToH3Cells(surface, horizon = 'current', opts = {}) {
  return aggregateStationsToH3(surface?.stations, horizon, opts);
}

/**
 * Human label for horizon chips / tooltips.
 * @param {'current'|number|string} horizon
 */
export function formatHorizonLabel(horizon) {
  if (horizon === 'current' || horizon == null || horizon === '') return 'NOW';
  const n = Number(horizon);
  if (!Number.isFinite(n)) return String(horizon);
  return `+${n}h`;
}

export default {
  DEFAULT_H3_RESOLUTION,
  aggregateStationsToH3,
  surfaceToH3Cells,
  aqiCssToRgba,
  formatHorizonLabel,
  extractStationPm25,
};
