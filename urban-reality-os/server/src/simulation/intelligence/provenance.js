/**
 * Data provenance + confidence model shared by every intelligence engine.
 *
 * Every number the platform shows must be traceable to one of these kinds.
 * Nothing modeled may be presented as observed, and nothing stale as live.
 */

/** How a sentence is allowed to be read. Reference data is Unknown, never Observed. */
export const CLAIM = Object.freeze({
  OBSERVED: 'observed',
  DERIVED: 'derived',
  PREDICTED: 'predicted',
  SIMULATED: 'simulated',
  UNKNOWN: 'unknown',
});

export const CLAIM_LABEL = Object.freeze({
  observed: 'Observed',
  derived: 'Derived',
  predicted: 'Predicted',
  simulated: 'Simulated',
  unknown: 'Unknown — not an official measurement',
});

export function claimForKind(kind) {
  if (kind === DATA_KINDS.LIVE || kind === DATA_KINDS.OBSERVED) return CLAIM.OBSERVED;
  if (kind === DATA_KINDS.FORECAST) return CLAIM.PREDICTED;
  if (kind === DATA_KINDS.SIMULATED) return CLAIM.SIMULATED;
  if (kind === DATA_KINDS.MODELED) return CLAIM.DERIVED;
  return CLAIM.UNKNOWN;
}

export const DATA_KINDS = Object.freeze({
  LIVE: 'live',             // real-time observation feed (CPCB, CAMS nowcast)
  OBSERVED: 'observed',     // historical measurement / authoritative dataset
  FORECAST: 'forecast',     // validated statistical / ML forecast
  REFERENCE: 'reference',   // curated public reference data (approximate coordinates)
  MODELED: 'modeled',       // planning-grade mechanistic model with stated assumptions
  SIMULATED: 'simulated',   // in-sim entities created by the user / city game
  UNAVAILABLE: 'unavailable',
});

export const CONFIDENCE = Object.freeze({
  HIGH: 'high',
  MEDIUM: 'medium',
  LOW: 'low',
  NONE: 'none',
});

export const FRESHNESS = Object.freeze({
  LIVE: 'LIVE',
  RECENT: 'RECENT',
  DELAYED: 'DELAYED',
  STALE: 'STALE',
  STATIC: 'STATIC',
  UNKNOWN: 'UNKNOWN',
});

const DEFAULT_CONFIDENCE_BY_KIND = {
  [DATA_KINDS.LIVE]: CONFIDENCE.HIGH,
  [DATA_KINDS.OBSERVED]: CONFIDENCE.HIGH,
  [DATA_KINDS.FORECAST]: CONFIDENCE.MEDIUM,
  [DATA_KINDS.REFERENCE]: CONFIDENCE.MEDIUM,
  [DATA_KINDS.MODELED]: CONFIDENCE.LOW,
  [DATA_KINDS.SIMULATED]: CONFIDENCE.MEDIUM,
  [DATA_KINDS.UNAVAILABLE]: CONFIDENCE.NONE,
};

/**
 * @param {object} p
 * @param {string} p.source          human-readable source ("CPCB via AQI API", "Zone model v1")
 * @param {string} p.kind            one of DATA_KINDS
 * @param {string|null} [p.updatedAt] ISO timestamp of the underlying observation
 * @param {number|null} [p.maxAgeMinutes] age after which data is DELAYED; 3× → STALE
 * @param {string} [p.method]         formula / model description
 * @param {string[]} [p.assumptions]
 * @param {string} [p.coverage]
 * @param {number|null} [p.completeness] 0..1
 * @param {string} [p.model]          model name/version
 * @param {string} [p.validation]     validation method
 * @param {string} [p.confidence]     override
 * @param {string} [p.layer]          map layer key for "View on map"
 * @param {string} [p.note]
 */
export function makeProvenance(p = {}) {
  const kind = Object.values(DATA_KINDS).includes(p.kind) ? p.kind : DATA_KINDS.MODELED;
  return {
    source: String(p.source || 'Unknown source'),
    kind,
    updatedAt: p.updatedAt || null,
    maxAgeMinutes: Number.isFinite(p.maxAgeMinutes) ? p.maxAgeMinutes : null,
    method: p.method || null,
    assumptions: Array.isArray(p.assumptions) ? p.assumptions.map(String) : [],
    coverage: p.coverage || null,
    completeness: Number.isFinite(p.completeness) ? p.completeness : null,
    model: p.model || null,
    validation: p.validation || null,
    confidence: p.confidence || DEFAULT_CONFIDENCE_BY_KIND[kind],
    layer: p.layer || null,
    note: p.note || null,
  };
}

export function ageMinutes(updatedAt, now = Date.now()) {
  if (!updatedAt) return null;
  const t = new Date(updatedAt).getTime();
  if (!Number.isFinite(t)) return null;
  return Math.max(0, (Number(now) - t) / 60000);
}

/**
 * Classify freshness. Static/reference/modeled data never claims to be live.
 * @returns {{ status: string, ageMinutes: number|null, label: string, warn: boolean }}
 */
export function classifyFreshness(prov, now = Date.now()) {
  if (!prov) return { status: FRESHNESS.UNKNOWN, ageMinutes: null, label: 'Unknown', warn: true };
  if (prov.kind === DATA_KINDS.UNAVAILABLE) {
    return { status: FRESHNESS.UNKNOWN, ageMinutes: null, label: 'Unavailable', warn: true };
  }
  if ([DATA_KINDS.REFERENCE, DATA_KINDS.MODELED, DATA_KINDS.SIMULATED].includes(prov.kind)) {
    return { status: FRESHNESS.STATIC, ageMinutes: null, label: kindLabel(prov.kind), warn: false };
  }
  const age = ageMinutes(prov.updatedAt, now);
  if (age == null) return { status: FRESHNESS.UNKNOWN, ageMinutes: null, label: 'Timestamp missing', warn: true };
  const max = prov.maxAgeMinutes ?? (prov.kind === DATA_KINDS.LIVE ? 90 : 60 * 24 * 30);
  if (age <= max / 3) return { status: FRESHNESS.LIVE, ageMinutes: age, label: `Updated ${formatAge(age)} ago`, warn: false };
  if (age <= max) return { status: FRESHNESS.RECENT, ageMinutes: age, label: `Updated ${formatAge(age)} ago`, warn: false };
  if (age <= max * 3) return { status: FRESHNESS.DELAYED, ageMinutes: age, label: `DATA DELAYED — last update ${formatAge(age)} ago`, warn: true };
  return { status: FRESHNESS.STALE, ageMinutes: age, label: `DATA STALE — last update ${formatAge(age)} ago`, warn: true };
}

export function formatAge(minutes) {
  if (!Number.isFinite(minutes)) return '—';
  if (minutes < 1) return '<1 min';
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const h = minutes / 60;
  if (h < 48) return `${Math.round(h)} h`;
  return `${Math.round(h / 24)} d`;
}

export function kindLabel(kind) {
  switch (kind) {
    case DATA_KINDS.LIVE: return 'Live observation';
    case DATA_KINDS.OBSERVED: return 'Observed dataset';
    case DATA_KINDS.FORECAST: return 'Validated forecast';
    case DATA_KINDS.REFERENCE: return 'Reference data (approx.)';
    case DATA_KINDS.MODELED: return 'Modeled estimate';
    case DATA_KINDS.SIMULATED: return 'Simulation entity';
    default: return 'Unavailable';
  }
}

/**
 * Combine several provenances into the weakest-link confidence.
 */
export function combineConfidence(provs = []) {
  const order = [CONFIDENCE.NONE, CONFIDENCE.LOW, CONFIDENCE.MEDIUM, CONFIDENCE.HIGH];
  let min = CONFIDENCE.HIGH;
  for (const p of provs) {
    if (!p) continue;
    if (order.indexOf(p.confidence) < order.indexOf(min)) min = p.confidence;
  }
  return provs.length ? min : CONFIDENCE.NONE;
}

/** A value bundled with its provenance. */
export function measured(value, provenance, extra = {}) {
  return { value: Number.isFinite(value) ? value : null, provenance, ...extra };
}

/**
 * Evidence item used by AI answers and panels ("Evidence / Provenance").
 */
export function evidence(id, label, prov, detail = '') {
  return {
    id,
    label,
    source: prov.source,
    kind: prov.kind,
    confidence: prov.confidence,
    updatedAt: prov.updatedAt,
    method: prov.method,
    model: prov.model,
    layer: prov.layer,
    claim: claimForKind(prov.kind),
    detail,
    available: prov.kind !== DATA_KINDS.UNAVAILABLE,
  };
}
