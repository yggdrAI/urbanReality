/**
 * 3D infrastructure inspection (#19): turns a clicked building into an analytical record.
 */
import { geometryAreaKm2, nearest, ringCentroid } from './geo.js';
import { DATA_KINDS, makeProvenance } from './provenance.js';

const M2_PER_PERSON = { residential: 25, apartments: 25, house: 30, commercial: 12, office: 12, retail: 20, industrial: 40, school: 8, hospital: 15 };

function band(v, lo, hi) {
  if (!Number.isFinite(v)) return 'Unavailable';
  if (v < lo) return 'Low';
  if (v < hi) return 'Medium';
  return 'High';
}

/**
 * @param {object} model
 * @param {{ id?, properties?, geometry?, lngLat:{lng,lat} }} feature
 */
export function inspectBuilding(model, feature) {
  const p = feature?.properties || {};
  const g = feature?.geometry;
  const outer = g?.type === 'Polygon' ? g.coordinates[0] : g?.type === 'MultiPolygon' ? g.coordinates[0]?.[0] : null;
  const at = feature?.lngLat || feature?.centroid || (outer ? ringCentroid(outer) : null);
  const height = Number(p.render_height ?? p.height ?? p['building:height']);
  const levels = Number(p['building:levels'] ?? p.levels);
  const floors = Number.isFinite(levels) && levels > 0 ? levels : Number.isFinite(height) ? Math.max(1, Math.round(height / 3.2)) : null;
  const footprintM2 = feature?.geometry ? geometryAreaKm2(feature.geometry) * 1e6 : null;
  const zone = at ? model.zoneAt(at.lng, at.lat) : null;
  const m = zone ? model.metrics(zone.id) : null;
  const rawUse = String(p.building || p.class || p.type || p.use || '').toLowerCase();
  let use = rawUse && rawUse !== 'yes' ? rawUse : null;
  if (!use && zone) {
    const [dominant] = Object.entries(zone.landUse).sort((a, b) => b[1] - a[1]);
    use = `${dominant[0]} (zone-dominant, inferred)`;
  }
  const key = Object.keys(M2_PER_PERSON).find((k) => use?.includes(k)) || 'residential';
  const floorArea = footprintM2 && floors ? footprintM2 * floors * 0.8 : null;
  const occupants = floorArea ? Math.round(floorArea / M2_PER_PERSON[key]) : null;

  const near = (type) => {
    const pool = model.facilities.filter((f) => f.type === type);
    const r = at ? nearest(at, pool) : { item: null, km: null };
    return r.item ? { name: r.item.name, km: r.km } : null;
  };

  return {
    id: feature?.id ?? p.id ?? p.osm_id ?? null,
    heightM: Number.isFinite(height) ? height : null,
    floors,
    use: use || 'Unknown',
    footprintM2: footprintM2 ? Math.round(footprintM2) : null,
    populationEstimate: occupants,
    zone: zone ? { id: zone.id, name: zone.name, city: zone.cityName } : null,
    exposure: m ? {
      flood: band(m.floodRisk, 0.3, 0.45),
      heat: band(m.heatExposedShare, 0.3, 0.6),
      aqi: m.aqi != null ? band(m.aqi, 100, 200) : 'Unavailable',
      aqiValue: m.aqi,
    } : null,
    nearby: {
      hospital: near('hospital'),
      metro: near('metro'),
      fireStation: near('fire_station'),
      police: near('police'),
    },
    distanceToYamunaKm: zone?.distances?.yamunaKm ?? null,
    provenance: makeProvenance({
      source: 'Map building footprint (OSM/MapTiler) + zone model',
      kind: DATA_KINDS.MODELED,
      method: `Occupants ≈ footprint × floors × 0.8 ÷ ${M2_PER_PERSON[key]} m²/person; exposures from containing zone`,
      assumptions: ['Floors inferred from height ÷ 3.2 m when levels are missing.', 'Use inferred from zone land use when the footprint has no tag.'],
    }),
  };
}
