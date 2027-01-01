/**
 * Data acquisition plan. Each gap carries what an authoritative file must contain
 * and a request status. A request is closed only by registering the file.
 */
const KEY = 'ur-data-requests-v1';

export const REQUEST_STATUS = Object.freeze(['NOT REQUESTED', 'REQUESTED', 'RECEIVED', 'DECLINED']);

export const DATASET_SPECS = Object.freeze({
  wards: { required: 'Authoritative ward boundary GIS', authority: 'Municipal corporation GIS cell', fields: ['ward_id', 'ward_name', 'zone', 'valid_from', 'geometry (Polygon)'], temporal: 'Current delimitation', format: 'GeoJSON or Shapefile, EPSG:4326 or stated CRS' },
  boundary: { required: 'Administrative boundary extract', authority: 'State revenue department', fields: ['admin_id', 'name', 'level', 'geometry (Polygon)'], temporal: 'Current', format: 'GeoJSON or Shapefile' },
  roads: { required: 'Road centreline network', authority: 'PWD or municipal roads department', fields: ['road_id', 'name', 'class', 'lanes', 'one_way', 'geometry (LineString)'], temporal: 'Current', format: 'GeoJSON or Shapefile' },
  drainage: { required: 'Authoritative storm-drain GIS', authority: 'I&FC department or DJB', fields: ['drain_id', 'name', 'type', 'design_capacity_m3s', 'invert_level', 'geometry (LineString)'], temporal: 'Current, with last desilting date', format: 'GeoJSON or Shapefile' },
  buildings: { required: 'Building footprints with height or floors', authority: 'Municipal property tax / building permission GIS', fields: ['building_id', 'use', 'floors or height_m', 'geometry (Polygon)'], temporal: 'Within 3 years', format: 'GeoJSON or GeoPackage' },
  hospitals: { required: 'Health facility registry with beds', authority: 'State health department', fields: ['facility_id', 'name', 'type', 'beds', 'icu_beds', 'lat', 'lng'], temporal: 'Current', format: 'CSV or GeoJSON' },
  evacuation: { required: 'Evacuation routes and shelters', authority: 'District disaster management authority', fields: ['route_id', 'from', 'to', 'shelter_id', 'geometry (LineString)'], temporal: 'Current disaster-management plan', format: 'GeoJSON' },
  schools: { required: 'School registry with enrolment', authority: 'Education department (UDISE+)', fields: ['udise_code', 'name', 'enrolment', 'lat', 'lng'], temporal: 'Latest academic year', format: 'CSV or GeoJSON' },
  population: { required: 'Ward-level population table', authority: 'Census directorate', fields: ['ward_id', 'population', 'households', 'census_year'], temporal: 'Latest census or official projection', format: 'CSV joined to ward_id' },
  stations: { required: 'Air-quality station feed', authority: 'CPCB / state pollution control board', fields: ['station_id', 'lat', 'lng', 'pm25', 'timestamp'], temporal: 'Hourly', format: 'API or CSV' },
  rainfall: { required: 'Rainfall observations', authority: 'IMD', fields: ['station_id or grid_id', 'timestamp', 'rainfall_mm'], temporal: 'Hourly for event windows', format: 'CSV' },
  landuse: { required: 'Land-use map', authority: 'Development authority master-plan GIS', fields: ['landuse_code', 'geometry (Polygon)'], temporal: 'Current master plan', format: 'GeoJSON or Shapefile' },
});

let requests = {};
const listeners = new Set();

function load() {
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && typeof raw === 'object') requests = raw;
  } catch { /* private mode */ }
}
function save() {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(requests)); } catch { /* quota */ }
}
function emit() {
  for (const fn of listeners) { try { fn(); } catch { /* isolate */ } }
}
load();

export function subscribeRequests(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getRequest(slot) {
  return requests[slot] || { status: 'NOT REQUESTED' };
}

export function updateRequest(slot, patch = {}) {
  if (!DATASET_SPECS[slot]) return { ok: false, errors: ['Unknown dataset.'] };
  const status = patch.status || getRequest(slot).status;
  if (!REQUEST_STATUS.includes(status)) return { ok: false, errors: ['Unknown status.'] };
  if (status !== 'NOT REQUESTED' && !String(patch.requestedFrom ?? getRequest(slot).requestedFrom ?? '').trim()) {
    return { ok: false, errors: ['Name the authority the dataset was requested from.'] };
  }
  requests[slot] = { ...getRequest(slot), ...patch, status, updatedAt: new Date().toISOString() };
  save();
  emit();
  return { ok: true, request: requests[slot] };
}

export function requestLetter(gap, req, { regionName = 'Delhi NCR', requestedBy = 'Planning Department' } = {}) {
  const spec = DATASET_SPECS[gap.id];
  if (!spec) return '';
  return [
    'DATA REQUEST',
    '',
    `Dataset: ${spec.required}`,
    `Requested from: ${req.requestedFrom || spec.authority}`,
    `Requested by: ${req.requestedBy || requestedBy}`,
    `Date: ${req.requestedAt || new Date().toISOString().slice(0, 10)}`,
    '',
    'Required fields:',
    ...spec.fields.map((f) => `- ${f}`),
    '',
    `Spatial extent: ${regionName}`,
    `Temporal requirement: ${spec.temporal}`,
    `Format: ${spec.format}`,
    'Metadata: issuing agency, acquisition date, licence, coordinate reference system.',
    '',
    `Current status in UrbanReality: ${gap.authority}`,
    `Purpose: ${gap.workflows.join(', ')}`,
    `Workflows this dataset unblocks: ${gap.workflows.length}`,
  ].join('\n');
}

export function clearRequestsForTests() {
  requests = {};
  save();
}
