export const BUILDINGS = {
  road: {
    id: 'road',
    name: 'Road',
    cost: 4000,
    costPerTile: 4000,
    model: 'road.glb',
    width: 1,
    footprint: [1, 1],
    color: '#6B7280',
    category: 'infrastructure',
    impact: { mobility: 8, floodRisk: 1, heat: 1, greenery: -1 },
  },
  residential: {
    id: 'residential',
    name: 'Residential',
    cost: 50000,
    model: 'residential.glb',
    footprint: [2, 2],
    color: '#4CAF50',
    category: 'zoned',
    impact: { mobility: -1, floodRisk: 1, heat: 2, greenery: -1, livability: 3 },
  },
  commercial: {
    id: 'commercial',
    name: 'Commercial',
    cost: 100000,
    model: 'commercial.glb',
    footprint: [3, 3],
    color: '#3FA7D6',
    category: 'zoned',
    impact: { mobility: 1, floodRisk: 2, heat: 3, greenery: -2, economy: 6 },
  },
  greenery: {
    id: 'greenery',
    name: 'Greenery',
    cost: 5000,
    model: 'greenery.glb',
    footprint: [2, 2],
    color: '#76C893',
    category: 'amenity',
    impact: { mobility: 0, floodRisk: -2, heat: -3, greenery: 6, livability: 4 },
  },
  drainage: {
    id: 'drainage',
    name: 'Drainage',
    cost: 35000,
    model: 'drainage.glb',
    footprint: [2, 2],
    color: '#38BDF8',
    category: 'infrastructure',
    impact: { mobility: 0, floodRisk: -7, heat: 0, greenery: 0, resilience: 7 },
  },
  hospital: {
    id: 'hospital',
    name: 'Hospital',
    cost: 150000,
    model: 'hospital.glb',
    footprint: [4, 4],
    color: '#FF6B6B',
    category: 'amenity',
    impact: { mobility: 0, floodRisk: 0, heat: 1, greenery: 0, health: 8, livability: 5 },
  },
};

export const BUILDING_LIST = Object.values(BUILDINGS);

export const LEGACY_TYPE_ALIAS = {
  building: 'residential',
  facility: 'hospital',
  greenZone: 'greenery',
  park: 'greenery',
  trees: 'greenery',
  road: 'road',
  roads: 'road',
  street: 'road',
  drainageLine: 'drainage',
  drain: 'drainage',
  sewer: 'drainage',
};

export function resolveBuildingType(type) {
  if (!type) return null;
  const normalized = String(type).trim().toLowerCase();
  if (BUILDINGS[normalized]) return normalized;
  return LEGACY_TYPE_ALIAS[normalized] || null;
}

export function getBuildingByType(type) {
  const resolved = resolveBuildingType(type);
  return resolved ? BUILDINGS[resolved] : null;
}
