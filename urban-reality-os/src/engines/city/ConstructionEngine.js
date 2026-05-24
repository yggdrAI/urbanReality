import EventBus from '../../core/EventBus';
import { getBuildingByType } from '../../core/building/BuildingRegistry';

const BUILD_BY_ZONE = {
  residential: { low: 'residential', medium: 'mixeduse', high: 'commercial' },
  commercial: { low: 'commercial', medium: 'commercial', high: 'mixeduse' },
  industrial: { low: 'industrial', medium: 'industrial', high: 'industrial' },
};

const CONSTRUCTION_DURATION_MS = {
  low: 8000,
  medium: 12000,
  high: 18000,
};

export default class ConstructionEngine {
  constructor() {
    this.sites = new Map();
    this.completed = 0;
  }

  reset() {
    this.sites.clear();
    this.completed = 0;
  }

  startSite({ zoneKey, zone, location }) {
    if (this.sites.has(zoneKey)) return this.sites.get(zoneKey);

    const buildingType = BUILD_BY_ZONE[zone.type]?.[zone.density] || 'residential';
    const def = getBuildingByType(buildingType);
    const duration = CONSTRUCTION_DURATION_MS[zone.density] || 10000;

    const site = {
      id: `site-${zoneKey}`,
      zoneKey,
      zoneType: zone.type,
      density: zone.density,
      buildingType,
      location,
      progress: 0,
      stage: 'foundation',
      startedAt: Date.now(),
      duration,
      cost: def?.cost || 50000,
      color: def?.color || '#94a3b8',
      footprint: def?.footprint || [2, 2],
    };

    this.sites.set(zoneKey, site);
    EventBus.emit('construction:started', { site: { ...site } });
    return site;
  }

  tick(dtMs) {
    const completed = [];
    for (const [key, site] of this.sites) {
      const elapsed = Date.now() - site.startedAt;
      site.progress = Math.min(1, elapsed / site.duration);

      if (site.progress < 0.2) site.stage = 'foundation';
      else if (site.progress < 0.5) site.stage = 'scaffolding';
      else if (site.progress < 0.85) site.stage = 'structure';
      else site.stage = 'finishing';

      if (site.progress >= 1) {
        completed.push({ key, site });
      }
    }

    for (const { key, site } of completed) {
      this.sites.delete(key);
      this.completed += 1;
      EventBus.emit('construction:completed', {
        site: { ...site },
        buildingType: site.buildingType,
        location: site.location,
      });
    }

    if (this.sites.size) {
      EventBus.emit('construction:updated', this.getSnapshot());
    }

    return completed;
  }

  getSiteFeatures() {
    const features = [];
    const gridSize = 0.001;

    for (const site of this.sites.values()) {
      const loc = site.location;
      const [w, h] = site.footprint;
      const size = gridSize;
      features.push({
        id: site.id,
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [[
            [loc.lng, loc.lat],
            [loc.lng + w * size, loc.lat],
            [loc.lng + w * size, loc.lat + h * size],
            [loc.lng, loc.lat + h * size],
            [loc.lng, loc.lat],
          ]],
        },
        properties: {
          siteId: site.id,
          progress: site.progress,
          stage: site.stage,
          zoneType: site.zoneType,
          buildingType: site.buildingType,
        },
      });
    }
    return { type: 'FeatureCollection', features };
  }

  getSnapshot() {
    return {
      activeSites: this.sites.size,
      completed: this.completed,
      sites: Array.from(this.sites.values()).map((s) => ({
        id: s.id,
        progress: s.progress,
        stage: s.stage,
        buildingType: s.buildingType,
      })),
    };
  }
}
