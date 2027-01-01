/**
 * Phase 3 command pipeline tests.
 * Run: node --test server/src/simulation/worldState.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldStateEngine } from './WorldState.js';
import { CommandBusEngine } from './CommandBus.js';
import {
  SCHEMA_VERSION,
  INTERACTION_MODES,
  createEmptyWorldState,
} from './schema.js';
import KPIRegistry from './kpi/KPIRegistry.js';
import SimulationClock from './SimulationClock.js';
import { createPlaceAssetHandler, PLACE_ASSET, placeAssetCommand } from './commands/PlaceAssetCommand.js';
import {
  createSetInteractionModeHandler,
  createStartSimulationHandler,
  createPauseSimulationHandler,
  createSetSimulationTimeHandler,
  createResetSimulationHandler,
  SET_INTERACTION_MODE,
  START_SIMULATION,
  PAUSE_SIMULATION,
  SET_SIMULATION_TIME,
  RESET_SIMULATION,
} from './commands/SimulationControlCommands.js';
import WorldState from './WorldState.js';

// ── Schema / interaction ──────────────────────────────────────────

test('createEmptyWorldState has schema 2.0', () => {
  const w = createEmptyWorldState();
  assert.equal(w.schemaVersion, SCHEMA_VERSION);
  assert.equal(w.simulation.interaction.mode, INTERACTION_MODES.IDLE);
});

test('IDLE → PLACING → CONFIRMING → IDLE', () => {
  const ws = new WorldStateEngine();
  ws.setInteractionMode(INTERACTION_MODES.PLACING);
  ws.setInteractionMode(INTERACTION_MODES.CONFIRMING);
  ws.setInteractionMode(INTERACTION_MODES.IDLE);
  assert.equal(ws.getSnapshot().simulation.interaction.mode, INTERACTION_MODES.IDLE);
});

test('invalid interaction transition rejected', () => {
  const ws = new WorldStateEngine();
  assert.throws(
    () => ws.setInteractionMode(INTERACTION_MODES.CONFIRMING),
    (err) => err.code === 'INTERACTION_TRANSITION',
  );
});

test('export / import preserves assets + clock', () => {
  const ws = new WorldStateEngine();
  ws.setAssets([{ id: 'asset_1', type: 'hospital', kind: 'building', cells: [[0, 0]] }]);
  ws.setClock({ day: 3, hour: 14 });
  const exported = ws.exportScenario();
  const ws2 = new WorldStateEngine();
  assert.equal(ws2.importScenario(exported), true);
  assert.equal(ws2.getSnapshot().assets[0].id, 'asset_1');
  assert.equal(ws2.getSnapshot().simulation.clock.day, 3);
});

// ── Preview vs commit ─────────────────────────────────────────────

test('preview does not mutate WorldState assets', () => {
  const ws = new WorldStateEngine();
  const before = ws.getSnapshot().assets.length;
  // Simulate preview-only: interaction patch, no upsert
  ws.patchInteraction({ placementPreview: { type: 'residential', location: { lng: 77.2, lat: 28.6 } } });
  assert.equal(ws.getSnapshot().assets.length, before);
  assert.ok(ws.getSnapshot().simulation.interaction.placementPreview);
});

test('PlaceAsset validate fails without preview', async () => {
  const handler = createPlaceAssetHandler({
    buildEngine: { preview: null, selectedBuilding: 'hospital' },
  });
  const v = await handler.validate({ assetType: 'hospital' }, {
    buildEngine: { preview: null, selectedBuilding: 'hospital' },
  });
  assert.equal(v.valid, false);
  assert.ok(v.errors.some((e) => e.code === 'NO_PREVIEW'));
});

test('valid PlaceAsset mutates WorldState; undo/redo via CommandBus', async () => {
  const placement = {
    id: 'build-test-1',
    type: 'hospital',
    cells: [[1, 1]],
    rotation: 0,
    cost: 100,
  };
  let preview = { type: 'hospital', location: { lng: 77.21, lat: 28.61 }, rotation: 0 };
  const history = [];
  const redoStack = [];

  const buildEngine = {
    preview,
    selectedBuilding: 'hospital',
    setSelectedBuilding: () => true,
    confirmPlacement: () => {
      const p = { ...placement };
      history.push({ kind: 'place', placement: p });
      buildEngine.preview = null;
      return p;
    },
    undo: () => {
      const entry = history.pop();
      if (!entry) return null;
      redoStack.push(entry);
      return entry.placement;
    },
    redo: () => {
      const entry = redoStack.pop();
      if (!entry) return null;
      history.push(entry);
      return entry.placement;
    },
  };

  const bus = new CommandBusEngine();
  const ws = new WorldStateEngine();
  bus.register(PLACE_ASSET, createPlaceAssetHandler({ buildEngine }));

  // Ensure preview present for validate
  buildEngine.preview = preview;

  const placed = await bus.dispatch(
    placeAssetCommand({ type: 'hospital' }),
    { world: ws, buildEngine },
  );
  assert.equal(placed.success, true);
  assert.equal(ws.getSnapshot().assets.some((a) => a.id === 'build-test-1'), true);

  const undone = await bus.undo({ world: ws, buildEngine });
  assert.equal(undone.success, true);
  assert.equal(ws.getSnapshot().assets.some((a) => a.id === 'build-test-1'), false);

  const redone = await bus.redo({ world: ws, buildEngine });
  assert.equal(redone.success, true);
  assert.equal(ws.getSnapshot().assets.some((a) => a.id === 'build-test-1'), true);
});

test('invalid PlaceAsset does not commit', async () => {
  const buildEngine = {
    preview: null,
    selectedBuilding: 'hospital',
    confirmPlacement: () => {
      throw new Error('should not run');
    },
  };
  const bus = new CommandBusEngine();
  const ws = new WorldStateEngine();
  bus.register(PLACE_ASSET, createPlaceAssetHandler({ buildEngine }));
  const before = ws.getSnapshot().assets.length;
  const result = await bus.dispatch(placeAssetCommand({ type: 'hospital' }), { world: ws, buildEngine });
  assert.equal(result.success, false);
  assert.equal(ws.getSnapshot().assets.length, before);
});

// ── Simulation clock / start ──────────────────────────────────────

test('authoritative clock starts paused on fresh WorldState', () => {
  // Singleton may have been mutated by other tests — reset clock
  WorldState.setClock({ paused: true, speed: 0, day: 1, hour: 8 });
  WorldState.commit((s) => ({ ...s, simulation: { ...s.simulation, running: false } }));
  assert.equal(WorldState.getSnapshot().simulation.clock.paused, true);
  assert.equal(WorldState.getSnapshot().simulation.running, false);
});

test('StartSimulation / PauseSimulation / SetSimulationTime / Reset', async () => {
  const cityEngine = {
    _state: { running: false, gameDay: 1, gameTime: 8, speed: 'paused' },
    start() { this._state.running = true; },
    stop() { this._state.running = false; },
    pause() { this._state.speed = 'paused'; },
    setSpeed(s) { this._state.speed = s; },
  };

  const bus = new CommandBusEngine();
  bus.register(START_SIMULATION, createStartSimulationHandler());
  bus.register(PAUSE_SIMULATION, createPauseSimulationHandler());
  bus.register(SET_SIMULATION_TIME, createSetSimulationTimeHandler());
  bus.register(RESET_SIMULATION, createResetSimulationHandler());

  WorldState.setClock({ paused: true, speed: 0, day: 1, hour: 8 });

  const started = await bus.dispatch(
    { type: START_SIMULATION, payload: { speed: 'normal' } },
    { world: WorldState, cityEngine },
  );
  assert.equal(started.success, true);
  assert.equal(WorldState.getSnapshot().simulation.running, true);
  assert.equal(cityEngine._state.running, true);

  const timed = await bus.dispatch(
    { type: SET_SIMULATION_TIME, payload: { day: 5, hour: 12 } },
    { world: WorldState, cityEngine },
  );
  assert.equal(timed.success, true);
  assert.equal(WorldState.getSnapshot().simulation.clock.day, 5);
  assert.equal(cityEngine._state.gameDay, 5);

  const paused = await bus.dispatch(
    { type: PAUSE_SIMULATION, payload: {} },
    { world: WorldState, cityEngine },
  );
  assert.equal(paused.success, true);
  assert.equal(WorldState.getSnapshot().simulation.running, false);

  const reset = await bus.dispatch(
    { type: RESET_SIMULATION, payload: {} },
    { world: WorldState, cityEngine },
  );
  assert.equal(reset.success, true);
  assert.equal(WorldState.getSnapshot().simulation.clock.day, 1);
  assert.equal(WorldState.getSnapshot().simulation.clock.hour, 8);
});

test('SetInteractionMode command', async () => {
  const bus = new CommandBusEngine();
  bus.register(SET_INTERACTION_MODE, createSetInteractionModeHandler());
  WorldState.patchInteraction({ mode: INTERACTION_MODES.IDLE });
  const r = await bus.dispatch(
    { type: SET_INTERACTION_MODE, payload: { mode: INTERACTION_MODES.PLACING, patch: { tool: 'school' } } },
    { world: WorldState },
  );
  assert.equal(r.success, true);
  assert.equal(WorldState.getSnapshot().simulation.interaction.mode, INTERACTION_MODES.PLACING);
});

test('CommandBus rejects unknown commands with structured failure', async () => {
  const bus = new CommandBusEngine();
  const r = await bus.dispatch({ type: 'NoSuchCommand' });
  assert.equal(r.success, false);
  assert.equal(r.errors[0].code, 'COMMAND_UNKNOWN');
});

test('KPIRegistry assetCount available', () => {
  const kpi = KPIRegistry.get('assetCount');
  assert.equal(kpi.available, true);
});

test('SimulationClock.get mirrors WorldState', () => {
  WorldState.setClock({ day: 9, hour: 16, paused: true });
  assert.equal(SimulationClock.get().day, 9);
  assert.equal(SimulationClock.get().hour, 16);
});
