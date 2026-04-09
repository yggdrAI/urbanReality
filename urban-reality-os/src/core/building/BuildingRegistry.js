export const BUILDINGS = {
  residential: {
    id: 'residential',
    name: 'Residential',
    cost: 50000,
    model: 'residential.glb',
    footprint: [2, 2],
    color: '#4CAF50',
    category: 'zoned',
  },
  commercial: {
    id: 'commercial',
    name: 'Commercial',
    cost: 100000,
    model: 'commercial.glb',
    footprint: [3, 3],
    color: '#3FA7D6',
    category: 'zoned',
  },
  park: {
    id: 'park',
    name: 'Park',
    cost: 5000,
    model: 'park.glb',
    footprint: [2, 2],
    color: '#76C893',
    category: 'amenity',
  },
  hospital: {
    id: 'hospital',
    name: 'Hospital',
    cost: 150000,
    model: 'hospital.glb',
    footprint: [4, 4],
    color: '#FF6B6B',
    category: 'amenity',
  },
};

export const BUILDING_LIST = Object.values(BUILDINGS);

export const LEGACY_TYPE_ALIAS = {
  building: 'residential',
  facility: 'hospital',
  greenZone: 'park',
  road: 'commercial',
};

export function resolveBuildingType(type) {
  if (!type) return null;
  if (BUILDINGS[type]) return type;
  return LEGACY_TYPE_ALIAS[type] || null;
}

export function getBuildingByType(type) {
  const resolved = resolveBuildingType(type);
  return resolved ? BUILDINGS[resolved] : null;
}
