import { GeoJsonLayer, PolygonLayer, ScatterplotLayer, PathLayer, ColumnLayer } from '@deck.gl/layers';
import { DECK_ANALYTICS_LAYERS } from '../../constants/geospatialConstants';

const LAYER_BUILDERS = {
  [DECK_ANALYTICS_LAYERS.POPULATION_DENSITY]: (data, visible) => new GeoJsonLayer({
    id: 'deck-population-density',
    data: data?.features || [],
    visible,
    pickable: true,
    stroked: true,
    filled: true,
    getFillColor: [59, 130, 246, 90],
    getLineColor: [37, 99, 235, 180],
    getLineWidth: 1,
    lineWidthMinPixels: 1,
    getElevation: (f) => (f.properties?.density || 0) / 120,
    extruded: true,
  }),

  [DECK_ANALYTICS_LAYERS.FLOOD_ZONES]: (data, visible) => new GeoJsonLayer({
    id: 'deck-flood-zones',
    data: data?.features || [],
    visible,
    pickable: true,
    filled: true,
    getFillColor: [14, 165, 233, 110],
    getLineColor: [2, 132, 199, 200],
    getLineWidth: 2,
  }),

  [DECK_ANALYTICS_LAYERS.TRAFFIC_FLOWS]: (data, visible) => new PathLayer({
    id: 'deck-traffic-flows',
    data: data?.features || [],
    visible,
    pickable: true,
    getPath: (f) => f.geometry?.coordinates || [],
    getColor: [249, 115, 22, 210],
    getWidth: (f) => Math.max(2, (f.properties?.volume || 100) / 120),
    widthMinPixels: 2,
  }),

  [DECK_ANALYTICS_LAYERS.AFFECTED_ROADS]: (data, visible) => new PathLayer({
    id: 'deck-affected-roads',
    data: data?.features || [],
    visible,
    pickable: true,
    getPath: (f) => f.geometry?.coordinates || [],
    getColor: [239, 68, 68, 230],
    getWidth: 5,
    widthMinPixels: 3,
  }),

  [DECK_ANALYTICS_LAYERS.CRITICAL_INFRASTRUCTURE]: (data, visible) => new ScatterplotLayer({
    id: 'deck-critical-infrastructure',
    data: data?.features || [],
    visible,
    pickable: true,
    getPosition: (f) => f.geometry?.coordinates || [0, 0],
    getRadius: 120,
    radiusMinPixels: 6,
    getFillColor: [234, 179, 8, 220],
  }),

  [DECK_ANALYTICS_LAYERS.EMERGENCY_ROUTES]: (data, visible) => new PathLayer({
    id: 'deck-emergency-routes',
    data: data?.features || [],
    visible,
    pickable: true,
    getPath: (f) => f.geometry?.coordinates || [],
    getColor: [34, 197, 94, 230],
    getWidth: 6,
    widthMinPixels: 4,
  }),

  [DECK_ANALYTICS_LAYERS.RISK_HEATMAPS]: (data, visible) => new ScatterplotLayer({
    id: 'deck-risk-heatmaps',
    data: data?.features || [],
    visible,
    pickable: true,
    getPosition: (f) => f.geometry?.coordinates || [0, 0],
    getRadius: 280,
    radiusMinPixels: 10,
    getFillColor: (f) => {
      const w = f.properties?.weight || 0.5;
      return [239, Math.round(68 + (120 * (1 - w))), 68, Math.round(80 + w * 120)];
    },
  }),

  [DECK_ANALYTICS_LAYERS.BUILDINGS_3D]: (data, visible) => new PolygonLayer({
    id: 'deck-buildings-3d',
    data: data?.features || [],
    visible,
    pickable: true,
    extruded: true,
    wireframe: false,
    getPolygon: (f) => f.geometry?.coordinates?.[0] || [],
    getFillColor: [148, 163, 184, 210],
    getElevation: (f) => f.properties?.height || 20,
  }),

  [DECK_ANALYTICS_LAYERS.SIMULATION_OUTPUT]: (data, visible) => new GeoJsonLayer({
    id: 'deck-simulation-output',
    data: data?.features || [],
    visible,
    pickable: true,
    filled: true,
    getFillColor: [168, 85, 247, 95],
    getLineColor: [147, 51, 234, 200],
    getLineWidth: 2,
  }),
};

export function buildDeckLayers(dataset = {}, visibility = {}) {
  return Object.entries(LAYER_BUILDERS).flatMap(([key, builder]) => {
    if (!visibility[key]) return [];
    return [builder(dataset[key], true)];
  });
}

export function buildSingleDeckLayer(layerKey, data, visible = true) {
  const builder = LAYER_BUILDERS[layerKey];
  if (!builder) return null;
  return builder(data, visible);
}

export default LAYER_BUILDERS;
