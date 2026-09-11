import maplibregl from 'maplibre-gl';

import {
  HAS_MAPTILER_KEY,
  MAPTILER_KEY,
  STYLE_URLS,
  TERRAIN_SOURCE_URL,
} from '../constants/mapConstants';
import { createLogger } from '../core/Logger';

const log = createLogger('mapDiagnostics');

const DEVTOOLS_ENABLED =
  import.meta.env.DEV && String(import.meta.env.VITE_MAPLIBRE_DEVTOOLS || '').toLowerCase() === 'true';

export function shouldEnableMapDevTools() {
  return DEVTOOLS_ENABLED;
}

export async function installMapDevTools(map) {
  if (!map || !DEVTOOLS_ENABLED) return () => {};

  const cleanup = [];

  const addControl = (control, position = 'top-right') => {
    if (!control) return;
    try {
      map.addControl(control, position);
      cleanup.push(() => {
        try {
          map.removeControl(control);
        } catch (_) {}
      });
    } catch (err) {
      log.warn('Failed to add MapLibre development control:', err);
    }
  };

  try {
    await import('maplibre-gl-inspect/dist/maplibre-gl-inspect.css');
    const mod = await import('maplibre-gl-inspect');
    const MaplibreInspect = mod.default || mod.MaplibreInspect || mod.InspectControl;
    if (MaplibreInspect) {
      addControl(new MaplibreInspect({
        popup: new maplibregl.Popup({
          closeButton: false,
          closeOnClick: false,
        }),
        selectThreshold: 8,
      }), 'top-right');
    }
  } catch (err) {
    log.warn('maplibre-gl-inspect is unavailable for this MapLibre runtime:', err);
  }

  try {
    const mod = await import('mapbox-gl-fps/lib/MapboxFPS.min.js');
    const FPSControl = mod.FPSControl || mod.default?.FPSControl || window.MapboxFPS?.FPSControl;
    if (FPSControl) addControl(new FPSControl({ className: 'maplibre-fps-control' }), 'top-right');
    else addControl(new FramerateControl({ label: 'FPS' }), 'top-right');
  } catch (err) {
    log.warn('mapbox-gl-fps failed to load; using built-in FPS control:', err);
    addControl(new FramerateControl({ label: 'FPS' }), 'top-right');
  }

  addControl(new FramerateControl({ label: 'Frame' }), 'top-right');

  window.__URBAN_REALITY_MAP_DEVTOOLS__ = {
    map,
    mapgrab: 'CLI installed as dev dependency. Example: npx mapgrab -l Delhi',
    health: () => getMapRuntimeHealth(map),
  };

  cleanup.push(() => {
    if (window.__URBAN_REALITY_MAP_DEVTOOLS__?.map === map) {
      delete window.__URBAN_REALITY_MAP_DEVTOOLS__;
    }
  });

  return () => cleanup.splice(0).forEach((fn) => fn());
}

export async function checkMapProviderHealth({ timeoutMs = 5000 } = {}) {
  const checks = {
    hasMapTilerKey: HAS_MAPTILER_KEY,
    style: { ok: false, url: STYLE_URLS.default, status: null, error: null },
    terrain: { ok: !TERRAIN_SOURCE_URL, url: TERRAIN_SOURCE_URL || null, status: null, error: null },
  };

  if (!HAS_MAPTILER_KEY) {
    checks.style.error = 'Missing VITE_MAPTILER_API_KEY/VITE_MAPTILER_KEY; using local fallback style.';
    return checks;
  }

  checks.style = await probeUrl(STYLE_URLS.default, timeoutMs);
  if (TERRAIN_SOURCE_URL) checks.terrain = await probeUrl(TERRAIN_SOURCE_URL, timeoutMs);

  if (!checks.style.ok) {
    log.warn('MapTiler style API check failed; app will rely on local fallback style.', checks.style);
  }
  if (!checks.terrain.ok) {
    log.warn('MapTiler terrain API check failed; terrain-dependent overlays may be disabled.', checks.terrain);
  }

  return checks;
}

export function getMapRuntimeHealth(map) {
  if (!map) return { ok: false, reason: 'Map is not initialized.' };
  const style = map.getStyle?.();
  return {
    ok: true,
    maplibreVersion: maplibregl.version,
    styleName: style?.name || null,
    sources: Object.keys(style?.sources || {}),
    layers: (style?.layers || []).map((layer) => layer.id),
    hasMapTilerKey: HAS_MAPTILER_KEY,
    mapTilerKeyPreview: HAS_MAPTILER_KEY ? `${MAPTILER_KEY.slice(0, 4)}...${MAPTILER_KEY.slice(-4)}` : null,
  };
}

async function probeUrl(url, timeoutMs) {
  const result = { ok: false, url, status: null, error: null };
  if (!url) {
    result.error = 'No URL configured.';
    return result;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    result.status = response.status;
    result.ok = response.ok;
    if (!response.ok) result.error = `HTTP ${response.status}`;
  } catch (err) {
    result.error = err?.name === 'AbortError' ? 'Request timed out.' : err?.message || String(err);
  } finally {
    clearTimeout(timeoutId);
  }
  return result;
}

class FramerateControl {
  constructor({ label = 'FPS' } = {}) {
    this.label = label;
    this.frames = 0;
    this.last = 0;
    this.value = 0;
    this.onRender = this.onRender.bind(this);
  }

  onAdd(map) {
    this.map = map;
    this.container = document.createElement('div');
    this.container.className = 'maplibregl-ctrl maplibregl-ctrl-group maplibre-devtools-framerate';
    this.container.title = `${this.label} diagnostic control`;
    this.container.textContent = `${this.label}: --`;
    this.last = performance.now();
    map.on('render', this.onRender);
    return this.container;
  }

  onRemove() {
    this.map?.off?.('render', this.onRender);
    this.container?.remove?.();
    this.map = null;
    this.container = null;
  }

  onRender() {
    this.frames += 1;
    const now = performance.now();
    const elapsed = now - this.last;
    if (elapsed < 500) return;
    this.value = Math.round((this.frames * 1000) / elapsed);
    this.frames = 0;
    this.last = now;
    if (this.container) this.container.textContent = `${this.label}: ${this.value}`;
  }
}
