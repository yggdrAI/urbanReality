import EventBus from '../../core/EventBus';

const EARTH_RADIUS_M = 6371000;
const NETWORK_TYPES = ['power', 'water', 'sewage', 'telecom'];

function distanceMeters(a, b) {
  const lat1 = ((a.lat || 0) * Math.PI) / 180;
  const lat2 = ((b.lat || 0) * Math.PI) / 180;
  const dLat = (((b.lat || 0) - (a.lat || 0)) * Math.PI) / 180;
  const dLng = (((b.lng || 0) - (a.lng || 0)) * Math.PI) / 180;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return EARTH_RADIUS_M * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export default class UtilityNetworkEngine {
  constructor() {
    this.nodes = new Map();
    this.capacity = { power: 0, water: 0, sewage: 0, telecom: 0 };
    this.demand = { power: 0, water: 0, sewage: 0, telecom: 0 };
    this.coverage = { power: 0, water: 0, sewage: 0, telecom: 0 };
    this.outages = [];
  }

  reset() {
    this.nodes.clear();
    this.capacity = { power: 0, water: 0, sewage: 0, telecom: 0 };
    this.demand = { power: 0, water: 0, sewage: 0, telecom: 0 };
    this.coverage = { power: 0, water: 0, sewage: 0, telecom: 0 };
    this.outages = [];
  }

  syncFromPlacements(placements = [], zones = new Map()) {
    this.nodes.clear();
    this.capacity = { power: 0, water: 0, sewage: 0, telecom: 0 };
    this.demand = { power: 0, water: 0, sewage: 0, telecom: 0 };

    const utilityTypes = {
      solarplant: { power: 120, radius: 800 },
      powerplant: { power: 500, radius: 1200 },
      windfarm: { power: 200, radius: 900 },
      waterplant: { water: 300, radius: 700 },
      drainage: { sewage: 80, radius: 500 },
      hospital: { power: -15, water: -10 },
      school: { power: -8, water: -5 },
      residential: { power: -4, water: -3, sewage: -2 },
      commercial: { power: -8, water: -4, sewage: -3 },
      industrial: { power: -15, water: -6, sewage: -8 },
    };

    for (const p of placements) {
      const def = utilityTypes[p.type];
      if (!def) continue;
      const loc = p.location || p.cells?.[0];
      if (!loc) continue;
      const lng = loc.lng ?? (loc.x * 0.001);
      const lat = loc.lat ?? (loc.y * 0.001);

      if (def.power > 0 || def.water > 0) {
        this.nodes.set(p.id, {
          id: p.id,
          type: p.type,
          location: { lng, lat },
          supplies: { power: def.power || 0, water: def.water || 0, sewage: def.sewage || 0 },
          radius: def.radius || 600,
        });
      }

      for (const k of NETWORK_TYPES) {
        if (def[k] && def[k] < 0) this.demand[k] += Math.abs(def[k]);
      }
    }

    for (const [, zone] of zones) {
      const mult = zone.density === 'high' ? 3 : zone.density === 'medium' ? 2 : 1;
      if (zone.type === 'residential') {
        this.demand.power += 3 * mult;
        this.demand.water += 2 * mult;
        this.demand.sewage += 2 * mult;
      } else if (zone.type === 'commercial') {
        this.demand.power += 5 * mult;
        this.demand.water += 3 * mult;
      } else if (zone.type === 'industrial') {
        this.demand.power += 8 * mult;
        this.demand.water += 4 * mult;
        this.demand.sewage += 5 * mult;
      }
    }

    for (const node of this.nodes.values()) {
      this.capacity.power += node.supplies.power || 0;
      this.capacity.water += node.supplies.water || 0;
    }

    this.coverage.power = this.capacity.power > 0
      ? Math.min(1, this.capacity.power / Math.max(1, this.demand.power))
      : 0;
    this.coverage.water = this.capacity.water > 0
      ? Math.min(1, this.capacity.water / Math.max(1, this.demand.water))
      : 0;
    this.coverage.sewage = Math.min(1, (this.capacity.water * 0.8) / Math.max(1, this.demand.sewage));
    this.coverage.telecom = Math.min(1, 0.4 + this.nodes.size * 0.08);

    this.outages = [];
    if (this.coverage.power < 0.85) this.outages.push('power');
    if (this.coverage.water < 0.85) this.outages.push('water');

    EventBus.emit('utilities:updated', this.getSnapshot());
    return this.getSnapshot();
  }

  isLocationServed(location, network = 'power') {
    let best = 0;
    for (const node of this.nodes.values()) {
      const dist = distanceMeters(location, node.location);
      if (dist <= node.radius) {
        const supply = node.supplies[network] || node.supplies.power || 0;
        best = Math.max(best, supply * (1 - dist / node.radius));
      }
    }
    return best > 0;
  }

  getCoverageFeatures() {
    const features = [];
    for (const node of this.nodes.values()) {
      const steps = 24;
      const coords = [];
      const rDeg = (node.radius / EARTH_RADIUS_M) * (180 / Math.PI);
      for (let i = 0; i <= steps; i += 1) {
        const angle = (i / steps) * Math.PI * 2;
        coords.push([
          node.location.lng + Math.cos(angle) * rDeg / Math.cos((node.location.lat * Math.PI) / 180),
          node.location.lat + Math.sin(angle) * rDeg,
        ]);
      }
      features.push({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [coords] },
        properties: { nodeId: node.id, type: node.type, network: 'utility' },
      });
    }
    return { type: 'FeatureCollection', features };
  }

  getSnapshot() {
    return {
      capacity: { ...this.capacity },
      demand: { ...this.demand },
      coverage: { ...this.coverage },
      outages: [...this.outages],
      nodeCount: this.nodes.size,
    };
  }
}
