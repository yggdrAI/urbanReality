import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { layerCatalog, readinessReport } from './intelligence/authority.js';
import { CityModel } from './intelligence/CityModel.js';
import {
  floodSliceStatus, floodEvidenceChain, cascadeStepEvidence, dataGapImpacts,
  readinessDimensions, deploymentReadiness, environmentStatus, learnLoop,
} from './intelligence/proof.js';
import { registerEvent, verifyEvent, clearEventsForTests, listEvents } from './intelligence/events.js';
import { evaluateEvent, spatialScore, predictAt, validationReport } from './intelligence/validation.js';
import { causalRegistry, transitionCausal, clearCausalForTests } from './intelligence/causal.js';
import { MODEL_REGISTRY, openModelChange, advanceModelChange, clearModelChangesForTests } from './intelligence/modelGovernance.js';
import { updateRequest, requestLetter, getRequest, clearRequestsForTests } from './intelligence/acquisition.js';
import { setMode, freezeSnapshot, snapshotMatches, getMode, resetModeForTests } from './intelligence/dataMode.js';
import { decisionValue } from './intelligence/decisions.js';
import { reviewApproval } from './intelligence/approval.js';

const model = CityModel.build({ aqiStations: [] });
const layers = layerCatalog({ model, live: { status: 'idle', surfaceMeta: null } });

const square = (w, s, d) => ({ type: 'Polygon', coordinates: [[[w, s], [w + d, s], [w + d, s + d], [w, s + d], [w, s]]] });
const fcOf = (...geoms) => ({ type: 'FeatureCollection', features: geoms.map((g) => ({ type: 'Feature', geometry: g, properties: {} })) });

/** Test fixture only: a synthetic event over a Delhi zone block. Not real observations. */
function fixtureInput(overrides = {}) {
  const z = model.zones.find((x) => x.cityId === 'delhi' && x.population > 0);
  const [w, s] = z.geometry.coordinates[0][0];
  return {
    name: 'Fixture storm',
    agency: 'Test fixture',
    occurredAt: '2024-07-01T06:00',
    areaGeoJSON: JSON.stringify(fcOf(square(w, s, 0.06))),
    rainfallDataset: 'Fixture gauge',
    rainfallSeries: '-6,5\n0,90',
    ...overrides,
  };
}

describe('flood slice stays unverified on the shipped pack', () => {
  it('withholds the verified-data sentence and does not relabel screening layers', () => {
    const before = readinessReport(layers).overall;
    const slice = floodSliceStatus(layers, new Map());
    assert.equal(slice.verified, false);
    assert.equal(slice.blocking.length, 7);
    assert.match(slice.sentence, /not running against verified/);
    assert.equal(readinessReport(layers).overall, before);
    const chain = floodEvidenceChain(layers, new Map());
    assert.equal(chain.result.claim, 'simulated');
    assert.equal(chain.inputs.find((i) => i.id === 'rainfall').claim, 'unknown');
    assert.equal(chain.inputs.find((i) => i.id === 'population').claim, 'derived');
  });

  it('allows the verified sentence only when every required layer is authoritative', () => {
    const ready = ['boundary', 'roads', 'drainage', 'hospitals', 'evacuation', 'population'].map((id) => ({ id, authority: 'authoritative', agency: 'Agency' }));
    assert.equal(floodSliceStatus(ready, new Map()).verified, false);
    const full = floodSliceStatus(ready, new Map([['rainfall', { authority: 'authoritative', agency: 'IMD' }]]));
    assert.equal(full.verified, true);
  });
});

describe('event registry', () => {
  beforeEach(() => clearEventsForTests());

  it('refuses an event without area, agency, or rainfall', async () => {
    const r = await registerEvent({ name: 'X' });
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => /agency/i.test(e)));
    assert.ok(r.errors.some((e) => /area/i.test(e)));
    assert.ok(r.errors.some((e) => /rainfall/i.test(e)));
  });

  it('requires a source for each observation it is given', async () => {
    const r = await registerEvent(fixtureInput({ populationAffected: '1000' }));
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => /affected-population/.test(e)));
  });

  it('stores an immutable, hashed snapshot with a sequential id', async () => {
    const r = await registerEvent(fixtureInput());
    assert.equal(r.ok, true, r.errors?.join(' '));
    assert.equal(r.event.id, 'EVENT-0001');
    assert.match(r.event.hash, /^[0-9a-f]{64}$/);
    assert.equal(await verifyEvent(r.event), true);
    assert.throws(() => { r.event.name = 'edited'; }, TypeError);
    assert.throws(() => { r.event.rainfall.series[0].mmHr = 999; }, TypeError);
    const second = await registerEvent(fixtureInput({ supersedes: 'EVENT-0001' }));
    assert.equal(second.event.id, 'EVENT-0002');
    assert.equal(listEvents().length, 2);
  });
});

describe('replay and spatial validation', () => {
  beforeEach(() => clearEventsForTests());

  it('does not run the model for an hour with no rainfall filed', async () => {
    const { event } = await registerEvent(fixtureInput());
    assert.equal(predictAt(model, event, -12).available, false);
    const p = predictAt(model, event, 0);
    assert.equal(p.available, true);
    assert.ok(p.floodedZoneIds.length > 0);
  });

  it('computes IoU, precision, and recall on a sample grid', () => {
    const area = fcOf(square(77.0, 28.0, 0.1));
    const pred = fcOf(square(77.0, 28.0, 0.05));
    const obs = fcOf(square(77.025, 28.0, 0.05));
    const s = spatialScore(pred, obs, area);
    assert.ok(Math.abs(s.iou - 1 / 3) < 0.05, String(s.iou));
    assert.ok(Math.abs(s.precision - 0.5) < 0.05);
    assert.ok(Math.abs(s.recall - 0.5) < 0.05);
  });

  it('validates for this event only when every declared criterion is met', async () => {
    const probe = await registerEvent(fixtureInput());
    const predicted = predictAt(model, probe.event, 0).predictedExtent;
    clearEventsForTests();

    const none = await registerEvent(fixtureInput());
    assert.equal(evaluateEvent(model, none.event).status, 'NOT EVALUATED');

    const noCriteria = await registerEvent(fixtureInput({ floodExtentGeoJSON: JSON.stringify(predicted), floodExtentSource: 'Fixture' }));
    assert.equal(evaluateEvent(model, noCriteria.event).status, 'EVALUATED — NO ACCEPTANCE CRITERIA DECLARED');

    const good = await registerEvent(fixtureInput({ floodExtentGeoJSON: JSON.stringify(predicted), floodExtentSource: 'Fixture', criteria: { iouMin: '0.5' } }));
    const ev = evaluateEvent(model, good.event);
    assert.equal(ev.status, 'VALIDATED FOR THIS EVENT');
    assert.ok(ev.spatial.iou > 0.9);
    const report = validationReport(good.event, ev, { limitations: ['Fixture'] });
    assert.match(report, /VALIDATED FOR THIS EVENT/);
    assert.match(report, /not a universal validation/);
    assert.match(report, /does not retrain/);

    const far = fcOf(square(76.5, 28.1, 0.01));
    const bad = await registerEvent(fixtureInput({ floodExtentGeoJSON: JSON.stringify(far), floodExtentSource: 'Fixture', criteria: { iouMin: '0.5' } }));
    assert.equal(evaluateEvent(model, bad.event).status, 'NOT VALIDATED FOR THIS EVENT');
  });
});

describe('model and causal governance', () => {
  beforeEach(() => { clearModelChangesForTests(); clearCausalForTests(); });

  it('never changes the model from an evaluation and blocks the production step', () => {
    const version = MODEL_REGISTRY[0].version;
    assert.equal(openModelChange({ openedBy: 'A' }).ok, false);
    const { change } = openModelChange({ evaluationId: 'EVAL-0001', openedBy: 'Analyst' });
    assert.equal(advanceModelChange(change.id, { by: 'Analyst' }).ok, false);
    advanceModelChange(change.id, { by: 'Analyst', evidence: 'Finding' });
    advanceModelChange(change.id, { by: 'Engineer', evidence: 'Review note' });
    advanceModelChange(change.id, { by: 'Engineer', evidence: 'dataset v2' });
    advanceModelChange(change.id, { by: 'Engineer', evidence: 'tag flood-v2-rc1' });
    advanceModelChange(change.id, { by: 'Engineer', evidence: 'EVAL-0009' });
    assert.equal(advanceModelChange(change.id, { by: 'engineer', evidence: 'ok' }).ok, false);
    assert.equal(advanceModelChange(change.id, { by: 'Chief', evidence: 'Approved' }).ok, true);
    const prod = advanceModelChange(change.id, { by: 'Chief', evidence: 'ship' });
    assert.equal(prod.ok, false);
    assert.match(prod.errors[0], /code release/);
    assert.equal(MODEL_REGISTRY[0].version, version);
  });

  it('promotes a causal link only with counted evidence and a reviewer', () => {
    const events = [
      { id: 'E1', occurredAt: '2022-07-01' }, { id: 'E2', occurredAt: '2023-07-01' }, { id: 'E3', occurredAt: '2023-08-01' },
    ];
    const met = (id, eventId) => ({ id, eventId, stages: [{ id: 'flood', observed: true, met: true }] });
    assert.equal(causalRegistry([], []).every((r) => r.status === 'HYPOTHESIS'), true);
    assert.equal(transitionCausal('CR-0002', 'SUPPORTED', { by: 'Reviewer' }, [], events).ok, false);
    assert.equal(transitionCausal('CR-0002', 'SUPPORTED', {}, [met('V1', 'E1')], events).ok, false);
    assert.equal(transitionCausal('CR-0002', 'SUPPORTED', { by: 'Reviewer' }, [met('V1', 'E1')], events).ok, true);
    assert.equal(transitionCausal('CR-0002', 'VALIDATED', { by: 'Reviewer' }, [met('V1', 'E1')], events).ok, false);
    const three = [met('V1', 'E1'), met('V2', 'E2'), met('V3', 'E3')];
    assert.equal(transitionCausal('CR-0002', 'VALIDATED', { by: 'Reviewer' }, three, events).ok, true);
    assert.equal(transitionCausal('CR-0005', 'SUPPORTED', { by: 'Reviewer' }, three, events).ok, false);
    const reg = causalRegistry(three, events);
    assert.match(cascadeStepEvidence('flood', reg).label, /Strong/);
    assert.equal(cascadeStepEvidence('aqi', reg).label, 'Causal hypothesis');
    assert.equal(cascadeStepEvidence('roads', reg).label, 'Modeled');
  });
});

describe('acquisition, modes, and degraded status', () => {
  beforeEach(() => { clearRequestsForTests(); resetModeForTests(); });

  it('tracks a data request and writes a request letter', () => {
    assert.equal(getRequest('drainage').status, 'NOT REQUESTED');
    assert.equal(updateRequest('drainage', { status: 'REQUESTED' }).ok, false);
    assert.equal(updateRequest('drainage', { status: 'REQUESTED', requestedFrom: 'I&FC' }).ok, true);
    const gap = dataGapImpacts(layers, new Map()).find((g) => g.id === 'drainage');
    const letter = requestLetter(gap, getRequest('drainage'));
    assert.match(letter, /design_capacity_m3s/);
    assert.match(letter, /Workflows this dataset unblocks: 5/);
  });

  it('requires a frozen snapshot for validation mode and detects drift', async () => {
    assert.equal(setMode('validation').ok, false);
    await freezeSnapshot({ layers, events: [] }, 'Tester');
    assert.equal(setMode('validation').ok, true);
    assert.equal(getMode(), 'validation');
    assert.equal(await snapshotMatches({ layers, events: [] }), true);
    assert.equal(await snapshotMatches({ layers, events: [{ id: 'EVENT-9', hash: 'x' }] }), false);
  });

  it('reports degraded mode without calling offline services available', () => {
    const down = environmentStatus({ mode: 'production', live: true, probes: [{ id: 'aqi', ok: false }, { id: 'api', ok: false }] });
    assert.equal(down.status, 'DEGRADED');
    assert.equal(down.rows.find((r) => r.id === 'forecast').text, 'Offline');
    assert.equal(down.rows.find((r) => r.id === 'simulation').state, 'on');
    assert.match(down.impact, /remain operational/);
    const demo = environmentStatus({ mode: 'demonstration', live: false, probes: null });
    assert.match(demo.status, /OFFLINE BY DESIGN/);
    assert.equal(demo.rows.find((r) => r.id === 'aqi').text, 'Not used in this mode');
  });
});

describe('readiness, deployment, loop, and decision value', () => {
  it('keeps calibration at zero until an event validates, and the loop blocked past error analysis', () => {
    const dims = readinessDimensions(layers);
    assert.equal(dims.calibration, 0);
    assert.ok(dims.administrative < 0.5);
    const d = deploymentReadiness();
    assert.equal(d.find((x) => x.id === 'rbac').ok, false);
    assert.equal(d.find((x) => x.id === 'audit').ok, true);
    const loop = learnLoop({ events: [{ rainfall: { series: [1] } }], evaluations: [{ status: 'NOT VALIDATED FOR THIS EVENT' }] });
    assert.equal(loop.find((s) => s.id === 'error').done, true);
    assert.equal(loop.find((s) => s.id === 'calibration').done, false);
    assert.equal(loop.find((s) => s.id === 'future').done, false);
  });

  it('reports decision value only when predicted, observed, and cost exist', () => {
    assert.equal(decisionValue({ observed: { predicted: -31, observed: -24, cost: null } }), null);
    const v = decisionValue({ observed: { metric: 'flood exposure %', predicted: -31, observed: -24, cost: 80 } });
    assert.equal(v.observedPerCr, -0.3);
    assert.match(v.outcome, /predicted direction/);
    assert.ok(Math.abs(v.realisedShare - 24 / 31) < 1e-9);
  });

  it('keeps emergency dispatch with the disaster officer', () => {
    const emergency = { actions: [{ commandType: 'DeclareIncident' }] };
    assert.equal(reviewApproval(emergency, 'all').ready, false);
    assert.equal(reviewApproval(emergency, 'executive').ready, false);
    assert.equal(reviewApproval(emergency, 'disaster').ready, true);
    const major = { actions: [{ commandType: 'PlaceAsset' }] };
    const planned = reviewApproval(major, 'planner');
    assert.equal(planned.ready, false);
    assert.equal(reviewApproval(planned.proposal, 'executive').ready, true);
  });
});
