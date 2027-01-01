/**
 * Data authority. Screening reference data is never treated as an official dataset.
 *
 * A layer score is authority weight × completeness. Screening is capped at 0.45,
 * so a complete hand-drawn layer still cannot read as government-ready.
 */
import { DATA_KINDS } from './provenance.js';

export const AUTHORITY = Object.freeze({
  AUTHORITATIVE: 'authoritative',
  DERIVED: 'derived',
  SCREENING: 'screening',
  MISSING: 'missing',
});

export const AUTHORITY_LABEL = Object.freeze({
  authoritative: 'Authoritative',
  derived: 'Derived',
  screening: 'Screening',
  missing: 'Missing',
});

export const AUTHORITY_WEIGHT = Object.freeze({
  authoritative: 1,
  derived: 0.7,
  screening: 0.45,
  missing: 0,
});

export const READINESS_GROUPS = Object.freeze({
  administrative: { label: 'Administrative data', slots: ['boundary', 'wards', 'hierarchy'] },
  infrastructure: { label: 'Infrastructure', slots: ['roads', 'buildings', 'drainage', 'hospitals', 'schools', 'emergency', 'evacuation'] },
  population: { label: 'Population & land use', slots: ['population', 'landuse'] },
  environment: { label: 'Environmental stations', slots: ['stations'] },
});

const CRS = 'EPSG:4326 (WGS84)';

function layer(partial) {
  const authority = partial.authority || AUTHORITY.MISSING;
  const completeness = authority === AUTHORITY.MISSING ? 0 : (Number.isFinite(partial.completeness) ? partial.completeness : 0);
  return {
    agency: null,
    acquired: null,
    resolution: null,
    temporal: null,
    crs: CRS,
    validation: authority === AUTHORITY.MISSING ? 'absent' : 'unvalidated',
    updatedAt: null,
    license: null,
    note: null,
    ...partial,
    authority,
    completeness,
    score: AUTHORITY_WEIGHT[authority] * completeness,
  };
}

function frac(n, d) {
  if (!d) return 0;
  return Math.max(0, Math.min(1, n / d));
}

/**
 * Catalogue for the active model. Uploads replace a slot only after the importer
 * has validated them; they do not inherit the screening set's status.
 */
export function layerCatalog({ model, live = null, uploads = new Map() } = {}) {
  const facilities = model?.facilities || [];
  const ofType = (t) => facilities.filter((f) => f.type === t);
  const coordsOk = (list) => list.filter((f) => Number.isFinite(f.lng) && Number.isFinite(f.lat)).length;
  const hospitals = ofType('hospital');
  const emergency = facilities.filter((f) => f.type === 'fire_station' || f.type === 'police');
  const suppliedWards = model?.meta?.boundarySource === 'supplied';
  const stationCount = live?.surfaceMeta?.stations ?? 0;
  const stationFresh = live?.status === 'ready' || live?.status === 'partial';

  const defaults = [
    layer({
      id: 'boundary', label: 'Administrative boundary',
      authority: AUTHORITY.SCREENING, completeness: model?.meta?.cities?.length ? 1 : 0,
      agency: 'UrbanReality NCR reference set', resolution: 'Hand-drawn city rings, not a survey boundary',
      temporal: 'Static', validation: 'unvalidated',
      license: 'Internal screening set — not for statutory use',
      note: 'City rings are approximate public extents. They are not an Survey of India or state boundary extract.',
    }),
    layer({
      id: 'wards', label: 'Wards',
      authority: suppliedWards ? AUTHORITY.DERIVED : AUTHORITY.MISSING,
      completeness: suppliedWards ? 1 : 0,
      agency: suppliedWards ? 'Uploaded ward GeoJSON' : null,
      resolution: suppliedWards ? 'Feature centroids used as the analysis unit' : null,
      temporal: 'Static',
      validation: suppliedWards ? 'schema-checked' : 'absent',
      note: suppliedWards
        ? 'Wards came from an uploaded file. Authority stays Derived until an agency name and acquisition date are attached.'
        : 'No ward GeoJSON is loaded. The map uses a 0.02° planning grid as a ward proxy. It is not an administrative boundary.',
    }),
    layer({
      id: 'hierarchy', label: 'Administrative hierarchy',
      authority: AUTHORITY.SCREENING, completeness: model?.meta?.cities?.length ? 1 : 0,
      agency: 'UrbanReality NCR reference set', resolution: 'City polygons only — no district/tehsil/ward nesting',
      temporal: 'Static', license: 'Internal screening set — not for statutory use',
      note: 'Six NCR city extents. No official hierarchy table.',
    }),
    layer({
      id: 'roads', label: 'Road network',
      authority: model?.meta?.corridors?.length ? AUTHORITY.SCREENING : AUTHORITY.MISSING,
      completeness: model?.meta?.corridors?.length ? 1 : 0,
      agency: 'UrbanReality corridor reference lines',
      resolution: 'Named arterials as polylines, not a centreline network',
      temporal: 'Static', license: 'Internal screening set — not for statutory use',
      note: 'Prototype/reference network. Not a municipal road GIS, and not used as one.',
    }),
    layer({
      id: 'buildings', label: 'Buildings',
      authority: AUTHORITY.MISSING, completeness: 0,
      note: 'No versioned building dataset is in the region pack. Map tiles may draw buildings at view time; those tiles are not a registered dataset.',
    }),
    layer({
      id: 'drainage', label: 'Drainage',
      authority: AUTHORITY.SCREENING, completeness: 0.35,
      agency: 'Zone model (local drainage nodes)',
      resolution: 'One modeled node per zone — no pipe diameters or invert levels',
      temporal: 'Static', license: 'Model assumption, not a drainage department extract',
      note: 'Najafgarh drain is a reference polyline. There is no surveyed storm network.',
    }),
    layer({
      id: 'hospitals', label: 'Hospitals',
      authority: hospitals.length ? AUTHORITY.SCREENING : AUTHORITY.MISSING,
      completeness: frac(coordsOk(hospitals), hospitals.length),
      agency: hospitals.length ? 'UrbanReality major-hospital subset' : null,
      resolution: '±300 m public locations', temporal: 'Static',
      license: 'Internal screening set — not for statutory use',
      note: hospitals.length
        ? `${hospitals.length} major hospitals. This is a subset, not the full facility registry.`
        : 'No hospitals in this pack.',
    }),
    layer({
      id: 'schools', label: 'Schools',
      authority: AUTHORITY.MISSING, completeness: 0,
      note: 'No school layer is registered.',
    }),
    layer({
      id: 'emergency', label: 'Emergency assets',
      authority: emergency.length ? AUTHORITY.SCREENING : AUTHORITY.MISSING,
      completeness: frac(coordsOk(emergency), emergency.length),
      agency: emergency.length ? 'UrbanReality fire/police reference points' : null,
      resolution: '±300 m public locations', temporal: 'Static',
      license: 'Internal screening set — not for statutory use',
      note: 'Fire stations and police stations only. Not a full emergency-asset inventory.',
    }),
    layer({
      id: 'evacuation', label: 'Evacuation routes',
      authority: AUTHORITY.SCREENING, completeness: 0.2,
      agency: 'Incident engine (schematic routes)',
      resolution: 'Straight-line schematic, not a signed evacuation plan',
      temporal: 'Generated per incident', license: 'Model output',
      note: 'Routes drawn for an incident are schematic. They are not municipal evacuation GIS.',
    }),
    layer({
      id: 'population', label: 'Population',
      authority: AUTHORITY.DERIVED, completeness: model?.zones?.length ? 1 : 0,
      agency: 'City totals allocated by the zone model',
      resolution: 'Zone (grid or uploaded ward)', temporal: 'Base year on the region pack',
      validation: 'unvalidated',
      note: 'Counts are allocated from approximate city totals. They are not a census table and are not Observed.',
    }),
    layer({
      id: 'landuse', label: 'Land use',
      authority: AUTHORITY.DERIVED, completeness: model?.zones?.length ? 1 : 0,
      agency: 'Zone model land-use blend',
      resolution: 'Zone', temporal: 'Static',
      validation: 'unvalidated',
      note: 'Shares are modeled from anchor circles and floodplain distance. Not a land-use map from a planning authority.',
    }),
    layer({
      id: 'stations', label: 'Environmental stations',
      authority: stationCount > 0 ? (stationFresh ? AUTHORITY.DERIVED : AUTHORITY.SCREENING) : AUTHORITY.MISSING,
      completeness: stationCount > 0 ? 1 : 0,
      agency: stationCount > 0 ? (live?.surfaceMeta?.sources?.join(', ') || 'AQI service') : null,
      acquired: live?.surfaceMeta?.generatedAt || null,
      resolution: 'Station points', temporal: live?.surfaceMeta?.updatedAt ? `Latest observation ${live.surfaceMeta.updatedAt}` : 'No observation loaded',
      updatedAt: live?.surfaceMeta?.updatedAt || null,
      validation: stationCount > 0 ? 'feed-reported' : 'absent',
      note: stationCount > 0
        ? 'Station observations are measured, but this pack does not hold the agency’s official station master. Status follows the live feed, which is shown separately as live or delayed.'
        : 'No station observations are loaded. AQI zones stay blank.',
    }),
  ];

  return defaults.map((row) => {
    const uploaded = uploads.get(row.id);
    if (!uploaded) return row;
    return layer({ ...row, ...uploaded, id: row.id, label: row.label });
  });
}

export function readinessReport(layers) {
  const byId = new Map(layers.map((l) => [l.id, l]));
  const groups = Object.entries(READINESS_GROUPS).map(([id, g]) => {
    const rows = g.slots.map((s) => byId.get(s)).filter(Boolean);
    const score = rows.length ? rows.reduce((s, r) => s + r.score, 0) / rows.length : 0;
    return { id, label: g.label, score, rows };
  });
  const overall = groups.length ? groups.reduce((s, g) => s + g.score, 0) / groups.length : 0;
  return {
    groups,
    overall,
    formula: 'Each layer scores authority weight × completeness. Weights: authoritative 1, derived 0.7, screening 0.45, missing 0. A screening layer cannot exceed 45%.',
  };
}

/** What the model does not know, stated without inventing a numeric band. */
export const UNCERTAINTY = Object.freeze({
  flood: {
    confidence: 'low',
    driver: 'Drainage capacity data',
    range: null,
    text: 'No surveyed storm network is loaded, so flood exposure is a point estimate from the zone model. A likely range is not shown.',
  },
  traffic: {
    confidence: 'low',
    driver: 'Road network is a reference arterial set',
    range: null,
    text: 'Volume/capacity uses screening arterials and planning trip rates. It is not an assigned municipal network, so no calibrated error band is shown.',
  },
  population: {
    confidence: 'low',
    driver: 'Population is allocated, not enumerated',
    range: null,
    text: 'Zone population sums to the pack’s city total. Ward-level counts are not a census extract, so no official error band is shown.',
  },
  heat: {
    confidence: 'low',
    driver: 'Heat island is a modeled index, not a station record',
    range: null,
    text: 'The heat index is an additive model (impervious, vegetation, buildings, wind). It is not a satellite land-surface temperature product.',
  },
  aqi: {
    confidence: 'medium',
    driver: 'Forecast skill and feed freshness',
    range: null,
    text: 'A numeric error band is the model’s reported MAE when the AQI service has published one. Otherwise the value is withheld rather than estimated.',
  },
  economic: {
    confidence: 'none',
    driver: 'No economic-loss model is registered',
    range: null,
    text: 'Economic loss is not estimated. There is no loss function in this pack.',
  },
});
