/**
 * Authoritative SimulationClock.
 *
 * WorldState.simulation.clock is the source of truth.
 * CitySimulationEngine / MapEngine.setTime are adapters only.
 *
 * Legacy adapters (documented):
 * - CitySimulationEngine._state.gameDay / gameTime  → synced FROM clock on start/set
 * - TimeSlider sky time (local React)               → presentation lighting only
 * - mapSlice.year + SimulationEngine                → year-projection adapter (unchanged)
 * - aqiMapHorizon                                   → AQI domain (unchanged)
 */
import WorldState from './WorldState.js';
import EventBus from '../core/EventBus.js';

function syncMapLighting(hour) {
  if (!Number.isFinite(hour)) return;
  try {
    // Lazy require path for Vite; dynamic import for optional MapEngine.
    // Avoid static import so Node unit tests don't load MapLibre.
    if (typeof window === 'undefined') return;
    import('../engines/MapEngine.js').then((mod) => {
      const MapEngine = mod.default || mod;
      MapEngine.setTime?.(hour);
    }).catch(() => {});
  } catch {
    /* map unready */
  }
}

const SimulationClock = {
  get() {
    return WorldState.getSnapshot().simulation.clock;
  },

  /**
   * @param {object} partial
   * @param {{ cityEngine?: object, syncMapLighting?: boolean }} [opts]
   */
  setTime(partial = {}, opts = {}) {
    WorldState.setClock(partial);
    const clock = this.get();

    if (opts.cityEngine?._state) {
      if (Number.isFinite(partial.day)) opts.cityEngine._state.gameDay = partial.day;
      if (Number.isFinite(partial.hour)) opts.cityEngine._state.gameTime = partial.hour;
    }

    if (opts.syncMapLighting !== false) {
      syncMapLighting(clock.hour);
    }

    EventBus.emit('simulation:clock', clock);
    return clock;
  },

  start({ cityEngine, speed = 'normal' } = {}) {
    WorldState.setClock({ paused: false, speed: speed === 'paused' ? 1 : mapSpeedToNumber(speed) });
    WorldState.commit((s) => ({
      ...s,
      simulation: { ...s.simulation, running: true },
    }));
    if (cityEngine) {
      if (speed && speed !== 'paused') cityEngine.setSpeed?.(speed);
      cityEngine.start?.();
    }
    WorldState.pushEvent({ type: 'SIMULATION_STARTED', payload: { speed } });
    EventBus.emit('simulation:started', { speed });
    return this.get();
  },

  pause({ cityEngine } = {}) {
    WorldState.setClock({ paused: true, speed: 0 });
    WorldState.commit((s) => ({
      ...s,
      simulation: { ...s.simulation, running: false },
    }));
    if (cityEngine) {
      cityEngine.pause?.();
      cityEngine.stop?.();
    }
    WorldState.pushEvent({ type: 'SIMULATION_PAUSED' });
    EventBus.emit('simulation:paused');
    return this.get();
  },

  reset({ cityEngine } = {}) {
    this.pause({ cityEngine });
    this.setTime({ day: 1, hour: 8, minute: 0, speed: 0, paused: true }, { cityEngine, syncMapLighting: false });
    if (cityEngine?._state) {
      cityEngine._state.gameDay = 1;
      cityEngine._state.gameTime = 8;
    }
    WorldState.pushEvent({ type: 'SIMULATION_RESET' });
    EventBus.emit('simulation:reset');
    return this.get();
  },
};

function mapSpeedToNumber(speed) {
  const map = { paused: 0, slow: 0.5, normal: 1, fast: 3, ultra: 8 };
  if (typeof speed === 'number' && Number.isFinite(speed)) return speed;
  return map[speed] ?? 1;
}

export default SimulationClock;
