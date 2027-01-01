/**
 * PlannerPlugins — community MapLibre plugins, each loaded on first use and
 * driven from the app's own controls (no stacked default plugin widgets).
 *
 *  - Plan overlay (@mapbox-controls/image, MIT): drop a master plan, scan or
 *    sketch (PNG/JPG) on the map, then move, scale and rotate it to fit and
 *    fade it against the city.
 *  - Swipe compare (@maplibre/maplibre-gl-compare, ISC): a second map on top,
 *    clipped by a draggable divider, synced to the main camera.
 *  - Locale (maplibre-ui-translations, MIT): MapLibre's built-in UI strings in
 *    the browser's language.
 */
import maplibregl from 'maplibre-gl';
import MapEngine from './MapEngine';
import { STYLE_URLS, MAP_KEY_STATUS } from '../constants/mapConstants';

/* ── Locale ─────────────────────────────────────────────────────────── */
export async function mapLocale() {
  try {
    const mod = await import('maplibre-ui-translations');
    const lang = (typeof navigator !== 'undefined' && (navigator.languages?.[0] || navigator.language)) || 'en';
    return mod.getMaplibreLocale?.(lang) || null;
  } catch {
    return null;
  }
}
export async function applyMapLocale(map) {
  const locale = await mapLocale();
  if (!locale || !map) return;
  try {
    // MapLibre reads map._locale for control tooltips and the attribution button.
    map._locale = { ...(map._locale || {}), ...locale };
  } catch { /* ignore */ }
}

/* ── Plan overlay ───────────────────────────────────────────────────── */
let imageCtrl = null;
let imageMap = null;
const overlayListeners = new Set();
let overlayState = { images: 0, selected: null, mode: null, opacity: 0.6 };
function emitOverlay(patch) {
  overlayState = { ...overlayState, ...patch };
  overlayListeners.forEach((fn) => fn(overlayState));
}
export function subscribeOverlay(fn) { overlayListeners.add(fn); fn(overlayState); return () => overlayListeners.delete(fn); }

async function ensureImageControl() {
  const map = MapEngine.getMap();
  if (!map) return null;
  if (imageCtrl && imageMap === map) return imageCtrl;
  const [{ default: ImageControl }] = await Promise.all([
    import('@mapbox-controls/image'),
    import('@mapbox-controls/image/src/index.css'),
  ]);
  const ctrl = new ImageControl({ removeButton: true });
  map.addControl(ctrl, 'top-left');
  // The app's toolbar drives it; hide the plugin's own buttons.
  ctrl.container.style.display = 'none';
  map.on('image.add', () => emitOverlay({ images: Object.keys(ctrl.rasters).length }));
  map.on('image.remove', () => emitOverlay({ images: Object.keys(ctrl.rasters).length, selected: null, mode: null }));
  map.on('image.select', ({ id }) => emitOverlay({ selected: id }));
  map.on('image.deselect', () => emitOverlay({ selected: null, mode: null }));
  map.on('image.mode', ({ mode }) => emitOverlay({ mode: typeof mode === 'string' ? mode : mode?.id || null }));
  imageCtrl = ctrl;
  imageMap = map;
  return ctrl;
}

export async function addPlanImage(file) {
  if (!file || !/^image\/(png|jpe?g|webp|gif)$/i.test(file.type)) return { ok: false, reason: 'type' };
  let ctrl = null;
  try { ctrl = await ensureImageControl(); } catch { return { ok: false, reason: 'missing' }; }
  if (!ctrl) return { ok: false, reason: 'map' };
  const id = await ctrl.addFile(file);
  setPlanOpacity(overlayState.opacity, id);
  ctrl.selectRaster(id);
  ctrl.setMode('move');
  return { ok: true, id };
}
export function setPlanMode(mode) { imageCtrl?.setMode(mode); }
export function removePlanImage() { imageCtrl?.removeRaster(); }
export function setPlanOpacity(value, id = overlayState.selected) {
  emitOverlay({ opacity: value });
  const map = MapEngine.getMap();
  if (!map || !imageCtrl) return;
  const targets = id ? [id] : Object.keys(imageCtrl.rasters);
  for (const rid of targets) {
    const layerId = `$raster:${rid}`;
    try { if (map.getLayer(layerId)) map.setPaintProperty(layerId, 'raster-opacity', value); } catch { /* ignore */ }
  }
}

/* ── Swipe compare ──────────────────────────────────────────────────── */
export const COMPARE_STYLES = {
  dark: { label: 'Dark city', get style() { return STYLE_URLS.night; } },
  osm: {
    label: 'OpenStreetMap',
    style: {
      version: 8,
      sources: { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap contributors' } },
      layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
    },
  },
  topo: { label: 'Topographic', needsKey: true, get style() { return STYLE_URLS.terrain; } },
  satellite: { label: 'Satellite', needsKey: true, get style() { return STYLE_URLS.satellite; } },
};
export function compareOptions() {
  return Object.entries(COMPARE_STYLES).map(([id, s]) => ({ id, label: s.label, disabled: !!s.needsKey && !MAP_KEY_STATUS.maptiler }));
}

let compare = null;
export async function startCompare(styleId = 'dark') {
  const main = MapEngine.getMap();
  if (!main) return false;
  stopCompare();
  let Compare;
  try {
    [{ default: Compare }] = await Promise.all([
      import('@maplibre/maplibre-gl-compare'),
      import('@maplibre/maplibre-gl-compare/dist/maplibre-gl-compare.css'),
    ]);
  } catch { return false; } // package not installed: the feature stays off
  const wrap = document.createElement('div');
  wrap.className = 'ur-compare';
  const holder = document.createElement('div');
  holder.className = 'ur-compare__map';
  const label = document.createElement('div');
  label.className = 'ur-compare__label';
  label.textContent = COMPARE_STYLES[styleId]?.label || '';
  wrap.append(holder, label);
  main.getContainer().parentElement.appendChild(wrap);
  const other = new maplibregl.Map({
    container: holder,
    style: COMPARE_STYLES[styleId]?.style || COMPARE_STYLES.dark.style,
    center: main.getCenter(), zoom: main.getZoom(), bearing: main.getBearing(), pitch: main.getPitch(),
    pixelRatio: Math.min(main.getPixelRatio?.() || 1, 1.5),
    attributionControl: { compact: true },
    maxPitch: 85,
  });
  const ctl = new Compare(main, other, wrap, { orientation: 'vertical' });
  compare = { ctl, other, wrap };
  return true;
}
export function stopCompare() {
  if (!compare) return;
  try { compare.ctl.remove(); } catch { /* ignore */ }
  try { compare.other.remove(); } catch { /* ignore */ }
  compare.wrap.remove();
  // The compare plugin clips the main map's container; restore it.
  try { MapEngine.getMap()?.getContainer()?.style.removeProperty('clip'); } catch { /* ignore */ }
  compare = null;
}
export function isComparing() { return !!compare; }

/** Open Google Street View at a point in a new tab (no key, no embedding). */
export function streetViewUrl(lat, lng) {
  return `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${(+lat).toFixed(6)},${(+lng).toFixed(6)}`;
}
