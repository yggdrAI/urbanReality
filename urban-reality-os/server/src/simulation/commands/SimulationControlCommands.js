/**
 * Interaction + simulation clock commands.
 */
import { INTERACTION_MODES } from '../schema.js';
import { COMMAND_TYPES } from './types.js';
import SimulationClock from '../SimulationClock.js';

export const SET_INTERACTION_MODE = COMMAND_TYPES.SET_INTERACTION_MODE;
export const SET_SIMULATION_TIME = COMMAND_TYPES.SET_SIMULATION_TIME;
export const START_SIMULATION = COMMAND_TYPES.START_SIMULATION;
export const PAUSE_SIMULATION = COMMAND_TYPES.PAUSE_SIMULATION;
export const RESET_SIMULATION = COMMAND_TYPES.RESET_SIMULATION;

export function createSetInteractionModeHandler() {
  return {
    async validate(payload) {
      const mode = payload?.mode;
      if (!mode || !Object.values(INTERACTION_MODES).includes(mode)) {
        return {
          valid: false,
          errors: [{ code: 'INVALID_MODE', message: `Unknown mode: ${mode}` }],
          warnings: [],
          metrics: {},
        };
      }
      return { valid: true, errors: [], warnings: [], metrics: {} };
    },
    async execute(payload, ctx) {
      const prev = ctx.world.getSnapshot().simulation.interaction.mode;
      try {
        ctx.world.setInteractionMode(payload.mode, payload.patch || {});
      } catch (err) {
        if (err.code === 'INTERACTION_TRANSITION') {
          const fail = new Error(err.message);
          fail.code = 'INTERACTION_TRANSITION';
          throw fail;
        }
        throw err;
      }
      return {
        affectedEntities: [],
        events: ['INTERACTION_MODE_CHANGED'],
        previousMode: prev,
        mode: payload.mode,
      };
    },
    // Interaction mode changes are not on the placement undo stack by default.
  };
}

export function createSetSimulationTimeHandler() {
  return {
    async validate(payload) {
      if (!payload || typeof payload !== 'object') {
        return {
          valid: false,
          errors: [{ code: 'INVALID_TIME', message: 'SetSimulationTime requires clock fields' }],
          warnings: [],
          metrics: {},
        };
      }
      return { valid: true, errors: [], warnings: [], metrics: {} };
    },
    async execute(payload, ctx) {
      const prev = { ...ctx.world.getSnapshot().simulation.clock };
      SimulationClock.setTime(payload, { cityEngine: ctx.cityEngine });
      return {
        affectedEntities: [],
        events: ['SIMULATION_TIME_CHANGED'],
        previous: prev,
        clock: ctx.world.getSnapshot().simulation.clock,
      };
    },
  };
}

export function createStartSimulationHandler() {
  return {
    async validate(_payload, ctx) {
      if (!ctx.cityEngine?.start) {
        return {
          valid: false,
          errors: [{ code: 'NO_CITY_ENGINE', message: 'CitySimulationEngine unavailable' }],
          warnings: [],
          metrics: {},
        };
      }
      return { valid: true, errors: [], warnings: [], metrics: {} };
    },
    async execute(payload, ctx) {
      const speed = payload?.speed || 'normal';
      try {
        ctx.world?.setInteractionMode?.(INTERACTION_MODES.SIMULATING, {
          tool: null,
          placementPreview: null,
        });
      } catch {
        ctx.world?.patchInteraction?.({ mode: INTERACTION_MODES.SIMULATING, tool: null });
      }
      SimulationClock.start({ cityEngine: ctx.cityEngine, speed });
      return {
        affectedEntities: [],
        events: ['SIMULATION_STARTED'],
        clock: ctx.world.getSnapshot().simulation.clock,
      };
    },
  };
}

export function createPauseSimulationHandler() {
  return {
    async validate(_payload, ctx) {
      if (!ctx.cityEngine?.stop && !ctx.cityEngine?.pause) {
        return {
          valid: false,
          errors: [{ code: 'NO_CITY_ENGINE', message: 'CitySimulationEngine unavailable' }],
          warnings: [],
          metrics: {},
        };
      }
      return { valid: true, errors: [], warnings: [], metrics: {} };
    },
    async execute(_payload, ctx) {
      SimulationClock.pause({ cityEngine: ctx.cityEngine });
      const mode = ctx.world.getSnapshot().simulation.interaction.mode;
      if (mode === INTERACTION_MODES.SIMULATING) {
        try {
          ctx.world.setInteractionMode(INTERACTION_MODES.IDLE);
        } catch {
          ctx.world.patchInteraction?.({ mode: INTERACTION_MODES.IDLE });
        }
      }
      return {
        affectedEntities: [],
        events: ['SIMULATION_PAUSED'],
        clock: ctx.world.getSnapshot().simulation.clock,
      };
    },
  };
}

export function createResetSimulationHandler() {
  return {
    async validate() {
      return { valid: true, errors: [], warnings: [], metrics: {} };
    },
    async execute(_payload, ctx) {
      SimulationClock.reset({ cityEngine: ctx.cityEngine });
      try {
        ctx.world.setInteractionMode(INTERACTION_MODES.IDLE, {
          tool: null,
          placementPreview: null,
        });
      } catch {
        ctx.world.patchInteraction?.({ mode: INTERACTION_MODES.IDLE, tool: null });
      }
      return {
        affectedEntities: [],
        events: ['SIMULATION_RESET'],
        clock: ctx.world.getSnapshot().simulation.clock,
      };
    },
  };
}

export function setInteractionModeCommand(mode, patch = {}) {
  return { type: SET_INTERACTION_MODE, payload: { mode, patch } };
}

export function startSimulationCommand(payload = {}) {
  return { type: START_SIMULATION, payload };
}

export function pauseSimulationCommand(payload = {}) {
  return { type: PAUSE_SIMULATION, payload };
}

export function resetSimulationCommand(payload = {}) {
  return { type: RESET_SIMULATION, payload };
}

export function setSimulationTimeCommand(payload = {}) {
  return { type: SET_SIMULATION_TIME, payload };
}
