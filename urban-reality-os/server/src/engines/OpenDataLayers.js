/**
 * OpenDataLayers — public, key-free raster datasets for city planning, added
 * on demand as map layers (below the buildings, above the base land).
 *
 * Every layer carries its source, licence and date so the UI can credit it and
 * show a clear "no data" state when the provider returns nothing for the view.
 */
import MapEngine from './MapEngine';

const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best';

/** A recent date (UTC) a few days back, so daily satellite products have landed. */
function daysAgo(n) {
  const d = new Date(Date.now() - n * 86400e3);
  return d.toISOString().slice(0, 10);
}

export const OPEN_DATA = {
  water: {
    label: 'Surface water & flood extent',
    hint: 'how often land was under water, 1984–2021',
    source: 'EC JRC / Google Global Surface Water',
    licence: 'CC BY 4.0',
    refresh: 'Static (1984–2021)',
    tiles: () => ['https://storage.googleapis.com/global-surface-water/tiles2021/occurrence/{z}/{x}/{y}.png'],
    maxzoom: 13,
    opacity: 0.8,
    legend: { title: 'Water occurrence', ramp: 'linear-gradient(90deg,#ffcccc,#ff7a7a,#8d8dff,#0000ff)', labels: ['Rarely', 'Sometimes', 'Always'] },
  },
  landcover: {
    label: 'Land cover (10 m)',
    hint: 'trees, crops, built-up, water and more',
    source: 'ESA WorldCover 2021',
    licence: 'CC BY 4.0',
    refresh: 'Static (2021)',
    tiles: () => ['https://services.terrascope.be/wms/v2?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&LAYERS=WORLDCOVER_2021_MAP&STYLES=&SRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256&FORMAT=image/png&TRANSPARENT=true'],
    maxzoom: 18,
    opacity: 0.7,
    legend: {
      classes: [
        ['#006400', 'Tree cover'], ['#ffbb22', 'Shrubland'], ['#ffff4c', 'Grassland'], ['#f096ff', 'Cropland'],
        ['#fa0000', 'Built-up'], ['#b4b4b4', 'Bare / sparse'], ['#0064c8', 'Water'], ['#0096a0', 'Wetland'],
      ],
    },
  },
  impervious: {
    label: 'Built-up surface',
    hint: 'share of each 30 m cell that is paved or built',
    source: 'NASA SEDAC GMIS (Landsat) via NASA GIBS',
    licence: 'Open (NASA EOSDIS)',
    refresh: 'Static (2010)',
    tiles: () => [`${GIBS}/Landsat_Global_Man-made_Impervious_Surface/default/GoogleMapsCompatible_Level12/{z}/{y}/{x}.png`],
    maxzoom: 12,
    opacity: 0.75,
    legend: { title: 'Impervious surface', ramp: 'linear-gradient(90deg,rgba(255,255,255,0),#fde68a,#f97316,#7f1d1d)', labels: ['0%', '50%', '100%'] },
  },
  heat: {
    label: 'Land surface temperature',
    hint: 'daytime satellite reading, a few days old',
    source: 'NASA MODIS Terra via NASA GIBS',
    licence: 'Open (NASA EOSDIS)',
    refresh: 'Daily',
    tiles: () => [`${GIBS}/MODIS_Terra_Land_Surface_Temp_Day/default/${daysAgo(3)}/GoogleMapsCompatible_Level7/{z}/{y}/{x}.png`],
    date: () => daysAgo(3),
    maxzoom: 7,
    opacity: 0.65,
    legend: { title: 'Surface temperature (day)', ramp: 'linear-gradient(90deg,#313695,#74add1,#ffffbf,#f46d43,#a50026)', labels: ['Cooler', '', 'Hotter'] },
  },
  nightlights: {
    label: 'Night lights',
    hint: 'urban activity and extent at night',
    source: 'NASA VIIRS Black Marble via NASA GIBS',
    licence: 'Open (NASA EOSDIS)',
    refresh: 'Static (2016)',
    tiles: () => [`${GIBS}/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png`],
    maxzoom: 8,
    opacity: 0.8,
    legend: { title: 'Night-time light', ramp: 'linear-gradient(90deg,#000,#1e3a8a,#fde68a,#fff)', labels: ['Dark', 'Bright'] },
  },
};

const ID = (key) => `ur-open-${key}`;
const state = { on: new Set(), status: {} }; // status[key] = 'loading'|'ok'|'error'
const listeners = new Set();
function emit() {
  const snap = { on: [...state.on], status: { ...state.status } };
  listeners.forEach((fn) => fn(snap));
}
export function subscribeOpenData(fn) {
  listeners.add(fn);
  fn({ on: [...state.on], status: { ...state.status } });
  return () => listeners.delete(fn);
}

let errorHook = null;
function hookErrors(map) {
  if (errorHook?.map === map) return;
  const onError = (e) => {
    const key = Object.keys(OPEN_DATA).find((k) => e?.sourceId === ID(k));
    if (key && state.status[key] !== 'ok') { state.status[key] = 'error'; emit(); }
  };
  const onData = (e) => {
    const key = Object.keys(OPEN_DATA).find((k) => e?.sourceId === ID(k));
    if (key && e.tile && state.status[key] !== 'ok') { state.status[key] = 'ok'; emit(); }
  };
  map.on('error', onError);
  map.on('sourcedata', onData);
  map.on('style.load', () => { for (const k of state.on) addLayer(map, k); });
  errorHook = { map };
}

function beforeId(map) {
  for (const id of ['building-flat', '3d-buildings', 'road-minor-casing']) if (map.getLayer(id)) return id;
  return undefined;
}

function addLayer(map, key) {
  const def = OPEN_DATA[key];
  if (!def || !map?.style) return;
  const id = ID(key);
  try {
    if (!map.getSource(id)) {
      map.addSource(id, { type: 'raster', tiles: def.tiles(), tileSize: 256, maxzoom: def.maxzoom, attribution: `${def.source} (${def.licence})` });
    }
    if (!map.getLayer(id)) {
      map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-opacity': def.opacity, 'raster-fade-duration': 200 } }, beforeId(map));
    }
  } catch { state.status[key] = 'error'; }
}

export function setOpenData(key, on) {
  const map = MapEngine.getMap();
  if (!map || !OPEN_DATA[key]) return;
  hookErrors(map);
  const id = ID(key);
  if (on) {
    state.on.add(key);
    state.status[key] = 'loading';
    addLayer(map, key);
  } else {
    state.on.delete(key);
    delete state.status[key];
    try { if (map.getLayer(id)) map.removeLayer(id); if (map.getSource(id)) map.removeSource(id); } catch { /* ignore */ }
  }
  emit();
}
export function setOpenDataOpacity(key, value) {
  const map = MapEngine.getMap();
  try { if (map?.getLayer(ID(key))) map.setPaintProperty(ID(key), 'raster-opacity', value); } catch { /* ignore */ }
}
