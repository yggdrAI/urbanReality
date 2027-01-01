/**
 * Historical event registry. A registered event is an immutable snapshot:
 * corrections are a new event that names the one it supersedes.
 * Evaluations are stored separately and reference the snapshot hash.
 */
import { pointInGeometry } from './geo.js';

const EVENT_KEY = 'ur-events-v2';
const EVAL_KEY = 'ur-evaluations-v1';

export const REPLAY_HOURS = Object.freeze([-24, -18, -12, -6, 0, 6, 12]);

let events = [];
let evaluations = [];
const listeners = new Set();

function load() {
  try {
    if (typeof localStorage === 'undefined') return;
    const e = JSON.parse(localStorage.getItem(EVENT_KEY) || 'null');
    const v = JSON.parse(localStorage.getItem(EVAL_KEY) || 'null');
    if (Array.isArray(e)) events = e.map(deepFreeze);
    if (Array.isArray(v)) evaluations = v;
  } catch { /* private mode */ }
}

function save() {
  try {
    if (typeof localStorage === 'undefined') return null;
    localStorage.setItem(EVENT_KEY, JSON.stringify(events));
    localStorage.setItem(EVAL_KEY, JSON.stringify(evaluations));
    return null;
  } catch (e) {
    return `Stored for this session only: browser storage refused the snapshot (${e?.name || 'quota'}).`;
  }
}

function emit() {
  for (const fn of listeners) {
    try { fn(); } catch { /* isolate */ }
  }
}

load();

export function subscribeEvents(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

export function canonicalJSON(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJSON(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export async function sha256Hex(text) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('SHA-256 is unavailable in this runtime.');
  const buf = await subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function parseGeo(text, label, errors, { required = false } = {}) {
  const raw = typeof text === 'string' ? text.trim() : text;
  if (!raw) {
    if (required) errors.push(`${label} is required.`);
    return null;
  }
  let json;
  try { json = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) {
    errors.push(`${label} is not valid JSON: ${e.message}`);
    return null;
  }
  const crs = json.crs?.properties?.name || json.crs?.name;
  if (crs && !/4326|CRS84/i.test(String(crs))) {
    errors.push(`${label} uses ${crs}. Reproject to EPSG:4326.`);
    return null;
  }
  const features = json.type === 'FeatureCollection' ? json.features : json.type === 'Feature' ? [json] : [{ type: 'Feature', geometry: json, properties: {} }];
  const polys = (features || []).filter((f) => f?.geometry && (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon'));
  if (!polys.length) {
    errors.push(`${label} must contain at least one Polygon or MultiPolygon.`);
    return null;
  }
  return { type: 'FeatureCollection', features: polys.map((f) => ({ type: 'Feature', geometry: f.geometry, properties: f.properties || {} })) };
}

/** "hour,mm/hr" per line. Hours are offsets from T0. */
export function parseRainfallSeries(text) {
  const errors = [];
  const series = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const [h, v] = t.split(/[,\t;]/).map((s) => Number(String(s).trim()));
    if (!Number.isFinite(h) || !Number.isFinite(v) || v < 0) {
      errors.push(`Rainfall line “${t}” is not “hour,mm/hr”.`);
      continue;
    }
    series.push({ hour: h, mmHr: v });
  }
  series.sort((a, b) => a.hour - b.hour);
  return { series, errors };
}

/** "hour|what was known" per line. */
export function parseKnownNotes(text) {
  const notes = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const i = line.indexOf('|');
    if (i < 0) continue;
    const hour = Number(line.slice(0, i).trim());
    const note = line.slice(i + 1).trim();
    if (Number.isFinite(hour) && note) notes.push({ hour, note });
  }
  return notes;
}

const num = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));

function nextId() {
  const max = events.reduce((m, e) => Math.max(m, Number(String(e.id).replace(/\D/g, '')) || 0), 0);
  return `EVENT-${String(max + 1).padStart(4, '0')}`;
}

/**
 * Register a real event. Required: name, agency, T0, geographic area, and a
 * rainfall dataset with at least one observation. Accuracy is never entered —
 * it is computed from observations. Acceptance criteria must be declared here,
 * before the model is scored.
 */
export async function registerEvent(input = {}) {
  const errors = [];
  const name = String(input.name || '').trim();
  const agency = String(input.agency || '').trim();
  const occurredAt = String(input.occurredAt || '').trim();
  if (!name) errors.push('Event name is required.');
  if (!agency) errors.push('Reporting agency is required.');
  if (!occurredAt || Number.isNaN(Date.parse(occurredAt))) errors.push('Event date (T0) must be a date, e.g. 2023-07-13 or 2023-07-13T06:00.');
  const area = parseGeo(input.areaGeoJSON, 'Geographic area', errors, { required: true });
  const extent = parseGeo(input.floodExtentGeoJSON, 'Observed flood extent', errors);
  const rain = parseRainfallSeries(input.rainfallSeries);
  errors.push(...rain.errors);
  if (!rain.series.length) errors.push('At least one rainfall observation (hour,mm/hr) is required.');
  const rainfallDataset = String(input.rainfallDataset || '').trim();
  if (!rainfallDataset) errors.push('Name the rainfall dataset (station or grid product and agency).');
  if (extent && !String(input.floodExtentSource || '').trim()) errors.push('Name the source of the observed flood extent.');
  const closures = String(input.roadClosures || '').split(/\r?\n|,/).map((s) => s.trim()).filter(Boolean);
  if (closures.length && !String(input.roadClosureSource || '').trim()) errors.push('Name the source of the road-closure list.');
  const populationAffected = num(input.populationAffected);
  if (populationAffected != null && !String(input.populationSource || '').trim()) errors.push('Name the source of the affected-population figure.');
  const emergencyMinutes = num(input.emergencyMinutes);
  const trafficDelayPct = num(input.trafficDelayPct);
  const observedAtHour = num(input.observedAtHour) ?? 0;
  if (!REPLAY_HOURS.includes(observedAtHour)) errors.push('Observation time must be one of T−24, −18, −12, −6, 0, +6, +12.');
  if (errors.length) return { ok: false, errors };

  const criteria = {
    iouMin: num(input.criteria?.iouMin),
    popErrorMaxPct: num(input.criteria?.popErrorMaxPct),
    roadRecallMin: num(input.criteria?.roadRecallMin),
    emergencyErrorMaxMin: num(input.criteria?.emergencyErrorMaxMin),
    declaredBy: String(input.criteria?.declaredBy || '').trim() || null,
  };

  const body = {
    id: nextId(),
    name,
    agency,
    occurredAt,
    supersedes: String(input.supersedes || '').trim() || null,
    area,
    rainfall: { dataset: rainfallDataset, series: rain.series },
    observed: {
      dataset: String(input.observedDataset || '').trim() || null,
      atHour: observedAtHour,
      floodExtent: extent,
      floodExtentSource: String(input.floodExtentSource || '').trim() || null,
      roadClosures: closures,
      roadClosureSource: String(input.roadClosureSource || '').trim() || null,
      populationAffected,
      populationSource: String(input.populationSource || '').trim() || null,
      emergencyMinutes,
      trafficDelayPct,
    },
    known: parseKnownNotes(input.knownNotes),
    criteria,
    sourceFiles: (input.sourceFiles || []).map((f) => ({ name: String(f.name), size: Number(f.size) || 0, sha256: String(f.sha256 || '') })),
    registeredAt: new Date().toISOString(),
    registeredBy: String(input.registeredBy || '').trim() || null,
  };
  const hash = await sha256Hex(canonicalJSON(body));
  const rec = deepFreeze({ ...body, hash });
  events = [rec, ...events];
  const warning = save();
  emit();
  return { ok: true, event: rec, warning };
}

export function listEvents() {
  return events;
}

export function getEvent(id) {
  return events.find((e) => e.id === id) || null;
}

export async function verifyEvent(rec) {
  if (!rec) return false;
  const { hash, ...body } = rec;
  return (await sha256Hex(canonicalJSON(body))) === hash;
}

export function recordEvaluation(evaluation) {
  const max = evaluations.reduce((m, e) => Math.max(m, Number(String(e.id).replace(/\D/g, '')) || 0), 0);
  const rec = { ...evaluation, id: `EVAL-${String(max + 1).padStart(4, '0')}`, at: new Date().toISOString() };
  evaluations = [rec, ...evaluations];
  save();
  emit();
  return rec;
}

export function listEvaluations(eventId = null) {
  return eventId ? evaluations.filter((e) => e.eventId === eventId) : evaluations;
}

export function rainfallAt(event, hour) {
  const s = event?.rainfall?.series || [];
  return s.find((r) => r.hour === hour) || null;
}

export function areaContains(event, p) {
  return (event?.area?.features || []).some((f) => pointInGeometry(p, f.geometry));
}

export function clearEventsForTests() {
  events = [];
  evaluations = [];
  save();
}
