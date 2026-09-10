export const SIMULATION_TIMELINE_MARKS = [0, 30, 60, 90, 120, 180];

export const SIMULATION_TIMELINE_MAX = 180;

export const ROUTING_MODES = {
  NORMAL: 'normal',
  EMERGENCY: 'emergency',
  EVACUATION: 'evacuation',
};

export const DECK_ANALYTICS_LAYERS = {
  POPULATION_DENSITY: 'populationDensity',
  FLOOD_ZONES: 'floodZones',
  TRAFFIC_FLOWS: 'trafficFlows',
  AFFECTED_ROADS: 'affectedRoads',
  CRITICAL_INFRASTRUCTURE: 'criticalInfrastructure',
  EMERGENCY_ROUTES: 'emergencyRoutes',
  RISK_HEATMAPS: 'riskHeatmaps',
  BUILDINGS_3D: 'buildings3d',
  SIMULATION_OUTPUT: 'simulationOutput',
};

export const EMPTY_FEATURE_COLLECTION = {
  type: 'FeatureCollection',
  features: [],
};

export const CONTOUR_SOURCE_ID = 'geospatial-contours';
export const CONTOUR_LAYER_ID = 'geospatial-contour-lines';
