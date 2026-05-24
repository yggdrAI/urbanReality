import EventBus from '../../core/EventBus';

const ZONE_TYPES = ['residential', 'commercial', 'industrial'];
const DENSITIES = ['low', 'medium', 'high'];

function cellKey(x, y) {
  return `${x}:${y}`;
}

function parseCellKey(key) {
  const [x, y] = key.split(':').map(Number);
  return { x, y };
}

export default class ZoningEngine {
  constructor(options = {}) {
    this.gridSize = options.gridSize || 0.001;
    this._zones = new Map();
    this.demand = { residential: 0.55, commercial: 0.48, industrial: 0.42 };
    this._roadCells = new Set();
  }

  reset() {
    this._zones.clear();
    this._roadCells.clear();
    this.demand = { residential: 0.55, commercial: 0.48, industrial: 0.42 };
  }

  locationToCell(loc) {
    const x = Math.round((loc.lng || 0) / this.gridSize);
    const y = Math.round((loc.lat || 0) / this.gridSize);
    return { x, y };
  }

  cellToLocation(cell) {
    return { lng: cell.x * this.gridSize, lat: cell.y * this.gridSize };
  }

  paintZone(location, zoneType, density = 'medium', brushRadius = 0) {
    if (!ZONE_TYPES.includes(zoneType)) return [];
    if (!DENSITIES.includes(density)) density = 'medium';

    const center = this.locationToCell(location);
    const painted = [];
    const radius = Math.max(0, Math.min(3, brushRadius));

    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dy = -radius; dy <= radius; dy += 1) {
        const cell = { x: center.x + dx, y: center.y + dy };
        const key = cellKey(cell.x, cell.y);
        this._zones.set(key, {
          type: zoneType,
          density,
          cell,
          landValue: 1,
          development: 0,
          hasRoadAccess: this._roadCells.has(key),
          updatedAt: Date.now(),
        });
        painted.push({ ...cell, zoneType, density });
      }
    }

    if (painted.length) {
      EventBus.emit('zoning:painted', { cells: painted, zoneType, density });
      EventBus.emit('zoning:updated', this.getSnapshot());
    }
    return painted;
  }

  eraseZone(location, brushRadius = 0) {
    const center = this.locationToCell(location);
    const radius = Math.max(0, Math.min(3, brushRadius));
    const removed = [];

    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dy = -radius; dy <= radius; dy += 1) {
        const key = cellKey(center.x + dx, center.y + dy);
        if (this._zones.delete(key)) removed.push(parseCellKey(key));
      }
    }

    if (removed.length) EventBus.emit('zoning:updated', this.getSnapshot());
    return removed;
  }

  syncRoadCells(roadPlacements = []) {
    this._roadCells.clear();
    for (const placement of roadPlacements) {
      for (const cell of placement.cells || []) {
        this._roadCells.add(cellKey(cell.x, cell.y));
      }
    }

    for (const [key, zone] of this._zones) {
      zone.hasRoadAccess = this._roadCells.has(key);
    }
  }

  updateDemand({ population = 0, employment = 0.7, services = {}, traffic = {}, economy = {} } = {}) {
    const popFactor = Math.min(1.2, population / 50000);
    const jobGap = Math.max(0, 0.65 - employment);

    this.demand.residential = clamp01(
      0.35 + popFactor * 0.4 + (services.health || 0) * 0.1 - (traffic.congestion || 0) * 0.15,
    );
    this.demand.commercial = clamp01(
      0.3 + popFactor * 0.35 + jobGap * 0.25 + (economy.landValue || 1) * 0.08,
    );
    this.demand.industrial = clamp01(
      0.25 + jobGap * 0.3 + (services.education || 0) * 0.15 - (services.pollution || 0) * 0.1,
    );

    EventBus.emit('zoning:demand-updated', { demand: { ...this.demand } });
  }

  getDevelopableZones() {
    const candidates = [];
    for (const [key, zone] of this._zones) {
      if (zone.development >= 1) continue;
      if (!zone.hasRoadAccess) continue;
      const demand = this.demand[zone.type] || 0;
      if (demand < 0.25) continue;
      candidates.push({ key, ...zone, demand });
    }
    return candidates.sort((a, b) => b.demand - a.demand);
  }

  markDeveloping(key, progress = 0) {
    const zone = this._zones.get(key);
    if (!zone) return null;
    zone.development = progress;
    zone.updatedAt = Date.now();
    return zone;
  }

  completeDevelopment(key) {
    const zone = this._zones.get(key);
    if (!zone) return null;
    zone.development = 1;
    zone.updatedAt = Date.now();
    EventBus.emit('zoning:developed', { key, zone: { ...zone } });
    return zone;
  }

  getZoneFeatures() {
    const features = [];
    for (const [, zone] of this._zones) {
      const key = cellKey(zone.cell.x, zone.cell.y);
      const loc = this.cellToLocation(zone.cell);
      const size = this.gridSize * 0.98;
      features.push({
        id: key,
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [loc.lng, loc.lat],
            [loc.lng + size, loc.lat],
            [loc.lng + size, loc.lat + size],
            [loc.lng, loc.lat + size],
            [loc.lng, loc.lat],
          ]],
        },
        properties: {
          zoneKey: key,
          zoneType: zone.type,
          density: zone.density,
          development: zone.development,
          hasRoadAccess: zone.hasRoadAccess,
          landValue: zone.landValue,
        },
      });
    }
    return { type: 'FeatureCollection', features };
  }

  getSnapshot() {
    const counts = { residential: 0, commercial: 0, industrial: 0 };
    let developing = 0;
    for (const [, z] of this._zones) {
      counts[z.type] = (counts[z.type] || 0) + 1;
      if (z.development > 0 && z.development < 1) developing += 1;
    }
    return {
      demand: { ...this.demand },
      counts,
      totalCells: this._zones.size,
      developing,
      zones: this._zones,
    };
  }
}

function clamp01(v) {
  return Math.max(0, Math.min(1, Number(v) || 0));
}
