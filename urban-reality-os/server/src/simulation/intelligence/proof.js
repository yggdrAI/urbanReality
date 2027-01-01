/**
 * Proof layer for the flood-response slice.
 * Nothing here promotes screening data, invents accuracy, or marks a causal
 * link validated. The verified-data sentence is allowed only when every
 * required dataset has been registered as authoritative.
 */
import { AUTHORITY } from './authority.js';
import { causalRegistry } from './causal.js';

export const FLOOD_SLICE = Object.freeze([
  { id: 'boundary', label: 'Administrative boundaries', agency: 'State revenue department or MCD boundary extract' },
  { id: 'roads', label: 'Road network', agency: 'PWD or municipal road-centreline GIS' },
  { id: 'drainage', label: 'Drainage network', agency: 'I&FC or DJB storm-network extract' },
  { id: 'hospitals', label: 'Hospitals', agency: 'Health department facility registry' },
  { id: 'evacuation', label: 'Evacuation routes', agency: 'DDMA evacuation-plan GIS' },
  { id: 'population', label: 'Population', agency: 'Census ward population table' },
  { id: 'rainfall', label: 'Rainfall observations', agency: 'IMD station or gridded rainfall' },
]);

const GAP_WORKFLOWS = {
  wards: { priority: 'HIGH', workflows: ['Ward brief', 'City health', 'City compare', 'Site planner', 'Mission', 'Incident population', 'Evidence chain'] },
  boundary: { priority: 'HIGH', workflows: ['Flood slice', 'City compare', 'Ward brief'] },
  roads: { priority: 'CRITICAL', workflows: ['Flood cascade', 'Incident routing', 'Evacuation', 'Traffic', 'Stress test'] },
  drainage: { priority: 'CRITICAL', workflows: ['Flood simulation', 'Cascade', 'Mission', 'Incident command', 'Stress test'] },
  buildings: { priority: 'HIGH', workflows: ['Flood exposure', 'Heat exposure', 'Evacuation simulation', 'Population estimate'] },
  hospitals: { priority: 'HIGH', workflows: ['Incident command', 'Site planner', 'Evacuation', 'Emergency access'] },
  evacuation: { priority: 'HIGH', workflows: ['Incident command', 'Flood slice', 'Evacuation simulation'] },
  schools: { priority: 'MEDIUM', workflows: ['Site planner', 'Ward brief', 'Evacuation'] },
  population: { priority: 'HIGH', workflows: ['Exposure', 'Mission', 'Ward brief', 'Budget'] },
  stations: { priority: 'HIGH', workflows: ['Why AQI', 'Model observatory', 'Health'] },
  rainfall: { priority: 'CRITICAL', workflows: ['Flood slice', 'Historical replay', 'Calibration lab'] },
  landuse: { priority: 'MEDIUM', workflows: ['Heat', 'Flood runoff', 'Site planner'] },
};

export function floodSliceStatus(layers, uploads = new Map()) {
  const byId = new Map(layers.map((l) => [l.id, l]));
  const steps = FLOOD_SLICE.map((step) => {
    const uploaded = uploads.get(step.id);
    const row = uploaded || byId.get(step.id);
    const authority = row?.authority || AUTHORITY.MISSING;
    return {
      ...step,
      authority,
      source: row?.agency || null,
      blocksVerified: authority !== AUTHORITY.AUTHORITATIVE,
    };
  });
  const blocking = steps.filter((s) => s.blocksVerified);
  return {
    verified: blocking.length === 0,
    steps,
    blocking,
    sentence: blocking.length === 0
      ? 'This flood scenario is running against verified regional data.'
      : 'This flood scenario is not running against verified regional data.',
  };
}

/** Result → model → inputs. Claims follow the layer actually loaded. */
export function floodEvidenceChain(layers, uploads = new Map()) {
  const slice = floodSliceStatus(layers, uploads);
  const step = (id) => slice.steps.find((s) => s.id === id);
    const rain = step('rainfall');
    const drain = step('drainage');
    const pop = step('population');
    const input = (row) => ({
      id: row.id,
      label: row.label,
      claim: inputClaim(row.authority),
      authority: row.authority,
      source: row.source || row.agency,
      detail: row.authority === 'authoritative'
        ? `Loaded from ${row.source || row.agency}.`
        : row.authority === 'derived'
          ? `Derived inside the model. A verified slice still needs ${row.agency}.`
          : row.authority === 'screening'
            ? `Only a screening reference is loaded. A verified slice still needs ${row.agency}.`
            : `Not loaded. The file this step still needs: ${row.agency}.`,
    });
    return {
      result: {
        label: 'Flood exposure',
        claim: 'simulated',
        detail: 'Zone-model point estimate. No numeric value is shown here, because a calibrated flood extent is not loaded.',
      },
      model: {
        label: 'Flood / drainage model v1',
        claim: 'simulated',
        detail: 'Rational-method runoff against drain capacity. Not a calibrated flood-extent model.',
      },
      inputs: [input(rain), input(drain), input(pop)],
    };
}

function inputClaim(authority) {
  if (authority === 'authoritative') return 'observed';
  if (authority === 'derived') return 'derived';
  return 'unknown';
}

const STEP_RELATION = {
  rain: null,
  flood: 'CR-0002',
  roads: 'CR-0003',
  traffic: 'CR-0003',
  aqi: 'CR-0005',
  hospital: 'CR-0004',
  response: 'CR-0004',
};

/** Evidence label for a cascade step, read from the causal lifecycle. */
export function cascadeStepEvidence(stepId, registry = causalRegistry()) {
  const rel = registry.find((r) => r.id === STEP_RELATION[stepId]);
  if (!rel) return { level: 'missing', label: 'No observation loaded', relation: null };
  if (rel.status === 'VALIDATED' || rel.status === 'MONITORED') return { level: 'strong', label: `Strong (${rel.evidence.length} validated events)`, relation: rel };
  if (rel.status === 'SUPPORTED') return { level: 'supported', label: 'Supported', relation: rel };
  if (rel.status === 'RETIRED') return { level: 'retired', label: 'Retired relationship', relation: rel };
  if (!rel.stage || stepId === 'hospital' || stepId === 'response') return { level: 'hypothesis', label: 'Causal hypothesis', relation: rel };
  return { level: 'modeled', label: 'Modeled', relation: rel };
}

export function dataGapImpacts(layers, uploads = new Map()) {
  const slice = floodSliceStatus(layers, uploads);
  const byId = new Map(layers.map((l) => [l.id, l]));
  if (uploads.get('rainfall')) byId.set('rainfall', uploads.get('rainfall'));
  else byId.set('rainfall', { id: 'rainfall', label: 'Rainfall observations', authority: 'missing' });
  const rows = [];
  for (const [id, spec] of Object.entries(GAP_WORKFLOWS)) {
    const row = byId.get(id);
    const authority = row?.authority || (slice.steps.find((s) => s.id === id)?.authority) || 'missing';
    if (authority === 'authoritative') continue;
    rows.push({
      id,
      label: row?.label || slice.steps.find((s) => s.id === id)?.label || id,
      authority,
      priority: spec.priority,
      workflows: spec.workflows,
    });
  }
  const rank = { CRITICAL: 0, HIGH: 1, MEDIUM: 2 };
  rows.sort((a, b) => (rank[a.priority] - rank[b.priority]) || (b.workflows.length - a.workflows.length));
  return rows;
}

/** Calibration is the share of registered events with an evaluation that met its declared criteria. */
export function readinessDimensions(layers, { validatedEvents = 0, registeredEvents = 0 } = {}) {
  const byId = new Map(layers.map((l) => [l.id, l]));
  const mean = (ids) => {
    const rows = ids.map((id) => byId.get(id)).filter(Boolean);
    if (!rows.length) return 0;
    return rows.reduce((s, r) => s + r.score, 0) / rows.length;
  };
  return {
    spatial: mean(['wards', 'boundary', 'buildings']),
    infrastructure: mean(['roads', 'drainage', 'hospitals', 'evacuation']),
    environment: mean(['stations']),
    population: mean(['population', 'landuse']),
    administrative: mean(['wards', 'hierarchy', 'boundary']),
    operational: mean(['emergency', 'evacuation', 'hospitals']),
    calibration: registeredEvents > 0 ? validatedEvents / registeredEvents : 0,
  };
}

export function deploymentReadiness() {
  return [
    { id: 'security', label: 'Security', ok: false, note: 'No identity provider is connected.' },
    { id: 'rbac', label: 'RBAC', ok: false, note: 'Workspace role gates dispatch in this browser. It does not authenticate a person.' },
    { id: 'audit', label: 'Audit', ok: true, note: 'Decision records, event snapshots, evaluations, and model-change history are written with who and when.' },
    { id: 'provenance', label: 'Data provenance', ok: true, note: 'Every layer carries an authority class and a claim type. Event snapshots are SHA-256 hashed.' },
    { id: 'governance', label: 'Model governance', ok: true, note: 'Observed error never retrains a model. Changes move through reviewed stages; causal links need evidence to be promoted.' },
    { id: 'api', label: 'API stability', ok: false, note: 'External AQI and city API feeds are not part of this app’s deploy contract.' },
    { id: 'backup', label: 'Backup / recovery', ok: false, note: 'Records live in this browser’s storage only.' },
    { id: 'monitoring', label: 'Monitoring', ok: true, note: 'Service probes report a dead feed as degraded instead of as live data.' },
    { id: 'isolation', label: 'Deployment isolation', ok: false, note: 'This build is one local app, not an isolated government environment.' },
  ];
}

export function learnLoop({ events = [], evaluations = [], decisions = [], changes = [] } = {}) {
  const evaluated = evaluations.filter((e) => e.status !== 'NOT EVALUATED');
  const stageReached = (id) => changes.some((c) => c.history.some((h) => h.stage === id));
  return [
    { id: 'event', label: 'Historical event', done: events.length > 0, blocker: 'Register a real event with its agency, date, area, and rainfall series.' },
    { id: 'replay', label: 'Replay', done: events.some((e) => e.rainfall?.series?.length), blocker: 'Replay runs on the rainfall series filed with the event.' },
    { id: 'prediction', label: 'Prediction', done: evaluations.length > 0, blocker: 'Run an evaluation. The current model predicts from the filed rainfall only.' },
    { id: 'observed', label: 'Observed reality', done: evaluated.length > 0 || decisions.some((d) => d.observed), blocker: 'The event needs an observed flood extent, closures, or affected population.' },
    { id: 'error', label: 'Error analysis', done: evaluated.length > 0, blocker: 'IoU, precision, recall, and exposure error are computed when observations exist.' },
    { id: 'calibration', label: 'Calibration', done: stageReached('TRAINING_DATA_UPDATED'), blocker: 'An engineer must open and review a model change request. Nothing is refit automatically.' },
    { id: 'version', label: 'New model version', done: stageReached('APPROVAL'), blocker: 'A candidate needs offline validation and an approver who is not the reviewing engineer.' },
    { id: 'future', label: 'Future simulation', done: false, blocker: 'A new model reaches production only through a code release.' },
  ];
}

/** Standing assumptions and the limitations that are actually true for the loaded layers. */
export function simulationAssumptions(layers, { validatedEvents = 0 } = {}, scenario = {}) {
  const auth = (id) => layers.find((l) => l.id === id)?.authority || 'missing';
  const limitations = [];
  if (!validatedEvents) limitations.push('Drainage calibration unavailable. No observed flood event has met its declared acceptance criteria.');
  if (auth('buildings') === 'missing') limitations.push('Building footprint data missing.');
  if (auth('evacuation') !== 'authoritative') limitations.push(`Evacuation routes are ${auth('evacuation')}.`);
  if (auth('wards') !== 'authoritative') limitations.push(auth('wards') === 'missing'
    ? 'Ward boundaries are missing. Analysis zones are a planning grid.'
    : `Ward boundaries are ${auth('wards')}.`);
  if (auth('drainage') !== 'authoritative') limitations.push(`Drainage network is ${auth('drainage')}.`);
  return {
    assumptions: [
      `Population growth: ${scenario.population || 'not applied unless this run sets it'} (${auth('population')} population).`,
      `Rainfall multiplier: ${scenario.rainfall || 'zone-model design storm, not an IMD series'}.`,
      `Traffic response: planning model v1 on ${auth('roads')} roads.`,
      `Drainage capacity: ${auth('drainage')}.`,
      `Building exposure: ${auth('buildings')}.`,
      'Economic estimates: screening.',
    ],
    limitations,
  };
}

/**
 * Environment status for degraded operation. A service is listed Available only
 * if it answered or runs in this process.
 */
export function environmentStatus({ mode, live = true, probes = null, eventCount = 0 }) {
  const find = (id) => probes?.find((p) => p.id === id);
  const svc = (p) => {
    if (!live) return { state: 'off', text: 'Not used in this mode' };
    if (!probes) return { state: 'checking', text: 'Checking' };
    return p?.ok ? { state: 'on', text: 'Available' } : { state: 'down', text: 'Offline' };
  };
  const aqi = find('aqi');
  const api = find('api');
  const rows = [
    { id: 'reference', label: 'Reference & screening layers', state: 'on', text: 'Available (in process)' },
    { id: 'simulation', label: 'Simulation models', state: 'on', text: 'Available (in process)' },
    { id: 'events', label: 'Registered event snapshots', state: eventCount ? 'on' : 'off', text: eventCount ? `${eventCount} available` : 'None registered' },
    { id: 'forecast', label: 'AQI forecast', ...svc(aqi) },
    { id: 'aqi', label: 'Live AQI', ...svc(aqi) },
    { id: 'api', label: 'City API', ...svc(api) },
  ];
  const down = rows.filter((r) => r.state === 'down');
  let status = 'OPERATIONAL';
  let impact = 'All configured services answered.';
  if (!live) {
    status = mode === 'validation' ? 'VALIDATION — OFFLINE BY DESIGN' : 'DEMONSTRATION — OFFLINE BY DESIGN';
    impact = 'Live services are not called in this mode. Live AQI layers stay blank. Historical, event, and simulation workflows run.';
  } else if (down.length) {
    status = 'DEGRADED';
    impact = `${down.map((r) => r.label).join(', ')} unavailable. Live environmental observations and forecasts are not shown. Historical, event, and simulation workflows remain operational.`;
  } else if (!probes) {
    status = 'CHECKING';
    impact = 'Probing external services.';
  }
  return { rows, status, impact };
}

