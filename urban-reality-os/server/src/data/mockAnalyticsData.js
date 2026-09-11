import { MAP_CONFIG } from '../constants/mapConstants';

const [centerLng, centerLat] = MAP_CONFIG.center;

function point(lngOffset, latOffset, props = {}) {
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [centerLng + lngOffset, centerLat + latOffset] },
    properties: props,
  };
}

function polygon(coords, props = {}) {
  return {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [coords] },
    properties: props,
  };
}

function line(coords, props = {}) {
  return {
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: coords },
    properties: props,
  };
}

export function createMockAnalyticsDataset() {
  return {
    populationDensity: {
      type: 'FeatureCollection',
      features: [
        polygon([
          [centerLng - 0.04, centerLat - 0.03],
          [centerLng - 0.01, centerLat - 0.03],
          [centerLng - 0.01, centerLat - 0.01],
          [centerLng - 0.04, centerLat - 0.01],
          [centerLng - 0.04, centerLat - 0.03],
        ], { density: 8200, weight: 0.9 }),
        polygon([
          [centerLng + 0.01, centerLat + 0.01],
          [centerLng + 0.05, centerLat + 0.01],
          [centerLng + 0.05, centerLat + 0.04],
          [centerLng + 0.01, centerLat + 0.04],
          [centerLng + 0.01, centerLat + 0.01],
        ], { density: 12400, weight: 1 }),
      ],
    },
    floodZones: {
      type: 'FeatureCollection',
      features: [
        polygon([
          [centerLng - 0.02, centerLat - 0.015],
          [centerLng + 0.03, centerLat - 0.02],
          [centerLng + 0.025, centerLat + 0.01],
          [centerLng - 0.015, centerLat + 0.015],
          [centerLng - 0.02, centerLat - 0.015],
        ], { depthM: 1.4, risk: 0.82 }),
      ],
    },
    trafficFlows: {
      type: 'FeatureCollection',
      features: [
        line([
          [centerLng - 0.06, centerLat],
          [centerLng - 0.02, centerLat + 0.01],
          [centerLng + 0.02, centerLat],
          [centerLng + 0.06, centerLat - 0.01],
        ], { volume: 920, speedKph: 18 }),
        line([
          [centerLng, centerLat - 0.05],
          [centerLng + 0.01, centerLat],
          [centerLng, centerLat + 0.05],
        ], { volume: 640, speedKph: 24 }),
      ],
    },
    affectedRoads: {
      type: 'FeatureCollection',
      features: [
        line([
          [centerLng - 0.01, centerLat - 0.02],
          [centerLng + 0.04, centerLat - 0.015],
        ], { status: 'closed', reason: 'flood' }),
      ],
    },
    criticalInfrastructure: {
      type: 'FeatureCollection',
      features: [
        point(-0.03, 0.02, { type: 'hospital', name: 'Central Hospital', criticality: 0.95 }),
        point(0.04, -0.02, { type: 'power', name: 'Grid Substation', criticality: 0.88 }),
        point(0.01, 0.03, { type: 'water', name: 'Treatment Plant', criticality: 0.91 }),
      ],
    },
    emergencyRoutes: {
      type: 'FeatureCollection',
      features: [
        line([
          [centerLng - 0.05, centerLat + 0.03],
          [centerLng - 0.01, centerLat + 0.02],
          [centerLng + 0.03, centerLat + 0.04],
        ], { mode: 'evacuation', priority: 1 }),
      ],
    },
    riskHeatmaps: {
      type: 'FeatureCollection',
      features: [
        point(-0.02, -0.01, { weight: 0.75 }),
        point(0.015, 0.005, { weight: 0.92 }),
        point(0.03, 0.025, { weight: 0.68 }),
        point(-0.04, 0.03, { weight: 0.55 }),
      ],
    },
    buildings3d: {
      type: 'FeatureCollection',
      features: [
        polygon([
          [centerLng + 0.02, centerLat + 0.015],
          [centerLng + 0.025, centerLat + 0.015],
          [centerLng + 0.025, centerLat + 0.02],
          [centerLng + 0.02, centerLat + 0.02],
          [centerLng + 0.02, centerLat + 0.015],
        ], { height: 42 }),
        polygon([
          [centerLng - 0.035, centerLat + 0.025],
          [centerLng - 0.03, centerLat + 0.025],
          [centerLng - 0.03, centerLat + 0.03],
          [centerLng - 0.035, centerLat + 0.03],
          [centerLng - 0.035, centerLat + 0.025],
        ], { height: 28 }),
      ],
    },
    simulationOutput: {
      type: 'FeatureCollection',
      features: [
        polygon([
          [centerLng - 0.025, centerLat - 0.01],
          [centerLng + 0.01, centerLat - 0.012],
          [centerLng + 0.008, centerLat + 0.008],
          [centerLng - 0.02, centerLat + 0.01],
          [centerLng - 0.025, centerLat - 0.01],
        ], { minute: 60, floodedKm2: 8.4, scenario: 'baseline' }),
      ],
    },
  };
}

export function createMockTemporalFrames() {
  const frames = {};
  for (const minute of [0, 30, 60, 90, 120, 180]) {
    const spread = minute / 180;
    frames[minute] = {
      minute,
      floodedKm2: Number((14.2 - (8.4 * spread)).toFixed(1)),
      affectedPopulation: Math.round(42000 + (18000 * spread)),
      trafficLoad: Number((0.35 + (0.4 * spread)).toFixed(2)),
      layers: {
        simulationOutput: {
          type: 'FeatureCollection',
          features: [
            polygon([
              [centerLng - 0.02 - spread * 0.02, centerLat - 0.01],
              [centerLng + 0.01 + spread * 0.03, centerLat - 0.012],
              [centerLng + 0.008 + spread * 0.02, centerLat + 0.008 + spread * 0.01],
              [centerLng - 0.02 - spread * 0.01, centerLat + 0.01],
              [centerLng - 0.02 - spread * 0.02, centerLat - 0.01],
            ], { minute, floodedKm2: 14.2 - (8.4 * spread) }),
          ],
        },
      },
    };
  }
  return frames;
}

export function createMockComparisonScenarios() {
  return {
    baseline: {
      label: 'BASELINE',
      metrics: { floodedKm2: 14.2, affectedPopulation: 48200, recoveryHours: 72 },
      layers: createMockAnalyticsDataset(),
    },
    intervention: {
      label: 'INTERVENTION',
      metrics: { floodedKm2: 5.8, affectedPopulation: 19600, recoveryHours: 28 },
      layers: {
        ...createMockAnalyticsDataset(),
        floodZones: {
          type: 'FeatureCollection',
          features: [
            polygon([
              [centerLng - 0.015, centerLat - 0.01],
              [centerLng + 0.015, centerLat - 0.012],
              [centerLng + 0.012, centerLat + 0.005],
              [centerLng - 0.012, centerLat + 0.008],
              [centerLng - 0.015, centerLat - 0.01],
            ], { depthM: 0.6, risk: 0.42 }),
          ],
        },
      },
    },
  };
}
