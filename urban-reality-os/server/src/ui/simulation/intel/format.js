import MapEngine from '../../../engines/MapEngine.js';
import UrbanIntelligence from '../../../simulation/intelligence/UrbanIntelligence.js';
import { METRICS } from '../../../simulation/intelligence/zoneModel.js';

export const LOCALE = 'en-IN';

export const LEVEL_TONE = { CRITICAL: 'bad', HIGH: 'bad', MEDIUM: 'warn', LOW: 'good' };

export function printText(text) {
  const w = window.open('', '_blank', 'noopener');
  if (!w) return;
  w.document.write(`<pre style="font:14px/1.45 ui-monospace,monospace;white-space:pre-wrap;padding:24px">${String(text).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}</pre>`);
  w.document.close();
  w.focus();
  w.print();
}

export async function hashFile(file) {
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function focusMap(lng, lat, zoom = 13) {
  const map = MapEngine.getMap?.();
  if (!map || !Number.isFinite(lng) || !Number.isFinite(lat)) return;
  try {
    map.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), zoom), duration: 900, essential: true });
  } catch { /* map not ready */ }
}

/**
 * Frames a set of [lng, lat] points top-down. Area comparisons need the whole extent and no pitch:
 * at close zoom with a tilted 3D camera, translucent fills under the building layer are not drawn.
 */
export function fitMapTo(points, { padding = 60, maxZoom = 14 } = {}) {
  const map = MapEngine.getMap?.();
  const pts = (points || []).filter((p) => Number.isFinite(p?.[0]) && Number.isFinite(p?.[1]));
  if (!map || !pts.length) return;
  const lngs = pts.map((p) => p[0]);
  const lats = pts.map((p) => p[1]);
  try {
    map.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], {
      padding, maxZoom, pitch: 0, bearing: 0, duration: 900, essential: true,
    });
  } catch { /* map not ready */ }
}

/** Selected zone plus neighbours within radiusKm (0 → just the zone). */
export function scopeZoneIds(zoneId, radiusKm = 0) {
  const model = UrbanIntelligence.getModel();
  const z = zoneId ? model.byId.get(zoneId) : null;
  if (!z) return [];
  if (!(radiusKm > 0)) return [z.id];
  const ids = model.zonesWithin(z.centroid, radiusKm).map((x) => x.id);
  return ids.includes(z.id) ? ids : [z.id, ...ids];
}

export function focusZone(zoneId, zoom = 13) {
  const z = UrbanIntelligence.getModel().byId.get(zoneId);
  if (!z) return;
  UrbanIntelligence.selectZone(zoneId);
  focusMap(z.centroid.lng, z.centroid.lat, zoom);
}

export function fmtInt(v) {
  return Number.isFinite(v) ? Math.round(v).toLocaleString(LOCALE) : '—';
}

export function fmtNum(v, d = 1) {
  return Number.isFinite(v) ? v.toFixed(d) : '—';
}

export function fmtDelta(v, d = 1) {
  if (!Number.isFinite(v)) return '—';
  return `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`;
}

export function fmtShare(v, d = 0) {
  return Number.isFinite(v) ? `${(v * 100).toFixed(d)}%` : '—';
}

export function fmtMetric(key, v) {
  const f = METRICS[key]?.fmt;
  if (!Number.isFinite(v)) return '—';
  if (f === 'int') return fmtInt(v);
  if (f === 'pct') return fmtShare(v);
  if (f === 'dec2') return v.toFixed(2);
  return v.toFixed(1);
}

export function fmtCompact(v) {
  if (!Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e7) return `${(v / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `${(v / 1e5).toFixed(1)} L`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(1)} k`;
  return String(Math.round(v));
}

/** Delta tone: good (green) / bad (red) given whether higher is worse. */
export function deltaTone(delta, higherIsWorse = true) {
  if (!Number.isFinite(delta) || Math.abs(delta) < 0.05) return 'neutral';
  return (delta > 0) === higherIsWorse ? 'bad' : 'good';
}
