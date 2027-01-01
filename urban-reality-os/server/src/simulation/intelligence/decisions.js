/**
 * Decision records — institutional memory for proposals that were filed,
 * approved, or later observed. Nothing here is seeded with example projects.
 */
import EventBus from '../../core/EventBus.js';

const KEY = 'ur-decision-records-v1';
export const LIFECYCLE = Object.freeze(['IDENTIFY', 'ANALYZE', 'SIMULATE', 'APPROVE', 'BUDGET', 'IMPLEMENT', 'MONITOR', 'EVALUATE']);

let records = [];
let seq = 0;
let installed = false;
const listeners = new Set();

function emit() {
  for (const fn of listeners) {
    try { fn(); } catch { /* isolate */ }
  }
}

export function subscribeDecisions(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function load() {
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (Array.isArray(raw)) {
      records = raw;
      seq = raw.reduce((m, r) => Math.max(m, Number(String(r.id).split('-').pop()) || 0), 0);
    }
  } catch { /* private mode */ }
}

function save() {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(records.slice(0, 200)));
  } catch { /* quota */ }
}

load();

function nextId() {
  seq += 1;
  return `UR-${new Date().getFullYear()}-${String(seq).padStart(5, '0')}`;
}

export function listDecisions() {
  return records;
}

export function getDecision(id) {
  return records.find((r) => r.id === id) || null;
}

export function fileDecision(input = {}) {
  const rec = {
    id: nextId(),
    at: new Date().toISOString(),
    question: input.question || input.title || 'Untitled decision',
    requester: input.requester || 'Workspace',
    region: input.region || null,
    scenario: input.scenario || null,
    dataSnapshotAt: input.dataSnapshotAt || null,
    models: input.models || [],
    proposalId: input.proposalId || null,
    title: input.title || input.question || 'Untitled',
    summary: input.summary || '',
    impacts: Array.isArray(input.impacts) ? input.impacts.slice(0, 8) : [],
    evidence: Array.isArray(input.evidence) ? input.evidence.slice(0, 8) : [],
    status: input.status || 'FILED',
    officer: input.officer || null,
    stage: input.stage || 'SIMULATE',
    observed: null,
    error: null,
  };
  records = [rec, ...records].slice(0, 200);
  save();
  emit();
  return rec;
}

export function setStage(id, stage) {
  if (!LIFECYCLE.includes(stage)) return null;
  const rec = getDecision(id);
  if (!rec) return null;
  rec.stage = stage;
  if (stage === 'APPROVE') rec.status = rec.status === 'REJECTED' ? rec.status : 'APPROVED';
  save();
  emit();
  return rec;
}

/** Record what was later measured. Model error is predicted − observed, in the same units the officer entered. */
export function recordObservation(id, { metric, predicted, observed, note, officer, travelImpact, cost, observedAt, source } = {}) {
  const rec = getDecision(id);
  if (!rec) return null;
  const pred = Number(predicted);
  const obs = Number(observed);
  rec.observed = {
    metric: metric || 'flood exposure',
    predicted: Number.isFinite(pred) ? pred : null,
    observed: Number.isFinite(obs) ? obs : null,
    travelImpact: travelImpact === '' || travelImpact == null ? null : Number(travelImpact),
    cost: cost === '' || cost == null ? null : Number(cost),
    observedAt: observedAt || null,
    source: source || '',
    note: note || '',
    at: new Date().toISOString(),
  };
  rec.error = Number.isFinite(pred) && Number.isFinite(obs) ? pred - obs : null;
  rec.officer = officer || rec.officer;
  rec.status = 'OBSERVED';
  rec.stage = 'EVALUATE';
  save();
  emit();
  return rec;
}

/**
 * Decision value: observed change per ₹ crore, in the units the officer entered.
 * Null until predicted, observed, and cost all exist.
 */
export function decisionValue(rec) {
  const o = rec?.observed;
  if (!o || !Number.isFinite(o.predicted) || !Number.isFinite(o.observed) || !Number.isFinite(o.cost) || o.cost <= 0) return null;
  const sameDirection = o.observed !== 0 && Math.sign(o.observed) === Math.sign(o.predicted);
  return {
    predictedPerCr: o.predicted / o.cost,
    observedPerCr: o.observed / o.cost,
    realisedShare: o.predicted !== 0 ? o.observed / o.predicted : null,
    outcome: sameDirection ? 'Observed change in the predicted direction' : 'No observed change in the predicted direction',
    metric: o.metric,
    costCr: o.cost,
  };
}

export function decisionFromProposal(proposal, status) {
  if (!proposal) return null;
  return fileDecision({
    question: proposal.intent?.query || proposal.title,
    title: proposal.title,
    summary: proposal.description,
    proposalId: proposal.proposalId,
    requester: 'Planning workspace',
    status,
    stage: status === 'APPROVED' ? 'APPROVE' : 'SIMULATE',
    models: [...new Set((proposal.evidence || []).map((e) => e.model || e.source).filter(Boolean))].slice(0, 6),
    impacts: proposal.expectedImpacts || [],
    evidence: proposal.evidence || [],
    scenario: proposal.analysis?.kind || null,
    dataSnapshotAt: new Date().toISOString(),
  });
}

export function installDecisionCapture() {
  if (installed) return;
  installed = true;
  EventBus.on('ai:proposal-applied', (p) => decisionFromProposal(p, 'APPROVED'));
  EventBus.on('ai:proposal-rejected', (p) => {
    if (p?.rejectReason === 'Informational only') return;
    decisionFromProposal(p, 'REJECTED');
  });
}

export function briefText(rec, { regionName = 'Delhi NCR' } = {}) {
  if (!rec) return '';
  const impactLines = (rec.impacts || []).map((i) => `- ${i.metric || i.label}: ${i.label || i.value}`).join('\n') || '- None recorded';
  const sources = (rec.evidence || []).map((e) => `- ${e.label || e.source} (${e.claim || e.kind || 'unclassified'}) — ${e.source || ''}`).join('\n') || '- None recorded';
  const value = decisionValue(rec);
  const obs = rec.observed
    ? [
      `Observed ${rec.observed.metric}: ${rec.observed.observed}`,
      `Predicted: ${rec.observed.predicted}`,
      `Model error (predicted − observed): ${rec.error}`,
      value ? `Decision value: ${value.observedPerCr.toFixed(2)} per ₹ Cr observed vs ${value.predictedPerCr.toFixed(2)} predicted (cost ₹${value.costCr} Cr). ${value.outcome}.` : 'Decision value: needs an observed cost.',
      rec.observed.source ? `Source: ${rec.observed.source}${rec.observed.observedAt ? ` (${rec.observed.observedAt})` : ''}` : 'Source: not stated',
    ].join('\n')
    : 'No observation has been filed. This brief does not invent an outcome.';
  return [
    'URBANREALITY',
    'PLANNING DECISION BRIEF',
    '',
    `Decision: ${rec.id}`,
    `Status: ${rec.status}`,
    `Stage: ${rec.stage}`,
    `Region: ${rec.region || regionName}`,
    `Filed: ${rec.at}`,
    '',
    'Question',
    rec.question,
    '',
    'Summary',
    rec.summary || rec.title,
    '',
    'Modeled impacts',
    impactLines,
    '',
    'Data sources',
    sources,
    '',
    'Uncertainty',
    'Point estimates from the zone model are not physical measurements. Screening layers (roads, drainage, facility coordinates) are not authoritative GIS. Numeric ranges are omitted where the pack has no calibrated error.',
    '',
    'After implementation',
    obs,
    '',
    `Officer: ${rec.officer || '—'}`,
    'Approval: this document records the workspace status above. It is not itself an administrative order.',
  ].join('\n');
}
