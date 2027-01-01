/**
 * Simulation public API — Phase 4–6 interaction + AI + scenarios.
 */
import WorldState from './WorldState.js';
import CommandBus from './CommandBus.js';
import KPIRegistry from './kpi/KPIRegistry.js';
import SimulationClock from './SimulationClock.js';
import SimulationInteraction from './SimulationInteractionController.js';
import UrbanAI from './ai/UrbanAI.js';
import ProposalTransaction from './ai/ProposalTransaction.js';
import ScenarioRegistry from './scenarios/ScenarioRegistry.js';
import { SCHEMA_VERSION, INTERACTION_MODES, createEmptyWorldState } from './schema.js';
import { COMMAND_TYPES } from './commands/types.js';
import { PLACE_ASSET, createPlaceAssetHandler, placeAssetCommand } from './commands/PlaceAssetCommand.js';
import {
  REMOVE_ASSET,
  MOVE_ASSET,
  ROTATE_ASSET,
  createRemoveAssetHandler,
  createMoveAssetHandler,
  createRotateAssetHandler,
  removeAssetCommand,
} from './commands/RemoveAssetCommand.js';
import {
  SET_INTERACTION_MODE,
  SET_SIMULATION_TIME,
  START_SIMULATION,
  PAUSE_SIMULATION,
  RESET_SIMULATION,
  createSetInteractionModeHandler,
  createSetSimulationTimeHandler,
  createStartSimulationHandler,
  createPauseSimulationHandler,
  createResetSimulationHandler,
  setInteractionModeCommand,
  startSimulationCommand,
  pauseSimulationCommand,
  resetSimulationCommand,
  setSimulationTimeCommand,
} from './commands/SimulationControlCommands.js';
import {
  PAINT_ZONE,
  ERASE_ZONE,
  createPaintZoneHandler,
  createEraseZoneHandler,
  paintZoneCommand,
  eraseZoneCommand,
} from './commands/PaintZoneCommand.js';
import { registerIntelligenceCommands } from './commands/IntelligenceCommands.js';
import UrbanIntelligence from './intelligence/UrbanIntelligence.js';

let bootstrapped = false;

function exposeDebug() {
  if (typeof window === 'undefined') return;
  window.__UR_SIMULATION__ = {
    WorldState,
    CommandBus,
    KPIRegistry,
    SimulationClock,
    SimulationInteraction,
    UrbanAI,
    ProposalTransaction,
    ScenarioRegistry,
    UrbanIntelligence,
    SCHEMA_VERSION,
    INTERACTION_MODES,
    COMMAND_TYPES,
    get lastCommand() {
      return CommandBus.getLastCommand();
    },
    get lastCommandResult() {
      return CommandBus.getLastResult();
    },
    get lastEvent() {
      const events = WorldState.getSnapshot().events;
      return events[events.length - 1] || null;
    },
    get interactionMode() {
      return WorldState.getSnapshot().simulation.interaction.mode;
    },
    get simulationTime() {
      return WorldState.getSnapshot().simulation.clock;
    },
    get selectedEntityId() {
      return WorldState.getSnapshot().simulation.interaction.selectedEntityId;
    },
    dispatch: (cmd, ctx) => CommandBus.dispatch(cmd, ctx),
    undo: (ctx) => CommandBus.undo(ctx),
    redo: (ctx) => CommandBus.redo(ctx),
  };
  window.UR_SIMULATION = window.__UR_SIMULATION__;
}

/**
 * @param {{ buildEngine?: object, cityEngine?: object, map?: object }} [deps]
 */
export function bootstrapSimulationCore(deps = {}) {
  WorldState.bridgeEventBus();
  CommandBus.setDeps(deps);
  SimulationInteraction.setDeps(deps);
  UrbanAI.setDeps(deps);
  ScenarioRegistry.ensureBaseline();

  if (!bootstrapped) {
    CommandBus.register(PLACE_ASSET, createPlaceAssetHandler(deps));
    CommandBus.register(REMOVE_ASSET, createRemoveAssetHandler(deps));
    CommandBus.register(MOVE_ASSET, createMoveAssetHandler());
    CommandBus.register(ROTATE_ASSET, createRotateAssetHandler());
    CommandBus.register(SET_INTERACTION_MODE, createSetInteractionModeHandler());
    CommandBus.register(SET_SIMULATION_TIME, createSetSimulationTimeHandler());
    CommandBus.register(START_SIMULATION, createStartSimulationHandler());
    CommandBus.register(PAUSE_SIMULATION, createPauseSimulationHandler());
    CommandBus.register(RESET_SIMULATION, createResetSimulationHandler());
    CommandBus.register(PAINT_ZONE, createPaintZoneHandler(deps));
    CommandBus.register(ERASE_ZONE, createEraseZoneHandler(deps));
    registerIntelligenceCommands(CommandBus);

    WorldState.setClock({ paused: true, speed: 0 });
    WorldState.commit((s) => ({
      ...s,
      simulation: { ...s.simulation, running: false },
    }));
  } else {
    CommandBus.register(PLACE_ASSET, createPlaceAssetHandler(deps));
    CommandBus.register(REMOVE_ASSET, createRemoveAssetHandler(deps));
    CommandBus.register(PAINT_ZONE, createPaintZoneHandler(deps));
    CommandBus.register(ERASE_ZONE, createEraseZoneHandler(deps));
  }

  bootstrapped = true;
  exposeDebug();
  return {
    WorldState,
    CommandBus,
    KPIRegistry,
    SimulationClock,
    SimulationInteraction,
    UrbanAI,
    ProposalTransaction,
    ScenarioRegistry,
  };
}

export function isSimulationCoreReady() {
  return bootstrapped;
}

export {
  WorldState,
  CommandBus,
  KPIRegistry,
  SimulationClock,
  SimulationInteraction,
  UrbanAI,
  ProposalTransaction,
  ScenarioRegistry,
  UrbanIntelligence,
  SCHEMA_VERSION,
  INTERACTION_MODES,
  COMMAND_TYPES,
  createEmptyWorldState,
  PLACE_ASSET,
  REMOVE_ASSET,
  PAINT_ZONE,
  ERASE_ZONE,
  placeAssetCommand,
  removeAssetCommand,
  paintZoneCommand,
  eraseZoneCommand,
  setInteractionModeCommand,
  startSimulationCommand,
  pauseSimulationCommand,
  resetSimulationCommand,
  setSimulationTimeCommand,
};

export default {
  bootstrapSimulationCore,
  WorldState,
  CommandBus,
  KPIRegistry,
  SimulationClock,
  SimulationInteraction,
  UrbanAI,
  ScenarioRegistry,
};
