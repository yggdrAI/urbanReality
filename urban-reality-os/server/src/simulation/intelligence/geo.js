/**
 * Lightweight geo helpers (no MapLibre / turf dependency so engines run under node --test).
 */

const R_EARTH_KM = 6371.0088;
const toRad = (d) => (d * Math.PI) / 180;

export function haversineKm(a, b) {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R_EARTH_KM * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Kilometres per degree at a latitude. */
export function kmPerDegree(lat) {
  return { lat: 110.574, lng: 111.32 * Math.cos(toRad(lat)) };
}

/** Distance from point p to segment ab (km, equirectangular — fine at city scale). */
export function pointSegmentKm(p, a, b) {
  const k = kmPerDegree(p.lat);
  const ax = (a.lng - p.lng) * k.lng;
  const ay = (a.lat - p.lat) * k.lat;
  const bx = (b.lng - p.lng) * k.lng;
  const by = (b.lat - p.lat) * k.lat;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? -(ax * dx + ay * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.sqrt(cx * cx + cy * cy);
}

/** @param {{lng:number,lat:number}[]} line */
export function pointPolylineKm(p, line) {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    best = Math.min(best, pointSegmentKm(p, line[i - 1], line[i]));
  }
  return best;
}

/** Ray-cast point in polygon ring ([[lng,lat],...]). */
export function pointInRing(p, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const hit = ((yi > p.lat) !== (yj > p.lat))
      && (p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi || 1e-12) + xi);
    if (hit) inside = !inside;
  }
  return inside;
}

export function pointInGeometry(p, geometry) {
  if (!geometry) return false;
  if (geometry.type === 'Polygon') {
    return pointInRing(p, geometry.coordinates[0])
      && !geometry.coordinates.slice(1).some((h) => pointInRing(p, h));
  }
  if (geometry.type === 'MultiPolygon') {
    return geometry.coordinates.some((poly) => pointInGeometry(p, { type: 'Polygon', coordinates: poly }));
  }
  return false;
}

/** Planar polygon area in km² (shoelace on local equirectangular projection). */
export function ringAreaKm2(ring) {
  if (!ring?.length) return 0;
  const lat0 = ring.reduce((s, c) => s + c[1], 0) / ring.length;
  const k = kmPerDegree(lat0);
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += (ring[j][0] * k.lng) * (ring[i][1] * k.lat) - (ring[i][0] * k.lng) * (ring[j][1] * k.lat);
  }
  return Math.abs(sum) / 2;
}

export function geometryAreaKm2(geometry) {
  if (!geometry) return 0;
  if (geometry.type === 'Polygon') {
    return ringAreaKm2(geometry.coordinates[0])
      - geometry.coordinates.slice(1).reduce((s, h) => s + ringAreaKm2(h), 0);
  }
  if (geometry.type === 'MultiPolygon') {
    return geometry.coordinates.reduce((s, poly) => s + geometryAreaKm2({ type: 'Polygon', coordinates: poly }), 0);
  }
  return 0;
}

export function ringCentroid(ring) {
  let x = 0;
  let y = 0;
  const n = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]
    ? ring.length - 1
    : ring.length;
  for (let i = 0; i < n; i++) {
    x += ring[i][0];
    y += ring[i][1];
  }
  return { lng: x / n, lat: y / n };
}

/** Circle polygon (GeoJSON ring) around a centre. */
export function circleRing(center, radiusKm, steps = 48) {
  const k = kmPerDegree(center.lat);
  const ring = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    ring.push([
      center.lng + (Math.cos(a) * radiusKm) / k.lng,
      center.lat + (Math.sin(a) * radiusKm) / k.lat,
    ]);
  }
  return ring;
}

/** Inverse-distance weighting over point samples. */
export function idw(p, samples, { power = 2, maxKm = 30, minSamples = 1 } = {}) {
  let num = 0;
  let den = 0;
  let used = 0;
  let nearestKm = Infinity;
  for (const s of samples) {
    if (!Number.isFinite(s.value)) continue;
    const d = haversineKm(p, s);
    nearestKm = Math.min(nearestKm, d);
    if (d > maxKm) continue;
    if (d < 0.05) return { value: s.value, used: 1, nearestKm: d };
    const w = 1 / d ** power;
    num += w * s.value;
    den += w;
    used += 1;
  }
  if (used < minSamples || den === 0) return { value: null, used, nearestKm };
  return { value: num / den, used, nearestKm };
}

export function nearest(p, points) {
  let best = null;
  let bestKm = Infinity;
  for (const q of points) {
    const d = haversineKm(p, q);
    if (d < bestKm) {
      bestKm = d;
      best = q;
    }
  }
  return { item: best, km: bestKm };
}

export function clamp(v, lo = 0, hi = 1) {
  return Math.max(lo, Math.min(hi, v));
}

export function round(v, digits = 0) {
  if (!Number.isFinite(v)) return null;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}
