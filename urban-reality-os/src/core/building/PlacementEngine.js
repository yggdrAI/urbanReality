const DEFAULT_BOUNDS = {
  west: 60,
  east: 100,
  south: 5,
  north: 38,
};

export default class PlacementEngine {
  constructor(options = {}) {
    this.gridSize = options.gridSize || 0.001;
    this.worldBounds = options.worldBounds || { ...DEFAULT_BOUNDS };
    this._placements = new Map();
    this._occupiedCells = new Map();
  }

  setWorldBounds(bounds) {
    this.worldBounds = { ...this.worldBounds, ...bounds };
  }

  clear() {
    this._placements.clear();
    this._occupiedCells.clear();
  }

  getPlacements() {
    return Array.from(this._placements.values());
  }

  snapToGrid(location) {
    return {
      lng: Math.round(location.lng / this.gridSize) * this.gridSize,
      lat: Math.round(location.lat / this.gridSize) * this.gridSize,
      elevation: Number.isFinite(location.elevation) ? location.elevation : 0,
    };
  }

  _isInBounds(position) {
    const { west, east, south, north } = this.worldBounds;
    return position.lng >= west && position.lng <= east && position.lat >= south && position.lat <= north;
  }

  _isInMapBounds(position, map) {
    if (!map?.getBounds) return true;
    const bounds = map.getBounds();
    if (!bounds) return true;

    const west = bounds.getWest?.();
    const east = bounds.getEast?.();
    const south = bounds.getSouth?.();
    const north = bounds.getNorth?.();
    if (![west, east, south, north].every(Number.isFinite)) return true;

    // Allow placements close to viewport edge to keep builder fluid.
    const pad = this.gridSize * 2;
    return position.lng >= (west - pad)
      && position.lng <= (east + pad)
      && position.lat >= (south - pad)
      && position.lat <= (north + pad);
  }

  _getCell(position) {
    return {
      x: Math.round(position.lng / this.gridSize),
      y: Math.round(position.lat / this.gridSize),
    };
  }

  _cellKey(x, y) {
    return `${x}:${y}`;
  }

  _getFootprintCells(cell, footprint = [1, 1], rotation = 0) {
    const normalized = ((rotation % 360) + 360) % 360;
    const swapAxes = normalized === 90 || normalized === 270;
    const width = swapAxes ? footprint[1] : footprint[0];
    const height = swapAxes ? footprint[0] : footprint[1];

    const cells = [];
    for (let dx = 0; dx < width; dx++) {
      for (let dy = 0; dy < height; dy++) {
        cells.push({ x: cell.x + dx, y: cell.y + dy });
      }
    }
    return cells;
  }

  _cellsToPosition(cells) {
    if (!cells.length) return null;
    const first = cells[0];
    return {
      lng: first.x * this.gridSize,
      lat: first.y * this.gridSize,
      elevation: 0,
    };
  }

  validatePlacement({ position, footprint = [1, 1], rotation = 0, placementId = null, map = null }) {
    const snapped = this.snapToGrid(position);
    const baseCell = this._getCell(snapped);
    const cells = this._getFootprintCells(baseCell, footprint, rotation);

    const outOfBounds = cells.some((cell) => {
      const pos = { lng: cell.x * this.gridSize, lat: cell.y * this.gridSize };
      return !this._isInBounds(pos) || !this._isInMapBounds(pos, map);
    });

    if (outOfBounds) {
      return { valid: false, reason: 'OUT_OF_BOUNDS', snapped, cells };
    }

    const collisions = cells.filter((cell) => {
      const owner = this._occupiedCells.get(this._cellKey(cell.x, cell.y));
      return owner && owner !== placementId;
    });

    if (collisions.length > 0) {
      return { valid: false, reason: 'COLLISION', snapped, cells, collisions };
    }

    if (map?.queryTerrainElevation) {
      const centerHeight = map.queryTerrainElevation([snapped.lng, snapped.lat], { exaggerated: false });
      if (typeof centerHeight === 'number' && Math.abs(centerHeight) > 9000) {
        return { valid: false, reason: 'INVALID_TERRAIN', snapped, cells };
      }
    }

    return { valid: true, reason: null, snapped, cells, center: this._cellsToPosition(cells) };
  }

  addPlacement(placement) {
    this._placements.set(placement.id, placement);
    for (const cell of placement.cells || []) {
      this._occupiedCells.set(this._cellKey(cell.x, cell.y), placement.id);
    }
  }

  removePlacement(placementId) {
    const existing = this._placements.get(placementId);
    if (!existing) return null;

    this._placements.delete(placementId);
    for (const cell of existing.cells || []) {
      this._occupiedCells.delete(this._cellKey(cell.x, cell.y));
    }
    return existing;
  }

  hydrate(placements = []) {
    this.clear();
    placements.forEach((placement) => this.addPlacement(placement));
  }
}
