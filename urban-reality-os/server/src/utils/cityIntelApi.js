/**
 * Calls unified backend GET /api/city?lat=&lng=
 * Vite dev: proxied to api-server :5000
 * Production: set VITE_CITY_INTEL_API to absolute origin if API is on another host
 */
export async function fetchCityIntelligence(lat, lng, options = {}) {
  const base = (import.meta.env.VITE_CITY_INTEL_API || '').replace(/\/$/, '');
  const radius = Number.isFinite(Number(options.radius)) ? Number(options.radius) : 5000;
  const params = new URLSearchParams({
    lat: String(lat),
    lng: String(lng),
    radius: String(radius),
    include_predictions: 'true',
  });
  const path = `${base}/api/city?${params.toString()}`;
  const url = base ? path : `/api/city?${params.toString()}`;

  const res = await fetch(url, {
    signal: options.signal,
    headers: { Accept: 'application/json' },
  });

  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`City intel HTTP ${res.status}: ${t.slice(0, 200)}`);
  }

  return res.json();
}
