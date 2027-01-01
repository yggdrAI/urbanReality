/**
 * Causal relationship lifecycle: HYPOTHESIS → SUPPORTED → VALIDATED → MONITORED → RETIRED.
 * A promotion needs a named reviewer and the evidence the active methodology requires.
 * Evidence is counted from recorded event evaluations, never typed in.
 */
const KEY = 'ur-causal-v1';

export const CAUSAL_STATUS = Object.freeze(['HYPOTHESIS', 'SUPPORTED', 'VALIDATED', 'MONITORED', 'RETIRED']);

export const CAUSAL_BASE = Object.freeze([
  { id: 'CR-0001', cause: 'Heavy rainfall', effect: 'Drainage overload', mechanism: 'Storm intensity exceeds drain capacity', stage: 'flood' },
  { id: 'CR-0002', cause: 'Drainage overload', effect: 'Flood exposure', mechanism: 'Ponding where runoff exceeds capacity', stage: 'flood' },
  { id: 'CR-0003', cause: 'Flood exposure', effect: 'Road accessibility reduction', mechanism: 'Flooded arterials lose capacity', stage: 'roads' },
  { id: 'CR-0004', cause: 'Road accessibility reduction', effect: 'Longer emergency travel', mechanism: 'BPR delay on remaining capacity', stage: 'emergency' },
  { id: 'CR-0005', cause: 'Road accessibility reduction', effect: 'Higher AQI exposure', mechanism: 'More vehicle-hours raise the modeled traffic share of PM', stage: null },
]);

/**
 * Methodology v1. The counts are review policy, not physics; a region may
 * register its own and every transition records which one was applied.
 */
export const DEFAULT_METHOD = Object.freeze({
  id: 'UR-CAUSAL-METHOD-1',
  supported: {
    minEvents: 1,
    rationale: 'One registered event where the linked stage was observed and met its pre-declared criterion shows the relation can be observed at all.',
  },
  validated: {
    minEvents: 3,
    minDistinctYears: 2,
    rationale: 'Several events across more than one year guard against a single storm or a single season fitting by chance.',
  },
  monitored: { rationale: 'Only a validated relation is monitored; a later failing event is recorded against it.' },
  retired: { rationale: 'Any status may be retired with a written reason, for example a disproving event or a model replaced.' },
});

let method = DEFAULT_METHOD;
let state = {};
const listeners = new Set();

function load() {
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && typeof raw === 'object') {
      state = raw.state || {};
      if (raw.method?.id) method = raw.method;
    }
  } catch { /* private mode */ }
}
function save() {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify({ state, method })); } catch { /* quota */ }
}
function emit() {
  for (const fn of listeners) { try { fn(); } catch { /* isolate */ } }
}
load();

export function subscribeCausal(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function activeMethod() {
  return method;
}

export function registerMethod(next, author) {
  if (!next?.id || !String(author || '').trim()) return { ok: false, errors: ['A methodology needs an id and an author.'] };
  method = { ...next, author: author.trim(), registeredAt: new Date().toISOString() };
  save();
  emit();
  return { ok: true, method };
}

/** Evaluations whose linked stage was observed and met a declared criterion. */
export function supportingEvidence(rel, evaluations, eventsById) {
  if (!rel.stage) return [];
  return evaluations.filter((ev) => ev.stages?.some((s) => s.id === rel.stage && s.observed && s.met === true))
    .map((ev) => ({ evaluationId: ev.id, eventId: ev.eventId, year: new Date(eventsById.get(ev.eventId)?.occurredAt || ev.at).getFullYear() }));
}

export function causalRegistry(evaluations = [], events = []) {
  const byId = new Map(events.map((e) => [e.id, e]));
  return CAUSAL_BASE.map((rel) => {
    const s = state[rel.id] || { status: 'HYPOTHESIS', history: [] };
    const evidence = supportingEvidence(rel, evaluations, byId);
    return { ...rel, status: s.status, history: s.history, evidence, reviewedAt: s.history.at(-1)?.at || null, reviewer: s.history.at(-1)?.by || null };
  });
}

export function requirementFor(rel, target) {
  if (target === 'SUPPORTED') return `≥ ${method.supported.minEvents} supporting event evaluation(s). ${method.supported.rationale}`;
  if (target === 'VALIDATED') return `≥ ${method.validated.minEvents} supporting evaluations across ≥ ${method.validated.minDistinctYears} years. ${method.validated.rationale}`;
  if (target === 'MONITORED') return method.monitored.rationale;
  if (target === 'RETIRED') return method.retired.rationale;
  return '';
}

export function transitionCausal(id, target, { by, reason } = {}, evaluations = [], events = []) {
  const rel = causalRegistry(evaluations, events).find((r) => r.id === id);
  if (!rel) return { ok: false, errors: ['Unknown relationship.'] };
  const who = String(by || '').trim();
  if (!who) return { ok: false, errors: ['A status change needs a named reviewer.'] };
  if (!rel.stage && target !== 'RETIRED') return { ok: false, errors: ['No observable stage is linked to this relationship, so no event can support it.'] };
  const years = new Set(rel.evidence.map((e) => e.year));
  const order = CAUSAL_STATUS.indexOf(rel.status);
  if (target === 'SUPPORTED' && !(order === 0 && rel.evidence.length >= method.supported.minEvents)) {
    return { ok: false, errors: [`Needs ${requirementFor(rel, 'SUPPORTED')} Found ${rel.evidence.length}.`] };
  }
  if (target === 'VALIDATED' && !(rel.status === 'SUPPORTED' && rel.evidence.length >= method.validated.minEvents && years.size >= method.validated.minDistinctYears)) {
    return { ok: false, errors: [`Needs SUPPORTED status and ${requirementFor(rel, 'VALIDATED')} Found ${rel.evidence.length} across ${years.size} year(s).`] };
  }
  if (target === 'MONITORED' && rel.status !== 'VALIDATED') return { ok: false, errors: ['Only a validated relationship can move to monitored.'] };
  if (target === 'RETIRED' && !String(reason || '').trim()) return { ok: false, errors: ['Retiring a relationship needs a written reason.'] };
  if (!CAUSAL_STATUS.includes(target)) return { ok: false, errors: ['Unknown status.'] };
  const prev = state[id] || { status: 'HYPOTHESIS', history: [] };
  state[id] = {
    status: target,
    history: [...prev.history, { from: prev.status, to: target, by: who, reason: reason || null, method: method.id, evidence: rel.evidence.map((e) => e.evaluationId), at: new Date().toISOString() }],
  };
  save();
  emit();
  return { ok: true };
}

export function clearCausalForTests() {
  state = {};
  method = DEFAULT_METHOD;
  save();
}
