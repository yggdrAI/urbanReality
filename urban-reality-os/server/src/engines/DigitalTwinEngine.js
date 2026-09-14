/**
 * DigitalTwinEngine — fidelity modes + Cesium Photorealistic 3D Tiles with MapLibre fallback.
 *
 * Modes:
 *   STANDARD  — MapLibre OSM fill-extrusion (+ Phong renderer)
 *   REALISTIC — Cesium + Google Photorealistic 3D Tiles when keyed; else MapLibre enhanced 3D
 *   IMMERSIVE — Cesium photoreal + lighting/fog/shadows + denser AQI overlays
 *
 * Fallback (never blank):
 *   Google Photorealistic (Cesium) → MapLibre enhanced OSM 3D → MapLibre extrusion → 2D pitch=0
 */
import MapEngine from './MapEngine';
import { applyVisualPreset, polishPreset } from './MapVisualPresets';
import useMapStore from '../store/useMapStore';
import { createLogger } from '../core/Logger';
import {
  HAS_GOOGLE_MAPS_3D_KEY,
  TERRAIN_SOURCE_URL,
} from '../constants/mapConstants';

const log = createLogger('DigitalTwinEngine');

const FIDELITY_HOUR = {
  day: 13.5,
  sunrise: 6.4,
  sunset: 18.2,
  night: 21.5,
};

const CAMERA_3D = { pitch: 58 };
const CAMERA_2D = { pitch: 0 };

let _lastFidelity = 'standard';
let _fpsWatchId = null;

function getMap() {
  return MapEngine.getMap?.() || null;
}

function setMapLibreBuildingVisibility(visible) {
  const map = getMap();
  if (!map) return;
  try {
    if (map.getLayer('3d-buildings')) {
      map.setLayoutProperty('3d-buildings', 'visibility', visible ? 'visible' : 'none');
    }
  } catch (_) { /* ignore */ }
  try {
    const rbr = MapEngine._realisticBuildingRenderer;
    if (rbr) {
      if (visible) rbr.enable?.();
      else rbr.disable?.();
    }
  } catch (_) { /* ignore */ }
}

/**
 * @param {'standard'|'realistic'|'immersive'} fidelity
 */
export async function applyCityFidelity(fidelity = 'standard') {
  const store = useMapStore.getState();
  const mode = ['standard', 'realistic', 'immersive'].includes(fidelity) ? fidelity : 'standard';
  store.setCityFidelity?.(mode);
  _lastFidelity = mode;

  const dimension = store.mapDimension || '3d';
  if (dimension === '2d') {
    store.setCesiumActive?.(false);
    applyMapDimension('2d', { skipFidelity: true });
    return { mode, tiles: '2d', engine: 'maplibre' };
  }

  const wantCesium = mode === 'realistic' || mode === 'immersive';

  if (wantCesium) {
    store.setSafeMode?.(false);
    store.setCesiumActive?.(true);
    applyMapLibrePitch(CAMERA_3D.pitch); // keep MapLibre synced in background

    if (HAS_GOOGLE_MAPS_3D_KEY) {
      store.setDigitalTwinStatus?.({
        engine: 'cesium',
        buildingSource: 'google_photorealistic_3d_tiles',
        buildingKind: 'photorealistic',
        tilesActive: true,
        terrain: true,
        message: null,
      });
      startAdaptiveWatch();
      log.info(`cityFidelity → ${mode} (cesium photoreal)`);
      return { mode, tiles: 'active', engine: 'cesium' };
    }

    // Cesium still mounts as globe fallback; status set by CesiumScene
    store.setDigitalTwinStatus?.({
      engine: 'cesium',
      buildingSource: 'cesium_globe_fallback',
      buildingKind: 'vector',
      tilesActive: false,
      terrain: false,
      message: 'Photorealistic 3D unavailable — using standard 3D. Add VITE_GOOGLE_MAPS_API_KEY.',
    });
    startAdaptiveWatch();
    log.info(`cityFidelity → ${mode} (cesium without key)`);
    return { mode, tiles: 'no_api_key', engine: 'cesium' };
  }

  // STANDARD — MapLibre path
  store.setCesiumActive?.(false);
  try { MapEngine.setPreferTerrain?.(false); } catch (_) { /* ignore */ }

  const style = MapEngine.getCurrentStyle?.() || MapEngine._currentStyle;
  if (style !== 'terrain' && style !== 'satellite') {
    try { MapEngine.removeTerrain?.(); } catch (_) { /* ignore */ }
  }

  setMapLibreBuildingVisibility(true);
  applyMapLibrePitch(CAMERA_3D.pitch);
  polishPreset(store.visualPreset || 'reality', store.displayQuality || 'standard');
  applyDayPeriod(store.dayPeriod || 'day', { soft: true });

  store.setDigitalTwinStatus?.({
    engine: 'maplibre',
    buildingSource: 'osm_fill_extrusion',
    buildingKind: 'vector',
    tilesActive: false,
    terrain: Boolean(TERRAIN_SOURCE_URL && (style === 'terrain' || style === 'satellite')),
    message: null,
  });

  log.info(`cityFidelity → ${mode} (maplibre)`);
  return { mode, tiles: 'disabled', engine: 'maplibre' };
}

function applyMapLibrePitch(pitch) {
  const map = getMap();
  if (!map?.easeTo) return;
  const store = useMapStore.getState();
  try {
    map.easeTo({
      pitch,
      duration: store.safeMode ? 0 : 700,
      essential: true,
    });
  } catch (_) { /* ignore */ }
}

export function applyMapDimension(dim = '3d', opts = {}) {
  const store = useMapStore.getState();
  const dimension = dim === '2d' ? '2d' : '3d';
  store.setMapDimension?.(dimension);

  if (dimension === '2d') {
    store.setCesiumActive?.(false);
    applyMapLibrePitch(CAMERA_2D.pitch);
    setMapLibreBuildingVisibility(false);
    store.setDigitalTwinStatus?.({
      ...(store.digitalTwinStatus || {}),
      mapDimension: '2d',
      tilesActive: false,
      buildingKind: '2d',
      engine: 'maplibre',
    });
    return;
  }

  if (!opts.skipFidelity) {
    applyCityFidelity(store.cityFidelity || 'standard');
  } else {
    applyMapLibrePitch(CAMERA_3D.pitch);
  }
}

export function applyDayPeriod(period = 'day', opts = {}) {
  const store = useMapStore.getState();
  const p = ['day', 'sunrise', 'sunset', 'night'].includes(period) ? period : 'day';
  store.setDayPeriod?.(p);
  const hour = FIDELITY_HOUR[p];
  try { MapEngine.setTime?.(hour); } catch (_) { /* ignore */ }

  if (p === 'night' && !opts.soft && !store.cesiumActive) {
    try { applyVisualPreset('night'); } catch (_) { /* ignore */ }
  } else if (store.visualPreset === 'night' && p !== 'night' && !store.cesiumActive) {
    try { applyVisualPreset('reality'); } catch (_) { /* ignore */ }
  }
}

export function flyToLngLat(lng, lat, opts = {}) {
  const store = useMapStore.getState();
  if (store.cesiumActive && window.__UR_CESIUM__?.flyTo) {
    return window.__UR_CESIUM__.flyTo(lng, lat, {
      height: opts.height ?? 900,
      pitch: opts.pitch ?? -40,
      heading: opts.bearing ?? 20,
    });
  }
  const map = getMap();
  if (!map || !Number.isFinite(lng) || !Number.isFinite(lat)) return;
  try {
    map.flyTo({
      center: [lng, lat],
      zoom: opts.zoom ?? Math.max(map.getZoom?.() || 12, 14),
      pitch: store.mapDimension === '2d' ? 0 : (opts.pitch ?? 55),
      bearing: opts.bearing ?? map.getBearing?.() ?? -20,
      essential: true,
      speed: 0.9,
    });
  } catch (_) { /* ignore */ }
}

export function flyToStation(station) {
  if (!station) return;
  flyToLngLat(
    Number(station.longitude ?? station.lng),
    Number(station.latitude ?? station.lat),
    { zoom: 15, height: 700 },
  );
}

export function flyToHotspot(hotspot) {
  if (!hotspot) return;
  flyToLngLat(
    Number(hotspot.longitude ?? hotspot.lng),
    Number(hotspot.latitude ?? hotspot.lat),
    { zoom: 14.5, height: 1100 },
  );
}

function startAdaptiveWatch() {
  if (_fpsWatchId) return;
  let low = 0;
  _fpsWatchId = setInterval(() => {
    const store = useMapStore.getState();
    if (!store.cesiumActive || store.cityFidelity === 'standard') return;
    // Cesium doesn't share MapEngine FPS; use MapEngine if available as soft signal
    const fps = MapEngine.getFps?.() || 0;
    if (fps > 0 && fps < 18) {
      low += 1;
      if (low >= 4) {
        low = 0;
        store.setNotification?.('Performance: reducing to Standard MapLibre 3D.');
        applyCityFidelity('standard');
      }
    } else {
      low = 0;
    }
  }, 3000);
}

export function getDigitalTwinCapabilities() {
  return {
    hasGooglePhotorealisticKey: HAS_GOOGLE_MAPS_3D_KEY,
    hasTerrain: Boolean(TERRAIN_SOURCE_URL),
    hasCesium: true,
    lastFidelity: _lastFidelity,
  };
}

export default {
  applyCityFidelity,
  applyMapDimension,
  applyDayPeriod,
  flyToLngLat,
  flyToStation,
  flyToHotspot,
  getDigitalTwinCapabilities,
};
