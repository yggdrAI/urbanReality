import BaseLayerPlugin from './BaseLayerPlugin';
import EventBus from '../core/EventBus';

export default class CitySimulationLayerPlugin extends BaseLayerPlugin {
  constructor() {
    super('city-simulation', { zIndex: 45 });
    this.cityEngine = null;
    this._map = null;
    this.showZones = true;
    this.showServices = false;
    this.showUtilities = false;
    this.showConstruction = true;
    this._pulseState = new Map();
    this._pulseRaf = 0;
    this._pulseHandlerOffs = [];
    this._weatherState = { fogDensity: 0.18, rainProbability: 0, rainfallMmHr: 0, nightFactor: 0 };
  }

  setCityEngine(engine) {
    this.cityEngine = engine;
  }

  init(map) {
    if (!map || this.isInitialized()) return;
    this._map = map;
    this._ensureSources(map);
    this._ensureLayers(map);
    this._bindFeedbackEvents();
    this._setInitialized(true);
  }

  _ensureSources(map) {
    const empty = { type: 'FeatureCollection', features: [] };
    for (const id of ['city-zones', 'city-services', 'city-utilities', 'city-construction']) {
      if (!map.getSource(id)) {
        this._addSource(map, id, { type: 'geojson', data: empty });
      }
    }
  }

  _ensureLayers(map) {
    if (!map.getLayer('city-zones-fill')) {
      this._addLayer(map, {
        id: 'city-zones-fill',
        type: 'fill',
        source: 'city-zones',
        paint: {
          'fill-color': [
            'match', ['get', 'zoneType'],
            'residential', '#4ade80',
            'commercial', '#38bdf8',
            'industrial', '#94a3b8',
            '#64748b',
          ],
          'fill-opacity': [
            'interpolate', ['linear'], ['get', 'development'],
            0, 0.55,
            0.5, 0.45,
            1, 0.2,
          ],
        },
      });
    }

    if (!map.getLayer('city-zones-pulse')) {
      this._addLayer(map, {
        id: 'city-zones-pulse',
        type: 'line',
        source: 'city-zones',
        paint: {
          'line-color': [
            'match', ['get', 'zoneType'],
            'residential', '#86efac',
            'commercial', '#7dd3fc',
            'industrial', '#cbd5e1',
            '#93c5fd',
          ],
          'line-width': [
            'interpolate', ['linear'], ['feature-state', 'pulse'],
            0, 0.5,
            0.5, 3,
            1, 5,
          ],
          'line-opacity': [
            'interpolate', ['linear'], ['feature-state', 'pulse'],
            0, 0,
            0.2, 0.22,
            0.8, 0.85,
            1, 0,
          ],
        },
      });
    }

    if (!map.getLayer('city-zones-outline')) {
      this._addLayer(map, {
        id: 'city-zones-outline',
        type: 'line',
        source: 'city-zones',
        paint: {
          'line-color': '#e2e8f0',
          'line-width': 1,
          'line-opacity': 0.5,
        },
      });
    }

    if (!map.getLayer('city-construction-fill')) {
      this._addLayer(map, {
        id: 'city-construction-fill',
        type: 'fill',
        source: 'city-construction',
        paint: {
          'fill-color': '#fbbf24',
          'fill-opacity': ['*', 0.55, ['get', 'progress']],
        },
      });
    }

    if (!map.getLayer('city-services-fill')) {
      this._addLayer(map, {
        id: 'city-services-fill',
        type: 'fill',
        source: 'city-services',
        paint: {
          'fill-color': ['get', 'color'],
          'fill-opacity': 0.12,
        },
      });
      this._addLayer(map, {
        id: 'city-services-line',
        type: 'line',
        source: 'city-services',
        paint: {
          'line-color': ['get', 'color'],
          'line-width': 2,
          'line-opacity': 0.45,
          'line-dasharray': [2, 2],
        },
      });
    }

    if (!map.getLayer('city-utilities-fill')) {
      this._addLayer(map, {
        id: 'city-utilities-fill',
        type: 'fill',
        source: 'city-utilities',
        paint: {
          'fill-color': '#f59e0b',
          'fill-opacity': 0.08,
        },
      });
    }
  }

  updateFromEngine(engine) {
    const map = this._map;
    if (!map || !engine) return;

    if (this.showZones) {
      const zones = engine.zoning.getZoneFeatures();
      map.getSource('city-zones')?.setData(zones);
    }
    if (this.showConstruction) {
      map.getSource('city-construction')?.setData(engine.construction.getSiteFeatures());
    }
    if (this.showServices) {
      map.getSource('city-services')?.setData(engine.services.getCoverageFeatures());
    }
    if (this.showUtilities) {
      map.getSource('city-utilities')?.setData(engine.utilities.getCoverageFeatures());
    }
  }

  _bindFeedbackEvents() {
    const applyWeather = (weather = {}) => {
      this._weatherState = {
        fogDensity: Number(weather.fogDensity) || 0,
        rainProbability: Number(weather.rainProbability) || 0,
        rainfallMmHr: Number(weather.rainfallMmHr) || 0,
        nightFactor: Number(weather.nightFactor) || 0,
        trafficMultiplier: Number(weather.trafficMultiplier) || 1,
      };
      this._applyWeatherStyle();
    };

    const pulseFromCells = (cells = []) => {
      const keys = [];
      for (const cell of cells) {
        if (!cell || !Number.isFinite(cell.x) || !Number.isFinite(cell.y)) continue;
        keys.push(`${cell.x}:${cell.y}`);
      }
      this._pulseZones(keys);
    };

    const pulseFromPlacement = (placement) => {
      if (!placement) return;
      if (placement.type === 'road') {
        pulseFromCells(placement.cells || []);
        return;
      }
      pulseFromCells(placement.cells || []);
    };

    const onZoningPainted = (payload) => {
      pulseFromCells(payload?.cells || []);
      this.updateFromEngine(this.cityEngine);
    };

    const onZoningDeveloped = (payload) => {
      if (payload?.key) this._pulseZones([payload.key]);
      this.updateFromEngine(this.cityEngine);
    };

    const onConstructionStarted = (payload) => {
      if (payload?.site?.zoneKey) this._pulseZones([payload.site.zoneKey]);
      this.updateFromEngine(this.cityEngine);
    };

    const onConstructionCompleted = (payload) => {
      if (payload?.site?.zoneKey) this._pulseZones([payload.site.zoneKey]);
      this.updateFromEngine(this.cityEngine);
    };

    const onBuildConfirmed = (placement) => {
      pulseFromPlacement(placement);
      this.updateFromEngine(this.cityEngine);
    };

    const onBuildRemoved = (placement) => {
      pulseFromPlacement(placement);
      this.updateFromEngine(this.cityEngine);
    };

    const events = [
      ['zoning:painted', onZoningPainted],
      ['zoning:developed', onZoningDeveloped],
      ['construction:started', onConstructionStarted],
      ['construction:completed', onConstructionCompleted],
      ['build:confirmed', onBuildConfirmed],
      ['build:removed', onBuildRemoved],
      ['weather:state', applyWeather],
    ];

    for (const [eventName, handler] of events) {
      EventBus.on(eventName, handler);
      this._pulseHandlerOffs.push(() => EventBus.off(eventName, handler));
    }
  }

  _applyWeatherStyle() {
    const map = this._map;
    if (!map) return;

    const weather = this._weatherState || {};
    const fogDensity = Math.max(0, Math.min(1, Number(weather.fogDensity) || 0));
    const rainfallMmHr = Math.max(0, Number(weather.rainfallMmHr) || 0);
    const nightFactor = Math.max(0, Math.min(1, Number(weather.nightFactor) || 0));
    const rainBias = rainfallMmHr > 0 ? 0.06 : 0;

    const zoneFillOpacity = Math.max(0.14, Math.min(0.62, 0.58 - fogDensity * 0.24 - nightFactor * 0.08 + rainBias));
    const zoneOutlineOpacity = Math.max(0.26, Math.min(0.72, 0.5 - fogDensity * 0.12 + nightFactor * 0.06));
    const pulseOpacity = Math.max(0.18, Math.min(0.9, 0.88 - fogDensity * 0.16 + nightFactor * 0.04));
    const constructionOpacity = Math.max(0.08, Math.min(0.5, 0.55 - fogDensity * 0.2));
    const servicesOpacity = Math.max(0.08, Math.min(0.28, 0.12 - fogDensity * 0.04));
    const utilitiesOpacity = Math.max(0.06, Math.min(0.22, 0.08 - fogDensity * 0.03));

    try {
      if (map.getLayer('city-zones-fill')) {
        map.setPaintProperty('city-zones-fill', 'fill-opacity', zoneFillOpacity);
      }
      if (map.getLayer('city-zones-outline')) {
        map.setPaintProperty('city-zones-outline', 'line-opacity', zoneOutlineOpacity);
      }
      if (map.getLayer('city-zones-pulse')) {
        map.setPaintProperty('city-zones-pulse', 'line-opacity', pulseOpacity);
      }
      if (map.getLayer('city-construction-fill')) {
        map.setPaintProperty('city-construction-fill', 'fill-opacity', constructionOpacity);
      }
      if (map.getLayer('city-services-fill')) {
        map.setPaintProperty('city-services-fill', 'fill-opacity', servicesOpacity);
      }
      if (map.getLayer('city-services-line')) {
        map.setPaintProperty('city-services-line', 'line-opacity', Math.max(0.22, Math.min(0.52, servicesOpacity + 0.24)));
      }
      if (map.getLayer('city-utilities-fill')) {
        map.setPaintProperty('city-utilities-fill', 'fill-opacity', utilitiesOpacity);
      }
    } catch (_) {}
  }

  _pulseZones(keys = []) {
    const map = this._map;
    if (!map || !keys.length) return;

    const now = performance.now();
    for (const key of keys) {
      this._pulseState.set(key, { start: now, duration: 1200 });
      try {
        map.setFeatureState({ source: 'city-zones', id: key }, { pulse: 1 });
      } catch (_) {}
    }

    if (!this._pulseRaf) {
      const step = () => {
        if (!this._map || !this._pulseState.size) {
          this._pulseRaf = 0;
          return;
        }

        const current = performance.now();
        for (const [key, pulse] of this._pulseState) {
          const t = Math.max(0, Math.min(1, 1 - (current - pulse.start) / pulse.duration));
          if (t <= 0) {
            this._pulseState.delete(key);
            try {
              this._map.setFeatureState({ source: 'city-zones', id: key }, { pulse: 0 });
            } catch (_) {}
            continue;
          }

          try {
            this._map.setFeatureState({ source: 'city-zones', id: key }, { pulse: t });
          } catch (_) {}
        }

        this._map.triggerRepaint?.();
        this._pulseRaf = requestAnimationFrame(step);
      };

      this._pulseRaf = requestAnimationFrame(step);
    }
  }

  setOverlayVisibility({ zones, services, utilities, construction } = {}) {
    if (zones !== undefined) this.showZones = zones;
    if (services !== undefined) this.showServices = services;
    if (utilities !== undefined) this.showUtilities = utilities;
    if (construction !== undefined) this.showConstruction = construction;
    if (this.cityEngine) this.updateFromEngine(this.cityEngine);
  }

  destroy(map) {
    this.onRemove(map || this._map);
    this._map = null;
    this._pulseState.clear();
    this._setInitialized(false);
  }

  onRemove(map) {
    if (!map) return;
    for (const id of [
      'city-utilities-fill', 'city-services-line', 'city-services-fill',
      'city-construction-fill', 'city-zones-pulse', 'city-zones-outline', 'city-zones-fill',
    ]) {
      if (map.getLayer(id)) map.removeLayer(id);
    }
    for (const id of ['city-zones', 'city-services', 'city-utilities', 'city-construction']) {
      if (map.getSource(id)) map.removeSource(id);
    }
    if (this._pulseRaf) {
      cancelAnimationFrame(this._pulseRaf);
      this._pulseRaf = 0;
    }
    this._pulseHandlerOffs.forEach((off) => off?.());
    this._pulseHandlerOffs = [];
  }
}
