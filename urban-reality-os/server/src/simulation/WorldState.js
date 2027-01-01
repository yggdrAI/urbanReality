/**
 * Authoritative simulation WorldState.
 * MapLibre / React must project from this — not mutate ad hoc.
 */
import EventBus from '../core/EventBus.js';
import {
  SCHEMA_VERSION,
  createEmptyWorldState,
  INTERACTION_MODES,
  INTERACTION_TRANSITIONS,
} from './schema.js';

const EVENT_LIMIT = 200;
const LISTENER_KEY = '__ur_worldstate_bridge__';

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

class WorldStateEngine {
  constructor() {
    /** @type {ReturnType<typeof createEmptyWorldState>} */
    this._state = createEmptyWorldState();
    this._listeners = new Set();
    this._bridged = false;
  }

  /**
   * Subscribe to state changes. Returns unsubscribe.
   * @param {(snap: object) => void} fn
   */
  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _notify() {
    this._state.updatedAt = new Date().toISOString();
    const snap = this.getSnapshot();
    for (const fn of this._listeners) {
      try {
        fn(snap);
      } catch {
        /* isolate subscribers */
      }
    }
    EventBus.emit('world:changed', { scenarioId: snap.scenarioId, updatedAt: snap.updatedAt });
  }

  getSnapshot() {
    return deepClone(this._state);
  }

  /** Primitive revision token for React subscriptions (no clone). */
  getRevision() {
    return this._state.updatedAt;
  }

  /**
   * Replace or patch internal state (command layer only).
   * @param {object|((s: object) => object)} updater
   */
  commit(updater) {
    const next = typeof updater === 'function' ? updater(this._state) : { ...this._state, ...updater };
    this._state = next;
    this._notify();
    return this.getSnapshot();
  }

  /**
   * Push a domain event into the ring buffer.
   * @param {{ type: string, payload?: object, at?: string }} event
   */
  pushEvent(event) {
    const entry = {
      type: String(event?.type || 'UNKNOWN'),
      payload: event?.payload ?? null,
      at: event?.at || new Date().toISOString(),
    };
    const events = [...this._state.events, entry];
    if (events.length > EVENT_LIMIT) events.splice(0, events.length - EVENT_LIMIT);
    this._state = { ...this._state, events, updatedAt: entry.at };
    this._notify();
    return entry;
  }

  /**
   * Interaction state machine transition.
   * @param {import('./schema.js').InteractionMode} mode
   * @param {object} [patch]
   */
  setInteractionMode(mode, patch = {}) {
    if (!Object.values(INTERACTION_MODES).includes(mode)) {
      const err = new Error(`Unknown interaction mode: ${mode}`);
      err.code = 'INTERACTION_MODE';
      throw err;
    }
    const current = this._state.simulation.interaction.mode;
    if (mode !== current && mode !== INTERACTION_MODES.IDLE) {
      const allowed = INTERACTION_TRANSITIONS[current] || [];
      if (!allowed.includes(mode)) {
        const err = new Error(`Illegal interaction transition ${current} → ${mode}`);
        err.code = 'INTERACTION_TRANSITION';
        throw err;
      }
    }

    this._state = {
      ...this._state,
      simulation: {
        ...this._state.simulation,
        interaction: {
          ...this._state.simulation.interaction,
          mode,
          ...patch,
        },
      },
    };
    this._notify();
    return this._state.simulation.interaction;
  }

  /** Soft set — used by bridge when hydrating without SM checks. */
  patchInteraction(patch) {
    this._state = {
      ...this._state,
      simulation: {
        ...this._state.simulation,
        interaction: {
          ...this._state.simulation.interaction,
          ...patch,
        },
      },
    };
    this._notify();
  }

  setAssets(assets) {
    const list = Array.isArray(assets) ? assets : [];
    this._state = {
      ...this._state,
      assets: list,
      infrastructure: {
        ...this._state.infrastructure,
        assetCount: list.length,
      },
    };
    this._notify();
  }

  upsertAsset(asset) {
    if (!asset?.id) return;
    const assets = this._state.assets.filter((a) => a.id !== asset.id);
    assets.push(asset);
    this.setAssets(assets);
  }

  removeAsset(id) {
    this.setAssets(this._state.assets.filter((a) => a.id !== id));
  }

  setClock(partial) {
    this._state = {
      ...this._state,
      simulation: {
        ...this._state.simulation,
        clock: { ...this._state.simulation.clock, ...partial },
      },
    };
    this._notify();
  }

  setCityGameMirror(cityGame = {}) {
    const pop = Number(cityGame.population);
    const budget = Number(cityGame.treasury);
    this._state = {
      ...this._state,
      population: {
        total: Number.isFinite(pop) ? pop : this._state.population.total,
        source: Number.isFinite(pop) ? 'citySimulation' : this._state.population.source,
      },
      economy: {
        budget: Number.isFinite(budget) ? budget : this._state.economy.budget,
        income: cityGame.income ?? this._state.economy.income,
        expenses: cityGame.expenses ?? this._state.economy.expenses,
        source: Number.isFinite(budget) ? 'citySimulation' : this._state.economy.source,
      },
      budget: Number.isFinite(budget) ? budget : this._state.budget,
      utilities: {
        power: cityGame.utilities?.power ?? this._state.utilities.power,
        water: cityGame.utilities?.water ?? this._state.utilities.water,
      },
      simulation: {
        ...this._state.simulation,
        running: !!cityGame.running,
        clock: {
          ...this._state.simulation.clock,
          day: cityGame.day ?? this._state.simulation.clock.day,
          hour: cityGame.time ?? this._state.simulation.clock.hour,
          paused: !cityGame.running,
        },
      },
      zoning: {
        tool: cityGame.zoningTool ?? this._state.zoning.tool,
        density: cityGame.zoningDensity ?? this._state.zoning.density,
      },
    };
    this._notify();
  }

  setEnvironment(partial) {
    this._state = {
      ...this._state,
      environment: { ...this._state.environment, ...partial },
    };
    this._notify();
  }

  setMetrics(metrics) {
    this._state = {
      ...this._state,
      metrics: { ...this._state.metrics, ...metrics },
    };
    this._notify();
  }

  /**
   * Serialize for exportScenario.
   */
  exportScenario(meta = {}) {
    return {
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      meta,
      world: this.getSnapshot(),
    };
  }

  /**
   * Import scenario JSON (v2.0). Returns false if unsupported.
   */
  importScenario(payload) {
    if (!payload || typeof payload !== 'object') return false;
    const version = payload.schemaVersion || payload.world?.schemaVersion;
    if (version !== SCHEMA_VERSION) return false;
    const world = payload.world || payload;
    if (!world.simulation || !Array.isArray(world.assets)) return false;
    this._state = deepClone({ ...createEmptyWorldState(), ...world, schemaVersion: SCHEMA_VERSION });
    this._notify();
    return true;
  }

  reset(overrides = {}) {
    this._state = createEmptyWorldState(overrides);
    this._notify();
  }

  /**
   * Bridge existing EventBus build/city events into WorldState (non-destructive).
   */
  bridgeEventBus() {
    if (this._bridged) return this;
    this._bridged = true;

    const onHydrated = (data) => {
      const placements = Array.isArray(data?.placements) ? data.placements : [];
      this.setAssets(placements.map(normalizePlacementAsset));
      if (Number.isFinite(data?.budget)) {
        this._state = {
          ...this._state,
          budget: data.budget,
          economy: { ...this._state.economy, budget: data.budget, source: 'buildingManager' },
        };
        this._notify();
      }
      this.pushEvent({ type: 'ASSETS_HYDRATED', payload: { count: placements.length } });
    };

    const onConfirmed = (placement) => {
      if (!placement?.id) return;
      this.upsertAsset(normalizePlacementAsset(placement));
      this.pushEvent({ type: 'ASSET_PLACED', payload: { id: placement.id, type: placement.type } });
      try {
        this.setInteractionMode(INTERACTION_MODES.IDLE);
      } catch {
        this.patchInteraction({ mode: INTERACTION_MODES.IDLE, placementPreview: null });
      }
    };

    const onRemoved = (placement) => {
      if (placement?.id) this.removeAsset(placement.id);
      this.pushEvent({ type: 'ASSET_REMOVED', payload: { id: placement?.id } });
    };

    const onSelected = (data) => {
      this.patchInteraction({
        mode: INTERACTION_MODES.PLACING,
        tool: data?.type || null,
      });
    };

    const onCityTick = (data) => {
      this.setCityGameMirror(data || {});
    };

    EventBus.on('build:hydrated', onHydrated);
    EventBus.on('build:confirmed', onConfirmed);
    EventBus.on('build:redone', onConfirmed);
    EventBus.on('build:undone', onRemoved);
    EventBus.on('build:selected', onSelected);
    EventBus.on('city:tick', onCityTick);

    // Stash for tests / destroy
    this[LISTENER_KEY] = { onHydrated, onConfirmed, onRemoved, onSelected, onCityTick };
    return this;
  }
}

function normalizePlacementAsset(placement) {
  return {
    id: placement.id,
    type: placement.type,
    kind: 'building',
    cells: placement.cells || [],
    rotation: placement.rotation ?? 0,
    cost: placement.cost ?? null,
    meta: placement.meta || {},
  };
}

const WorldState = new WorldStateEngine();

export default WorldState;
export { WorldStateEngine, normalizePlacementAsset };

if (typeof window !== 'undefined') {
  window.__UR_SIMULATION__ = {
    ...(window.__UR_SIMULATION__ || {}),
    WorldState,
  };
  window.UR_SIMULATION = window.__UR_SIMULATION__;
}
