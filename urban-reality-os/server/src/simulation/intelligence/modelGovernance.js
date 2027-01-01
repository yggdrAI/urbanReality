/**
 * Model change control. Observed error never retrains a model automatically.
 * A change moves stage by stage with a named reviewer. The production swap is
 * a code release, so this build cannot complete the last stage by itself.
 */
const KEY = 'ur-model-changes-v1';

export const MODEL_REGISTRY = Object.freeze([
  { id: 'flood', label: 'Flood / drainage model', version: 'v1', status: 'In use · not validated against an observed event', artifact: 'zoneModel.js rational method' },
]);

export const CHANGE_STAGES = Object.freeze([
  { id: 'OBSERVED_ERROR', label: 'Observed error', needs: 'An evaluation of a registered event.' },
  { id: 'MODEL_EVALUATION', label: 'Model evaluation', needs: 'A written finding on what the error shows.' },
  { id: 'ENGINEER_REVIEW', label: 'Engineer reviews', needs: 'A named engineer.' },
  { id: 'TRAINING_DATA_UPDATED', label: 'Training dataset updated', needs: 'A reference to the dataset version that was changed.' },
  { id: 'CANDIDATE_MODEL', label: 'Candidate model', needs: 'A reference to the candidate artifact (commit or tag).' },
  { id: 'OFFLINE_VALIDATION', label: 'Offline validation', needs: 'An evaluation id for the candidate on held-out events.' },
  { id: 'APPROVAL', label: 'Approval', needs: 'An approver who is not the reviewing engineer.' },
  { id: 'PRODUCTION', label: 'Production', needs: 'A code release. This build cannot load a new model artifact.' },
]);

let changes = [];
const listeners = new Set();

function load() {
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (Array.isArray(raw)) changes = raw;
  } catch { /* private mode */ }
}
function save() {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(changes)); } catch { /* quota */ }
}
function emit() {
  for (const fn of listeners) { try { fn(); } catch { /* isolate */ } }
}
load();

export function subscribeModelChanges(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function listModelChanges() {
  return changes;
}

export function openModelChange({ modelId = 'flood', evaluationId, openedBy } = {}) {
  if (!evaluationId) return { ok: false, errors: ['A change request starts from an evaluation of a registered event.'] };
  if (!String(openedBy || '').trim()) return { ok: false, errors: ['Name who is opening the request.'] };
  const max = changes.reduce((m, c) => Math.max(m, Number(String(c.id).replace(/\D/g, '')) || 0), 0);
  const rec = {
    id: `MCR-${String(max + 1).padStart(4, '0')}`,
    modelId,
    fromVersion: MODEL_REGISTRY.find((m) => m.id === modelId)?.version || null,
    stage: 'OBSERVED_ERROR',
    history: [{ stage: 'OBSERVED_ERROR', by: openedBy.trim(), evidence: evaluationId, at: new Date().toISOString() }],
  };
  changes = [rec, ...changes];
  save();
  emit();
  return { ok: true, change: rec };
}

export function advanceModelChange(id, { by, evidence } = {}) {
  const rec = changes.find((c) => c.id === id);
  if (!rec) return { ok: false, errors: ['Unknown change request.'] };
  const i = CHANGE_STAGES.findIndex((s) => s.id === rec.stage);
  const next = CHANGE_STAGES[i + 1];
  if (!next) return { ok: false, errors: ['Already at the last stage.'] };
  if (next.id === 'PRODUCTION') return { ok: false, errors: [next.needs] };
  const who = String(by || '').trim();
  const ref = String(evidence || '').trim();
  if (!who) return { ok: false, errors: [`${next.label} needs a named person.`] };
  if (!ref) return { ok: false, errors: [`${next.label} needs: ${next.needs}`] };
  if (next.id === 'APPROVAL') {
    const engineer = rec.history.find((h) => h.stage === 'ENGINEER_REVIEW')?.by;
    if (engineer && engineer.toLowerCase() === who.toLowerCase()) return { ok: false, errors: ['The approver must be a different person from the reviewing engineer.'] };
  }
  rec.stage = next.id;
  rec.history.push({ stage: next.id, by: who, evidence: ref, at: new Date().toISOString() });
  save();
  emit();
  return { ok: true, change: rec };
}

export function clearModelChangesForTests() {
  changes = [];
  save();
}
