/**
 * MapVisualPresets — cinematic map modes for Urban Reality OS.
 *
 * One MapLibre instance. Presets change visibility / opacity / paint / camera /
 * terrain — not five separate maps. Does not touch the AQI React panel.
 */
import MapEngine from './MapEngine';
import PerformanceManager from '../core/PerformanceManager';
import useMapStore from '../store/useMapStore';
import { createLogger } from '../core/Logger';
import { TERRAIN_SOURCE_ID, TERRAIN_SOURCE_URL, TERRAIN_DEM_SOURCE } from '../constants/mapConstants';

const log = createLogger('MapVisualPresets');

const LABEL_LAYER_HINTS = /label|place|poi|transit|housenumber|road.*name|water.?name/i;
const ROAD_LABEL_HINTS = /road|street|highway/i;
const MAJOR_PLACE = /place-city|place-town|place-village|place-suburb|country|state|continent|settlement/i;
const MAJOR_ROAD_LABEL = /highway|motorway|trunk|primary.*label|road.*major/i;
const POI_NOISE = /poi|housenumber|transit|parking|shop|amenity|railway.*label|path|pedestrian/i;
const LAND_FILL = /landcover|landuse|land_|park|grass|wood|sand|glacier|background|earth/i;
const ROAD_LINE = /road|street|bridge|tunnel|highway|motorway|trunk|primary|secondary|transportation/i;
const AQI_LAYER = /aqi|ncr-aqi|hotspot|heatmap/i;

/**
 * @typedef {'reality'|'satellite'|'terrain'|'environment'|'night'} VisualPreset
 * @typedef {'cinematic'|'standard'|'performance'} DisplayQuality
 */

const FOG = {
  reality: {
    range: [0.55, 10],
    color: 'rgb(188, 216, 238)',
    'high-color': 'rgb(86, 150, 208)',
    'horizon-blend': 0.16,
    'space-color': 'rgb(8, 10, 22)',
    'star-intensity': 0,
  },
  satellite: {
    range: [0.65, 11],
    color: 'rgb(150, 180, 205)',
    'high-color': 'rgb(60, 110, 160)',
    'horizon-blend': 0.24,
    'space-color': 'rgb(6, 8, 18)',
    'star-intensity': 0,
  },
  terrain: {
    range: [0.5, 11],
    color: 'rgb(200, 220, 230)',
    'high-color': 'rgb(100, 160, 200)',
    'horizon-blend': 0.2,
    'space-color': 'rgb(8, 12, 24)',
    'star-intensity': 0,
  },
  environment: {
    range: [0.4, 9],
    color: 'rgb(170, 200, 210)',
    'high-color': 'rgb(60, 110, 150)',
    'horizon-blend': 0.18,
    'space-color': 'rgb(8, 14, 28)',
    'star-intensity': 0,
  },
  night: {
    range: [0.3, 7.5],
    color: 'rgb(12, 18, 36)',
    'high-color': 'rgb(4, 8, 22)',
    'horizon-blend': 0.32,
    'space-color': 'rgb(1, 2, 8)',
    'star-intensity': 0.4,
  },
};

/** NCR-safe DEM exaggeration — depth without Himalayas */
const TERRAIN_EXAG = {
  cinematic: { reality: 1.15, satellite: 1.2, terrain: 1.28, environment: 1.1, night: 1.08 },
  standard: { reality: 1.1, satellite: 1.15, terrain: 1.22, environment: 1.05, night: 1.05 },
  performance: { reality: 1.0, satellite: 1.05, terrain: 1.1, environment: 1.0, night: 1.0 },
};

const CAMERA = {
  reality: { pitch: 48, bearingBias: -20 },
  satellite: { pitch: 54, bearingBias: -12 },
  terrain: { pitch: 50, bearingBias: -8 },
  environment: { pitch: 44, bearingBias: -16 },
  night: { pitch: 56, bearingBias: -18 },
};

/** @type {Map<string, unknown>} */
const _fillRestore = new Map();
/** @type {Map<string, unknown>} */
const _roadRestore = new Map();

function getMap() {
  return MapEngine.getMap?.() || null;
}

function safeSetFog(fog) {
  const map = getMap();
  if (!map?.setFog || !fog) return;
  try {
    map.setFog(fog);
  } catch (err) {
    log.warn('setFog failed', err);
  }
}

/**
 * Crossfade satellite raster overlay (own source — never touches hybrid internals).
 * On MapTiler hybrid style, imagery already exists; overlay stays off.
 */
function setSatelliteOpacity(opacity, visible) {
  const map = getMap();
  if (!map) return;
  const onHybrid = MapEngine.getCurrentStyle?.() === 'satellite'
    || MapEngine._currentStyle === 'satellite';
  // Hybrid = real satellite basemap; only use overlay when not on hybrid
  const showOverlay = visible && !onHybrid;
  try {
    if (typeof MapEngine.setSatelliteOverlayVisible === 'function') {
      MapEngine.setSatelliteOverlayVisible(showOverlay, opacity);
      return;
    }
  } catch (_) { /* fall through */ }
  try {
    MapEngine._ensureSatelliteRasterLayer?.({ forceVisible: showOverlay });
    const layerId = 'urban-reality-satellite-raster';
    if (!map.getLayer?.(layerId)) return;
    map.setLayoutProperty(layerId, 'visibility', showOverlay ? 'visible' : 'none');
    if (showOverlay) {
      map.setPaintProperty(layerId, 'raster-opacity', opacity);
      map.setPaintProperty(layerId, 'raster-fade-duration', 450);
    }
  } catch (err) {
    log.warn('satellite opacity failed', err);
  }
}

/**
 * Label filtering for cinematic modes.
 * minimal  — city/settlement + major highway names only (satellite / night)
 * reduced  — hide POI noise
 * normal   — restore best-effort
 */
function applyLabelDensity(mode = 'normal') {
  const map = getMap();
  if (!map?.getStyle?.()) return;
  const layers = map.getStyle().layers || [];
  for (const layer of layers) {
    if (layer.type !== 'symbol') continue;
    const id = layer.id || '';
    if (AQI_LAYER.test(id)) continue;
    try {
      if (mode === 'minimal') {
        const keep = (MAJOR_PLACE.test(id) || MAJOR_ROAD_LABEL.test(id)) && !POI_NOISE.test(id);
        map.setLayoutProperty(id, 'visibility', keep ? 'visible' : 'none');
      } else if (mode === 'reduced') {
        const hide = POI_NOISE.test(id);
        map.setLayoutProperty(id, 'visibility', hide ? 'none' : 'visible');
      } else if (LABEL_LAYER_HINTS.test(id) || ROAD_LABEL_HINTS.test(id)) {
        const current = map.getLayoutProperty(id, 'visibility');
        if (current === 'none') {
          map.setLayoutProperty(id, 'visibility', 'visible');
        }
      }
    } catch (_) { /* skip */ }
  }
}

/**
 * Dim land fills under satellite so imagery reads cleanly.
 * Restores previous paint when leaving satellite.
 */
function applySatelliteUnderlay(active) {
  const map = getMap();
  if (!map?.getStyle?.()) return;
  const layers = map.getStyle().layers || [];

  if (!active) {
    for (const [key, value] of _fillRestore.entries()) {
      const [layerId, prop] = key.split('::');
      try {
        if (map.getLayer(layerId)) map.setPaintProperty(layerId, prop, value);
      } catch (_) { /* skip */ }
    }
    _fillRestore.clear();
    return;
  }

  for (const layer of layers) {
    if (layer.type !== 'fill' && layer.type !== 'background') continue;
    const id = layer.id || '';
    if (AQI_LAYER.test(id) || /building|3d-/i.test(id)) continue;
    if (!LAND_FILL.test(id) && layer.type !== 'background') continue;
    const prop = layer.type === 'background' ? 'background-opacity' : 'fill-opacity';
    try {
      const prev = map.getPaintProperty(id, prop);
      const key = `${id}::${prop}`;
      if (!_fillRestore.has(key)) _fillRestore.set(key, prev ?? 1);
      map.setPaintProperty(id, prop, 0.15);
    } catch (_) { /* skip */ }
  }
}

/**
 * Night hierarchy: dark land, brighter major roads — not glowing buildings.
 */
function applyNightRoadEmphasis(active) {
  const map = getMap();
  if (!map?.getStyle?.()) return;
  const layers = map.getStyle().layers || [];

  if (!active) {
    for (const [key, value] of _roadRestore.entries()) {
      const [layerId, prop] = key.split('::');
      try {
        if (value !== undefined && map.getLayer(layerId)) {
          map.setPaintProperty(layerId, prop, value);
        }
      } catch (_) { /* skip */ }
    }
    _roadRestore.clear();
    return;
  }

  for (const layer of layers) {
    if (layer.type !== 'line') continue;
    const id = layer.id || '';
    if (!ROAD_LINE.test(id) || /rail|path|pedestrian|footway|cycle/i.test(id)) continue;
    const isMajor = /motorway|trunk|primary|highway|bridge|major/i.test(id);
    const colorProp = 'line-color';
    const opacProp = 'line-opacity';
    try {
      for (const prop of [colorProp, opacProp]) {
        const key = `${id}::${prop}`;
        if (!_roadRestore.has(key)) {
          try {
            _roadRestore.set(key, map.getPaintProperty(id, prop));
          } catch (_) {
            _roadRestore.set(key, undefined);
          }
        }
      }
      if (isMajor) {
        map.setPaintProperty(id, colorProp, '#f8e7b0');
        map.setPaintProperty(id, opacProp, 0.92);
      } else {
        map.setPaintProperty(id, colorProp, '#7a8499');
        map.setPaintProperty(id, opacProp, 0.55);
      }
    } catch (_) { /* skip */ }
  }
}

function applyTerrainExaggeration(ex) {
  const map = getMap();
  if (!map) return;
  try {
    MapEngine._terrainExaggeration = ex;
    const terrain = map.getTerrain?.();
    if (terrain) {
      map.setTerrain({
        source: terrain.source || TERRAIN_SOURCE_ID,
        exaggeration: ex,
      });
    }
  } catch (err) {
    log.warn('terrain exaggeration failed', err);
  }
}

function ensureHillshade(enabled) {
  const map = getMap();
  if (!map || !TERRAIN_SOURCE_URL) return;
  try {
    if (!map.getSource('terrain-rgb-dem')) {
      map.addSource('terrain-rgb-dem', { ...TERRAIN_DEM_SOURCE });
    }
    if (!map.getLayer('terrain-hillshade')) {
      map.addLayer({
        id: 'terrain-hillshade',
        type: 'hillshade',
        source: 'terrain-rgb-dem',
        paint: {
          'hillshade-exaggeration': 0.45,
          'hillshade-illumination-direction': 325,
          'hillshade-shadow-color': '#1a2030',
          'hillshade-highlight-color': '#f0f4f8',
        },
        layout: { visibility: enabled ? 'visible' : 'none' },
      });
    } else {
      map.setLayoutProperty('terrain-hillshade', 'visibility', enabled ? 'visible' : 'none');
    }
  } catch (_) { /* ignore */ }
}

function restoreDayHourIfNeeded() {
  try {
    if (MapEngine._nightRestoreHour == null) return;
    MapEngine.setTime?.(MapEngine._nightRestoreHour);
    MapEngine._nightRestoreHour = null;
  } catch (_) { /* ignore */ }
}

/**
 * GPU AQI emphasis for night — paint only; does not touch AQI React UI.
 */
function applyAqiNightGlow(active) {
  const map = getMap();
  if (!map) return;
  const circle = 'ncr-aqi-surface-circles';
  const heat = 'ncr-aqi-surface-heat';
  const labels = 'ncr-aqi-surface-labels';
  try {
    if (map.getLayer(circle)) {
      if (active) {
        map.setPaintProperty(circle, 'circle-stroke-width', [
          'case', ['==', ['get', 'selected'], 1], 4, 2.5,
        ]);
        map.setPaintProperty(circle, 'circle-stroke-color', '#f8fafc');
        map.setPaintProperty(circle, 'circle-opacity', 1);
        map.setPaintProperty(circle, 'circle-blur', 0.15);
        map.setPaintProperty(circle, 'circle-radius', [
          'interpolate', ['linear'], ['zoom'],
          8, ['case', ['==', ['get', 'selected'], 1], 9, 6],
          11, ['case', ['==', ['get', 'selected'], 1], 13, 9],
          14, ['case', ['==', ['get', 'selected'], 1], 16, 11],
        ]);
      } else {
        map.setPaintProperty(circle, 'circle-blur', [
          'interpolate', ['linear'], ['zoom'],
          8, 0.35, 11, 0.08, 13, 0,
        ]);
        map.setPaintProperty(circle, 'circle-opacity', 0.96);
        map.setPaintProperty(circle, 'circle-stroke-width', [
          'case', ['==', ['get', 'selected'], 1], 3, 2,
        ]);
      }
    }
    if (map.getLayer(heat)) {
      map.setPaintProperty(heat, 'heatmap-opacity', active ? 0.72 : 0.62);
    }
    if (map.getLayer(labels) && active) {
      map.setPaintProperty(labels, 'text-halo-width', 2.2);
      map.setPaintProperty(labels, 'text-halo-color', 'rgba(0,0,0,0.95)');
    }
  } catch (_) { /* layers may not exist yet */ }
}

function setBuildingNight(isNight) {
  try {
    const plugin = MapEngine._layerEngine?.registry?.get?.('buildings');
    plugin?.setNightMode?.(!!isNight);
  } catch (_) { /* ignore */ }
}

/**
 * Gentle cinematic camera — easeTo, never hard jump.
 */
function easeCinematicCamera(preset, quality) {
  const map = getMap();
  if (!map || quality === 'performance') return;
  // Respect the user's 2D choice: presets must not tilt a flat map back up.
  if (useMapStore.getState().mapDimension === '2d') return;
  const cfg = CAMERA[preset] || CAMERA.reality;
  const targetPitch = quality === 'cinematic' ? cfg.pitch + 4 : cfg.pitch;
  try {
    const pitch = map.getPitch?.() || 0;
    const bearing = map.getBearing?.() || 0;
    const next = {
      pitch: targetPitch,
      duration: 480,
      essential: true,
    };
    // Only nudge bearing when far from intended bias
    if (Math.abs(bearing - cfg.bearingBias) > 25) {
      next.bearing = cfg.bearingBias;
    }
    if (Math.abs(pitch - targetPitch) > 6 || next.bearing != null) {
      map.easeTo(next);
    }
  } catch (_) { /* ignore */ }
}

/**
 * Apply display quality → existing quality/safeMode/perf knobs.
 * @param {DisplayQuality} quality
 */
export function applyDisplayQuality(quality = 'standard') {
  const store = useMapStore.getState();
  store.setDisplayQuality?.(quality);

  if (quality === 'cinematic') {
    store.setQualityLevel?.('ultra');
    store.setPerfMode?.('high');
    store.setSafeMode?.(false);
    try { PerformanceManager.setSafeMode?.(false); } catch (_) {}
    MapEngine.applyQuality?.('ultra');
    MapEngine.setPerformanceMode?.(false);
  } else if (quality === 'performance') {
    store.setQualityLevel?.('low');
    store.setPerfMode?.('low');
    store.setSafeMode?.(true);
    try { PerformanceManager.setSafeMode?.(true); } catch (_) {}
    MapEngine.applyQuality?.('low');
    MapEngine.setPerformanceMode?.(true);
  } else {
    store.setQualityLevel?.('high');
    store.setPerfMode?.('balanced');
    MapEngine.applyQuality?.('high');
    MapEngine.setPerformanceMode?.(false);
  }

  const preset = store.visualPreset || 'reality';
  polishPreset(preset, quality);
  log.info(`displayQuality → ${quality}`);
}

/**
 * Post-style cinematic polish for a preset.
 * @param {VisualPreset} preset
 * @param {DisplayQuality} [quality]
 */
export function polishPreset(preset = 'reality', quality) {
  const q = quality || useMapStore.getState().displayQuality || 'standard';
  const fog = FOG[preset] || FOG.reality;
  safeSetFog(fog);

  const exTable = TERRAIN_EXAG[q] || TERRAIN_EXAG.standard;
  const ex = exTable[preset] ?? 1.1;

  if (preset === 'satellite') {
    // SATELLITE CINEMATIC — rely on hybrid basemap imagery; polish terrain/labels/camera
    applyNightRoadEmphasis(false);
    // Underlay dimming is for overlay-on-streets only; skip on hybrid
    const onHybrid = MapEngine.getCurrentStyle?.() === 'satellite'
      || MapEngine._currentStyle === 'satellite';
    if (onHybrid) {
      applySatelliteUnderlay(false);
      setSatelliteOpacity(1, false);
    } else {
      applySatelliteUnderlay(true);
      setSatelliteOpacity(q === 'cinematic' ? 0.93 : 0.9, true);
    }
    applyLabelDensity('minimal');
    try {
      MapEngine.addTerrain?.();
    } catch (_) {}
    applyTerrainExaggeration(ex);
    ensureHillshade(q !== 'performance');
    setBuildingNight(false);
    applyAqiNightGlow(false);
    restoreDayHourIfNeeded();
    easeCinematicCamera('satellite', q);
  } else if (preset === 'night') {
    // NIGHT CITY: dark vector + road hierarchy + building night + AQI glow
    applySatelliteUnderlay(false);
    setSatelliteOpacity(1, false);
    applyLabelDensity('minimal');
    applyNightRoadEmphasis(true);
    try {
      if (q === 'performance') MapEngine.removeTerrain?.();
      else {
        MapEngine.addTerrain?.();
        applyTerrainExaggeration(ex);
      }
    } catch (_) {}
    ensureHillshade(false);
    setBuildingNight(true);
    applyAqiNightGlow(true);
    try {
      if (MapEngine._nightRestoreHour == null) {
        MapEngine._nightRestoreHour = MapEngine._currentHour ?? 12;
      }
      MapEngine.setTime?.(22);
    } catch (_) {}
    easeCinematicCamera('night', q);
  } else if (preset === 'terrain') {
    applySatelliteUnderlay(false);
    applyNightRoadEmphasis(false);
    setSatelliteOpacity(1, false);
    applyLabelDensity(q === 'cinematic' ? 'reduced' : 'normal');
    try {
      MapEngine.addTerrain?.();
    } catch (_) {}
    applyTerrainExaggeration(ex);
    ensureHillshade(true);
    setBuildingNight(false);
    applyAqiNightGlow(false);
    restoreDayHourIfNeeded();
    easeCinematicCamera('terrain', q);
  } else if (preset === 'environment') {
    applySatelliteUnderlay(false);
    applyNightRoadEmphasis(false);
    setSatelliteOpacity(1, false);
    applyLabelDensity('reduced');
    try {
      MapEngine.removeTerrain?.();
    } catch (_) {}
    ensureHillshade(false);
    setBuildingNight(false);
    applyAqiNightGlow(!!useMapStore.getState().aqiMode);
    restoreDayHourIfNeeded();
    easeCinematicCamera('environment', q);
  } else {
    // REALITY — the default: a normal light map over 3D terrain with buildings
    applySatelliteUnderlay(false);
    applyNightRoadEmphasis(false);
    setSatelliteOpacity(1, false);
    applyLabelDensity(q === 'performance' ? 'reduced' : 'normal');
    try {
      const flat = useMapStore.getState().mapDimension === '2d' || q === 'performance';
      if (flat) MapEngine.removeTerrain?.();
      else {
        MapEngine.addTerrain?.();
        applyTerrainExaggeration(ex);
      }
    } catch (_) {}
    ensureHillshade(false);
    setBuildingNight(false);
    applyAqiNightGlow(false);
    restoreDayHourIfNeeded();
    easeCinematicCamera('reality', q);
  }
}

/**
 * High-level preset entry. Prefers overlay/visibility; style switch only when needed.
 *
 * Satellite: overlay-first on default/night (no hybrid flash when possible).
 * Night: dark vector style (streets-v2-dark).
 *
 * @param {VisualPreset} preset
 * @param {{ forceStyle?: boolean }} [opts]
 */
export function applyVisualPreset(preset = 'reality', opts = {}) {
  const store = useMapStore.getState();
  const quality = store.displayQuality || 'standard';
  store.setVisualPreset?.(preset);

  const currentStyle = store.mapStyle || 'default';

  if (preset === 'satellite') {
    // Always use MapTiler hybrid style — proven imagery path.
    // Overlay-only was breaking toggle + corrupting hybrid's satellite source.
    if (currentStyle !== 'satellite') {
      store.setMapStyle?.('satellite');
    } else {
      polishPreset('satellite', quality);
    }
    return { styleChanged: currentStyle !== 'satellite' };
  }

  if (preset === 'night') {
    if (currentStyle !== 'night') {
      store.setMapStyle?.('night');
    } else {
      polishPreset('night', quality);
    }
    return { styleChanged: currentStyle !== 'night' };
  }

  if (preset === 'environment') {
    if (opts.forceStyle && currentStyle !== 'default' && currentStyle !== 'night') {
      store.setMapStyle?.('default');
    } else if (currentStyle === 'satellite' || currentStyle === 'terrain') {
      // Soft return to vector for env readability
      store.setMapStyle?.('default');
    } else {
      polishPreset('environment', quality);
    }
    return { styleChanged: false };
  }

  if (preset === 'terrain') {
    if (currentStyle !== 'terrain') {
      store.setMapStyle?.('terrain');
    } else {
      polishPreset('terrain', quality);
    }
    return { styleChanged: currentStyle !== 'terrain' };
  }

  // reality
  if (currentStyle !== 'default') {
    store.setMapStyle?.('default');
  } else {
    polishPreset('reality', quality);
  }
  return { styleChanged: currentStyle !== 'default' };
}

/**
 * Call after MapEngine style switch completes so fog/labels match preset.
 */
export function onStyleSettled(mapStyle) {
  const store = useMapStore.getState();
  const quality = store.displayQuality || 'standard';
  const vp = store.visualPreset || 'reality';

  let effective = vp;
  if (mapStyle === 'satellite') effective = 'satellite';
  else if (mapStyle === 'terrain') effective = vp === 'environment' ? 'environment' : 'terrain';
  else if (mapStyle === 'night') effective = 'night';
  else if (vp === 'satellite' || vp === 'terrain' || vp === 'night') {
    // Left those basemaps — fall back unless environment intentionally kept
    effective = vp === 'environment' ? 'environment' : 'reality';
  } else if (vp === 'environment') {
    effective = 'environment';
  } else {
    effective = 'reality';
  }

  if (store.visualPreset !== effective) {
    store.setVisualPreset?.(effective);
  }

  requestAnimationFrame(() => {
    requestAnimationFrame(() => polishPreset(effective, quality));
  });
}

export default {
  applyVisualPreset,
  applyDisplayQuality,
  polishPreset,
  onStyleSettled,
};
