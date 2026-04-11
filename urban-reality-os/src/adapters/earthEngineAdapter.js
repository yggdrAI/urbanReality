// ================================================
// Google Earth Engine — client calls optional backend proxy only.
// Browser cannot hold GEE service credentials; set VITE_GEE_PROXY_URL to your
// Cloud Function / Node service that runs ee.* and returns JSON features.
// ================================================

const GEE_PROXY = import.meta.env.VITE_GEE_PROXY_URL || '';

/**
 * @typedef {Object} SatelliteFeaturePack
 * @property {number|null} ndvi01
 * @property {number|null} nightLights01
 * @property {number|null} landSurfaceTempC
 * @property {number|null} waterProximity01
 * @property {string} source — 'gee-proxy' | 'none'
 */

/**
 * @param {number} lat
 * @param {number} lng
 * @param {AbortSignal} [signal]
 * @returns {Promise<SatelliteFeaturePack>}
 */
export async function fetchGeeFeatures(lat, lng, signal) {
  const empty = {
    ndvi01: null,
    nightLights01: null,
    landSurfaceTempC: null,
    waterProximity01: null,
    elevationM: null,
    source: 'none',
  };

  if (!GEE_PROXY) return empty;

  try {
    const u = new URL(GEE_PROXY.replace(/\/$/, '') + '/features');
    u.searchParams.set('lat', String(lat));
    u.searchParams.set('lng', String(lng));
    const res = await fetch(u.toString(), { signal, headers: { Accept: 'application/json' } });
    if (!res.ok) return empty;
    const j = await res.json();
    return {
      ndvi01: typeof j.ndvi01 === 'number' ? j.ndvi01 : null,
      nightLights01: typeof j.nightLights01 === 'number' ? j.nightLights01 : null,
      landSurfaceTempC: typeof j.landSurfaceTempC === 'number' ? j.landSurfaceTempC : null,
      waterProximity01: typeof j.waterProximity01 === 'number' ? j.waterProximity01 : null,
      elevationM: typeof j.elevationM === 'number' ? j.elevationM : null,
      source: 'gee-proxy',
    };
  } catch {
    return empty;
  }
}
