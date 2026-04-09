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
    if (clearSelection) {
      this.selectedBuilding = null;
      this.rotation = 0;
    }
    EventBus.emit('build:preview-cleared', { type: this.selectedBuilding });
    EventBus.emit('build:preview-cancelled', { type: this.selectedBuilding });
  }

  cancelPreview(clearSelection = false) {
    this.cancelPlacement(clearSelection);
  }

  updatePreview(location, map = null) {
    const type = this.selectedBuilding;
    const definition = getBuildingByType(type);
    if (!definition) return null;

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
      rotation: this.rotation,
      cells: validation.cells || [],
      canAfford,
      isValid,
      reason: canAfford ? validation.reason : 'INSUFFICIENT_BUDGET',
      model: definition.model,
      timestamp: Date.now(),
    };

    EventBus.emit('build:preview', this.preview);
    return this.preview;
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

  confirmPlacement(map = null) {
    if (!this.preview) {
      throw new Error('No active preview');
    }

    const definition = getBuildingByType(this.preview.type);
    if (!definition) {
      throw new Error('Unknown building type');
    }

    const validation = this.placementEngine.validatePlacement({
      position: this.preview.location,
      footprint: definition.footprint,
      rotation: this.rotation,
      map,
    });

    if (!validation.valid) {
      EventBus.emit('build:placement-invalid', { reason: validation.reason, preview: this.preview });
      throw new Error(validation.reason || 'Invalid placement');
    }

    if (!this.budgetSystem.spend(definition.cost)) {
      EventBus.emit('build:placement-invalid', { reason: 'INSUFFICIENT_BUDGET', preview: this.preview });
      throw new Error('Insufficient budget');
    }

    const placement = {
      id: createPlacementId(),
      type: definition.id,
      name: definition.name,
      cost: definition.cost,
      color: definition.color,
      model: definition.model,
      footprint: definition.footprint,
      dimensions: { width: definition.footprint[0], height: definition.footprint[1], depth: 1 },
      location: validation.snapped,
      position: validation.snapped,
      rotation: this.rotation,
      cells: validation.cells,
      timestamp: Date.now(),
    };

    this.placementEngine.addPlacement(placement);
    this._pushHistory({ kind: 'place', placement });
    this.preview = null;
    this._saveToStorage();

    EventBus.emit('build:confirmed', placement);
    EventBus.emit('build:preview-cleared', { type: this.selectedBuilding });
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
