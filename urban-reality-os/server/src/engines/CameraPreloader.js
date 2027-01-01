/**
 * CameraPreloader — integrates maplibre-preload (vendor/maplibre-preload).
 *
 * When the app flies the camera somewhere far (search results, AQI stations,
 * facilities, guided tours, keyboard shortcuts, "my location"), the tiles for
 * the destination and the frames along the flight path are requested the
 * moment the flight starts, so the city is already there when the camera lands.
 *
 * How it's wired:
 *  - Only map.flyTo is wrapped. The plugin normally patches flyTo, easeTo,
 *    panTo and zoomTo and makes them async; those are also used by MapLibre's
 *    own drag inertia, scroll, keyboard and zoom buttons, where waiting for a
 *    preload would add lag. We restore them and wrap flyTo synchronously, so the
 *    flight starts immediately and flyTo still returns the map.
 *  - Short hops are skipped (their tiles are mostly loaded already).
 *  - Skipped on Save-Data or 2G/3G connections, when the tab is hidden and for
 *    non-animated moves.
 *  - Path sampling is reduced to 8 frames a second and capped, to bound requests.
 *  - The plugin loads lazily after the first map idle, so it never competes
 *    with the first paint.
 *  - The render-resolution governor ignores preloaded flights, so extra tile
 *    decoding during a flight doesn't lower resolution by mistake.
 */
import { createLogger } from '../core/Logger.js';

const log = createLogger('CameraPreloader');
const PATCHED = ['flyTo', 'panTo', 'easeTo', 'zoomTo'];

let preloader = null;
let attachedMap = null;

function constrainedNetwork() {
  const c = typeof navigator !== 'undefined' ? navigator.connection : null;
  if (!c) return false;
  return !!c.saveData || /(^|-)(2g|3g)$/.test(String(c.effectiveType || ''));
}

function toLngLat(center) {
  if (!center) return null;
  if (Array.isArray(center)) return { lng: +center[0], lat: +center[1] };
  if (Number.isFinite(center.lng) && Number.isFinite(center.lat)) return center;
  if (Number.isFinite(center.lon) && Number.isFinite(center.lat)) return { lng: center.lon, lat: center.lat };
  return null;
}

/** Far enough that the destination tiles are probably not loaded yet. */
function isLongJump(map, options) {
  const target = toLngLat(options.center);
  if (!target) return false;
  const zoomNow = map.getZoom();
  const dz = Math.abs((options.zoom ?? zoomNow) - zoomNow);
  let px = 0;
  try {
    const p = map.project(target);
    const c = map.getCanvas();
    const w = c.clientWidth || 1;
    const h = c.clientHeight || 1;
    px = Math.hypot(p.x - w / 2, p.y - h / 2) / Math.hypot(w, h);
  } catch {
    px = 1;
  }
  return px > 0.6 || dz >= 1.5;
}

export function shouldPreload(map, options) {
  if (!preloader || !map || !options) return false;
  if (options.animate === false) return false;
  // Reduced motion turns non-essential flights into jumps; nothing to preload along.
  if (!options.essential && typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  if (typeof document !== 'undefined' && document.hidden) return false;
  if (constrainedNetwork()) return false;
  return isLongJump(map, options);
}

function startPreload(map, options) {
  if (!shouldPreload(map, options)) return;
  map._urPreloading = true;
  const clear = () => { map._urPreloading = false; };
  map.once('moveend', clear);
  const opts = { ...options, fps: 8, center: toLngLat(options.center) };
  Promise.resolve()
    .then(() => preloader._preloadTilesForMove('flyTo', opts))
    .catch((err) => log.debug?.('preload skipped', err));
}

/** Attaches after the first idle. Safe to call more than once. */
export function attachCameraPreloader(map) {
  if (!map || attachedMap === map) return;
  attachedMap = map;
  map.once('idle', async () => {
    try {
      const { default: MaplibrePreload } = await import('../vendor/maplibre-preload/maplibre-preload.js');
      if (attachedMap !== map) return;
      const instance = new MaplibrePreload(map, { async: false, burstLimit: 120, useTile: true });
      // Undo the plugin's global patching (see header).
      for (const m of PATCHED) delete map[m];
      preloader = instance;
      const originalFlyTo = map.flyTo;
      map.flyTo = function flyToWithPreload(options, eventData) {
        try { startPreload(map, options); } catch { /* never block a flight */ }
        return originalFlyTo.call(this, options, eventData);
      };
      log.info('Camera tile preloading on for long flights');
    } catch (err) {
      log.warn('Camera preloader unavailable', err);
    }
  });
}

export function detachCameraPreloader(map) {
  if (!map || attachedMap !== map) return;
  delete map.flyTo;
  try { map.off('sourcedata', map._captureTileClass); } catch { /* ignore */ }
  preloader = null;
  attachedMap = null;
}
