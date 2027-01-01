/**
 * ScenarioRegistry — real forks/snapshots on WorldState export/import.
 * Baseline remains recoverable; what-if never silently overwrites it.
 */
import WorldState from '../WorldState.js';
import KPIRegistry from '../kpi/KPIRegistry.js';
import EventBus from '../../core/EventBus.js';
import { SCHEMA_VERSION } from '../schema.js';

function deepClone(v) {
  return JSON.parse(JSON.stringify(v));
}

class ScenarioRegistryEngine {
  constructor() {
    /** @type {Map<string, object>} */
    this._store = new Map();
    this._baselineId = 'baseline';
    this._activeId = 'baseline';
    this._listeners = new Set();
    this._bootstrapped = false;
  }

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _notify() {
    for (const fn of this._listeners) {
      try { fn(this.list()); } catch { /* isolate */ }
    }
  }

  /**
   * Capture current world as baseline if empty.
   */
  ensureBaseline(name = 'Baseline') {
    if (this._store.has(this._baselineId)) return this.get(this._baselineId);
    const snap = WorldState.exportScenario({
      scenarioId: this._baselineId,
      name,
      description: '2026 current city (recoverable)',
    });
    const entry = {
      id: this._baselineId,
      name,
      description: 'Default city state',
      baseScenarioId: null,
      worldSnapshot: snap,
      modifications: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      status: 'active',
      protected: true,
    };
    this._store.set(this._baselineId, entry);
    this._activeId = this._baselineId;
    this._syncWorldMeta();
    this._bootstrapped = true;
    this._notify();
    return entry;
  }

  getBaselineId() {
    return this._baselineId;
  }

  getActiveId() {
    return this._activeId;
  }

  list() {
    return [...this._store.values()].map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      baseScenarioId: s.baseScenarioId,
      status: s.status,
      protected: Boolean(s.protected),
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    }));
  }

  get(id) {
    return this._store.get(id) || null;
  }

  /**
   * Persist current WorldState into the active scenario slot (not baseline overwrite unless active is baseline).
   */
  saveActive(meta = {}) {
    this.ensureBaseline();
    const id = this._activeId;
    const prev = this._store.get(id);
    if (!prev) return { ok: false, error: 'Unknown scenario' };
    const snap = WorldState.exportScenario({
      scenarioId: id,
      name: meta.name || prev.name,
      description: meta.description || prev.description,
    });
    const next = {
      ...prev,
      ...meta,
      worldSnapshot: snap,
      updatedAt: new Date().toISOString(),
    };
    this._store.set(id, next);
    this._syncWorldMeta();
    this._notify();
    EventBus.emit('scenario:saved', { id });
    return { ok: true, scenario: next };
  }

  /**
   * Fork from base — inherits snapshot; does not mutate baseline object.
   */
  fork(baseScenarioId = this._baselineId, opts = {}) {
    this.ensureBaseline();
    const base = this._store.get(baseScenarioId);
    if (!base?.worldSnapshot) return { ok: false, error: 'Base scenario missing snapshot' };

    // Ensure baseline snapshot is fresh if forking from active baseline
    if (baseScenarioId === this._activeId) {
      this.saveActive();
    }

    const id = opts.id || `scenario_${Date.now().toString(36)}`;
    if (this._store.has(id)) return { ok: false, error: 'Scenario id exists' };

    const entry = {
      id,
      name: opts.name || `Fork of ${base.name}`,
      description: opts.description || `What-if from ${baseScenarioId}`,
      baseScenarioId,
      worldSnapshot: deepClone(base.worldSnapshot),
      modifications: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      status: 'draft',
      protected: false,
    };
    this._store.set(id, entry);
    this._syncWorldMeta();
    this._notify();
    EventBus.emit('scenario:forked', { id, baseScenarioId });
    WorldState.pushEvent({ type: 'SCENARIO_FORKED', payload: { id, baseScenarioId } });
    return { ok: true, scenario: entry };
  }

  /**
   * Switch active scenario — loads snapshot into WorldState.
   */
  activate(id) {
    this.ensureBaseline();
    // Save current into previous active first (preserve edits)
    if (this._store.has(this._activeId)) {
      this.saveActive();
    }
    const target = this._store.get(id);
    if (!target?.worldSnapshot) return { ok: false, error: 'Scenario not found' };

    const ok = WorldState.importScenario(target.worldSnapshot);
    if (!ok) return { ok: false, error: 'Snapshot import failed (schema?)' };

    this._activeId = id;
    target.status = 'active';
    for (const s of this._store.values()) {
      if (s.id !== id && s.status === 'active') s.status = 'idle';
    }
    this._syncWorldMeta();
    this._notify();
    EventBus.emit('scenario:activated', { id });
    WorldState.pushEvent({ type: 'SCENARIO_ACTIVATED', payload: { id } });
    return { ok: true, scenario: target };
  }

  delete(id) {
    if (id === this._baselineId) return { ok: false, error: 'Cannot delete baseline' };
    if (!this._store.has(id)) return { ok: false, error: 'Not found' };
    if (this._activeId === id) {
      this.activate(this._baselineId);
    }
    this._store.delete(id);
    this._syncWorldMeta();
    this._notify();
    return { ok: true };
  }

  rename(id, name) {
    const s = this._store.get(id);
    if (!s) return { ok: false, error: 'Not found' };
    s.name = String(name || s.name);
    s.updatedAt = new Date().toISOString();
    this._syncWorldMeta();
    this._notify();
    return { ok: true, scenario: s };
  }

  /**
   * Compare KPI fields from stored snapshots (not live invent).
   */
  compare(idA, idB) {
    const a = this._store.get(idA);
    const b = this._store.get(idB);
    if (!a?.worldSnapshot || !b?.worldSnapshot) {
      return {
        available: false,
        error: 'One or both scenarios missing snapshots',
        deltas: {},
      };
    }

    const wa = a.worldSnapshot.world || a.worldSnapshot;
    const wb = b.worldSnapshot.world || b.worldSnapshot;

    const pick = (w, key) => {
      if (key === 'population') return w.population?.total ?? w.cityGame?.population ?? null;
      if (key === 'budget') return w.budget ?? w.economy?.budget ?? w.cityGame?.treasury ?? null;
      if (key === 'assetCount') return w.assets?.length ?? w.infrastructure?.assetCount ?? null;
      if (key === 'day') return w.simulation?.clock?.day ?? null;
      return null;
    };

    const keys = ['population', 'budget', 'assetCount', 'day'];
    const deltas = {};
    for (const key of keys) {
      const va = pick(wa, key);
      const vb = pick(wb, key);
      const available = va != null && vb != null && Number.isFinite(Number(va)) && Number.isFinite(Number(vb));
      deltas[key] = {
        a: va,
        b: vb,
        delta: available ? Number(vb) - Number(va) : null,
        available,
        label: available ? undefined : 'Model unavailable',
      };
    }

    // Live KPI registry for active world (informational)
    const live = {
      population: KPIRegistry.get('population'),
      budget: KPIRegistry.get('budget'),
    };

    return {
      available: true,
      a: { id: idA, name: a.name },
      b: { id: idB, name: b.name },
      deltas,
      live,
      schemaVersion: SCHEMA_VERSION,
    };
  }

  createSnapshot(label = 'manual') {
    this.ensureBaseline();
    return WorldState.exportScenario({ label, activeId: this._activeId });
  }

  restoreSnapshot(payload) {
    const ok = WorldState.importScenario(payload);
    if (!ok) return { ok: false, error: 'Invalid snapshot' };
    this._notify();
    return { ok: true };
  }

  /** Test / recovery — wipe non-baseline and re-capture baseline from current world */
  resetForTests() {
    this._store.clear();
    this._activeId = this._baselineId;
    this._bootstrapped = false;
    return this.ensureBaseline();
  }

  _syncWorldMeta() {
    WorldState.commit((s) => ({
      ...s,
      scenarioId: this._activeId,
      scenarios: {
        baselineId: this._baselineId,
        activeId: this._activeId,
        list: this.list().map((x) => ({
          scenarioId: x.id,
          name: x.name,
          description: x.description,
          status: x.status,
          createdAt: x.createdAt,
        })),
      },
    }));
  }
}

const ScenarioRegistry = new ScenarioRegistryEngine();
export default ScenarioRegistry;
export { ScenarioRegistryEngine };

if (typeof window !== 'undefined') {
  window.__UR_SIMULATION__ = {
    ...(window.__UR_SIMULATION__ || {}),
    ScenarioRegistry,
  };
  window.UR_SIMULATION = window.__UR_SIMULATION__;
}
