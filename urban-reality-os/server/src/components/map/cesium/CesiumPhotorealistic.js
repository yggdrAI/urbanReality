/**
 * Google Photorealistic 3D Tiles via CesiumJS.
 * Credentials from VITE_GOOGLE_MAPS_API_KEY only — never hardcode.
 */
import {
  createGooglePhotorealistic3DTileset,
  GoogleMaps,
  Cesium3DTileset,
  Resource,
} from 'cesium';
import { createLogger } from '../../../core/Logger';
import { GOOGLE_MAPS_3D_KEY, HAS_GOOGLE_MAPS_3D_KEY } from '../../../constants/mapConstants';

const log = createLogger('CesiumPhotorealistic');
const GOOGLE_ROOT = 'https://tile.googleapis.com/v1/3dtiles/root.json';

/**
 * @param {import('cesium').Viewer} viewer
 * @param {{ apiKey?: string, immersive?: boolean }} [opts]
 * @returns {Promise<{ tileset: import('cesium').Cesium3DTileset|null, status: string, error?: string }>}
 */
export async function loadGooglePhotorealisticTileset(viewer, opts = {}) {
  const apiKey = (opts.apiKey || GOOGLE_MAPS_3D_KEY || '').trim();
  if (!viewer) {
    return { tileset: null, status: 'no_viewer' };
  }
  if (!apiKey) {
    return {
      tileset: null,
      status: 'no_api_key',
      error: 'Set VITE_GOOGLE_MAPS_API_KEY for Photorealistic 3D Tiles.',
    };
  }

  try {
    if (GoogleMaps) {
      GoogleMaps.defaultApiKey = apiKey;
    }
  } catch (_) { /* older Cesium */ }

  let tileset = null;
  try {
    if (typeof createGooglePhotorealistic3DTileset === 'function') {
      tileset = await createGooglePhotorealistic3DTileset({
        onlyUsingWithGoogleGeocoder: false,
      });
    }
  } catch (err) {
    log.warn('createGooglePhotorealistic3DTileset failed, trying Resource URL', err);
    const msg = String(err?.message || err || '');
    if (/403|PERMISSION_DENIED|SERVICE_DISABLED|Map Tiles API/i.test(msg)) {
      return {
        tileset: null,
        status: 'failed',
        error: 'Map Tiles API disabled — enable it in Google Cloud Console (tile.googleapis.com), then retry.',
      };
    }
  }

  if (!tileset) {
    try {
      const resource = new Resource({
        url: GOOGLE_ROOT,
        headers: { 'X-GOOG-API-KEY': apiKey },
        queryParameters: { key: apiKey },
      });
      tileset = await Cesium3DTileset.fromUrl(resource, {
        maximumScreenSpaceError: opts.immersive ? 8 : 16,
        skipLevelOfDetail: true,
        baseScreenSpaceError: 1024,
        skipScreenSpaceErrorFactor: 16,
        skipLevels: 1,
        immediatelyLoadDesiredLevelOfDetail: false,
        loadSiblings: false,
        cullWithChildrenBounds: true,
      });
    } catch (err) {
      log.error('Google 3D Tiles load failed', err);
      const msg = String(err?.message || err || '');
      let friendly = msg || 'Photorealistic 3D Tiles unavailable';
      if (/403|PERMISSION_DENIED|SERVICE_DISABLED|Map Tiles API/i.test(msg)) {
        friendly = 'Map Tiles API disabled — enable it in Google Cloud Console (tile.googleapis.com), then retry.';
      } else if (/401|API key/i.test(msg)) {
        friendly = 'Invalid Google Maps API key for Photorealistic 3D Tiles.';
      } else if (/billing/i.test(msg)) {
        friendly = 'Google Maps billing is required for Photorealistic 3D Tiles.';
      }
      return {
        tileset: null,
        status: 'failed',
        error: friendly,
      };
    }
  }

  try {
    // Progressive LOD tuning
    tileset.maximumScreenSpaceError = opts.immersive ? 8 : 16;
    if ('skipLevelOfDetail' in tileset) tileset.skipLevelOfDetail = true;
    viewer.scene.primitives.add(tileset);
    await tileset.readyPromise?.catch?.(() => {});
    log.info('Google Photorealistic 3D Tiles active');
    return { tileset, status: 'active' };
  } catch (err) {
    log.error('Failed to add tileset', err);
    try { viewer.scene.primitives.remove(tileset); } catch (_) { /* ignore */ }
    return {
      tileset: null,
      status: 'failed',
      error: err?.message || 'Failed to attach photorealistic tileset',
    };
  }
}

export function removeTileset(viewer, tileset) {
  if (!viewer || !tileset) return;
  try {
    viewer.scene.primitives.remove(tileset);
  } catch (err) {
    log.warn('removeTileset', err);
  }
}

export function hasPhotorealisticKey() {
  return HAS_GOOGLE_MAPS_3D_KEY;
}
