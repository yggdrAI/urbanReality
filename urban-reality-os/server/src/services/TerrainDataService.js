import { terrainEngine } from '../engines/TerrainEngine';
import EventBus from '../core/EventBus';

class TerrainDataService {
  async sampleLocation(map, lngLat, options = {}) {
    if (!map || !lngLat) return null;

    const metrics = terrainEngine.getTerrainMetrics(map, lngLat, options);
    const elevation = metrics?.elevation
      ?? map.queryTerrainElevation?.([lngLat.lng, lngLat.lat], { exaggerated: false });

    const sample = {
      lng: lngLat.lng,
      lat: lngLat.lat,
      elevation: Number.isFinite(elevation) ? elevation : metrics?.elevation,
      slope: metrics?.slope,
      aspect: metrics?.aspect,
      variance: metrics?.variance,
      drainageProxy: metrics?.drainageProxy ?? this._drainageProxy(metrics?.slope, metrics?.variance),
      imperviousSurface: options.imperviousSurface ?? metrics?.imperviousSurface ?? null,
      landCover: options.landCover ?? metrics?.landCover ?? null,
      timestamp: Date.now(),
    };

    EventBus.emit('terrain:sampled', sample);
    return sample;
  }

  async sampleForSimulation(map, lngLat, scenario = {}) {
    const sample = await this.sampleLocation(map, lngLat, scenario);
    if (!sample) return null;

    return {
      ...sample,
      simulationInputs: {
        elevationM: sample.elevation,
        slopeDeg: sample.slope,
        terrainAspect: sample.aspect,
        drainageCapacity: sample.drainageProxy,
        imperviousFraction: sample.imperviousSurface,
        landCoverClass: sample.landCover,
      },
    };
  }

  _drainageProxy(slope = 0, variance = 0) {
    const slopeFactor = Math.max(0, 1 - Math.min(1, slope / 45));
    const varianceFactor = Math.max(0, 1 - Math.min(1, variance / 25));
    return Number(((slopeFactor * 0.65) + (varianceFactor * 0.35)).toFixed(3));
  }
}

export default new TerrainDataService();
