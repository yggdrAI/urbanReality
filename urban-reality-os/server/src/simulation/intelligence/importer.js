/**
 * Session store for datasets a government uploads. Features stay in memory;
 * they are not written into the screening reference set.
 */
import { AUTHORITY } from './authority.js';

const uploads = new Map();
let boundaries = null;
let revision = 0;

export function layerRevision() {
  return revision;
}

export function getUploads() {
  return uploads;
}

export function getBoundaries() {
  return boundaries;
}

export function clearUploads() {
  uploads.clear();
  boundaries = null;
  revision += 1;
}

function ringOk(ring) {
  return Array.isArray(ring) && ring.length >= 4 && ring.every((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]));
}

function geometryOk(g) {
  if (!g) return false;
  if (g.type === 'Polygon') return ringOk(g.coordinates?.[0]);
  if (g.type === 'MultiPolygon') return Array.isArray(g.coordinates) && g.coordinates.every((p) => ringOk(p?.[0]));
  if (g.type === 'LineString') return Array.isArray(g.coordinates) && g.coordinates.length >= 2;
  if (g.type === 'Point') return Array.isArray(g.coordinates) && g.coordinates.length >= 2 && Number.isFinite(g.coordinates[0]);
  return false;
}

/**
 * Validate a GeoJSON text upload. Authority becomes authoritative only when the
 * file declares an agency and an acquisition date; otherwise it is Derived.
 */
export function validateGeoJSON(slot, text, { agency = '', acquired = '', license = '' } = {}) {
  const errors = [];
  const warnings = [];
  let json;
  try { json = JSON.parse(text); } catch (e) {
    return { ok: false, errors: [`Not valid JSON: ${e.message}`], warnings, record: null, geojson: null };
  }
  const fc = json.type === 'FeatureCollection' ? json : (json.type === 'Feature' ? { type: 'FeatureCollection', features: [json] } : null);
  if (!fc) errors.push('Expected a GeoJSON Feature or FeatureCollection.');
  const features = fc?.features || [];
  if (fc && !features.length) errors.push('FeatureCollection has no features.');
  const crsName = json.crs?.properties?.name || json.crs?.name || null;
  if (crsName && !/4326|CRS84/i.test(String(crsName))) {
    errors.push(`Coordinate system ${crsName} is not EPSG:4326. Reproject before registering.`);
  }
  let invalid = 0;
  const ids = new Map();
  for (const f of features) {
    if (!geometryOk(f.geometry)) invalid += 1;
    const id = f.id ?? f.properties?.id ?? f.properties?.ward_id ?? f.properties?.WARD_NO ?? null;
    if (id != null) ids.set(id, (ids.get(id) || 0) + 1);
  }
  if (invalid) errors.push(`${invalid} feature${invalid > 1 ? 's have' : ' has'} invalid or unsupported geometry.`);
  const dupes = [...ids.entries()].filter(([, n]) => n > 1);
  if (dupes.length) warnings.push(`${dupes.length} duplicate feature id${dupes.length > 1 ? 's' : ''}.`);
  const named = features.filter((f) => f.properties?.name || f.properties?.ward_name || f.properties?.WARD_NAME).length;
  if (features.length && named < features.length) warnings.push(`${features.length - named} features have no name field.`);
  if (errors.length) return { ok: false, errors, warnings, record: null, geojson: null };

  const declared = agency.trim() && acquired.trim();
  const record = {
    authority: declared ? AUTHORITY.AUTHORITATIVE : AUTHORITY.DERIVED,
    completeness: 1 - (invalid / Math.max(1, features.length)),
    agency: agency.trim() || 'Uploaded file (agency not stated)',
    acquired: acquired.trim() || null,
    resolution: `${features.length} features`,
    temporal: 'As supplied in the file',
    crs: 'EPSG:4326',
    validation: 'schema-checked',
    updatedAt: new Date().toISOString(),
    license: license.trim() || 'License not stated',
    note: declared
      ? 'Registered from an upload that names an agency and an acquisition date. Geometry was schema-checked, not surveyed by UrbanReality.'
      : 'Registered as Derived. Add the source agency and acquisition date before this layer is treated as authoritative.',
    featureCount: features.length,
  };
  if (slot === 'wards') warnings.push('Ward features whose centroid falls outside a city ring in the active pack are dropped from the model.');
  return { ok: true, errors, warnings, record, geojson: fc };
}

export function registerUpload(slot, record, geojson = null) {
  uploads.set(slot, record);
  if (slot === 'wards' && geojson) boundaries = geojson;
  revision += 1;
  return { revision, record };
}
