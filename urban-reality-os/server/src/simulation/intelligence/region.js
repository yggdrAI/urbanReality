/**
 * Region packs — the multi-city boundary for the intelligence engines.
 *
 * Engines never hardcode a city. They read the active pack (cities, bbox,
 * anchors, infrastructure). Delhi NCR is the only pack shipped with reference
 * data. Register another pack with the same shape to analyse a different city;
 * do not invent population or infrastructure figures for a city you have not supplied.
 */
import {
  ANALYSIS_BBOX, ZONE_CELL_DEG, NCR_CITIES, DENSITY_ANCHORS, LANDUSE_ANCHORS, YAMUNA,
  NAJAFGARH_DRAIN, WATERLOGGING_HOTSPOTS, CORRIDORS, INFRASTRUCTURE, LOCALITIES, BASE_YEAR,
  REFERENCE_PROVENANCE,
} from './referenceData.js';

const MGD_TO_MLD = 3.785;

function ncrPack() {
  return {
    id: 'ncr',
    name: 'Delhi NCR',
    baseYear: BASE_YEAR,
    bbox: ANALYSIS_BBOX,
    cellDeg: ZONE_CELL_DEG,
    cities: NCR_CITIES.map((c) => (c.id === 'delhi'
      ? {
        ...c,
        groundwaterMld: 90 * MGD_TO_MLD,
        groundwaterPatches: [{ latBelow: 28.6, lngBelow: 77.25, add: 0.15 }],
      }
      : c)),
    densityAnchors: DENSITY_ANCHORS,
    landUseAnchors: LANDUSE_ANCHORS,
    rivers: [{ id: 'yamuna', line: YAMUNA }],
    drains: [{ id: 'najafgarh', line: NAJAFGARH_DRAIN }],
    hotspots: WATERLOGGING_HOTSPOTS,
    corridors: CORRIDORS,
    infrastructure: INFRASTRUCTURE,
    localities: LOCALITIES,
    provenance: REFERENCE_PROVENANCE,
  };
}

const packs = new Map([['ncr', ncrPack()]]);
let activeId = 'ncr';

export function registerRegion(pack) {
  if (!pack?.id || !Array.isArray(pack.cities) || !pack.cities.length || !pack.bbox) {
    throw new Error('A region pack needs id, bbox, and at least one city');
  }
  packs.set(pack.id, pack);
  return pack;
}

export function listRegions() {
  return [...packs.values()].map((p) => ({
    id: p.id,
    name: p.name,
    cities: p.cities.map((c) => ({ id: c.id, name: c.name })),
  }));
}

export function activeRegion() {
  return packs.get(activeId);
}

export function setActiveRegion(id) {
  if (!packs.has(id)) throw new Error(`Unknown region: ${id}`);
  activeId = id;
  return packs.get(id);
}
