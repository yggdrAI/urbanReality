export async function runGeoQuery(type, payload = {}) {
  const response = await fetch('/api/geo/query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type, payload }),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || `Geo query failed (${response.status})`);
  }

  return response.json();
}
