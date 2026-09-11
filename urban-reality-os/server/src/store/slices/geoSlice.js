import { EMPTY_FEATURE_COLLECTION, SIMULATION_TIMELINE_MARKS } from '../../constants/geospatialConstants';
import { applyUpdater } from './utils';

const defaultAnalyticsLayers = {
  populationDensity: false,
  floodZones: false,
  trafficFlows: false,
  affectedRoads: false,
  criticalInfrastructure: false,
  emergencyRoutes: false,
  riskHeatmaps: false,
  buildings3d: false,
  simulationOutput: true,
};

export const createGeoSlice = (set, get) => ({
  geo: {
    drawnFeatures: EMPTY_FEATURE_COLLECTION,
    drawMode: 'simple_select',
    contoursEnabled: false,
    analyticsLayers: defaultAnalyticsLayers,
    routing: {
      mode: 'normal',
      activeRoute: null,
      alternativeRoutes: [],
      blockedEdgeIds: [],
      penalizedEdgeIds: [],
    },
    timeline: {
      currentMinute: 0,
      playing: false,
      playbackSpeed: 1,
      marks: SIMULATION_TIMELINE_MARKS,
    },
    comparison: {
      enabled: false,
      position: 50,
      baseline: null,
      intervention: null,
    },
    terrainSample: null,
  },

  setDrawnFeatures: (features) =>
    set((state) => ({
      geo: {
        ...state.geo,
        drawnFeatures: features || EMPTY_FEATURE_COLLECTION,
      },
    })),

  setDrawMode: (mode) =>
    set((state) => ({ geo: { ...state.geo, drawMode: mode || 'simple_select' } })),

  setContoursEnabled: (enabled) =>
    set((state) => ({ geo: { ...state.geo, contoursEnabled: !!enabled } })),

  setAnalyticsLayers: (updater) =>
    set((state) => ({
      geo: {
        ...state.geo,
        analyticsLayers: applyUpdater(updater, state.geo.analyticsLayers),
      },
    })),

  toggleAnalyticsLayer: (key) =>
    set((state) => ({
      geo: {
        ...state.geo,
        analyticsLayers: {
          ...state.geo.analyticsLayers,
          [key]: !state.geo.analyticsLayers[key],
        },
      },
    })),

  setRoutingState: (updater) =>
    set((state) => ({
      geo: {
        ...state.geo,
        routing: applyUpdater(updater, state.geo.routing),
      },
    })),

  setTimelineState: (updater) =>
    set((state) => ({
      geo: {
        ...state.geo,
        timeline: applyUpdater(updater, state.geo.timeline),
      },
    })),

  setComparisonState: (updater) =>
    set((state) => ({
      geo: {
        ...state.geo,
        comparison: applyUpdater(updater, state.geo.comparison),
      },
    })),

  setTerrainSample: (sample) =>
    set((state) => ({ geo: { ...state.geo, terrainSample: sample } })),

  getScenarioGeometries: () => {
    const { geo } = get();
    return geo.drawnFeatures;
  },
});
