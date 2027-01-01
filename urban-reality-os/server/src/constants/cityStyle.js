// ================================================
// Urban Reality OS — "Dark city" base map
// ================================================
//
// A dark vector base map in the OpenMapTiles schema. The source id is
// `openmaptiles`, which is what BuildingsLayerPlugin and the simulation overlay
// read buildings from, so 3D buildings work with or without a MapTiler key:
//   - with VITE_MAPTILER_KEY: MapTiler's OpenMapTiles ("v3") tiles and fonts
//   - without a key: OpenFreeMap's public OpenMapTiles tiles (no key, no sign-up)
// A hidden OpenStreetMap raster layer is kept underneath so MapEngine can show
// it if the vector tiles cannot be reached.

const FONT_REGULAR = ['Open Sans Regular'];
const FONT_SEMIBOLD = ['Open Sans Semibold'];

export const CITY_COLORS = {
  background: '#0a1018',
  land: '#0c131c',
  residential: '#0e1620',
  industrial: '#10161f',
  park: '#0d1c1b',
  wood: '#0c1b19',
  grass: '#0e1d1a',
  sand: '#15171a',
  water: '#081a2c',
  waterLine: '#1b4f7c',
  building: '#151d27',
  buildingLine: '#1f2a36',
  roadMinor: '#182330',
  roadMinorCase: '#0b1119',
  roadMid: '#1f3a4a',
  roadMajor: '#2a6a83',
  roadMotorway: '#38bdf8',
  rail: '#1c2a38',
  boundary: '#2a3b52',
  label: '#8da2b8',
  labelHalo: '#05090f',
  cityLabel: '#f1f5f9',
};

/**
 * @param {{ vectorUrl: string, glyphs: string, osmFallback?: boolean, demSource?: object|null }} opts
 */
export function buildCityStyle({ vectorUrl, glyphs, demSource = null }) {
  const c = CITY_COLORS;
  const road = (id, classes, color, widths, extra = {}) => ({
    id,
    type: 'line',
    source: 'openmaptiles',
    'source-layer': 'transportation',
    filter: ['all', ['match', ['get', 'class'], classes, true, false], ['!=', ['get', 'brunnel'], 'tunnel']],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': color,
      'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], ...widths],
      ...extra,
    },
  });

  const sources = {
    openmaptiles: { type: 'vector', url: vectorUrl, attribution: '© OpenMapTiles © OpenStreetMap contributors' },
    'osm-fallback': {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      maxzoom: 19,
      attribution: '© OpenStreetMap contributors',
    },
  };
  if (demSource) sources['city-hillshade-dem'] = demSource;

  const layers = [
    { id: 'background', type: 'background', paint: { 'background-color': c.background } },
    {
      id: 'osm-fallback',
      type: 'raster',
      source: 'osm-fallback',
      layout: { visibility: 'none' },
      paint: { 'raster-saturation': -0.85, 'raster-brightness-max': 0.38, 'raster-contrast': 0.1 },
    },
    {
      id: 'landcover-wood',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landcover',
      filter: ['match', ['get', 'class'], ['wood', 'forest'], true, false],
      paint: { 'fill-color': c.wood, 'fill-opacity': 0.95 },
    },
    {
      id: 'landcover-grass',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landcover',
      filter: ['match', ['get', 'class'], ['grass', 'farmland', 'wetland'], true, false],
      paint: { 'fill-color': c.grass, 'fill-opacity': 0.8 },
    },
    {
      id: 'landcover-sand',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landcover',
      filter: ['match', ['get', 'class'], ['sand', 'rock'], true, false],
      paint: { 'fill-color': c.sand, 'fill-opacity': 0.8 },
    },
    {
      id: 'landuse-residential',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landuse',
      filter: ['match', ['get', 'class'], ['residential', 'suburb', 'neighbourhood', 'commercial', 'retail'], true, false],
      paint: { 'fill-color': c.residential, 'fill-opacity': 0.9 },
    },
    {
      id: 'landuse-industrial',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landuse',
      filter: ['match', ['get', 'class'], ['industrial', 'railway', 'garages', 'quarry'], true, false],
      paint: { 'fill-color': c.industrial },
    },
    {
      id: 'park',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'park',
      paint: { 'fill-color': c.park, 'fill-outline-color': '#123a33' },
    },
    {
      id: 'landuse-green',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landuse',
      filter: ['match', ['get', 'class'], ['park', 'cemetery', 'stadium', 'pitch', 'playground', 'garden'], true, false],
      paint: { 'fill-color': c.park },
    },
  ];

  if (demSource) {
    layers.push({
      id: 'city-hillshade',
      type: 'hillshade',
      source: 'city-hillshade-dem',
      maxzoom: 15,
      paint: {
        'hillshade-exaggeration': 0.35,
        'hillshade-illumination-direction': 315,
        'hillshade-shadow-color': '#02050a',
        'hillshade-highlight-color': '#1d2c3d',
        'hillshade-accent-color': '#0a1320',
      },
    });
  }

  layers.push(
    {
      id: 'water',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'water',
      paint: { 'fill-color': c.water, 'fill-outline-color': c.waterLine },
    },
    {
      id: 'water-edge-glow',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'water',
      paint: { 'line-color': c.waterLine, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.6, 16, 2.2], 'line-blur': 1.2, 'line-opacity': 0.7 },
    },
    {
      id: 'waterway',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'waterway',
      paint: { 'line-color': '#1a5a8a', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.8, 16, 4], 'line-opacity': 0.9 },
    },
    {
      id: 'aeroway-area',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'aeroway',
      filter: ['==', ['geometry-type'], 'Polygon'],
      paint: { 'fill-color': '#111a24' },
    },
    {
      id: 'building-flat',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 12,
      paint: {
        'fill-color': c.building,
        'fill-outline-color': c.buildingLine,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 12, 0.35, 14, 0.9],
      },
    },
    {
      id: 'boundary',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'boundary',
      filter: ['<=', ['get', 'admin_level'], 4],
      paint: { 'line-color': c.boundary, 'line-dasharray': [3, 2], 'line-width': 1 },
    },
    {
      id: 'rail',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['match', ['get', 'class'], ['rail', 'transit'], true, false],
      paint: { 'line-color': c.rail, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.6, 17, 2], 'line-dasharray': [2, 2] },
    },
    road('road-minor-casing', ['minor', 'service', 'track'], c.roadMinorCase, [12, 0.8, 18, 14], { 'line-opacity': ['interpolate', ['linear'], ['zoom'], 12, 0, 13.5, 1] }),
    road('road-minor', ['minor', 'service', 'track'], c.roadMinor, [12, 0.4, 18, 10], { 'line-opacity': ['interpolate', ['linear'], ['zoom'], 12, 0.3, 14, 1] }),
    road('road-mid', ['secondary', 'tertiary'], c.roadMid, [9, 0.5, 18, 16]),
    road('road-major-glow', ['primary', 'trunk'], c.roadMajor, [8, 2, 18, 34], { 'line-blur': 6, 'line-opacity': 0.35 }),
    road('road-major', ['primary', 'trunk'], c.roadMajor, [8, 0.6, 18, 18]),
    road('road-motorway-glow', ['motorway'], c.roadMotorway, [6, 2.5, 18, 40], { 'line-blur': 8, 'line-opacity': 0.28 }),
    road('road-motorway', ['motorway'], '#2b8fc0', [6, 0.7, 18, 20]),
    {
      id: 'road-label',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'transportation_name',
      minzoom: 14,
      layout: {
        'symbol-placement': 'line',
        'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name_en'], ['get', 'name']],
        'text-font': FONT_REGULAR,
        'text-size': 11,
        'text-letter-spacing': 0.04,
      },
      paint: { 'text-color': '#6f8398', 'text-halo-color': c.labelHalo, 'text-halo-width': 1.2 },
    },
    {
      id: 'water-name',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'water_name',
      layout: {
        'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name_en'], ['get', 'name']],
        'text-font': FONT_REGULAR,
        'text-size': 11,
        'text-letter-spacing': 0.15,
      },
      paint: { 'text-color': '#3f7fae', 'text-halo-color': c.labelHalo, 'text-halo-width': 1 },
    },
    {
      id: 'place-neighbourhood',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      minzoom: 11,
      filter: ['match', ['get', 'class'], ['suburb', 'neighbourhood', 'quarter', 'village', 'hamlet'], true, false],
      layout: {
        'text-field': ['upcase', ['coalesce', ['get', 'name:en'], ['get', 'name_en'], ['get', 'name']]],
        'text-font': FONT_SEMIBOLD,
        'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10, 16, 13],
        'text-letter-spacing': 0.22,
        'text-max-width': 8,
      },
      paint: { 'text-color': c.label, 'text-halo-color': c.labelHalo, 'text-halo-width': 1.4, 'text-opacity': 0.92 },
    },
    {
      id: 'place-town',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      filter: ['match', ['get', 'class'], ['town'], true, false],
      layout: {
        'text-field': ['upcase', ['coalesce', ['get', 'name:en'], ['get', 'name_en'], ['get', 'name']]],
        'text-font': FONT_SEMIBOLD,
        'text-size': ['interpolate', ['linear'], ['zoom'], 8, 11, 14, 15],
        'text-letter-spacing': 0.18,
      },
      paint: { 'text-color': '#b5c4d4', 'text-halo-color': c.labelHalo, 'text-halo-width': 1.5 },
    },
    {
      id: 'place-city',
      type: 'symbol',
      source: 'openmaptiles',
      'source-layer': 'place',
      filter: ['match', ['get', 'class'], ['city'], true, false],
      layout: {
        'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name_en'], ['get', 'name']],
        'text-font': FONT_SEMIBOLD,
        'text-size': ['interpolate', ['linear'], ['zoom'], 5, 14, 12, 26, 16, 34],
      },
      paint: { 'text-color': c.cityLabel, 'text-halo-color': 'rgba(2,6,12,0.85)', 'text-halo-width': 2, 'text-halo-blur': 1 },
    },
  );

  return {
    version: 8,
    name: 'Urban Reality Dark City',
    glyphs,
    sources,
    // MapLibre 5 sky: a deep navy horizon that fades into the ground haze.
    sky: {
      'sky-color': '#06101f',
      'horizon-color': '#12263d',
      'fog-color': '#0a1422',
      'sky-horizon-blend': 0.6,
      'horizon-fog-blend': 0.7,
      'fog-ground-blend': 0.55,
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 10, 1, 12, 0],
    },
    light: { anchor: 'map', color: '#e8eef8', intensity: 0.45, position: [1.3, 210, 35] },
    layers,
  };
}
