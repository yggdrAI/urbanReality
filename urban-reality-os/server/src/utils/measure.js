/** Geodesic measurement helpers for drawn features (no dependencies). */
const R = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;
function haversine(a, b) {
  const dLat = rad(b[1] - a[1]);
  const dLng = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
function lineLength(coords) {
  let m = 0;
  for (let i = 1; i < coords.length; i++) m += haversine(coords[i - 1], coords[i]);
  return m;
}
/** Spherical polygon area (outer ring minus holes), square metres. */
function ringArea(ring) {
  let total = 0;
  const n = ring.length;
  if (n < 3) return 0;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % n];
    total += rad(x2 - x1) * (2 + Math.sin(rad(y1)) + Math.sin(rad(y2)));
  }
  return Math.abs((total * R * R) / 2);
}
function polygonArea(rings) {
  if (!rings?.length) return 0;
  return rings.reduce((acc, ring, i) => acc + (i === 0 ? ringArea(ring) : -ringArea(ring)), 0);
}
function centroid(ring) {
  let x = 0, y = 0;
  const pts = ring.slice(0, -1).length ? ring.slice(0, -1) : ring;
  for (const [lng, lat] of pts) { x += lng; y += lat; }
  return [x / pts.length, y / pts.length];
}
export function formatLength(m) {
  if (!Number.isFinite(m)) return '';
  return m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 1 : 2)} km` : `${Math.round(m)} m`;
}
export function formatArea(m2) {
  if (!Number.isFinite(m2)) return '';
  if (m2 >= 1e6) return `${(m2 / 1e6).toFixed(m2 >= 1e7 ? 1 : 2)} km²`;
  if (m2 >= 1e4) return `${(m2 / 1e4).toFixed(2)} ha`;
  return `${Math.round(m2)} m²`;
}

/** Measurement of one drawn feature. */
export function measureFeature(f) {
  const g = f?.geometry;
  if (!g) return null;
  if (g.type === 'LineString') {
    const length = lineLength(g.coordinates);
    return { kind: 'line', length, label: formatLength(length), at: g.coordinates[g.coordinates.length - 1] };
  }
  if (g.type === 'Polygon') {
    const area = polygonArea(g.coordinates);
    const perimeter = lineLength(g.coordinates[0] || []);
    return { kind: 'area', area, perimeter, label: `${formatArea(area)}\n${formatLength(perimeter)} edge`, at: centroid(g.coordinates[0] || []) };
  }
  if (g.type === 'Point') {
    const [lng, lat] = g.coordinates;
    return { kind: 'point', label: `${lat.toFixed(5)}, ${lng.toFixed(5)}`, at: g.coordinates };
  }
  return null;
}

