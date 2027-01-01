export const SIM_MODES = Object.freeze({
  BUILD: 'BUILD',
  SIMULATE: 'SIMULATE',
  ANALYZE: 'ANALYZE',
  PREDICT: 'PREDICT',
  SCENARIOS: 'SCENARIOS',
  INTEL: 'INTEL',
});

export const MODE_LABELS = {
  BUILD: 'Build',
  SIMULATE: 'Simulate',
  ANALYZE: 'Analyze',
  PREDICT: 'Predict',
  SCENARIOS: 'Scenarios',
  INTEL: 'Intelligence',
};

/** Compact dock groups — labels only; types from BuildingRegistry */
export const DOCK_GROUPS = [
  {
    id: 'zones',
    label: 'Zones',
    items: ['zone_residential', 'zone_commercial', 'zone_industrial'],
  },
  {
    id: 'build',
    label: 'Build',
    items: ['residential', 'commercial', 'industrial', 'mixeduse'],
  },
  {
    id: 'infra',
    label: 'Infrastructure',
    items: ['road', 'road_arterial', 'powerplant', 'waterplant', 'solarplant'],
  },
  {
    id: 'civic',
    label: 'Civic',
    items: ['hospital', 'school', 'policestation', 'firestation'],
  },
  {
    id: 'amenity',
    label: 'Amenities',
    items: ['greenery', 'metro', 'bushub'],
  },
];
