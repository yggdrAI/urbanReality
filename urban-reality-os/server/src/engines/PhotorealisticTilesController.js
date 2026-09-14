/**
 * PhotorealisticTilesController — Google Photorealistic 3D Tiles via deck.gl.
 *
 * Lazy-loaded. Requires VITE_GOOGLE_MAPS_API_KEY (Maps Platform key with
 * Map Tiles API / Photorealistic 3D Tiles enabled).
 *
 * When unavailable or failing → caller falls back to OSM 3D buildings.
 */
import { createLogger } from '../core/Logger';

const log = createLogger('PhotorealisticTiles');

const GOOGLE_3D_TILES_URL = 'https://tile.googleapis.com/v1/3dtiles/root.json';

let _overlay = null;
let _map = null;
let _active = false;
let _apiKey = '';

async function loadDeck() {
  const [{ MapboxOverlay }, { Tile3DLayer }, { Tiles3DLoader }] = await Promise.all([
    import('@deck.gl/mapbox'),
    import('@deck.gl/geo-layers'),
    import('@loaders.gl/3d-tiles'),
  ]);
  return { MapboxOverlay, Tile3DLayer, Tiles3DLoader };
}

function buildLayer(Tile3DLayer, Tiles3DLoader, apiKey, opacity = 1) {
  return new Tile3DLayer({
    id: 'google-photorealistic-3d',
    data: GOOGLE_3D_TILES_URL,
    loader: Tiles3DLoader,
    opacity,
    pickable: false,
    loadOptions: {
      fetch: {
        headers: {
          'X-GOOG-API-KEY': apiKey,
        },
      },
      '3d-tiles': {
        loadGLTF: true,
      },
    },
    onTileError: (err) => {
      log.warn('3D tile error', err?.message || err);
    },
  });
}

/**
 * Enable photorealistic tiles on the given MapLibre map.
 * @returns {Promise<boolean>} true if active
 */
export async function enable(map, { apiKey, opacity = 1 } = {}) {
  if (!map || !apiKey) {
    log.warn('enable skipped — missing map or apiKey');
    return false;
  }
  _map = map;
  _apiKey = apiKey;

  try {
    const { MapboxOverlay, Tile3DLayer, Tiles3DLoader } = await loadDeck();
    const layer = buildLayer(Tile3DLayer, Tiles3DLoader, apiKey, opacity);

    if (_overlay) {
      try {
        _overlay.setProps({ layers: [layer] });
        _active = true;
        return true;
      } catch (err) {
        log.warn('overlay update failed, recreating', err);
        try { map.removeControl(_overlay); } catch (_) { /* ignore */ }
        _overlay = null;
      }
    }

    _overlay = new MapboxOverlay({
      interleaved: false,
      layers: [layer],
    });
    map.addControl(_overlay);
    _active = true;
    log.info('Google Photorealistic 3D Tiles enabled');
    return true;
  } catch (err) {
    log.error('Failed to enable photorealistic tiles', err);
    _active = false;
    await disable();
    return false;
  }
}

export async function disable() {
  _active = false;
  if (!_overlay) return;
  try {
    if (_map) _map.removeControl(_overlay);
  } catch (err) {
    log.warn('removeControl failed', err);
  }
  _overlay = null;
  log.info('Photorealistic tiles disabled');
}

export function isActive() {
  return _active;
}

export function getStatus() {
  return {
    active: _active,
    hasKey: Boolean(_apiKey),
    source: 'google_photorealistic_3d_tiles',
    kind: 'photorealistic',
    attribution: 'Google Photorealistic 3D Tiles',
  };
}

const PhotorealisticTilesController = {
  enable,
  disable,
  isActive,
  getStatus,
};

export default PhotorealisticTilesController;
