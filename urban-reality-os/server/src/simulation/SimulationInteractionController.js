/**
 * SimulationInteractionController — central coordinator for map/sim UX.
 * WorldState.interaction.mode is authoritative; React mirrors only.
 */
import WorldState from './WorldState.js';
import CommandBus from './CommandBus.js';
import EventBus from '../core/EventBus.js';
import { INTERACTION_MODES } from './schema.js';
import {
  setInteractionModeCommand,
  startSimulationCommand,
  pauseSimulationCommand,
} from './commands/SimulationControlCommands.js';
import { placeAssetCommand } from './commands/PlaceAssetCommand.js';
import { removeAssetCommand } from './commands/RemoveAssetCommand.js';
import { paintZoneCommand, eraseZoneCommand } from './commands/PaintZoneCommand.js';

const MUTATING_MODES = new Set([
  INTERACTION_MODES.PLACING,
  INTERACTION_MODES.POSITIONING,
  INTERACTION_MODES.ROTATING,
  INTERACTION_MODES.CONFIRMING,
]);

class SimulationInteractionController {
  constructor() {
    this._deps = {};
    this._listeners = new Set();
    /** @type {object|null} ephemeral preview (never WorldState assets) */
    this._ephemeralPreview = null;
    this._bootstrapped = false;
  }

  setDeps(deps = {}) {
    this._deps = { ...this._deps, ...deps };
  }

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _notify() {
    const snap = this.getInteraction();
    for (const fn of this._listeners) {
      try { fn(snap); } catch { /* isolate */ }
    }
  }

  getInteraction() {
    const i = WorldState.getSnapshot().simulation.interaction;
    return {
      ...i,
      isPlacing: MUTATING_MODES.has(i.mode),
      isInspecting: i.mode === INTERACTION_MODES.INSPECTING,
      isSimulating: i.mode === INTERACTION_MODES.SIMULATING
        || WorldState.getSnapshot().simulation.running,
      blocksMapLocationPick: MUTATING_MODES.has(i.mode),
      ephemeralPreview: this._ephemeralPreview,
    };
  }

  isPlacing() {
    return this.getInteraction().isPlacing;
  }

  blocksMapLocationPick() {
    return this.getInteraction().blocksMapLocationPick;
  }

  async _setMode(mode, patch = {}) {
    const result = await CommandBus.dispatch(
      setInteractionModeCommand(mode, patch),
      this._deps,
    );
    this._notify();
    return result;
  }

  /** Enter placement for an asset/zone brush tool. */
  async enterPlacing(tool, opts = {}) {
    const buildEngine = this._deps.buildEngine || opts.buildEngine;
    const { mode } = this.getInteraction();
    // Explicit BUILD transition: leave SIMULATING before mutating
    if (mode === INTERACTION_MODES.SIMULATING) {
      await CommandBus.dispatch(pauseSimulationCommand(), this._deps);
      await this._setMode(INTERACTION_MODES.IDLE, { tool: null });
    }
    if (tool && buildEngine?.setSelectedBuilding) {
      buildEngine.setSelectedBuilding(tool);
    }
    this._ephemeralPreview = null;
    const result = await this._setMode(INTERACTION_MODES.PLACING, {
      tool: tool || null,
      selectedEntityId: null,
      selectedEntityType: null,
      placementPreview: null,
      lastValidation: null,
    });
    EventBus.emit('interaction:placing', { tool });
    return result;
  }

  /** Cancel placement / clear selection → IDLE */
  async cancel() {
    const buildEngine = this._deps.buildEngine;
    buildEngine?.cancelPreview?.();
    this._ephemeralPreview = null;
    const result = await this._setMode(INTERACTION_MODES.IDLE, {
      tool: null,
      placementPreview: null,
      lastValidation: null,
      selectedEntityId: null,
    });
    EventBus.emit('interaction:cancelled');
    return result;
  }

  async escape() {
    const { mode } = this.getInteraction();
    if (mode === INTERACTION_MODES.PLACING
      || mode === INTERACTION_MODES.POSITIONING
      || mode === INTERACTION_MODES.ROTATING
      || mode === INTERACTION_MODES.CONFIRMING) {
      return this.cancel();
    }
    if (mode === INTERACTION_MODES.INSPECTING || mode === INTERACTION_MODES.SELECTING) {
      return this.clearSelection();
    }
    return this._setMode(INTERACTION_MODES.IDLE);
  }

  setEphemeralPreview(preview) {
    this._ephemeralPreview = preview || null;
    // Presentation-only — patch lastValidation for debug overlay, not assets
    WorldState.patchInteraction({
      placementPreview: preview
        ? {
            type: preview.type,
            location: preview.location || preview.position || null,
            valid: Boolean(preview.isValid ?? preview.valid),
            reason: preview.reason || null,
          }
        : null,
      lastValidation: preview
        ? {
            valid: Boolean(preview.isValid ?? preview.valid),
            reason: preview.reason || null,
            evaluated: ['coordinates', 'buildingManager'],
            notEvaluated: ['flood', 'utilities', 'slope'],
          }
        : null,
    });
    this._notify();
  }

  async beginConfirming(preview) {
    this.setEphemeralPreview(preview);
    return this._setMode(INTERACTION_MODES.CONFIRMING, {
      placementPreview: preview
        ? {
            type: preview.type,
            location: preview.location || preview.position || null,
            valid: Boolean(preview.isValid ?? preview.valid),
            reason: preview.reason || null,
          }
        : null,
    });
  }

  async confirmPlacement(opts = {}) {
    const buildEngine = this._deps.buildEngine || opts.buildEngine;
    const map = opts.map || this._deps.map || null;
    const tool = this.getInteraction().tool;
    const result = await CommandBus.dispatch(
      placeAssetCommand({ type: tool, map }),
      { ...this._deps, buildEngine, map },
    );
    if (result.success) {
      const placement = result.result?.placement;
      this._ephemeralPreview = null;
      if (placement?.id) {
        await this.selectEntity(placement.id, { type: 'asset', openInspector: true });
      }
    }
    this._notify();
    return result;
  }

  async selectEntity(id, { type = 'asset', openInspector = true } = {}) {
    if (!id) return this.clearSelection();
    const mode = openInspector ? INTERACTION_MODES.INSPECTING : INTERACTION_MODES.SELECTING;
    const result = await this._setMode(mode, {
      selectedEntityId: String(id),
      selectedEntityType: type,
      tool: null,
      placementPreview: null,
    });
    EventBus.emit('interaction:selected', { id, type });
    return result;
  }

  async clearSelection() {
    const result = await this._setMode(INTERACTION_MODES.IDLE, {
      selectedEntityId: null,
      selectedEntityType: null,
    });
    EventBus.emit('interaction:selection-cleared');
    return result;
  }

  resolveSelectedEntity() {
    const { selectedEntityId } = this.getInteraction();
    if (!selectedEntityId) return null;
    const assets = WorldState.getSnapshot().assets || [];
    return assets.find((a) => String(a.id) === String(selectedEntityId)) || null;
  }

  async deleteSelected() {
    const { selectedEntityId } = this.getInteraction();
    if (!selectedEntityId) {
      return { success: false, errors: [{ code: 'NO_SELECTION', message: 'No entity selected' }] };
    }
    const result = await CommandBus.dispatch(
      removeAssetCommand({ id: selectedEntityId }),
      this._deps,
    );
    if (result.success) await this.clearSelection();
    return result;
  }

  async paintZone(pointer, { erase = false, zoneType, density, radius } = {}) {
    const cmd = erase
      ? eraseZoneCommand({ location: pointer, radius })
      : paintZoneCommand({ location: pointer, zoneType, density, radius });
    return CommandBus.dispatch(cmd, this._deps);
  }

  async undo() {
    return CommandBus.undo(this._deps);
  }

  async redo() {
    return CommandBus.redo(this._deps);
  }

  async toggleSimulationPlay(speed = 'normal') {
    const running = WorldState.getSnapshot().simulation.running;
    if (running) {
      return CommandBus.dispatch(pauseSimulationCommand(), this._deps);
    }
    await this._setMode(INTERACTION_MODES.SIMULATING);
    return CommandBus.dispatch(startSimulationCommand({ speed }), this._deps);
  }

  /**
   * Hit-test placement under lng/lat (nearest cell centroid).
   */
  hitTestAsset(lng, lat, maxDeg = 0.0015) {
    const assets = WorldState.getSnapshot().assets || [];
    let best = null;
    let bestD = Infinity;
    for (const a of assets) {
      const loc = a.location || a.position;
      let x = Number(loc?.lng);
      let y = Number(loc?.lat);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        const cell = a.cells?.[0];
        if (Array.isArray(cell) && cell.length >= 2) {
          // cells may be {x,y} objects or [lng,lat] — BuildingManager uses snapped coords in location
          continue;
        }
        if (cell && Number.isFinite(cell.x)) {
          // grid cells — skip without gridSize
          continue;
        }
        continue;
      }
      const d = Math.hypot(x - lng, y - lat);
      if (d < bestD && d <= maxDeg) {
        bestD = d;
        best = a;
      }
    }
    // Fallback: match by first cell if location missing — use buildEngine placements
    if (!best && this._deps.buildEngine?.getPlacements) {
      const placements = this._deps.buildEngine.getPlacements();
      for (const p of placements) {
        const loc = p.location || p.position;
        const x = Number(loc?.lng);
        const y = Number(loc?.lat);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        const d = Math.hypot(x - lng, y - lat);
        if (d < bestD && d <= maxDeg) {
          bestD = d;
          best = p;
        }
      }
    }
    return best;
  }
}

const SimulationInteraction = new SimulationInteractionController();

export default SimulationInteraction;
export { SimulationInteractionController, MUTATING_MODES };
