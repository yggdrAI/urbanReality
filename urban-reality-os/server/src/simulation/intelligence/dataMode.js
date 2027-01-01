/**
 * Run modes.
 * production     — live services are called; failures show as degraded.
 * validation     — no live calls; runs on a frozen, hashed data snapshot.
 * demonstration  — no live calls; screening reference data, labelled as such.
 */
import { canonicalJSON, sha256Hex } from './events.js';

const KEY = 'ur-data-mode-v1';

export const MODES = Object.freeze({
  production: { label: 'Production', live: true, note: 'Live services are called. A failed service is shown as degraded.' },
  validation: { label: 'Validation', live: false, note: 'Live services are not called. Runs on a frozen, hashed snapshot of registered layers and events.' },
  demonstration: { label: 'Demonstration', live: false, note: 'Live services are not called. Uses screening reference data. Not validated, not live.' },
});

let mode = 'production';
let snapshot = null;
const listeners = new Set();

function load() {
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw?.mode && MODES[raw.mode]) mode = raw.mode;
    if (raw?.snapshot?.hash) snapshot = raw.snapshot;
  } catch { /* private mode */ }
}
function save() {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify({ mode, snapshot })); } catch { /* quota */ }
}
function emit() {
  for (const fn of listeners) { try { fn(mode); } catch { /* isolate */ } }
}
load();
if (mode === 'validation' && !snapshot) mode = 'production';

export function getMode() {
  return mode;
}

export function getSnapshotManifest() {
  return snapshot;
}

export function subscribeMode(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function manifestBody({ layers = [], events = [] }) {
  return {
    layers: layers.map((l) => ({ id: l.id, authority: l.authority, agency: l.agency || null, acquired: l.acquired || null, completeness: l.completeness })),
    events: events.map((e) => ({ id: e.id, hash: e.hash })),
  };
}

export async function freezeSnapshot(state, by) {
  const body = manifestBody(state);
  const hash = await sha256Hex(canonicalJSON(body));
  snapshot = { ...body, hash, createdAt: new Date().toISOString(), by: String(by || '').trim() || null };
  save();
  emit();
  return snapshot;
}

export async function snapshotMatches(state) {
  if (!snapshot) return false;
  return (await sha256Hex(canonicalJSON(manifestBody(state)))) === snapshot.hash;
}

export function setMode(next) {
  if (!MODES[next]) return { ok: false, errors: ['Unknown mode.'] };
  if (next === 'validation' && !snapshot) return { ok: false, errors: ['Freeze a data snapshot before entering validation mode.'] };
  mode = next;
  save();
  emit();
  return { ok: true, mode };
}

export function resetModeForTests() {
  mode = 'production';
  snapshot = null;
  save();
}
