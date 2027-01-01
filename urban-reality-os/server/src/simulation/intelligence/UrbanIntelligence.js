/**
 * UrbanIntelligence hub — one place the UI, AI provider and map overlay read from.
 *
 * base model   = CityModel built from reference data + live AQI + simulated facilities
 * effective    = base + enacted policies + incident road closures (WorldState feedback)
 * overlay      = what the map should show (metric, selection, candidates, cascade, incident)
 */
import WorldState from '../WorldState.js';
import EventBus from '../../core/EventBus.js';
import { CityModel } from './CityModel.js';
import { CORRIDORS, NCR_CITIES } from './referenceData.js';
import { activeRegion, listRegions, setActiveRegion } from './region.js';
import { graphOverview, reason as reasonGraph } from './knowledgeGraph.js';
import { pointPolylineKm, haversineKm } from './geo.js';
import { DATA_KINDS, makeProvenance, classifyFreshness } from './provenance.js';
import { METRICS, metricProvenance } from './zoneModel.js';
import { planSites, candidateToProposal, FACILITY_TYPES } from './siteSelection.js';
import { runWhatIf, simulateLandUseChange, chainSummary } from './scenario.js';
import { heatVulnerability, simulateGreenSpace } from './heat.js';
import { simulateGreenInfrastructure, suggestGreenSites } from './greenInfra.js';
import { waterSnapshot, projectWaterStress } from './water.js';
import { buildDependencyGraph, runCascade, describeAsset } from './dependencyGraph.js';
import { assessIncident, incidentToProposal } from './incident.js';
import { simulatePolicy, comparePolicies, applyEnactedPolicies } from './policy.js';
import { optimizeBudget, evaluateAllocation } from './budget.js';
import { cityHealth, wardProfile, compareCities, rankWards } from './insight.js';
import { explainAqi, explainHeat, explainFlood } from './explain.js';
import { ForecastLedger, buildObservatory, dataStatus } from './observatory.js';
import { inspectBuilding } from './building.js';
import { timeSeries, projectModel } from './timeMachine.js';
import { layerCatalog, readinessReport } from './authority.js';
import { getBoundaries, getUploads, layerRevision, registerUpload, validateGeoJSON } from './importer.js';
import { installDecisionCapture, listDecisions, fileDecision as fileDecisionRecord, setStage, recordObservation, briefText } from './decisions.js';
import { runStressTest, cityCascade, searchMission } from './operations.js';
import { probeExternalServices, twinHealth, observatoryOrEmpty } from './twinHealth.js';
import {
  floodSliceStatus, floodEvidenceChain, dataGapImpacts, readinessDimensions, deploymentReadiness,
  learnLoop as learnLoopState, simulationAssumptions, environmentStatus,
} from './proof.js';
import { listEvents, registerEvent, getEvent, listEvaluations, recordEvaluation, verifyEvent } from './events.js';
import { evaluateEvent, predictAt, validationReport } from './validation.js';
import { causalRegistry, transitionCausal } from './causal.js';
import { listModelChanges, openModelChange, advanceModelChange } from './modelGovernance.js';
import { getRequest, updateRequest, requestLetter } from './acquisition.js';
import { MODES, getMode, setMode, freezeSnapshot, snapshotMatches, getSnapshotManifest } from './dataMode.js';

const AQI_LOCATIONS = NCR_CITIES.map((c) => c.id);
const REFRESH_MS = 15 * 60 * 1000;
const CLOSURE_RADIUS_KM = 1.2;
const CLOSURE_MAX_CAPACITY_LOSS = 0.35;

function aqiBase() {
  let env = null;
  try { env = import.meta.env; } catch { env = null; }
  return String(env?.VITE_AQI_FORECAST_URL || '/aqi-api').replace(/\/$/, '');
}

async function fetchJsonSoft(url, timeoutMs = 20000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

/** Simulation asset type → dependency-graph facility. */
const ASSET_FACILITY = {
  hospital: { type: 'hospital', capacity: 200, unit: 'beds', critical: true },
  firestation: { type: 'fire_station', capacity: 4, unit: 'tenders', critical: true },
  policestation: { type: 'police', capacity: 30, unit: 'personnel', critical: false },
  metro: { type: 'metro', capacity: 40000, unit: 'riders/day', critical: false },
  waterplant: { type: 'water_plant', capacity: 20, unit: 'MGD', critical: true },
  powerplant: { type: 'substation', capacity: 100, unit: 'MVA', critical: true },
  solarplant: { type: 'substation', capacity: 25, unit: 'MVA', critical: false },
};

/** Evidence / provenance layer keys → choropleth metric. */
export const LAYER_METRIC = {
  aqi: 'aqi',
  population: 'densityPerKm2',
  traffic: 'vc',
  heat: 'heatExposedShare',
  flood: 'floodRisk',
  water: 'waterStress',
  emergency: 'emergencyMinutes',
  infrastructure: 'infraLoad',
  health: 'bedsPer1000',
  green: 'vegetation',
  policy: 'aqi',
  incident: 'floodRisk',
};

function sameKey(a, b) {
  return a === b;
}

class UrbanIntelligenceHub {
  constructor() {
    this._listeners = new Set();
    this._revision = 0;
    this._modelRevision = 0;
    this._snapshot = null;
    this._base = null;
    this._baseKey = null;
    this._effective = null;
    this._effectiveKey = null;
    this._graph = null;
    this._graphFor = null;
    this._worldKey = '';
    this._worldUnsub = null;
    this._timer = null;
    this._stations = [];
    this._surfaces = {};
    this.ledger = new ForecastLedger(typeof window !== 'undefined' ? window.localStorage : null);
    this.live = {
      status: 'idle',
      surfaceMeta: null,
      metrics: null,
      modelInfo: null,
      freshness: null,
      groups: null,
      localExplain: {},
      errors: [],
      lastRefreshAt: null,
    };
    this.overlay = {
      visible: true,
      metric: 'aqi',
      selectedZoneId: null,
      candidates: [],
      cascade: null,
      incident: null,
      greenSites: [],
      network: null,
      clickedAt: null,
      year: null,
      valueOverride: null,
      label: null,
      validation: null,
    };
  }

  // ── subscription ────────────────────────────────────────────────
  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _bump() {
    this._revision += 1;
    this._snapshot = null;
    for (const fn of this._listeners) {
      try { fn(this._revision); } catch { /* isolate */ }
    }
  }

  getRevision() {
    return this._revision;
  }

  /** Changes only when model inputs change (live data, world feedback) — not on overlay edits. */
  getModelRevision() {
    return this._modelRevision;
  }

  getSnapshot() {
    if (!this._snapshot) {
      this._snapshot = { revision: this._revision, live: this.live, overlay: this.overlay };
    }
    return this._snapshot;
  }

  // ── lifecycle ──────────────────────────────────────────────────
  start() {
    if (!this._worldUnsub) {
      let pending = false;
      this._worldUnsub = WorldState.subscribe(() => {
        if (pending) return;
        pending = true;
        setTimeout(() => {
          pending = false;
          const key = this._computeWorldKey();
          if (!sameKey(key, this._worldKey)) {
            this._worldKey = key;
            this._effective = null;
            this._modelRevision += 1;
            this._bump();
          }
        }, 60);
      });
      this._worldKey = this._computeWorldKey();
    }
    installDecisionCapture();
    if (this.live.status === 'idle') this.refreshLive();
    if (!this._timer && typeof setInterval === 'function') {
      this._timer = setInterval(() => this.refreshLive(), REFRESH_MS);
    }
    return this;
  }

  stop() {
    this._worldUnsub?.();
    this._worldUnsub = null;
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
  }

  // ── world feedback ─────────────────────────────────────────────
  _world() {
    const s = WorldState.getSnapshot();
    const facilities = (s.assets || [])
      .filter((a) => ASSET_FACILITY[String(a.type || '').toLowerCase()] && a.location && Number.isFinite(Number(a.location.lng)))
      .map((a) => {
        const def = ASSET_FACILITY[String(a.type).toLowerCase()];
        return {
          id: `sim_${a.id}`,
          ...def,
          name: `Simulated ${def.type.replace('_', ' ')} (${a.id})`,
          lat: Number(a.location.lat),
          lng: Number(a.location.lng),
          origin: 'simulation',
        };
      });
    return {
      facilities,
      policies: (s.policies || []).filter((p) => p.status === 'ACTIVE'),
      closures: (s.roads || []).filter((r) => r.status === 'CLOSED'),
      incidents: s.incidents || [],
    };
  }

  _computeWorldKey() {
    const w = this._world();
    return JSON.stringify([
      w.facilities.map((f) => [f.id, f.lng.toFixed(4), f.lat.toFixed(4)]),
      w.policies.map((p) => [p.id, p.scope, p.intensity]),
      w.closures.map((c) => c.roadId),
      w.incidents.map((i) => [i.id, i.status]),
    ]);
  }

  getWorldView() {
    return this._world();
  }

  // ── models ─────────────────────────────────────────────────────
  getBaseModel() {
    const w = this._world();
    const key = JSON.stringify([w.facilities.map((f) => f.id), this.live.surfaceMeta?.updatedAt || null, this._stations.length, layerRevision()]);
    if (!this._base || this._baseKey !== key) {
      this._base = CityModel.build({ aqiStations: this._stations, extraFacilities: w.facilities, boundaries: getBoundaries() });
      this._base.meta.aqi.staleStations = this._stations.filter((s) => s.status && s.status !== 'fresh').length;
      this._baseKey = key;
      this._effective = null;
    }
    return this._base;
  }

  /** Model including enacted policies + road closures. Every engine reads from this. */
  getModel() {
    const base = this.getBaseModel();
    const key = this._worldKey || this._computeWorldKey();
    if (this._effective && this._effectiveKey === `${this._baseKey}|${key}`) return this._effective;
    const w = this._world();
    const eff = base.clone();
    if (w.policies.length) applyEnactedPolicies(eff, w.policies);
    if (w.closures.length) this._applyClosures(eff, w.closures);
    eff.meta = { ...eff.meta, enactedPolicies: w.policies, closures: w.closures };
    eff.invalidate();
    this._effective = eff;
    this._effectiveKey = `${this._baseKey}|${key}`;
    return eff;
  }

  _applyClosures(model, closures) {
    for (const c of closures) {
      const [corridorId, segIdx] = String(c.roadId).split('#');
      const corridor = (model.meta.corridors || CORRIDORS).find((k) => k.id === (c.corridorId || corridorId));
      if (!corridor) continue;
      const i = Number(segIdx);
      const line = Number.isInteger(i) && i >= 1 && i < corridor.line.length ? [corridor.line[i - 1], corridor.line[i]] : corridor.line;
      for (const z of model.zones) {
        const d = pointPolylineKm(z.centroid, line);
        if (d >= CLOSURE_RADIUS_KM) continue;
        const loss = CLOSURE_MAX_CAPACITY_LOSS * (1 - d / CLOSURE_RADIUS_KM);
        z.modifiers.closureCapacityMult = (z.modifiers.closureCapacityMult ?? 1) * (1 - loss);
      }
    }
  }

  getGraph() {
    const m = this.getModel();
    if (this._graphFor !== m) {
      this._graph = buildDependencyGraph(m);
      this._graphFor = m;
    }
    return this._graph;
  }

  // ── live data ──────────────────────────────────────────────────
  async refreshLive() {
    if (this.live.status === 'loading') return;
    if (!MODES[getMode()].live) {
      if (this.live.status !== 'offline') {
        this.live = { ...this.live, status: 'offline', errors: [] };
        this._bump();
      }
      return;
    }
    const base = aqiBase();
    this.live = { ...this.live, status: 'loading', errors: [] };
    this._bump();
    const errors = [];

    const side = await Promise.allSettled([
      fetchJsonSoft(`${base}/api/v1/metrics`, 10000),
      fetchJsonSoft(`${base}/api/v1/model-info`, 10000),
      fetchJsonSoft(`${base}/api/v1/data-freshness`, 10000),
      fetchJsonSoft(`${base}/api/v1/explainability/groups`, 10000),
    ]);
    const [metrics, modelInfo, freshness, groups] = side.map((r) => (r.status === 'fulfilled' ? r.value : null));
    side.forEach((r, i) => { if (r.status === 'rejected') errors.push(`${['metrics', 'model-info', 'data-freshness', 'explainability'][i]}: ${r.reason?.message || r.reason}`); });
    this.live = {
      ...this.live,
      metrics: Array.isArray(metrics) ? metrics : this.live.metrics,
      modelInfo: modelInfo || this.live.modelInfo,
      freshness: freshness || this.live.freshness,
      groups: groups || this.live.groups,
    };
    this._bump();

    // Currents first (fast, sequential so the forecast server is not flooded).
    const all = [];
    let cpcbStatus = null;
    let generatedAt = null;
    for (const loc of AQI_LOCATIONS) {
      try {
        const s = await fetchJsonSoft(`${base}/api/v1/ncr-map-surface?location=${loc}&include_forecasts=false`, 90000);
        this._surfaces[loc] = { ok: true, generatedAt: s.generated_at, count: s.stations?.length || 0 };
        cpcbStatus = s.cpcb_status || cpcbStatus;
        generatedAt = s.generated_at || generatedAt;
        for (const st of s.stations || []) all.push({ ...st, location: loc });
      } catch (e) {
        this._surfaces[loc] = { ok: false, error: e?.message || String(e) };
        errors.push(`AQI ${loc}: ${e?.message || e}`);
      }
    }
    const seen = new Set();
    this._stations = all
      .filter((s) => Number.isFinite(Number(s.current_aqi)) && Number.isFinite(Number(s.latitude)) && !seen.has(s.station_id) && seen.add(s.station_id))
      .map((s) => ({
        id: s.station_id,
        name: s.name,
        lat: Number(s.latitude),
        lng: Number(s.longitude),
        value: Number(s.current_aqi),
        updatedAt: s.timestamp ? new Date(s.timestamp).toISOString() : null,
        source: s.current_source || null,
        status: s.current_status || null,
      }));
    this.ledger.scoreObservations(all.map((s) => ({ station_id: s.station_id, current_aqi: Number(s.current_aqi), timestamp: s.timestamp })));

    const times = this._stations.map((s) => s.updatedAt).filter(Boolean).sort();
    this.live = {
      ...this.live,
      status: this._stations.length ? (errors.length ? 'partial' : 'ready') : 'error',
      surfaceMeta: {
        updatedAt: times[times.length - 1] || null,
        oldestAt: times[0] || null,
        generatedAt,
        cpcbStatus,
        stations: all.length,
        withForecast: this.live.surfaceMeta?.withForecast ?? 0,
        sources: [...new Set(this._stations.map((s) => s.source).filter(Boolean))],
        locations: { ...this._surfaces },
      },
      metrics: Array.isArray(metrics) ? metrics : this.live.metrics,
      modelInfo: modelInfo || this.live.modelInfo,
      freshness: freshness || this.live.freshness,
      groups: groups || this.live.groups,
      errors,
      lastRefreshAt: new Date().toISOString(),
    };
    this._base = null;
    this._modelRevision += 1;
    this._bump();
    this._warmForecastLedger(base);
  }

  /** Background: log Delhi forecasts so live error can be scored when observations arrive. */
  async _warmForecastLedger(base) {
    try {
      const s = await fetchJsonSoft(`${base}/api/v1/ncr-map-surface?location=delhi&include_forecasts=true&warm_batch=4`, 180000);
      this.ledger.recordSurface(s.stations || []);
      this.live = {
        ...this.live,
        surfaceMeta: { ...(this.live.surfaceMeta || {}), withForecast: s.stations_with_forecast ?? (s.stations || []).filter((x) => x.forecasts?.h1).length, forecastStations: s.stations_total },
      };
      this._bump();
    } catch { /* forecasts are optional for the intelligence core */ }
  }

  async loadLocalExplain(zoneId, horizon = 12) {
    const m = this.getModel();
    const z = m.byId.get(zoneId);
    if (!z || !this._stations.length) return null;
    let best = null;
    for (const s of this._stations) {
      const d = haversineKm(z.centroid, s);
      if (!best || d < best.d) best = { s, d };
    }
    if (!best || best.d > 15) return null;
    const key = `${best.s.id}|${horizon}`;
    if (this.live.localExplain[key]) return this.live.localExplain[key];
    try {
      const data = await fetchJsonSoft(`${aqiBase()}/api/v1/explainability/local?station=${encodeURIComponent(best.s.id)}&horizon=${horizon}`, 30000);
      this.live = { ...this.live, localExplain: { ...this.live.localExplain, [key]: { ...data, stationKm: best.d } } };
      this._bump();
      return this.live.localExplain[key];
    } catch {
      return null;
    }
  }

  // ── overlay ────────────────────────────────────────────────────
  setOverlay(patch) {
    this.overlay = { ...this.overlay, ...patch };
    this._bump();
  }

  selectZone(zoneId) {
    this.setOverlay({ selectedZoneId: zoneId });
    EventBus.emit('intel:zone-selected', { zoneId });
  }

  /** "View on map" from evidence / provenance. */
  viewLayer(layer, extra = {}) {
    const metric = LAYER_METRIC[layer] || (METRICS[layer] ? layer : null);
    if (metric) this.setOverlay({ metric, visible: true, year: null, valueOverride: null, label: null, ...extra });
    EventBus.emit('intel:view-layer', { layer, metric, ...extra });
    return metric;
  }

  clearAnalysis() {
    this.setOverlay({ candidates: [], cascade: null, incident: null, greenSites: [], network: null, valueOverride: null, label: null, year: null, validation: null });
  }

  // ── lookup helpers (AI + UI) ───────────────────────────────────
  resolveLocation(text) {
    const q = String(text || '').toLowerCase();
    if (!q) return null;
    const region = activeRegion();
    const hit = (region.localities || [])
      .filter((l) => q.includes(l.name.toLowerCase()))
      .sort((a, b) => b.name.length - a.name.length)[0];
    if (hit) return { lng: hit.lng, lat: hit.lat, name: hit.name };
    const city = region.cities.find((c) => q.includes(c.name.toLowerCase()) || q.includes(c.id.replace('_', ' ')));
    if (city) {
      const ring = city.ring;
      const lng = ring.reduce((s, p) => s + p[0], 0) / ring.length;
      const lat = ring.reduce((s, p) => s + p[1], 0) / ring.length;
      return { lng, lat, name: city.name, cityId: city.id };
    }
    return null;
  }

  zoneAt(lng, lat) {
    return this.getModel().zoneAt(lng, lat);
  }

  metricInfo(key) {
    return { ...METRICS[key], key, provenance: metricProvenance(key) };
  }

  aqiFreshness() {
    return classifyFreshness(this.getModel().provenance().aqi);
  }

  // ── engines (all read the effective model) ─────────────────────
  planSites(opts) { return planSites(this.getModel(), opts); }
  siteProposal(result, candidate) { return candidateToProposal(result, candidate); }
  whatIf(spec) { return runWhatIf(this.getModel(), spec); }
  landUse(spec) { return simulateLandUseChange(this.getModel(), spec); }
  chainSummary(result, n) { return chainSummary(result, n); }
  heat(opts) { return heatVulnerability(this.getModel(), opts); }
  greenSpace(opts) { return simulateGreenSpace(this.getModel(), opts); }
  greenInfra(placements) { return simulateGreenInfrastructure(this.getModel(), placements); }
  greenSites(opts) { return suggestGreenSites(this.getModel(), opts); }
  water() { return waterSnapshot(this.getModel()); }
  waterProjection(opts) { return projectWaterStress(this.getModel(), opts); }
  cascade(hazard) { return runCascade(this.getModel(), this.getGraph(), hazard); }
  describeAsset(id) { return describeAsset(this.getGraph(), id); }
  assessIncident(input) { return assessIncident(this.getModel(), this.getGraph(), input); }
  incidentProposal(a) { return incidentToProposal(a); }
  policy(p) { return simulatePolicy(this.getModel(), p); }
  comparePolicies(list) { return comparePolicies(this.getModel(), list); }
  optimizeBudget(opts) { return optimizeBudget(this.getModel(), opts); }
  evaluateAllocation(alloc, opts) { return evaluateAllocation(this.getModel(), alloc, opts); }
  health(opts) { return cityHealth(this.getModel(), opts); }
  ward(zoneId) { return wardProfile(this.getModel(), zoneId); }
  rankWards(riskId, limit) { return rankWards(this.getModel(), riskId, limit); }
  compare(cityIds) { return compareCities(this.getModel(), cityIds); }
  region() {
    const p = activeRegion();
    return { id: p.id, name: p.name, cities: p.cities.map((c) => ({ id: c.id, name: c.name })) };
  }
  regions() { return listRegions(); }
  setRegion(id) {
    setActiveRegion(id);
    this._base = null;
    this._graph = null;
    this._graphFor = null;
    this._modelRevision += 1;
    this._bump();
  }
  knowledge(opts) { return reasonGraph(this.getModel(), this.getGraph(), opts); }
  graphOverview() { return graphOverview(this.getModel(), this.getGraph()); }

  authorityLayers() {
    return layerCatalog({ model: this.getModel(), live: this.live, uploads: getUploads() });
  }
  readiness() { return readinessReport(this.authorityLayers()); }
  importLayer(slot, text, meta) {
    const v = validateGeoJSON(slot, text, meta || {});
    if (!v.ok) return v;
    registerUpload(slot, v.record, v.geojson);
    this._base = null;
    this._graph = null;
    this._graphFor = null;
    this._effective = null;
    this._modelRevision += 1;
    this._bump();
    return v;
  }
  decisions() { return listDecisions(); }
  fileDecision(input) { const rec = fileDecisionRecord({ ...input, region: input?.region || this.region().name }); this._bump(); return rec; }
  setDecisionStage(id, stage) { const rec = setStage(id, stage); this._bump(); return rec; }
  observeDecision(id, obs) { const rec = recordObservation(id, obs); this._bump(); return rec; }
  brief(id) { return briefText(listDecisions().find((r) => r.id === id) || null, { regionName: this.region().name }); }
  stress(spec) { return runStressTest(this.getModel(), this.getGraph(), spec); }
  cityCascade(spec) { return cityCascade(this.getModel(), spec); }
  mission(spec) { return searchMission(this.getModel(), spec); }
  probeServices() { return MODES[getMode()].live ? probeExternalServices(aqiBase()) : Promise.resolve([]); }
  twinHealth(external) {
    return twinHealth({
      layers: this.authorityLayers(),
      live: this.live,
      external: external || [],
      observatory: observatoryOrEmpty(this.live),
    });
  }
  floodSlice() { return floodSliceStatus(this.authorityLayers(), getUploads()); }
  floodEvidence() { return floodEvidenceChain(this.authorityLayers(), getUploads()); }
  gaps() {
    return dataGapImpacts(this.authorityLayers(), getUploads()).map((g) => ({ ...g, request: getRequest(g.id) }));
  }
  _validatedEvents() {
    return new Set(listEvaluations().filter((e) => e.status === 'VALIDATED FOR THIS EVENT').map((e) => e.eventId)).size;
  }
  dimensions() {
    return readinessDimensions(this.authorityLayers(), { validatedEvents: this._validatedEvents(), registeredEvents: listEvents().length });
  }
  deployment() { return deploymentReadiness(); }
  causalRegistry() { return causalRegistry(listEvaluations(), listEvents()); }
  transitionCausal(id, target, body) { const r = transitionCausal(id, target, body, listEvaluations(), listEvents()); this._bump(); return r; }
  events() { return listEvents(); }
  event(id) { return getEvent(id); }
  verifyEvent(id) { return verifyEvent(getEvent(id)); }
  async registerEvent(input) { const r = await registerEvent(input); this._bump(); return r; }
  replayAt(id, hour) { const e = getEvent(id); return e ? predictAt(this.getBaseModel(), e, hour) : null; }
  evaluateEvent(id) {
    const e = getEvent(id);
    if (!e) return null;
    const { predictedExtent, ...result } = evaluateEvent(this.getBaseModel(), e);
    const rec = recordEvaluation(result);
    this._bump();
    return { ...rec, predictedExtent };
  }
  evaluations(eventId) { return listEvaluations(eventId); }
  validationReport(evaluationId) {
    const ev = listEvaluations().find((e) => e.id === evaluationId);
    const event = ev && getEvent(ev.eventId);
    return validationReport(event, ev, { regionName: this.region().name, limitations: this.assumptions().limitations });
  }
  modelChanges() { return listModelChanges(); }
  openModelChange(body) { const r = openModelChange(body); this._bump(); return r; }
  advanceModelChange(id, body) { const r = advanceModelChange(id, body); this._bump(); return r; }
  updateDataRequest(slot, patch) { const r = updateRequest(slot, patch); this._bump(); return r; }
  dataRequestLetter(slot) {
    const gap = this.gaps().find((g) => g.id === slot);
    return gap ? requestLetter(gap, gap.request, { regionName: this.region().name }) : '';
  }
  learnLoop() {
    return learnLoopState({ events: listEvents(), evaluations: listEvaluations(), decisions: listDecisions(), changes: listModelChanges() });
  }
  assumptions(scenario) { return simulationAssumptions(this.authorityLayers(), { validatedEvents: this._validatedEvents() }, scenario); }
  mode() { return { id: getMode(), ...MODES[getMode()], snapshot: getSnapshotManifest() }; }
  setMode(next) {
    const r = setMode(next);
    if (r.ok) {
      if (MODES[next].live) this.refreshLive();
      else this.live = { ...this.live, status: 'offline', errors: [] };
      this._bump();
    }
    return r;
  }
  async freezeSnapshot(by) { const s = await freezeSnapshot({ layers: this.authorityLayers(), events: listEvents() }, by); this._bump(); return s; }
  snapshotMatches() { return snapshotMatches({ layers: this.authorityLayers(), events: listEvents() }); }
  environment(probes) {
    return environmentStatus({ mode: getMode(), live: MODES[getMode()].live, probes, eventCount: listEvents().length });
  }
  timeSeries(metric, years) { return timeSeries(this.getModel(), metric, years); }
  projectModel(year) { return projectModel(this.getModel(), year); }
  inspectBuilding(feature) { return inspectBuilding(this.getModel(), feature); }

  explain(subject, zoneId) {
    const m = this.getModel();
    if (subject === 'heat') return explainHeat(m, zoneId);
    if (subject === 'flood') return explainFlood(m, zoneId);
    const z = m.byId.get(zoneId);
    let local = null;
    let localKm = Infinity;
    if (z) {
      for (const v of Object.values(this.live.localExplain)) {
        const st = this._stations.find((s) => s.id === v.station_id);
        const d = st ? haversineKm(z.centroid, st) : Infinity;
        if (d < localKm && d <= 15) {
          local = v;
          localKm = d;
        }
      }
    }
    return explainAqi(m, { zoneId, explainGroups: this.live.groups, localExplain: local });
  }

  observatory() {
    return buildObservatory({
      metrics: this.live.metrics,
      modelInfo: this.live.modelInfo,
      freshness: this.live.freshness,
      surfaceMeta: this.live.surfaceMeta,
      ledger: this.ledger,
    });
  }

  dataStatus() {
    return dataStatus(this.getModel(), { surfaceMeta: this.live.surfaceMeta, freshness: this.live.freshness });
  }

  facilityTypes() {
    return FACILITY_TYPES;
  }

  provenanceFor(layer) {
    if (layer === 'aqi') return this.getModel().provenance().aqi;
    if (layer === 'population') return this.getModel().provenance().zones;
    return makeProvenance({ source: 'Zone model v1', kind: DATA_KINDS.MODELED, layer });
  }
}

const UrbanIntelligence = new UrbanIntelligenceHub();
export default UrbanIntelligence;
export { UrbanIntelligenceHub };

if (typeof window !== 'undefined') {
  window.__UR_SIMULATION__ = { ...(window.__UR_SIMULATION__ || {}), UrbanIntelligence };
  window.UR_SIMULATION = window.__UR_SIMULATION__;
}
