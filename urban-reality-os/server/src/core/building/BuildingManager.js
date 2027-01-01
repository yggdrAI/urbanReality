import EventBus from '../EventBus';
import BudgetSystem from './BudgetSystem';
import ImpactSystem from './ImpactSystem';
import PlacementEngine from './PlacementEngine';
import { BUILDINGS, getBuildingByType, resolveBuildingType } from './BuildingRegistry';

const STORAGE_KEY = 'urbanReality.buildings.v1';

function createPlacementId() {
  return `build-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export default class BuildingManager {
  constructor(options = {}) {
    this.budgetSystem = new BudgetSystem(options.initialBudget || 1000000);
    this.placementEngine = new PlacementEngine({ gridSize: options.gridSize || 0.001 });
    this.selectedBuilding = null;
    this.preview = null;
    this.rotation = 0;
    this.showPlacements = false;
    this.history = [];
    this.redoStack = [];
    this.maxHistory = 120;
    this.roadDraft = null;

    this._loadFromStorage();
  }

  _saveToStorage() {
    try {
      const payload = {
        budget: this.budgetSystem.getBudget(),
        placements: this.getPlacements(),
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (_) {
      // Non-fatal in restricted environments.
    }
  }

  _loadFromStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      const placements = Array.isArray(parsed.placements) ? parsed.placements : [];
      const normalized = placements.filter((item) => item?.id && item?.type && Array.isArray(item?.cells));

      this.placementEngine.hydrate(normalized);
      if (Number.isFinite(parsed.budget)) {
        this.budgetSystem.setBudget(parsed.budget);
      }

      EventBus.emit('build:hydrated', {
        budget: this.budgetSystem.getBudget(),
        placements: this.getPlacements(),
      });
      this._emitImpactChanged();
    } catch (_) {
      // Ignore malformed storage and continue.
    }
  }

  _emitImpactChanged() {
    const impact = ImpactSystem.compute(this.getPlacements());
    EventBus.emit('build:impact-changed', impact);
    return impact;
  }

  refreshImpact() {
    return this._emitImpactChanged();
  }

  getBudget() {
    return this.budgetSystem.getBudget();
  }

  setBudget(amount) {
    return this.budgetSystem.setBudget(amount);
  }

  getPlacements(type = null) {
    const placements = this.placementEngine.getPlacements();
    if (!type) return placements;
    const resolved = resolveBuildingType(type) || type;
    return placements.filter((item) => item.type === resolved);
  }

  setSelectedBuilding(type) {
    const resolved = resolveBuildingType(type);
    if (!resolved || !BUILDINGS[resolved]) return false;

    this.selectedBuilding = resolved;
    this.preview = null;
    EventBus.emit('build:selected', { type: resolved });
    return true;
  }

  getSelectedBuilding() {
    return this.selectedBuilding;
  }

  rotateSelected() {
    this.rotation = (this.rotation + 90) % 360;
    if (this.preview) {
      this.preview.rotation = this.rotation;
      EventBus.emit('build:preview', this.preview);
    }
    return this.rotation;
  }

  cancelPlacement(clearSelection = false) {
    this.preview = null;
    this.roadDraft = null;
    if (clearSelection) {
      this.selectedBuilding = null;
      this.rotation = 0;
    }
    EventBus.emit('build:preview-cleared', { type: this.selectedBuilding, source: 'building-manager' });
    EventBus.emit('build:preview-cancelled', { type: this.selectedBuilding, source: 'building-manager' });
  }

  cancelPreview(clearSelection = false) {
    this.cancelPlacement(clearSelection);
  }

  snapToGrid(location) {
    return this.placementEngine.snapToGrid(location);
  }

  getRoadNetwork(map = null) {
    return this.placementEngine.getRoadNetwork(map);
  }

  suggestMissingRoads(map = null) {
    return this.placementEngine.suggestMissingRoads(this.getPlacements(), map);
  }

  planCityLayout(center, map = null) {
    return this.placementEngine.planCityLayout(center, map);
  }

  planCityLayoutWithTraffic(center, traffic = null, map = null, zoneHints = {}) {
    return this.placementEngine.planCityLayoutWithTraffic(center, traffic, map, zoneHints);
  }

  updatePreview(location, map = null) {
    const type = this.selectedBuilding;
    const definition = getBuildingByType(type);
    if (!definition) {
      console.warn('[BuildingManager] No definition for selected building:', type);
      return null;
    }

    // ✅ Validate input location.
    if (!location || !Number.isFinite(location.lng) || !Number.isFinite(location.lat)) {
      console.warn('[BuildingManager] Invalid preview location:', location);
      return null;
    }

    if (definition.id === 'road') {
      return this._updateRoadPreview(location, map);
    }

    try {
      const validation = this.placementEngine.validatePlacement({
        position: location,
        footprint: definition.footprint,
        rotation: this.rotation,
        map,
      });

      const canAfford = this.budgetSystem.canAfford(definition.cost);
      const isValid = validation.valid && canAfford;

      this.preview = {
        id: 'preview',
        type: definition.id,
        name: definition.name,
        location: validation.snapped,
        position: validation.snapped,
        footprint: definition.footprint,
        dimensions: { width: definition.footprint[0], height: definition.footprint[1], depth: 1 },
        color: definition.color,
        cost: definition.cost,
        rotation: Number.isFinite(validation.rotation) ? validation.rotation : this.rotation,
        cells: validation.cells || [],
        invalidCells: validation.invalidCells || [],
        canAfford,
        isValid,
        valid: isValid,
        reason: canAfford ? validation.reason : 'INSUFFICIENT_BUDGET',
        contextMessage: validation.contextMessage,
        snapMode: validation.snapMode || 'free',
        model: definition.model,
        timestamp: Date.now(),
      };

      EventBus.emit('build:preview', this.preview);
      return this.preview;
    } catch (e) {
      console.warn('[BuildingManager] updatePreview failed:', e.message);
      return null;
    }
  }

  _updateRoadPreview(location, map = null) {
    const definition = getBuildingByType('road');
    if (!definition) return null;

    const resolveRoadRotation = (validation) => {
      if (validation?.direction && Number.isFinite(validation.direction.x) && Number.isFinite(validation.direction.z)) {
        return (Math.atan2(validation.direction.z, validation.direction.x) * 180) / Math.PI;
      }
      return validation?.axis === 'x' ? 0 : 90;
    };

    if (!this.roadDraft) {
      const startCell = this.placementEngine.locationToCell(location);
      const start = this.placementEngine.cellToLocation(startCell);
      const validation = this.placementEngine.validateRoadPlacement({
        startLocation: start,
        endLocation: start,
        axisLock: null,
        map,
        snapToRoads: true,
      });

      const lengthTiles = Math.max(1, validation.lengthTiles || 1);
      const cost = lengthTiles * (definition.costPerTile || definition.cost || 0);
      const canAfford = this.budgetSystem.canAfford(cost);

      this.preview = {
        id: 'preview-road',
        type: definition.id,
        name: definition.name,
        location: validation.start,
        position: validation.start,
        start: validation.start,
        end: validation.end,
        axis: validation.axis,
        lengthTiles,
        footprint: [lengthTiles, definition.width || 1],
        color: definition.color,
        cost,
        rotation: resolveRoadRotation(validation),
        cells: validation.cells || [],
        canAfford,
        isValid: validation.valid && canAfford,
        valid: validation.valid && canAfford,
        reason: canAfford ? validation.reason : 'INSUFFICIENT_BUDGET',
        contextMessage: validation.contextMessage || 'Creating New Road Segment',
        model: definition.model,
        isRoadDrag: true,
        dragState: 'ready',
        roadMeta: {
          startCell: validation.startCell,
          endCell: validation.endCell,
          axis: validation.axis,
          snapMode: validation.snapMode,
          isCurved: Boolean(validation.isCurved),
          direction: validation.direction || null,
          intersections: validation.intersections || [],
        },
        timestamp: Date.now(),
      };

      EventBus.emit('build:preview', this.preview);
      return this.preview;
    }

    const validation = this.placementEngine.validateRoadPlacement({
      startLocation: this.roadDraft.start,
      endLocation: location,
      axisLock: this.roadDraft.axisLock,
      map,
      snapToRoads: true,
    });

    const lengthTiles = Math.max(1, validation.lengthTiles || 1);
    const cost = lengthTiles * (definition.costPerTile || definition.cost || 0);
    const canAfford = this.budgetSystem.canAfford(cost);

    this.preview = {
      id: 'preview-road',
      type: definition.id,
      name: definition.name,
      location: validation.start,
      position: validation.start,
      start: validation.start,
      end: validation.end,
      axis: validation.axis,
      lengthTiles,
      footprint: [lengthTiles, definition.width || 1],
      color: definition.color,
      cost,
      rotation: resolveRoadRotation(validation),
      cells: validation.cells || [],
      canAfford,
      isValid: validation.valid && canAfford,
      valid: validation.valid && canAfford,
      reason: canAfford ? validation.reason : 'INSUFFICIENT_BUDGET',
      contextMessage: validation.contextMessage || 'Creating New Road Segment',
      model: definition.model,
      isRoadDrag: true,
      dragState: 'dragging',
      roadMeta: {
        startCell: validation.startCell,
        endCell: validation.endCell,
        axis: validation.axis,
        snapMode: validation.snapMode,
        isCurved: Boolean(validation.isCurved),
        direction: validation.direction || null,
        intersections: validation.intersections || [],
      },
      timestamp: Date.now(),
    };

    EventBus.emit('build:preview', this.preview);
    return this.preview;
  }

  startRoadPlacement(location, map = null) {
    if (resolveBuildingType(this.selectedBuilding) !== 'road') return null;
    const snappedStart = this.placementEngine.snapToGrid(location);
    this.roadDraft = {
      start: snappedStart,
      axisLock: null,
    };
    return this.updatePreview(snappedStart, map);
  }

  updateRoadPlacement(location, map = null) {
    if (!this.roadDraft || resolveBuildingType(this.selectedBuilding) !== 'road') {
      return this.updatePreview(location, map);
    }

    if (!this.roadDraft.axisLock) {
      const startCell = this.placementEngine.locationToCell(this.roadDraft.start);
      const endCell = this.placementEngine.locationToCell(location);
      const dx = Math.abs(endCell.x - startCell.x);
      const dy = Math.abs(endCell.y - startCell.y);
      if (dx + dy > 0) {
        this.roadDraft.axisLock = dx >= dy ? 'x' : 'y';
      }
    }

    return this._updateRoadPreview(location, map);
  }

  toggleRoadAxisLock() {
    if (!this.roadDraft) return null;
    this.roadDraft.axisLock = this.roadDraft.axisLock === 'x' ? 'y' : 'x';
    if (this.preview) {
      this.preview.roadMeta = {
        ...(this.preview.roadMeta || {}),
        axis: this.roadDraft.axisLock,
      };
      EventBus.emit('build:preview', this.preview);
    }
    return this.roadDraft.axisLock;
  }

  previewPlacement(params = {}) {
    const type = resolveBuildingType(params.type || this.selectedBuilding);
    if (!type) {
      throw new Error('No building selected');
    }

    const location = params.location;
    if (!location || !Number.isFinite(location.lng) || !Number.isFinite(location.lat)) {
      throw new Error('Invalid preview location');
    }

    if (type !== this.selectedBuilding) {
      this.setSelectedBuilding(type);
    }

    return this.updatePreview(location, params.map || null);
  }

  _pushHistory(entry) {
    this.history.push(entry);
    if (this.history.length > this.maxHistory) {
      this.history.shift();
    }
    this.redoStack = [];
  }

  /** Auto-place from simulation (zoning development) without active preview. */
  placeBuildingAt(type, location, map = null) {
    const definition = getBuildingByType(type);
    if (!definition) return null;

    const validation = this.placementEngine.validatePlacement({
      position: location,
      footprint: definition.footprint,
      rotation: 0,
      map,
    });

    if (!validation.valid) return null;

    const placementCost = definition.cost;
    if (!this.budgetSystem.spend(placementCost)) return null;

    const placement = {
      id: createPlacementId(),
      type: definition.id,
      name: definition.name,
      cost: placementCost,
      color: definition.color,
      model: definition.model,
      footprint: definition.footprint,
      dimensions: { width: definition.footprint[0], height: definition.footprint[1], depth: 1 },
      location: validation.snapped,
      position: validation.snapped,
      rotation: Number.isFinite(validation.rotation) ? validation.rotation : 0,
      cells: validation.cells,
      autoDeveloped: true,
      timestamp: Date.now(),
    };

    this.placementEngine.addPlacement(placement);
    this._pushHistory({ kind: 'place', placement });
    this._saveToStorage();
    EventBus.emit('build:confirmed', placement);
    this._emitImpactChanged();
    return placement;
  }

  confirmPlacement(map = null) {
    // Phase 3: prefer CommandBus.dispatch(PlaceAsset). Direct calls warn in DEV.
    if (!this.__urCommandContext) {
      try {
        // Lazy import avoids circular init with simulation/index
        import('../../simulation/DevGuard.js').then((mod) => {
          mod.warnDirectMutation('BuildingManager.confirmPlacement', {
            recommendedCommand: 'PlaceAsset',
            caller: 'BuildingManager.confirmPlacement',
            entity: this.preview?.type || this.selectedBuilding,
          });
        }).catch(() => {});
      } catch {
        /* ignore */
      }
    }

    if (!this.preview) {
      throw new Error('No active preview');
    }

    const definition = getBuildingByType(this.preview.type);
    if (!definition) {
      throw new Error('Unknown building type');
    }

    const isRoad = definition.id === 'road';
    const resolveRoadRotation = (nextValidation) => {
      if (nextValidation?.direction && Number.isFinite(nextValidation.direction.x) && Number.isFinite(nextValidation.direction.z)) {
        return (Math.atan2(nextValidation.direction.z, nextValidation.direction.x) * 180) / Math.PI;
      }
      return nextValidation?.axis === 'x' ? 0 : 90;
    };
    const previewAxis = this.preview.roadMeta?.axis;
    const safeRoadAxisLock = previewAxis === 'x' || previewAxis === 'y' ? previewAxis : null;
    const validation = isRoad
      ? this.placementEngine.validateRoadPlacement({
          startLocation: this.preview.start || this.preview.location,
          endLocation: this.preview.end || this.preview.location,
          axisLock: safeRoadAxisLock,
          map,
          snapToRoads: true,
        })
      : this.placementEngine.validatePlacement({
          position: this.preview.location,
          footprint: definition.footprint,
          rotation: Number.isFinite(this.preview.rotation) ? this.preview.rotation : this.rotation,
          map,
        });

    if (!validation.valid) {
      EventBus.emit('build:placement-invalid', { reason: validation.reason, preview: this.preview });
      throw new Error(validation.reason || 'Invalid placement');
    }

    const placementCost = isRoad
      ? Math.max(1, validation.lengthTiles || this.preview.lengthTiles || 1) * (definition.costPerTile || definition.cost)
      : definition.cost;

    if (!this.budgetSystem.spend(placementCost)) {
      EventBus.emit('build:placement-invalid', { reason: 'INSUFFICIENT_BUDGET', preview: this.preview });
      throw new Error('Insufficient budget');
    }

    // ✅ Atomic placement creation and state update.
    const placement = {
      id: createPlacementId(),
      type: definition.id,
      name: definition.name,
      cost: placementCost,
      color: definition.color,
      model: definition.model,
      footprint: isRoad ? [Math.max(1, validation.lengthTiles || 1), definition.width || 1] : definition.footprint,
      dimensions: isRoad
        ? { width: Math.max(1, validation.lengthTiles || 1), height: definition.width || 1, depth: 0.2 }
        : { width: definition.footprint[0], height: definition.footprint[1], depth: 1 },
      location: isRoad ? (validation.start || this.preview.location) : validation.snapped,
      position: isRoad ? (validation.start || this.preview.position) : validation.snapped,
      rotation: isRoad
        ? resolveRoadRotation(validation)
        : (Number.isFinite(validation.rotation) ? validation.rotation : this.preview.rotation),
      cells: validation.cells,
      roadMeta: isRoad
        ? {
            start: validation.start,
            end: validation.end,
            startCell: validation.startCell,
            endCell: validation.endCell,
            axis: validation.axis,
            lengthTiles: Math.max(1, validation.lengthTiles || 1),
            costPerTile: definition.costPerTile || definition.cost,
            snapMode: validation.snapMode,
            isCurved: Boolean(validation.isCurved),
            direction: validation.direction || null,
            intersections: validation.intersections || [],
          }
        : undefined,
      timestamp: Date.now(),
    };

    // ✅ Do ALL internal state mutations BEFORE emitting.
    this.placementEngine.addPlacement(placement);
    this._pushHistory({ kind: 'place', placement });
    this.preview = null;
    this.roadDraft = null;
    this._saveToStorage();

    // ✅ Then emit events (listeners may fail, but internal state is now correct).
    EventBus.emit('build:confirmed', placement);
    EventBus.emit('build:preview-cleared', { type: this.selectedBuilding, source: 'building-manager' });
    this._emitImpactChanged();
    return placement;
  }

  removePlacement(placementId) {
    const removed = this.placementEngine.removePlacement(placementId);
    if (!removed) return null;

    this.budgetSystem.refund(removed.cost);
    this._pushHistory({ kind: 'remove', placement: removed });
    this._saveToStorage();
    EventBus.emit('build:removed', removed);
    this._emitImpactChanged();
    return removed;
  }

  undo() {
    const entry = this.history.pop();
    if (!entry) return null;

    if (entry.kind === 'place') {
      const removed = this.placementEngine.removePlacement(entry.placement.id);
      if (!removed) return null;
      this.budgetSystem.refund(removed.cost);
      this.redoStack.push(entry);
      this._saveToStorage();
      EventBus.emit('build:removed', removed);
      EventBus.emit('build:undone', removed);
      this._emitImpactChanged();
      return removed;
    }

    if (entry.kind === 'remove') {
      if (!this.budgetSystem.spend(entry.placement.cost)) {
        this.history.push(entry);
        return null;
      }
      this.placementEngine.addPlacement(entry.placement);
      this.redoStack.push(entry);
      this._saveToStorage();
      EventBus.emit('build:confirmed', entry.placement);
      EventBus.emit('build:undone', entry.placement);
      this._emitImpactChanged();
      return entry.placement;
    }

    return null;
  }

  redo() {
    const entry = this.redoStack.pop();
    if (!entry) return null;

    if (entry.kind === 'place') {
      if (!this.budgetSystem.spend(entry.placement.cost)) {
        this.redoStack.push(entry);
        return null;
      }
      this.placementEngine.addPlacement(entry.placement);
      this.history.push(entry);
      this._saveToStorage();
      EventBus.emit('build:confirmed', entry.placement);
      EventBus.emit('build:redone', entry.placement);
      this._emitImpactChanged();
      return entry.placement;
    }

    if (entry.kind === 'remove') {
      const removed = this.placementEngine.removePlacement(entry.placement.id);
      if (!removed) {
        this.redoStack.push(entry);
        return null;
      }
      this.budgetSystem.refund(removed.cost);
      this.history.push(entry);
      this._saveToStorage();
      EventBus.emit('build:removed', removed);
      EventBus.emit('build:redone', removed);
      this._emitImpactChanged();
      return removed;
    }

    return null;
  }

  canUndo() {
    return this.history.length > 0;
  }

  canRedo() {
    return this.redoStack.length > 0;
  }

  togglePlacementsVisible() {
    this.showPlacements = !this.showPlacements;
    EventBus.emit('build:placements-visibility-changed', this.showPlacements);
    return this.showPlacements;
  }

  setPlacementsVisible(visible) {
    this.showPlacements = Boolean(visible);
    EventBus.emit('build:placements-visibility-changed', this.showPlacements);
    return this.showPlacements;
  }
}
