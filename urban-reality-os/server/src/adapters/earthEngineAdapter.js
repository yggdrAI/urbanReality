// Google Earth Engine client calls optional backend proxy only.
// The browser cannot hold GEE service credentials, so this module talks to a
// backend proxy that runs ee.* and returns JSON features.

const GEE_PROXY = import.meta.env.VITE_GEE_PROXY_URL || '';

/**
 * @typedef {Object} SatelliteFeaturePack
 * @property {number|null} ndvi01
 * @property {number|null} nightLights01
 * @property {number|null} landSurfaceTempC
 * @property {number|null} waterProximity01
 * @property {number|null} elevationM
 * @property {string} source
 */

/**
 * Fetch satellite-derived features for a map click.
 *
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
		const url = new URL(GEE_PROXY.replace(/\/$/, '') + '/features');
		url.searchParams.set('lat', String(lat));
		url.searchParams.set('lng', String(lng));

		const response = await fetch(url.toString(), {
			signal,
			headers: { Accept: 'application/json' },
		});

		if (!response.ok) return empty;

		const payload = await response.json();
		return {
			ndvi01: typeof payload.ndvi01 === 'number' ? payload.ndvi01 : null,
			nightLights01: typeof payload.nightLights01 === 'number' ? payload.nightLights01 : null,
			landSurfaceTempC: typeof payload.landSurfaceTempC === 'number' ? payload.landSurfaceTempC : null,
			waterProximity01: typeof payload.waterProximity01 === 'number' ? payload.waterProximity01 : null,
			elevationM: typeof payload.elevationM === 'number' ? payload.elevationM : null,
			source: 'gee-proxy',
		};
	} catch {
		return empty;
	}
}