/**
 * Phase 4 — interaction controller + zone command tests.
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import WorldState from './WorldState.js';
import CommandBus from './CommandBus.js';
import SimulationInteraction from './SimulationInteractionController.js';
import { INTERACTION_MODES } from './schema.js';
import { bootstrapSimulationCore } from './index.js';
import {
  setInteractionModeCommand,
  SET_INTERACTION_MODE,
} from './commands/SimulationControlCommands.js';
import { PAINT_ZONE, paintZoneCommand } from './commands/PaintZoneCommand.js';

function makeMockBuildEngine() {
  const placements = [];
  return {
    selectedBuilding: null,
    preview: null,
    __urCommandContext: false,
    setSelectedBuilding(type) {
      this.selectedBuilding = type;
      return true;
    },
    cancelPreview() {
      this.preview = null;
    },
    previewPlacement({ type, location }) {
      this.preview = {
        type,
        location,
        position: location,
        isValid: true,
        valid: true,
        rotation: 0,
      };
      return this.preview;
    },
    confirmPlacement() {
      if (!this.preview) throw new Error('No active preview');
      const placement = {
        id: `b_${placements.length + 1}`,
        type: this.preview.type,
        location: this.preview.location,
        position: this.preview.location,
        cost: 1000,
        cells: [],
        rotation: 0,
      };
      placements.push(placement);
      this.preview = null;
      return placement;
    },
    removePlacement(id) {
      const idx = placements.findIndex((p) => p.id === id);
      if (idx >= 0) return placements.splice(idx, 1)[0];
      return null;
    },
    getPlacements() {
      return [...placements];
    },
    undo() {
      return placements.pop() || null;
    },
    redo() {
      return null;
    },
  };
}

function makeMockCityEngine() {
  const zones = [];
  return {
    paintZone(location, zoneType, density, radius) {
      const entry = { location, zoneType, density, radius, id: `z_${zones.length}` };
      zones.push(entry);
      return [entry];
    },
    eraseZone(location, radius) {
      const removed = zones.splice(0, zones.length);
      return removed;
    },
    start() {},
    stop() {},
    pause() {},
    setSpeed() {},
  };
}

describe('Phase 4 interaction engine', () => {
  let buildEngine;
  let cityEngine;

  beforeEach(() => {
    WorldState.reset();
    buildEngine = makeMockBuildEngine();
    cityEngine = makeMockCityEngine();
    bootstrapSimulationCore({ buildEngine, cityEngine });
    SimulationInteraction.setDeps({ buildEngine, cityEngine });
    CommandBus.clearHistory();
  });

  it('enter build / placement mode via controller', async () => {
    const result = await SimulationInteraction.enterPlacing('residential');
    assert.equal(result.success, true);
    assert.equal(WorldState.getSnapshot().simulation.interaction.mode, INTERACTION_MODES.PLACING);
    assert.equal(WorldState.getSnapshot().simulation.interaction.tool, 'residential');
    assert.equal(SimulationInteraction.isPlacing(), true);
  });

  it('cancel placement returns IDLE and clears tool', async () => {
    await SimulationInteraction.enterPlacing('hospital');
    await SimulationInteraction.cancel();
    const i = WorldState.getSnapshot().simulation.interaction;
    assert.equal(i.mode, INTERACTION_MODES.IDLE);
    assert.equal(i.tool, null);
    assert.equal(SimulationInteraction.isPlacing(), false);
  });

  it('escape cancels placing without mutating assets', async () => {
    await SimulationInteraction.enterPlacing('school');
    const before = WorldState.getSnapshot().assets.length;
    await SimulationInteraction.escape();
    assert.equal(WorldState.getSnapshot().simulation.interaction.mode, INTERACTION_MODES.IDLE);
    assert.equal(WorldState.getSnapshot().assets.length, before);
  });

  it('preview is ephemeral and does not mutate assets', async () => {
    await SimulationInteraction.enterPlacing('greenery');
    const before = WorldState.getSnapshot().assets.length;
    SimulationInteraction.setEphemeralPreview({
      type: 'greenery',
      location: { lng: 77.2, lat: 28.6 },
      isValid: true,
    });
    assert.equal(WorldState.getSnapshot().assets.length, before);
    assert.ok(SimulationInteraction.getInteraction().ephemeralPreview);
    assert.ok(WorldState.getSnapshot().simulation.interaction.placementPreview);
  });

  it('confirm placement dispatches PlaceAsset and selects entity', async () => {
    await SimulationInteraction.enterPlacing('residential');
    buildEngine.previewPlacement({
      type: 'residential',
      location: { lng: 77.21, lat: 28.61 },
    });
    const result = await SimulationInteraction.confirmPlacement({ buildEngine });
    assert.equal(result.success, true);
    const placement = result.result?.placement;
    assert.ok(placement?.id);
    assert.equal(
      WorldState.getSnapshot().simulation.interaction.selectedEntityId,
      placement.id,
    );
    assert.equal(
      WorldState.getSnapshot().simulation.interaction.mode,
      INTERACTION_MODES.INSPECTING,
    );
    assert.ok(WorldState.getSnapshot().assets.some((a) => a.id === placement.id));
  });

  it('failed placement does not modify assets', async () => {
    await SimulationInteraction.enterPlacing('residential');
    buildEngine.preview = null;
    const before = WorldState.getSnapshot().assets.length;
    const result = await SimulationInteraction.confirmPlacement({ buildEngine });
    assert.equal(result.success, false);
    assert.equal(WorldState.getSnapshot().assets.length, before);
  });

  it('select / clear selection uses selectedEntityId', async () => {
    WorldState.upsertAsset({
      id: 'hospital_001',
      type: 'hospital',
      location: { lng: 77.2, lat: 28.6 },
    });
    await SimulationInteraction.selectEntity('hospital_001');
    assert.equal(WorldState.getSnapshot().simulation.interaction.selectedEntityId, 'hospital_001');
    assert.equal(WorldState.getSnapshot().simulation.interaction.mode, INTERACTION_MODES.INSPECTING);
    const resolved = SimulationInteraction.resolveSelectedEntity();
    assert.equal(resolved?.id, 'hospital_001');
    await SimulationInteraction.clearSelection();
    assert.equal(WorldState.getSnapshot().simulation.interaction.selectedEntityId, null);
    assert.equal(WorldState.getSnapshot().simulation.interaction.mode, INTERACTION_MODES.IDLE);
  });

  it('deleteSelected dispatches RemoveAsset', async () => {
    await SimulationInteraction.enterPlacing('residential');
    buildEngine.previewPlacement({
      type: 'residential',
      location: { lng: 77.22, lat: 28.62 },
    });
    const placed = await SimulationInteraction.confirmPlacement({ buildEngine });
    const id = placed.result.placement.id;
    const result = await SimulationInteraction.deleteSelected();
    assert.equal(result.success, true);
    assert.equal(WorldState.getSnapshot().simulation.interaction.selectedEntityId, null);
    assert.ok(!WorldState.getSnapshot().assets.some((a) => a.id === id));
  });

  it('zone paint goes through CommandBus', async () => {
    const result = await CommandBus.dispatch(
      paintZoneCommand({
        location: { lng: 77.2, lat: 28.6 },
        zoneType: 'residential',
        density: 'medium',
        radius: 1,
      }),
      { cityEngine },
    );
    assert.equal(result.success, true);
    assert.equal(CommandBus.getLastCommand()?.type, PAINT_ZONE);
  });

  it('zone undo via CommandBus', async () => {
    await CommandBus.dispatch(
      paintZoneCommand({
        location: { lng: 77.2, lat: 28.6 },
        zoneType: 'commercial',
        density: 'high',
        radius: 1,
      }),
      { cityEngine },
    );
    const undoResult = await CommandBus.undo({ cityEngine });
    assert.equal(undoResult.success, true);
  });

  it('isPlacing is derived from WorldState mode only', async () => {
    assert.equal(SimulationInteraction.getInteraction().isPlacing, false);
    await SimulationInteraction.enterPlacing('road');
    assert.equal(SimulationInteraction.getInteraction().isPlacing, true);
    const mode = WorldState.getSnapshot().simulation.interaction.mode;
    assert.equal(
      SimulationInteraction.getInteraction().isPlacing,
      mode === INTERACTION_MODES.PLACING
        || mode === INTERACTION_MODES.POSITIONING
        || mode === INTERACTION_MODES.ROTATING
        || mode === INTERACTION_MODES.CONFIRMING,
    );
  });

  it('Ctrl+Z path: undo after place', async () => {
    await SimulationInteraction.enterPlacing('residential');
    buildEngine.previewPlacement({
      type: 'residential',
      location: { lng: 77.23, lat: 28.63 },
    });
    const placed = await SimulationInteraction.confirmPlacement({ buildEngine });
    const id = placed.result.placement.id;
    // Leave inspecting so undo isn't fighting selection UX
    await SimulationInteraction.clearSelection();
    const undo = await SimulationInteraction.undo();
    assert.equal(undo.success, true);
    assert.ok(!WorldState.getSnapshot().assets.some((a) => a.id === id));
  });

  it('setInteractionMode command works', async () => {
    const result = await CommandBus.dispatch(
      setInteractionModeCommand(INTERACTION_MODES.SELECTING),
    );
    assert.equal(result.success, true);
    assert.equal(WorldState.getSnapshot().simulation.interaction.mode, INTERACTION_MODES.SELECTING);
    assert.equal(CommandBus.getLastCommand()?.type, SET_INTERACTION_MODE);
  });
});
