import EventBus from '../../core/EventBus';

const EARTH_RADIUS_M = 6371000;

const SERVICE_DEFS = {
  hospital: { radius: 1200, type: 'health', effectiveness: 0.9, staff: 120 },
  school: { radius: 900, type: 'education', effectiveness: 0.85, staff: 45 },
  policestation: { radius: 1000, type: 'police', effectiveness: 0.8, staff: 60 },
  firestation: { radius: 1100, type: 'fire', effectiveness: 0.88, staff: 40 },
  metro: { radius: 600, type: 'transit', effectiveness: 0.75, staff: 30 },
  bushub: { radius: 500, type: 'transit', effectiveness: 0.65, staff: 15 },
  greenery: { radius: 400, type: 'parks', effectiveness: 0.7, staff: 5 },
};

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

export default class ServiceCoverageEngine {
  constructor() {
    this.services = [];
    this.coverage = { health: 0, education: 0, police: 0, fire: 0, transit: 0, parks: 0 };
    this.maintenanceCost = 0;
  }

  reset() {
    this.services = [];
    this.coverage = { health: 0, education: 0, police: 0, fire: 0, transit: 0, parks: 0 };
    this.maintenanceCost = 0;
  }

  syncFromPlacements(placements = [], population = 0) {
    this.services = [];
    this.maintenanceCost = 0;

    for (const p of placements) {
      const def = SERVICE_DEFS[p.type];
      if (!def) continue;
      const loc = p.location || (p.cells?.[0] ? { lng: p.cells[0].x * 0.001, lat: p.cells[0].y * 0.001 } : null);
      if (!loc) continue;

      this.services.push({
        id: p.id,
        type: p.type,
        serviceType: def.type,
        location: { lng: loc.lng ?? loc.x * 0.001, lat: loc.lat ?? loc.y * 0.001 },
        radius: def.radius,
        effectiveness: def.effectiveness,
        staff: def.staff,
      });
      this.maintenanceCost += def.staff * 85;
    }

    const popNeed = Math.max(1, population / 8000);
    const byType = {};
    for (const s of this.services) {
      byType[s.serviceType] = (byType[s.serviceType] || 0) + s.effectiveness;
    }

    for (const key of Object.keys(this.coverage)) {
      this.coverage[key] = Math.min(1, (byType[key] || 0) / popNeed);
    }

    EventBus.emit('services:updated', this.getSnapshot());
    return this.getSnapshot();
  }

  getCoverageAt(location) {
    const result = {};
    for (const s of this.services) {
      const dist = distanceMeters(location, s.location);
      if (dist > s.radius) continue;
      const strength = s.effectiveness * (1 - dist / s.radius);
      result[s.serviceType] = Math.max(result[s.serviceType] || 0, strength);
    }
    return result;
  }

  getCoverageFeatures() {
    const features = [];
    const colors = {
      health: '#fb7185',
      education: '#facc15',
      police: '#60a5fa',
      fire: '#f97316',
      transit: '#a78bfa',
      parks: '#22c55e',
    };

    for (const s of this.services) {
      const steps = 28;
      const coords = [];
      const rDeg = (s.radius / EARTH_RADIUS_M) * (180 / Math.PI);
      for (let i = 0; i <= steps; i += 1) {
        const angle = (i / steps) * Math.PI * 2;
        coords.push([
          s.location.lng + Math.cos(angle) * rDeg / Math.cos((s.location.lat * Math.PI) / 180),
          s.location.lat + Math.sin(angle) * rDeg,
        ]);
      }
      features.push({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [coords] },
        properties: {
          serviceId: s.id,
          serviceType: s.serviceType,
          buildingType: s.type,
          color: colors[s.serviceType] || '#38bdf8',
        },
      });
    }
    return { type: 'FeatureCollection', features };
  }

  getSnapshot() {
    return {
      services: this.services.length,
      coverage: { ...this.coverage },
      maintenanceCost: this.maintenanceCost,
      avgCoverage: Object.values(this.coverage).reduce((a, b) => a + b, 0) / 6,
    };
  }
}
