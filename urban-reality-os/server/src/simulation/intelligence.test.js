/**
 * Urban intelligence engines + incident/policy commands.
 * Structural and directional checks (not calibration against observed data).
 */
import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { CityModel } from './intelligence/CityModel.js';
import { classifyFreshness, makeProvenance, DATA_KINDS, FRESHNESS, combineConfidence } from './intelligence/provenance.js';
import { planSites, candidateToProposal } from './intelligence/siteSelection.js';
import { runWhatIf, simulateLandUseChange } from './intelligence/scenario.js';
import { heatVulnerability, simulateGreenSpace } from './intelligence/heat.js';
import { simulateGreenInfrastructure } from './intelligence/greenInfra.js';
import { waterSnapshot, projectWaterStress } from './intelligence/water.js';
import { buildDependencyGraph, runCascade, describeAsset } from './intelligence/dependencyGraph.js';
import { assessIncident, incidentToProposal } from './intelligence/incident.js';
import { simulatePolicy, comparePolicies, applyEnactedPolicies } from './intelligence/policy.js';
import { optimizeBudget, evaluateAllocation } from './intelligence/budget.js';
import { cityHealth, wardProfile, compareCities, rankWards } from './intelligence/insight.js';
import { explainAqi, explainHeat, explainFlood } from './intelligence/explain.js';
import { ForecastLedger, buildObservatory, dataStatus } from './intelligence/observatory.js';
import { inspectBuilding } from './intelligence/building.js';
import { timeSeries, projectModel } from './intelligence/timeMachine.js';
import { AQI_STATIONS } from './intelligence/referenceData.js';
import WorldState from './WorldState.js';
import CommandBus from './CommandBus.js';
import { bootstrapSimulationCore } from './index.js';
import { validateProposal } from './ai/schemas.js';
import ProposalTransaction from './ai/ProposalTransaction.js';
import { placeAssetCommand } from './commands/PlaceAssetCommand.js';
import { UrbanIntelligenceHub } from './intelligence/UrbanIntelligence.js';
import { RuleBasedUrbanAIProvider } from './ai/providers/RuleBasedUrbanAIProvider.js';
import { setSessionRole } from './intelligence/sessionRole.js';
import { registerRegion, activeRegion } from './intelligence/region.js';
import { reason, GRAPH_NOTE } from './intelligence/knowledgeGraph.js';

const NOW = new Date().toISOString();
const stations = AQI_STATIONS.map((s, i) => ({ id: s.id, lat: s.lat, lng: s.lng, value: 150 + (i % 7) * 25, updatedAt: NOW, source: 'test' }));
const CP = { lng: 77.2167, lat: 28.6315 };

let model;
let graph;
before(() => {
  model = CityModel.build({ aqiStations: stations });
  graph = buildDependencyGraph(model);
});

const busiest = () => model.zones.reduce((a, z) => (model.metrics(z.id).population > model.metrics(a.id).population ? z : a));

describe('provenance', () => {
  it('flags delayed live data instead of presenting it as live', () => {
    const p = makeProvenance({ source: 'x', kind: DATA_KINDS.LIVE, updatedAt: new Date(Date.now() - 42 * 60000).toISOString(), maxAgeMinutes: 20 });
    const f = classifyFreshness(p);
    assert.equal(f.status, FRESHNESS.DELAYED);
    assert.equal(f.warn, true);
    assert.match(f.label, /DATA DELAYED/);
    assert.match(f.label, /42 min/);
  });
  it('reference data is static, not live', () => {
    assert.equal(classifyFreshness(makeProvenance({ kind: DATA_KINDS.REFERENCE })).status, FRESHNESS.STATIC);
  });
  it('combined confidence is the weakest link', () => {
    assert.equal(combineConfidence([{ confidence: 'high' }, { confidence: 'low' }]), 'low');
  });
});

describe('CityModel', () => {
  it('builds calibrated zones with AQI from stations', () => {
    assert.ok(model.zones.length > 500);
    const agg = model.aggregate();
    assert.ok(agg.population > 25e6 && agg.population < 35e6, `population ${agg.population}`);
    const m = model.metrics(busiest().id);
    assert.ok(Number.isFinite(m.aqi));
    assert.ok(m.emergencyMinutes > 0 && m.emergencyMinutes < 120);
    assert.equal(model.provenance().aqi.kind, DATA_KINDS.LIVE);
  });
  it('locates zones and exports GeoJSON', () => {
    const z = model.zoneAt(CP.lng, CP.lat);
    assert.ok(z, 'CP zone');
    const gj = model.toGeoJSON('aqi', { selectedId: z.id });
    assert.equal(gj.features.length, model.zones.length);
    assert.equal(gj.features.find((f) => f.properties.id === z.id).properties.selected, true);
  });
  it('clone is independent', () => {
    const c = model.clone();
    const z = c.zones[0];
    z.population *= 2;
    c.invalidate();
    assert.notEqual(c.metrics(z.id).population, model.metrics(z.id).population);
  });
});

describe('what-if + land use', () => {
  it('population +20% propagates through the consequence chain', () => {
    const z = busiest();
    const r = runWhatIf(model, { label: 'pop+20', zoneIds: [z.id], changes: { populationPct: 20 } });
    const step = (k) => r.chain.find((c) => c.key === k);
    assert.ok(step('population').deltaPct > 19 && step('population').deltaPct < 21);
    assert.ok(step('vehicleTrips').deltaPct > 0);
    assert.ok(step('waterDemandMLD').deltaPct > 0);
    assert.ok(step('sewageMLD').deltaPct > 0);
    assert.ok(r.after.emergencyMinutes >= r.before.emergencyMinutes);
    assert.equal(model.metrics(z.id).population, r.before.population, 'base model untouched');
  });
  it('converting land to residential raises population, water and emergency demand', () => {
    const z = model.zones.find((x) => (x.landUse.green || 0) > 0.3) || model.zones[10];
    const r = simulateLandUseChange(model, { zoneIds: [z.id], to: 'residential', share: 0.4 });
    assert.ok(r.after.population > r.before.population);
    assert.ok(r.after.waterDemandMLD > r.before.waterDemandMLD);
    assert.ok(r.after.emsCallsPerDay > r.before.emsCallsPerDay);
  });
});

describe('site planner', () => {
  it('returns ranked, spaced hospital candidates with transparent metrics', () => {
    const r = planSites(model, { type: 'hospital', count: 3 });
    assert.equal(r.candidates.length, 3);
    assert.deepEqual(r.candidates.map((c) => c.label), ['Candidate A', 'Candidate B', 'Candidate C']);
    for (const c of r.candidates) {
      for (const k of ['populationCoverage', 'emergencyAccessibility', 'floodRisk', 'travelTimeReduction', 'landSuitability']) {
        assert.ok(Number.isFinite(c.metrics[k]), `${k} finite`);
      }
    }
    assert.ok(r.candidates[0].score >= r.candidates[1].score);
  });
  it('candidate proposal validates and auto-develops at the location', () => {
    const r = planSites(model, { type: 'hospital', count: 1 });
    const p = candidateToProposal(r, r.candidates[0]);
    const v = validateProposal(p);
    assert.equal(v.valid, true, v.errors?.join());
    const cmd = placeAssetCommand(p.actions[0].payload);
    assert.equal(cmd.payload.autoDevelop, true);
    assert.equal(cmd.payload.assetType, 'hospital');
  });
});

describe('heat + green infrastructure', () => {
  it('ranks heat-vulnerable zones and green space cools', () => {
    const hv = heatVulnerability(model, { limit: 5 });
    assert.equal(hv.top.length, 5);
    const r = simulateGreenSpace(model, { zoneId: hv.top[0].zoneId ?? hv.top[0].id, hectares: 20 });
    assert.ok(r.heat.temperatureExposure.after <= r.heat.temperatureExposure.before);
    assert.ok(r.heat.coolingImpactPct >= 0);
  });
  it('green infrastructure reduces flood pressure with a cost', () => {
    const z = model.zones.reduce((a, b) => (model.metrics(b.id).floodRisk > model.metrics(a.id).floodRisk ? b : a));
    const r = simulateGreenInfrastructure(model, [{ type: 'retention_pond', zoneId: z.id, qty: 2 }, { type: 'rain_garden', zoneId: z.id }]);
    assert.ok(r.costCr > 0);
    const dp = r.outcomes.drainagePressure;
    assert.ok(dp.after < dp.before, JSON.stringify(dp));
  });
});

describe('water twin', () => {
  it('snapshot and 2035 projection identify vulnerable zones', () => {
    const s = waterSnapshot(model);
    assert.ok(s.totals.demandMLD > 0 && s.totals.supplyMLD > 0);
    const p = projectWaterStress(model, { years: [2026, 2030, 2035] });
    assert.equal(p.timeline.length, 3);
    assert.ok(p.timeline[2].demandMLD > p.timeline[0].demandMLD);
    assert.ok(Array.isArray(p.vulnerableFirst));
  });
});

describe('dependency graph + incident', () => {
  it('flood cascades from hazard to infrastructure to population', () => {
    const c = runCascade(model, graph, { type: 'flood', center: { lng: 77.25, lat: 28.62 }, radiusKm: 3, intensity: 0.9 });
    assert.ok(c.affected.length > 0);
    assert.ok(c.affected.some((a) => a.level > 0), 'has indirect (cascade) effects');
    assert.ok(c.riskGraph.layers.length >= 3);
    const hosp = [...graph.nodes.values()].find((n) => n.type === 'hospital');
    const d = describeAsset(graph, hosp.id);
    assert.ok(d.upstream.some((e) => e.type === 'power'), 'hospital depends on a substation');
    assert.ok(d.populationServed > 0);
  });
  it('incident assessment produces an approvable proposal', () => {
    const a = assessIncident(model, graph, { type: 'flood', center: { lng: 77.25, lat: 28.62 } });
    assert.ok(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(a.severity));
    assert.ok(a.affectedPopulation > 0);
    const p = incidentToProposal(a);
    assert.equal(validateProposal(p).valid, true);
    assert.equal(p.actions[0].commandType, 'DeclareIncident');
  });
});

describe('policy + budget', () => {
  it('heavy-vehicle restriction lowers AQI with an uncertainty band', () => {
    const r = simulatePolicy(model, { id: 'heavy_vehicle_restriction', scope: 'delhi' });
    const aqi = r.metrics.find((m) => m.key === 'aqiPopWeighted');
    assert.ok(aqi.after < aqi.before);
    assert.ok(aqi.range[0] <= aqi.after && aqi.after <= aqi.range[1]);
    const cmp = comparePolicies(model, [{ id: 'low_emission_zone' }, { id: 'parking_fee_increase' }]);
    assert.equal(cmp.results.length, 2);
  });
  it('enacted policy changes the effective model', () => {
    const eff = model.clone();
    applyEnactedPolicies(eff, [{ policyId: 'hybrid_work', scope: 'citywide', status: 'ACTIVE' }]);
    assert.ok(eff.aggregate().vehicleTrips < model.aggregate().vehicleTrips);
  });
  it('₹100 Cr optimizer spends the budget and improves objectives', () => {
    const t0 = Date.now();
    const r = optimizeBudget(model, { budgetCr: 100 });
    assert.ok(Date.now() - t0 < 5000, 'optimizer fast enough for UI');
    const spent = r.allocation.reduce((s, a) => s + a.cr, 0);
    assert.ok(spent <= 100 && spent >= 80, `spent ${spent}`);
    assert.ok(r.impacts.some((i) => i.deltaPct < 0));
    const manual = evaluateAllocation(model, { drainage: 50, green: 50 });
    assert.equal(manual.allocation.reduce((s, a) => s + a.cr, 0), 100);
  });
});

describe('insight', () => {
  it('city health is decomposable, not a single black-box score', () => {
    const h = cityHealth(model);
    assert.equal(h.domains.length, 4);
    for (const d of h.domains) {
      assert.ok(d.indicators.length > 0);
      for (const i of d.indicators) assert.ok(i.provenance, `${i.key} provenance`);
    }
  });
  it('ward profile lists exposures, risks and interventions', () => {
    const w = wardProfile(model, busiest().id);
    assert.ok(w.population > 0);
    assert.ok(w.exposures.length >= 5);
    assert.ok(w.topRisks.length > 0 && w.topInterventions.length > 0);
    assert.equal(rankWards(model, 'heat', 5).length, 5);
  });
  it('city compare uses the same metrics for each city', () => {
    const c = compareCities(model, ['delhi', 'noida', 'gurugram']);
    assert.equal(c.cities.length, 3);
    assert.ok(c.metrics.length > 3);
  });
  it('AQI explanation uses defensible percentages only with model attribution', () => {
    const z = busiest().id;
    const q = explainAqi(model, { zoneId: z });
    assert.equal(q.percentagesDefensible, false);
    const l = explainAqi(model, { zoneId: z, localExplain: { station_id: 'DEL_ALI', horizon: 12, method: 'shap_tree_explainer', origin_timestamp: '2026-01-01', group_importance_pct: { pollution: 50, traffic: 2 }, top_positive_contributions: { aqi_lag_12h: 49 } } });
    assert.equal(l.percentagesDefensible, true);
    assert.equal(l.contributions[0].id, 'pollution');
    const heat = explainHeat(model, z);
    const sum = heat.contributions.reduce((s, c) => s + c.value, 0);
    assert.ok(Math.abs(sum - heat.value) < 0.05, `heat decomposition sums (${sum} vs ${heat.value})`);
    const flood = explainFlood(model, z);
    assert.ok(Math.abs(flood.contributions.reduce((s, c) => s + c.value, 0) - flood.value) < 1e-9);
  });
  it('observatory reports MAE vs persistence and data status', () => {
    const ledger = new ForecastLedger({ storage: null });
    const obs = buildObservatory({
      metrics: [
        { model: 'lightgbm', horizon: 1, split: 'test', mae: 15.41, n: 100 },
        { model: 'persistence', horizon: 1, split: 'test', mae: 18.2, n: 100 },
      ],
      ledger,
    });
    const aqi = obs.models.find((m) => m.id === 'aqi_lightgbm');
    assert.ok(aqi.horizons.length >= 1);
    assert.ok(aqi.horizons[0].skillVsPersistence > 0.15);
    assert.ok(dataStatus(model, {}).length > 0);
  });
  it('building inspector estimates population and nearest services', () => {
    const b = inspectBuilding(model, {
      id: 'b1',
      properties: { height: 32, building: 'apartments' },
      geometry: { type: 'Polygon', coordinates: [[[77.2160, 28.6310], [77.2165, 28.6310], [77.2165, 28.6314], [77.2160, 28.6314], [77.2160, 28.6310]]] },
    });
    assert.equal(b.floors, 10);
    assert.ok(b.populationEstimate > 0);
    assert.ok(b.nearby.hospital?.km >= 0);
  });
  it('time machine projects the same metric across years', () => {
    const ts = timeSeries(model, 'population', [2020, 2026, 2035, 2050]);
    assert.equal(ts.city.length, 4);
    assert.ok(ts.city[0] < ts.city[1] && ts.city[1] < ts.city[3]);
    const p2050 = projectModel(model, 2050);
    assert.equal(p2050.metrics(model.zones[0].id).aqi, null, 'no fabricated future AQI');
  });
});

describe('UrbanIntelligence hub world feedback', () => {
  beforeEach(() => {
    WorldState.reset();
    bootstrapSimulationCore({});
  });

  it('enacted policies, road closures and simulated hospitals change the effective model', async () => {
    const hub = new UrbanIntelligenceHub();
    const base = hub.getModel().aggregate();
    const facilitiesBefore = hub.getModel().facilities.length;

    await CommandBus.dispatch({ type: 'EnactPolicy', payload: { policyId: 'hybrid_work', scope: 'citywide' } });
    hub._worldKey = hub._computeWorldKey();
    assert.ok(hub.getModel().aggregate().vehicleTrips < base.vehicleTrips);

    const z = hub.getModel().zoneAt(77.2167, 28.6315);
    const capBefore = hub.getModel().metrics(z.id).roadCapacity;
    await CommandBus.dispatch({ type: 'CloseRoad', payload: { roadId: 'ring_road' } });
    hub._worldKey = hub._computeWorldKey();
    const ringZone = hub.getModel().zones.find((x) => x.modifiers.closureCapacityMult < 1);
    assert.ok(ringZone, 'zones along the closed corridor lose capacity');
    assert.ok(hub.getModel().metrics(z.id).roadCapacity <= capBefore);

    WorldState.upsertAsset({ id: 'h_sim', type: 'hospital', kind: 'building', location: { lng: 77.05, lat: 28.62 } });
    hub._worldKey = hub._computeWorldKey();
    const m = hub.getModel();
    assert.equal(m.facilities.length, facilitiesBefore + 1);
    assert.ok(m.facilities.some((f) => f.origin === 'simulation' && f.type === 'hospital'));
  });

  it('resolves localities and maps evidence layers to metrics', () => {
    const hub = new UrbanIntelligenceHub();
    assert.equal(hub.resolveLocation('new hospital near Dwarka Expressway').name, 'Dwarka Expressway');
    assert.equal(hub.resolveLocation('flooding in noida').cityId, 'noida');
    assert.equal(hub.viewLayer('flood'), 'floodRisk');
    assert.equal(hub.overlay.metric, 'floodRisk');
  });
});

describe('region pack + knowledge graph', () => {
  it('builds a different city from a registered pack without changing the active region', () => {
    const pack = {
      id: 'test_city',
      name: 'Test City',
      baseYear: 2026,
      bbox: { west: 77.2, east: 77.26, south: 28.6, north: 28.66 },
      cellDeg: 0.02,
      cities: [{
        id: 'testville',
        name: 'Testville',
        population2026: 100_000,
        annualGrowth: 0.01,
        domesticSupplyLpcd: 150,
        groundwaterStress: 0.4,
        ring: [[77.19, 28.59], [77.27, 28.59], [77.27, 28.67], [77.19, 28.67], [77.19, 28.59]],
      }],
      densityAnchors: [{ lat: 28.63, lng: 77.23, a: 1, s: 3 }],
      landUseAnchors: { green: [], industrial: [], commercial: [], institutional: [], transport: [], planned: [] },
      rivers: [],
      drains: [],
      hotspots: [],
      corridors: [],
      infrastructure: [],
      localities: [{ name: 'Testville Centre', lat: 28.63, lng: 77.23 }],
    };
    registerRegion(pack);
    const built = CityModel.build({ region: pack, aqiStations: [] });
    const pop = built.zones.reduce((s, z) => s + z.population, 0);
    assert.ok(built.zones.length >= 4, built.zones.length);
    assert.ok(Math.abs(pop - 100_000) < 1, pop);
    assert.equal(built.meta.regionId, 'test_city');
    assert.equal(built.zones.every((z) => z.cityId === 'testville'), true);
    assert.equal(activeRegion().id, 'ncr');
  });

  it('knowledge graph only restates model relations', () => {
    const z = model.zoneAt(CP.lng, CP.lat);
    const kg = reason(model, graph, { zoneId: z.id });
    assert.equal(kg.subject.id, z.id);
    assert.ok(kg.facts.some((f) => f.rel === 'located_in' && /Delhi/.test(f.detail)));
    assert.ok(kg.facts.some((f) => f.rel === 'served_by'));
    assert.equal(kg.note, GRAPH_NOTE);
    const asset = model.facilities.find((f) => f.type === 'hospital');
    const about = reason(model, graph, { assetId: asset.id });
    assert.equal(about.subject.kind, 'asset');
    assert.ok(about.facts.some((f) => f.rel === 'depends_on'));
  });
});

describe('AI intelligence intents', () => {
  const provider = new RuleBasedUrbanAIProvider({});
  const ask = async (text, context = {}) => {
    const i = await provider.interpretIntent(text, context);
    assert.equal(i.valid, true, i.errors?.join());
    const p = await provider.generateProposal(i.intent, context);
    assert.equal(p.valid, true, p.errors?.join());
    return { intent: i.intent, proposal: p.proposal };
  };

  it('routes each question to the right engine with evidence', async () => {
    const cases = [
      ['Where should a new hospital go in Dwarka Expressway?', 'PLAN_FACILITY', 'PlaceAsset'],
      ['What happens if population increases by 20% near Rohini?', 'WHAT_IF', null],
      ['What if the area near Okhla becomes residential?', 'WHAT_IF', null],
      ['Why is AQI high near Anand Vihar?', 'EXPLAIN_CAUSE', null],
      ['Flooding reported near ITO, respond now', 'INCIDENT_RESPONSE', 'DeclareIncident'],
      ['Test a heavy vehicle restriction policy', 'POLICY_TEST', 'EnactPolicy'],
      ['Where should we spend ₹100 Cr?', 'ALLOCATE_BUDGET', null],
      ['What infrastructure is connected to Rohini?', 'GRAPH_QUERY', null],
    ];
    for (const [text, type, firstCommand] of cases) {
      const { intent, proposal } = await ask(text);
      assert.equal(intent.type, type, text);
      assert.ok(proposal.evidence.length > 0, `${text}: evidence`);
      assert.ok(proposal.analysis?.kind, `${text}: analysis attached`);
      if (firstCommand) assert.equal(proposal.actions[0].commandType, firstCommand, text);
      else assert.equal(proposal.actions.length, 0, `${text}: analysis only`);
    }
  });

  it('keeps build requests on the original path', async () => {
    const { intent } = await ask('Build a hospital near Ashok Place');
    assert.equal(intent.type, 'BUILD_ASSET');
  });

  it('policy proposal enacts through ProposalTransaction', async () => {
    WorldState.reset();
    bootstrapSimulationCore({});
    const { proposal } = await ask('Introduce a low emission zone in central Delhi');
    ProposalTransaction.load(proposal);
    setSessionRole('planner');
    const reviewed = await ProposalTransaction.apply({});
    assert.equal(reviewed.ok, false);
    assert.match(reviewed.errors.join(' '), /commissioner/);
    setSessionRole('executive');
    const r = await ProposalTransaction.apply({});
    setSessionRole('all');
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.equal(WorldState.getSnapshot().policies[0].policyId, 'low_emission_zone');
  });
});

describe('incident + policy commands', () => {
  beforeEach(() => {
    WorldState.reset();
    CommandBus.clearHistory?.();
    bootstrapSimulationCore({});
  });

  it('declare → close road → resolve reopens, and undo restores', async () => {
    const incident = { id: 'INC-T-1', type: 'flood', severity: 'HIGH', center: { lng: 77.25, lat: 28.62 }, radiusKm: 3 };
    let r = await CommandBus.dispatch({ type: 'DeclareIncident', payload: { incident } });
    assert.equal(r.success, true, JSON.stringify(r.errors));
    r = await CommandBus.dispatch({ type: 'DeclareIncident', payload: { incident } });
    assert.equal(r.success, false, 'duplicate rejected');
    r = await CommandBus.dispatch({ type: 'CloseRoad', payload: { incidentId: 'INC-T-1', roadId: 'ring_road#3' } });
    assert.equal(r.success, true);
    assert.equal(WorldState.getSnapshot().roads[0].status, 'CLOSED');
    r = await CommandBus.dispatch({ type: 'ResolveIncident', payload: { incidentId: 'INC-T-1' } });
    assert.equal(r.success, true);
    const s = WorldState.getSnapshot();
    assert.equal(s.incidents[0].status, 'RESOLVED');
    assert.equal(s.roads[0].status, 'REOPENED');
    await CommandBus.undo();
    assert.equal(WorldState.getSnapshot().incidents[0].status, 'ACTIVE');
    assert.equal(WorldState.getSnapshot().roads[0].status, 'CLOSED');
  });

  it('incident proposal applies through ProposalTransaction', async () => {
    const a = assessIncident(model, graph, { type: 'flood', center: { lng: 77.25, lat: 28.62 }, id: 'INC-T-2' });
    const loaded = ProposalTransaction.load(incidentToProposal(a));
    assert.equal(loaded.ok, true);
    setSessionRole('planner');
    const blocked = await ProposalTransaction.apply({});
    assert.equal(blocked.ok, false);
    setSessionRole('disaster');
    const res = await ProposalTransaction.apply({});
    setSessionRole('all');
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    const s = WorldState.getSnapshot();
    assert.equal(s.incidents.find((i) => i.id === 'INC-T-2').status, 'ACTIVE');
    assert.ok(s.incidents[0].deployments.length > 0);
  });

  it('enact / revoke policy with validation', async () => {
    let r = await CommandBus.dispatch({ type: 'EnactPolicy', payload: { policyId: 'nope' } });
    assert.equal(r.success, false);
    r = await CommandBus.dispatch({ type: 'EnactPolicy', payload: { policyId: 'low_emission_zone' } });
    assert.equal(r.success, true);
    const id = WorldState.getSnapshot().policies[0].id;
    assert.equal(WorldState.getSnapshot().policies[0].scope, 'central');
    r = await CommandBus.dispatch({ type: 'EnactPolicy', payload: { policyId: 'low_emission_zone' } });
    assert.equal(r.success, false, 'duplicate active policy rejected');
    r = await CommandBus.dispatch({ type: 'RevokePolicy', payload: { id } });
    assert.equal(r.success, true);
    assert.equal(WorldState.getSnapshot().policies[0].status, 'REVOKED');
  });
});
